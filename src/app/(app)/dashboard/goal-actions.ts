"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorize } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import { parseOptionalAmountCents } from "@/lib/money-rules";
import { getT } from "@/lib/i18n/server";

export type GoalResult = { ok?: boolean; error?: string };

// Set (or clear) the recurring monthly revenue target. Empty or 0 clears it.
// SEC-02 D: `finance.write`. Known issue #48: `businesses` can only be updated by
// the owner (RLS), so for anyone else this write changes 0 rows — check the
// affected rows and say so instead of pretending it saved (SEC-01 adds a path).
export async function setRevenueGoal(_prev: GoalResult, formData: FormData): Promise<GoalResult> {
  let businessId: string;
  try {
    const ctx = await authorize("finance.write", { action: "setRevenueGoal" });
    businessId = ctx.businessId;
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const t = await getT();
  const amount = parseOptionalAmountCents(formData.get("target"));
  if (!amount.ok) return { error: t("Enter a valid amount.") };
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("businesses")
    .update({ monthly_revenue_target_cents: amount.cents })
    .eq("id", businessId)
    .select("id");
  if (error) return { error: t("That didn't work and nothing was changed. Please try again.") };
  if (!Array.isArray(data) || data.length === 0) return { error: t("Only the owner can do this.") };

  revalidatePath("/dashboard");
  return { ok: true };
}
