"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { authorizeOrRedirect } from "@/lib/action-errors";

const COLS: Record<string, string> = {
  pricing: "mk_pricing_on",
  discounts: "mk_discounts_on",
  loyalty: "mk_loyalty_on",
};

// Known issue #48 (SEC-02 C): `businesses` can only be updated by the owner
// (RLS), so for anyone else this write changes 0 rows — check the affected rows
// and say so instead of pretending it saved. SEC-02 E: needs `marketing`.
export async function setMarketingFeature(formData: FormData) {
  const ctx = await authorizeOrRedirect("marketing", "/marketing", { action: "setMarketingFeature" });
  const col = COLS[String(formData.get("feature") ?? "")];
  if (!col) return;
  const on = String(formData.get("on") ?? "") === "1";
  const supabase = await createClient();
  const { data, error } = await supabase.from("businesses").update({ [col]: on }).eq("id", ctx.businessId).select("id");
  if (error || !Array.isArray(data) || data.length === 0) redirect("/marketing?toast=" + (error ? "failed" : "owner_only"));
  revalidatePath("/marketing");
}
