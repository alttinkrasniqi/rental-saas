"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorize, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage, authorizeOrRedirect, ownsOrRedirect } from "@/lib/action-errors";
import { getT } from "@/lib/i18n/server";
import { numberToCents } from "@/lib/format";

export type PriceRuleState = { error?: string };
const FAILED = "That didn't work and nothing was changed. Please try again.";

// SEC-02 E (plan §4.5 row 15, PDR-0008): price rules are managed from the
// `marketing` section; car / rule ids must belong to the caller's business.

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

export async function createPriceRule(
  _prev: PriceRuleState,
  formData: FormData
): Promise<PriceRuleState> {
  const vehicleRaw = String(formData.get("vehicle_id") || "").trim();
  const vehicle_id = vehicleRaw && vehicleRaw !== "__all__" ? vehicleRaw : null;
  let ctx: AuthzContext;
  try {
    ctx = await authorize("marketing", { action: "createPriceRule" });
    if (vehicle_id) await ctx.assertOwns("vehicles", vehicle_id);
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const supabase = await createClient();

  const label = String(formData.get("label") || "").trim() || null;
  const start_date = String(formData.get("start_date") || "").trim();
  const endRaw = String(formData.get("end_date") || "").trim();
  const end_date = isDate(endRaw) ? endRaw : null;
  const adjust_type = String(formData.get("adjust_type") || "percent");

  if (!isDate(start_date)) return { error: "Choose a start date." };
  if (adjust_type !== "percent" && adjust_type !== "fixed_daily") return { error: "Invalid rule type." };
  if (end_date && end_date < start_date) return { error: "The end date must be on or after the start date." };

  let adjust_value: number;
  if (adjust_type === "percent") {
    const p = Number(String(formData.get("percent") || "").replace(",", "."));
    if (!Number.isFinite(p) || p === 0) return { error: "Enter a percentage, e.g. 15 or -20." };
    adjust_value = Math.round(p);
  } else {
    const price = Number(String(formData.get("fixed_price") || "").replace(",", "."));
    if (!Number.isFinite(price) || price <= 0) return { error: "Enter a fixed daily price." };
    adjust_value = numberToCents(price);
  }

  const { error } = await supabase.from("price_rules").insert({
    business_id: ctx.businessId,
    vehicle_id,
    label,
    start_date,
    end_date,
    adjust_type,
    adjust_value,
  });
  if (error) {
    console.error("[pricing] create failed:", error.code);
    return { error: (await getT())(FAILED) };
  }

  revalidatePath("/pricing");
  revalidatePath("/rentals/new");
  return {};
}

export async function deletePriceRule(formData: FormData) {
  const id = String(formData.get("id") || "");
  const ctx = await authorizeOrRedirect("marketing", "/pricing", { action: "deletePriceRule" });
  await ownsOrRedirect(ctx, "price_rules", id, "/pricing");
  const supabase = await createClient();
  await supabase.from("price_rules").delete().eq("id", id).eq("business_id", ctx.businessId);
  revalidatePath("/pricing");
  revalidatePath("/rentals/new");
}
