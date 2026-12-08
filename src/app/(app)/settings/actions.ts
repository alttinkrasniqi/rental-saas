"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { DEVICE_COOKIE, sha256hex } from "@/lib/device";
import { logAudit } from "@/lib/audit";
import { authorize, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import { getT } from "@/lib/i18n/server";

const FAILED = "That didn't work and nothing was changed. Please try again.";

export type SettingsState = { error?: string; ok?: boolean };

// SEC-02 E (plan §4.5 row 25): the device and two-step actions act only on the
// signed-in user's OWN account → authorize("self") (re-reads the current user;
// no business needed). Every query is pinned to that user id. They move to
// Profile in SEC-07.
async function selfOrError(action: string): Promise<{ userId: string } | { error: string }> {
  try {
    const me = await authorize("self", { action });
    return { userId: me.userId };
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
}

export type TrustedDevice = {
  id: string;
  label: string | null;
  created_at: string;
  expires_at: string | null;
  current: boolean;
};

// Lists the signed-in user's trusted devices, newest first, marking the one
// in use right now. Returns [] if the table doesn't exist yet.
export async function getTrustedDevices(): Promise<TrustedDevice[]> {
  let user: { id: string };
  try {
    const me = await authorize("self", { action: "getTrustedDevices" });
    user = { id: me.userId };
  } catch {
    return [];
  }
  const supabase = await createClient();

  try {
    const { data, error } = await supabase
      .from("trusted_devices")
      .select("id, label, created_at, expires_at, token_hash")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });
    if (error || !data) return [];

    const token = (await cookies()).get(DEVICE_COOKIE)?.value;
    const currentHash = token ? await sha256hex(token) : "";
    return data.map((d: any) => ({
      id: d.id,
      label: d.label,
      created_at: d.created_at,
      expires_at: d.expires_at,
      current: !!currentHash && d.token_hash === currentHash,
    }));
  } catch {
    return [];
  }
}

// Removes one trusted device. After this, that browser must verify by email
// again on its next navigation.
export async function revokeDevice(id: string): Promise<SettingsState> {
  const me = await selfOrError("revokeDevice");
  if ("error" in me) return { error: me.error };
  const user = { id: me.userId };
  if (typeof id !== "string" || !id) return { error: "Nuk u hoq dot pajisja." };
  const supabase = await createClient();

  const { error } = await supabase.from("trusted_devices").delete().eq("id", id).eq("user_id", user.id);
  if (error) return { error: "Nuk u hoq dot pajisja." };
  await logAudit({ action: "device_removed", entity: "device", entityId: id, userId: user.id });
  revalidatePath("/settings");
  return { ok: true };
}

// ---------- Two-factor authentication (TOTP) ----------

export type MfaStatus = { enabled: boolean };

export async function getMfaStatus(): Promise<MfaStatus> {
  try {
    await authorize("self", { action: "getMfaStatus" });
  } catch {
    return { enabled: false };
  }
  const supabase = await createClient();
  try {
    const { data } = await supabase.auth.mfa.listFactors();
    const verified = (data?.totp ?? []).some((f) => f.status === "verified");
    return { enabled: verified };
  } catch {
    return { enabled: false };
  }
}

// Start enrollment: returns a QR code + secret to add to the authenticator app.
export async function enrollTwoFactor(): Promise<{
  factorId?: string;
  qr?: string;
  secret?: string;
  error?: string;
}> {
  const me = await selfOrError("enrollTwoFactor");
  if ("error" in me) return { error: me.error };
  const supabase = await createClient();
  // Clear any half-finished (unverified) factors so we don't pile them up.
  try {
    const { data } = await supabase.auth.mfa.listFactors();
    for (const f of data?.totp ?? []) {
      if (f.status !== "verified") {
        try { await supabase.auth.mfa.unenroll({ factorId: f.id }); } catch {}
      }
    }
  } catch {}

  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp" });
  if (error || !data) return { error: "Nuk u aktivizua dot. Provo përsëri." };
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

// Finish enrollment by verifying the first code from the app.
export async function verifyEnroll(factorId: string, code: string): Promise<SettingsState> {
  const me = await selfOrError("verifyEnroll");
  if ("error" in me) return { error: me.error };
  if (typeof factorId !== "string" || typeof code !== "string") return { error: "Kodi është i pasaktë. Provo përsëri." };
  const token = code.replace(/\s/g, "");
  if (token.length < 6) return { error: "Shkruaj kodin 6-shifror nga aplikacioni." };
  const supabase = await createClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: token });
  if (error) return { error: "Kodi është i pasaktë. Provo përsëri." };
  await logAudit({ action: "mfa_enabled", userId: me.userId });
  revalidatePath("/settings");
  return { ok: true };
}

// Turn off 2FA: remove every TOTP factor.
export async function disableTwoFactor(): Promise<SettingsState> {
  const me = await selfOrError("disableTwoFactor");
  if ("error" in me) return { error: me.error };
  const supabase = await createClient();
  // SEC-04: report "turned off" only when the factor list was read and every
  // factor was really removed (was: a failed read or removal still said "done"
  // and logged mfa_disabled while 2-step login stayed on).
  let removedAll = false;
  try {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (!error && data) {
      removedAll = true;
      for (const f of data.totp ?? []) {
        try {
          const r = await supabase.auth.mfa.unenroll({ factorId: f.id });
          if (r?.error) removedAll = false;
        } catch {
          removedAll = false;
        }
      }
    }
  } catch {
    removedAll = false;
  }
  if (!removedAll) return { error: "Nuk u çaktivizua dot. Provo përsëri." };
  await logAudit({ action: "mfa_disabled", userId: me.userId });
  revalidatePath("/settings");
  return { ok: true };
}

// "Log out everywhere": drop every trusted device, revoke all sessions
// globally, clear local cookies, and bounce to the landing page.
// The account's own data (trusted devices) is touched only after
// authorize("self"); signing this browser out always happens, even if the check
// is refused — logging out must never be blocked.
export async function revokeAllDevices(): Promise<void> {
  const supabase = await createClient();
  let user: { id: string } | null = null;
  try {
    const me = await authorize("self", { action: "revokeAllDevices" });
    user = { id: me.userId };
  } catch {
    user = null;
  }

  if (user) {
    try {
      await supabase.from("trusted_devices").delete().eq("user_id", user.id);
    } catch {}
    await logAudit({ action: "logout_all", userId: user.id });
  }
  try {
    await supabase.auth.signOut({ scope: "global" });
  } catch {}
  try {
    const store = await cookies();
    for (const c of store.getAll()) {
      if (c.name.startsWith("sb-") || c.name === DEVICE_COOKIE) store.delete(c.name);
    }
  } catch {}
  redirect("/");
}

// Business identity (name, IBAN/bank, legal numbers, currency, timezone, VAT,
// deposit policy): owner only, never grantable (PDR-0008 D3c, PRD AC5).
// SEC-02 phase C: authorize("owner") first; the update reports the affected rows
// so a write that changed nothing is never shown as "saved" (known issue #48).
const IDENTITY_FIELDS = [
  "name", "phone", "email", "address", "currency", "timezone", "business_no", "fiscal_number",
  "vat_number", "bank_name", "bank_iban", "vat_rate", "deposits_enabled",
] as const;

export async function updateBusiness(
  _prev: SettingsState,
  formData: FormData
): Promise<SettingsState> {
  let ctx: AuthzContext;
  try {
    ctx = await authorize("owner", { action: "updateBusiness" });
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const business = ctx.business;
  const supabase = await createClient();

  const name = String(formData.get("name") || "").trim();
  if (!name) return { error: (await getT())("Business name is required.") };

  const patch = {
    name,
    phone: String(formData.get("phone") || "").trim() || null,
    email: String(formData.get("email") || "").trim() || null,
    address: String(formData.get("address") || "").trim() || null,
    currency: String(formData.get("currency") || "EUR").trim() || "EUR",
    timezone: String(formData.get("timezone") || "Europe/Tirane").trim(),
    business_no: String(formData.get("business_no") || "").trim() || null,
    fiscal_number: String(formData.get("fiscal_number") || "").trim() || null,
    vat_number: String(formData.get("vat_number") || "").trim() || null,
    bank_name: String(formData.get("bank_name") || "").trim() || null,
    bank_iban: String(formData.get("bank_iban") || "").trim() || null,
    vat_rate: Math.max(0, Math.min(100, parseInt(String(formData.get("vat_rate") || "0"), 10) || 0)),
    deposits_enabled: formData.get("deposits_enabled") === "on",
  };

  const { data, error } = await supabase
    .from("businesses")
    .update(patch)
    .eq("id", ctx.businessId)
    .select("id");

  if (error || !Array.isArray(data) || data.length === 0) {
    return { error: (await getT())(FAILED) };
  }

  // Which identity fields changed (names only — values like the IBAN stay out of the log).
  const before = business as unknown as Record<string, unknown>;
  const changed = IDENTITY_FIELDS.filter((k) => (before[k] ?? null) !== (patch[k] ?? null));
  await logAudit({ action: "settings_updated", entity: "business", entityId: ctx.businessId, ctx, metadata: { changed } });
  revalidatePath("/settings");
  revalidatePath("/dashboard");
  return { ok: true };
}
