"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorize, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import { logAudit } from "@/lib/audit";
import { getT } from "@/lib/i18n/server";
import { HOLD_CAP_MAX, HOLD_CAP_MIN, HOLD_HOURS_OPTIONS, REQUEST_ACTION_MESSAGES, type RequestActionCode } from "@/lib/booking-requests";

export type HoldSettingsState = { ok?: boolean; code?: RequestActionCode; error?: string };

// BKG-01b (PDR-0007 D10 + founder addendum F1): how long a web request holds
// the car (2 / 6 / 12 / 24 hours) and how many holds the business allows at the
// same time (1-10). Owner or manager ("manager" capability, never grantable).
//
// Master key, deliberately: the only UPDATE policy on `businesses` is the legacy
// owner-only "own businesses" (known issue #61), so a manager's RLS update would
// change 0 rows, and RLS changes need SEC-01b. The guard is authorize("manager")
// first; the business id comes from that server context (never from the form);
// only these two whitelisted columns are written, validated here and by the
// table's CHECK constraints; the update must report exactly one row.
export async function updateRequestHoldSettings(_prev: HoldSettingsState, formData: FormData): Promise<HoldSettingsState> {
  let ctx: AuthzContext;
  try {
    ctx = await authorize("manager", { action: "updateRequestHoldSettings" });
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { ok: false, code: "forbidden", error };
    throw e;
  }
  const t = await getT();
  const hoursRaw = String(formData.get("request_hold_hours") ?? "").trim();
  const capRaw = String(formData.get("request_hold_cap") ?? "").trim();
  const hours = /^\d{1,2}$/.test(hoursRaw) ? Number(hoursRaw) : NaN;
  const cap = /^\d{1,2}$/.test(capRaw) ? Number(capRaw) : NaN;
  if (!(HOLD_HOURS_OPTIONS as readonly number[]).includes(hours) || !Number.isInteger(cap) || cap < HOLD_CAP_MIN || cap > HOLD_CAP_MAX) {
    return { ok: false, code: "invalid_input", error: t(REQUEST_ACTION_MESSAGES.invalid_input) };
  }
  const before = ctx.business as unknown as { request_hold_hours?: number; request_hold_cap?: number };
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("businesses")
      .update({ request_hold_hours: hours, request_hold_cap: cap })
      .eq("id", ctx.businessId)
      .select("id");
    if (error || !Array.isArray(data) || data.length !== 1) {
      if (error) console.error("[settings] hold settings failed:", error.code ?? "unknown");
      return { ok: false, code: "failed", error: t(REQUEST_ACTION_MESSAGES.failed) };
    }
  } catch (e) {
    console.error("[settings] hold settings failed:", e instanceof Error ? e.name : typeof e);
    return { ok: false, code: "failed", error: t(REQUEST_ACTION_MESSAGES.failed) };
  }
  await logAudit({
    action: "settings_updated",
    entity: "business",
    entityId: ctx.businessId,
    ctx,
    metadata: {
      changed: ["request_hold_hours", "request_hold_cap"].filter((k) =>
        k === "request_hold_hours" ? (before.request_hold_hours ?? 6) !== hours : (before.request_hold_cap ?? 3) !== cap,
      ),
      request_hold_hours: hours,
      request_hold_cap: cap,
    },
  });
  revalidatePath("/settings");
  revalidatePath("/requests");
  return { ok: true, code: "saved" };
}
