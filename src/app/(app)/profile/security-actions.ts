"use server";

// SEC-07 (known issue #36): the signed-in user's OWN login security — 2-step
// login (TOTP) and trusted devices. Moved here from settings/actions.ts so it
// lives on /profile, which every member can open (no "settings" section).
//
// Every action is authorize("self") (re-reads the current user; no business
// and no section needed) and every query is pinned to that user id — nobody
// can see or change another person's factors or devices. Supabase's own
// mfa.* calls only ever act on the session's user.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { DEVICE_COOKIE, sha256hex } from "@/lib/device";
import { logAudit } from "@/lib/audit";
import { authorize } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import { getT } from "@/lib/i18n/server";

export type SecurityState = { error?: string; ok?: boolean };

async function tr(key: string): Promise<string> {
  return (await getT())(key);
}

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
export async function revokeDevice(id: string): Promise<SecurityState> {
  const me = await selfOrError("revokeDevice");
  if ("error" in me) return { error: me.error };
  const user = { id: me.userId };
  if (typeof id !== "string" || !id) return { error: await tr("Couldn't remove the device.") };
  const supabase = await createClient();

  const { data, error } = await supabase.from("trusted_devices").delete().eq("id", id).eq("user_id", user.id).select("id");
  if (error) return { error: await tr("Couldn't remove the device.") };
  // QA-D-1: already gone or not yours -> ok (e.g. removed in another tab), but no activity row.
  if (Array.isArray(data) && data.length > 0) await logAudit({ action: "device_removed", entity: "device", entityId: id, userId: user.id });
  revalidatePath("/profile");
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
  if (error || !data) return { error: await tr("Couldn't turn it on. Please try again.") };
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

// Finish enrollment by verifying the first code from the app.
export async function verifyEnroll(factorId: string, code: string): Promise<SecurityState> {
  const me = await selfOrError("verifyEnroll");
  if ("error" in me) return { error: me.error };
  if (typeof factorId !== "string" || typeof code !== "string") return { error: await tr("The code is wrong. Please try again.") };
  const token = code.replace(/\s/g, "");
  if (token.length < 6) return { error: await tr("Enter the 6-digit code from the app.") };
  const supabase = await createClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: token });
  if (error) return { error: await tr("The code is wrong. Please try again.") };
  await logAudit({ action: "mfa_enabled", userId: me.userId });
  revalidatePath("/profile");
  return { ok: true };
}

// Turn off 2FA: remove every TOTP factor.
export async function disableTwoFactor(): Promise<SecurityState> {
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
  if (!removedAll) return { error: await tr("Couldn't turn it off. Please try again.") };
  await logAudit({ action: "mfa_disabled", userId: me.userId });
  revalidatePath("/profile");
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
