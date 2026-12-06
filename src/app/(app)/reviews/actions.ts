"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorizeOrRedirect, ownsOrRedirect } from "@/lib/action-errors";

// SEC-02 E (plan §4.5 row 23, PDR-0008): reviews are managed from `marketing`;
// the review id must belong to the caller's business.
export async function deleteReview(formData: FormData) {
  const id = String(formData.get("id") || "");
  const ctx = await authorizeOrRedirect("marketing", "/reviews", { action: "deleteReview" });
  await ownsOrRedirect(ctx, "reviews", id, "/reviews");
  const supabase = await createClient();
  await supabase.from("reviews").delete().eq("id", id).eq("business_id", ctx.businessId);
  revalidatePath("/reviews");
  revalidatePath("/settings");
}
