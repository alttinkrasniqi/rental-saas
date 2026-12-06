"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient as createSupabase } from "@/lib/supabase/server";
import { authorize, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import { getT } from "@/lib/i18n/server";

export type ClientFormState = { error?: string };

function parseClient(formData: FormData) {
  return {
    full_name: String(formData.get("full_name") || "").trim(),
    phone: String(formData.get("phone") || "").trim() || null,
    email: String(formData.get("email") || "").trim() || null,
    address: String(formData.get("address") || "").trim() || null,
    country: String(formData.get("country") || "").trim() || null,
    id_number: String(formData.get("id_number") || "").trim() || null,
    license_number: String(formData.get("license_number") || "").trim() || null,
    notes: String(formData.get("notes") || "").trim() || null,
  };
}

const FAILED = "That didn't work and nothing was changed. Please try again.";

// SEC-02 E (plan §4.5 row 6, PDR-0008): adding a client is allowed from the
// Rentals or Clients section (agents add clients while booking); editing needs
// `clients`, and the client id must belong to the caller's business.
export async function createClientRecord(
  _prev: ClientFormState,
  formData: FormData
): Promise<ClientFormState> {
  let ctx: AuthzContext;
  try {
    ctx = await authorize(["rentals", "clients"], { action: "createClientRecord" });
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const data = parseClient(formData);
  if (!data.full_name) return { error: "Client name is required." };

  const supabase = await createSupabase();
  const { error } = await supabase.from("clients").insert({ business_id: ctx.businessId, ...data });
  if (error) {
    console.error("[clients] create failed:", error.code);
    return { error: (await getT())(FAILED) };
  }

  revalidatePath("/clients");
  redirect("/clients?toast=created");
}

export async function updateClientRecord(
  _prev: ClientFormState,
  formData: FormData
): Promise<ClientFormState> {
  const id = String(formData.get("id") || "");
  let ctx: AuthzContext;
  try {
    ctx = await authorize("clients", { action: "updateClientRecord" });
    await ctx.assertOwns("clients", id);
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }

  const data = parseClient(formData);
  if (!data.full_name) return { error: "Client name is required." };

  const supabase = await createSupabase();
  const { data: updated, error } = await supabase
    .from("clients")
    .update({ ...data, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .select("id");
  if (error || !Array.isArray(updated) || updated.length !== 1) {
    if (error) console.error("[clients] update failed:", error.code);
    return { error: (await getT())(FAILED) };
  }

  revalidatePath("/clients");
  revalidatePath(`/clients/${id}`);
  redirect(`/clients/${id}?toast=saved`);
}
