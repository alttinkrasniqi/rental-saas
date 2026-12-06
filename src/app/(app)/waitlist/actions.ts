"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorizeOrRedirect, ownsOrRedirect } from "@/lib/action-errors";

const STATUSES = ["new", "contacted", "converted", "closed"];

// SEC-02 E (plan §4.5 row 29, PDR-0008): waitlist leads are client data — the
// `clients` section; lead ids must belong to the caller's business.

export async function setLeadStatus(formData: FormData) {
  const id = String(formData.get("id") || "");
  const ctx = await authorizeOrRedirect("clients", "/waitlist", { action: "setLeadStatus" });
  await ownsOrRedirect(ctx, "leads", id, "/waitlist");
  const business = ctx.business;
  const supabase = await createClient();
  const status = String(formData.get("status") || "");
  if (id && STATUSES.includes(status)) {
    await supabase.from("leads").update({ status }).eq("id", id).eq("business_id", business.id);
  }
  revalidatePath("/waitlist");
  revalidatePath("/dashboard");
}

export async function addManualLead(formData: FormData) {
  const ctx = await authorizeOrRedirect("clients", "/waitlist", { action: "addManualLead" });
  const business = ctx.business;
  const supabase = await createClient();
  const name = String(formData.get("name") || "").trim().slice(0, 200);
  const phone = String(formData.get("phone") || "").trim().slice(0, 50) || null;
  const note = String(formData.get("note") || "").trim().slice(0, 1000) || null;
  if (name) {
    await supabase.from("leads").insert({ business_id: business.id, name, phone, note, status: "new", source: "manual" });
  }
  revalidatePath("/waitlist");
  revalidatePath("/dashboard");
}

export async function deleteLead(formData: FormData) {
  const id = String(formData.get("id") || "");
  const ctx = await authorizeOrRedirect("clients", "/waitlist", { action: "deleteLead" });
  await ownsOrRedirect(ctx, "leads", id, "/waitlist");
  const business = ctx.business;
  const supabase = await createClient();
  await supabase.from("leads").delete().eq("id", id).eq("business_id", business.id);
  revalidatePath("/waitlist");
  revalidatePath("/dashboard");
}
