"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";
import { authorize, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import { getT } from "@/lib/i18n/server";

const FAILED = "That didn't work and nothing was changed. Please try again.";

export type SettingsState = { error?: string; ok?: boolean };

// SEC-07 (known issue #36): the personal login-security actions (trusted
// devices, 2-step login) moved to src/app/(app)/profile/security-actions.ts —
// they belong to the user, not the business, and must work without the
// Settings section.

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
