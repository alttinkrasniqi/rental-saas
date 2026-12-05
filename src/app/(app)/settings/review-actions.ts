"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { requireBusiness } from "@/lib/business";

// Known issue #48 (SEC-02 C): `businesses` can only be updated by the owner
// (RLS), so for anyone else this write changes 0 rows — check the affected rows
// and say so instead of pretending it saved. Capability checks: phase D/E.
export async function saveGoogleReview(formData: FormData) {
  const business = await requireBusiness();
  const supabase = await createClient();
  let url = String(formData.get("google_review_url") || "").trim();
  if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
  const { data, error } = await supabase.from("businesses").update({ google_review_url: url || null }).eq("id", business.id).select("id");
  if (error || !Array.isArray(data) || data.length === 0) redirect("/settings?toast=" + (error ? "failed" : "owner_only"));
  revalidatePath("/settings");
}
