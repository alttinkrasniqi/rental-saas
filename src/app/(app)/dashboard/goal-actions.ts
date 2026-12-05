"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireBusiness } from "@/lib/business";
import { numberToCents } from "@/lib/format";
import { getT } from "@/lib/i18n/server";

export type GoalResult = { ok?: boolean; error?: string };

// Set (or clear) the recurring monthly revenue target. 0 clears it.
// Known issue #48 (SEC-02 C): `businesses` can only be updated by the owner
// (RLS), so for anyone else this write changes 0 rows — check the affected rows
// and say so instead of pretending it saved. Capability checks: phase D/E.
export async function setRevenueGoal(_prev: GoalResult, formData: FormData): Promise<GoalResult> {
  const business = await requireBusiness();
  const supabase = await createClient();
  const raw = String(formData.get("target") || "").trim().replace(",", ".");
  const n = raw ? Number(raw) : 0;
  const cents = Number.isNaN(n) || n < 0 ? 0 : numberToCents(n);

  const { data, error } = await supabase
    .from("businesses")
    .update({ monthly_revenue_target_cents: cents })
    .eq("id", business.id)
    .select("id");
  if (error) return { error: (await getT())("That didn't work and nothing was changed. Please try again.") };
  if (!Array.isArray(data) || data.length === 0) return { error: (await getT())("Only the owner can do this.") };

  revalidatePath("/dashboard");
  return { ok: true };
}
