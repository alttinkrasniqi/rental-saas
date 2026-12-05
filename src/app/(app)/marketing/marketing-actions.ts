"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireBusiness } from "@/lib/business";

const COLS: Record<string, string> = {
  pricing: "mk_pricing_on",
  discounts: "mk_discounts_on",
  loyalty: "mk_loyalty_on",
};

export async function setMarketingFeature(formData: FormData) {
  const business = await requireBusiness();
  const col = COLS[String(formData.get("feature") ?? "")];
  if (!col) return;
  const on = String(formData.get("on") ?? "") === "1";
  const supabase = await createClient();
  await supabase.from("businesses").update({ [col]: on }).eq("id", business.id);
  revalidatePath("/marketing");
}
