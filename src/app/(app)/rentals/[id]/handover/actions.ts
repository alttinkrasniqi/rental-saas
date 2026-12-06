"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { authorize, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage, authorizeOrRedirect, ownsOrRedirect, withToast } from "@/lib/action-errors";
import { getT } from "@/lib/i18n/server";

export type DocsResult = { ok?: boolean; error?: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FAILED = "That didn't work and nothing was changed. Please try again.";

// SEC-02 E (plan §4.5 row 18): every handover action needs the `rentals`
// section, and every id from the browser must belong to the caller's business.

// Finish the guided handover: mark the car as handed to the client. If the
// booking was still a future reservation, it becomes active now, and the car
// shows as rented. Redirects back to the rental with a success toast.
export async function completeHandover(formData: FormData) {
  const rentalId = String(formData.get("rental_id") || "");
  const back = UUID_RE.test(rentalId) ? `/rentals/${rentalId}` : "/rentals";
  const ctx = await authorizeOrRedirect("rentals", back, { action: "completeHandover" });
  await ownsOrRedirect(ctx, "rentals", rentalId, back);
  const supabase = await createClient();

  const { data: rental, error: readErr } = await supabase
    .from("rentals")
    .select("vehicle_id, status")
    .eq("id", rentalId)
    .eq("business_id", ctx.businessId)
    .maybeSingle();
  if (readErr || !rental) redirect(withToast(back, "failed"));

  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = { handed_over_at: nowIso, updated_at: nowIso };
  if (rental.status === "RESERVED") patch.status = "ACTIVE";
  const upd = await supabase.from("rentals").update(patch).eq("id", rentalId).eq("business_id", ctx.businessId).select("id");
  if (upd.error || !Array.isArray(upd.data) || upd.data.length !== 1) redirect(withToast(back, "failed"));

  if (rental.vehicle_id) {
    await supabase
      .from("vehicles")
      .update({ status: "RENTED", updated_at: nowIso })
      .eq("id", rental.vehicle_id)
      .eq("business_id", ctx.businessId);
  }

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/rentals");
  revalidatePath("/dashboard");
  revalidatePath("/calendar");
  redirect(`/rentals/${rentalId}?toast=handover`);
}

// Save the renter's identity documents captured during the guided handover.
// Does not redirect — the wizard stays on the page.
export async function updateClientDocs(_prev: DocsResult, formData: FormData): Promise<DocsResult> {
  const clientId = String(formData.get("client_id") || "");
  let ctx: AuthzContext;
  try {
    ctx = await authorize("rentals", { action: "updateClientDocs" });
    await ctx.assertOwns("clients", clientId);
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const supabase = await createClient();

  const idNumber = String(formData.get("id_number") || "").trim().slice(0, 100) || null;
  const licenseNumber = String(formData.get("license_number") || "").trim().slice(0, 100) || null;

  const { data, error } = await supabase
    .from("clients")
    .update({ id_number: idNumber, license_number: licenseNumber, updated_at: new Date().toISOString() })
    .eq("id", clientId)
    .eq("business_id", ctx.businessId)
    .select("id");
  if (error || !Array.isArray(data) || data.length !== 1) {
    if (error) console.error("[handover] client docs failed:", error.code);
    return { error: (await getT())(FAILED) };
  }

  revalidatePath(`/rentals`);
  return { ok: true };
}

export type SignResult = { ok?: boolean; error?: string };

// Store the renter's drawn signature (PNG data URL) on the rental.
export async function saveSignature(rentalId: string, dataUrl: string, signerName: string): Promise<SignResult> {
  let ctx: AuthzContext;
  try {
    ctx = await authorize("rentals", { action: "saveSignature" });
    await ctx.assertOwns("rentals", rentalId);
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const t = await getT();
  if (typeof dataUrl !== "string" || !/^data:image\/png;base64,/.test(dataUrl) || dataUrl.length > 500000) {
    return { error: t("Invalid signature.") };
  }
  const supabase = await createClient();
  const nowIso = new Date().toISOString();
  const name = typeof signerName === "string" ? signerName.trim().slice(0, 200) : "";
  const { data, error } = await supabase
    .from("rentals")
    .update({ signature: dataUrl, signed_at: nowIso, signer_name: name || null, updated_at: nowIso })
    .eq("id", rentalId)
    .eq("business_id", ctx.businessId)
    .select("id");
  if (error || !Array.isArray(data) || data.length !== 1) {
    if (error) console.error("[handover] signature failed:", error.code);
    return { error: t(FAILED) };
  }
  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath(`/contract/${rentalId}`);
  return { ok: true };
}
