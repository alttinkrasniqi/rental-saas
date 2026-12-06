"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { authorizeOrRedirect } from "@/lib/action-errors";

const clampInt = (v: FormDataEntryValue | null, min: number, max: number, def: number) => {
  const n = parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
};

// Known issue #48 (SEC-02 C): `businesses` can only be updated by the owner
// (RLS), so for anyone else this write changes 0 rows — check the affected rows
// and say so instead of pretending it saved. SEC-02 E: needs `marketing`.
export async function saveLoyaltySettings(formData: FormData) {
  const ctx = await authorizeOrRedirect("marketing", "/marketing", { action: "saveLoyaltySettings" });
  const supabase = await createClient();
  const loyalty_min_rentals = clampInt(formData.get("min_rentals"), 1, 50, 3);
  const winback_days = clampInt(formData.get("winback_days"), 7, 365, 60);
  const loyalty_discount_pct = clampInt(formData.get("discount_pct"), 0, 90, 10);
  const { data, error } = await supabase
    .from("businesses")
    .update({ loyalty_min_rentals, winback_days, loyalty_discount_pct })
    .eq("id", ctx.businessId)
    .select("id");
  if (error || !Array.isArray(data) || data.length === 0) redirect("/marketing?toast=" + (error ? "failed" : "owner_only"));
  revalidatePath("/marketing");
}
