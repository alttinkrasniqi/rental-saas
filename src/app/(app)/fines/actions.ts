"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { authorizeOrRedirect, ownsOrRedirect, withToast } from "@/lib/action-errors";
import { logAudit } from "@/lib/audit";
import { cleanText, parseIsoDate, parseOptionalAmountCents } from "@/lib/money-rules";

const BACK = "/fines";

const STATUSES = ["new", "billed", "paid", "waived"] as const;

// Find the rental (and its client) that had this car out on the violation date.
// Returns the best match — the covering rental with the latest pickup — or null.
async function matchRental(businessId: string, vehicleId: string, fineDate: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("rentals")
    .select("id, client_id, pickup_at, return_at, returned_at, open_ended, status")
    .eq("vehicle_id", vehicleId)
    .eq("business_id", businessId)
    .neq("status", "CANCELLED");
  const rows = (data ?? []) as any[];
  let best: any = null;
  for (const r of rows) {
    const start = String(r.pickup_at ?? "").slice(0, 10);
    if (!start || fineDate < start) continue;
    // End of the window: the real return (returned_at), else the planned return;
    // an open-ended rental not yet returned covers everything from pickup on.
    let end: string | null;
    if (r.returned_at) end = String(r.returned_at).slice(0, 10);
    else if (r.open_ended) end = null; // still out → no upper bound
    else end = String(r.return_at ?? "").slice(0, 10) || null;
    if (end && fineDate > end) continue;
    if (!best || start > String(best.pickup_at ?? "").slice(0, 10)) best = r;
  }
  return best;
}

// SEC-02 D (PDR-0008): fines need `finance.write` (owner/manager by default).
// The amount may be 0 (not known yet) but never negative or malformed.
export async function addFine(formData: FormData) {
  const ctx = await authorizeOrRedirect("finance.write", BACK, { action: "addFine" });

  const vehicleId = String(formData.get("vehicle_id") || "") || null;
  if (vehicleId) await ownsOrRedirect(ctx, "vehicles", vehicleId, BACK);
  const fineDate = parseIsoDate(formData.get("fine_date"));
  if (!fineDate) redirect(withToast(BACK, "invalid_date"));
  const amount = parseOptionalAmountCents(formData.get("amount"));
  if (!amount.ok) redirect(withToast(BACK, "invalid_amount"));
  const reference = cleanText(formData.get("reference"), 200);
  const location = cleanText(formData.get("location"), 200);
  const notes = cleanText(formData.get("notes"), 1000);

  let rentalId: string | null = null;
  let clientId: string | null = null;
  if (vehicleId) {
    const match = await matchRental(ctx.businessId, vehicleId, fineDate);
    if (match) { rentalId = match.id; clientId = match.client_id ?? null; }
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("traffic_fines")
    .insert({
      business_id: ctx.businessId,
      vehicle_id: vehicleId,
      rental_id: rentalId,
      client_id: clientId,
      fine_date: fineDate,
      amount_cents: amount.cents,
      reference,
      location,
      notes,
      status: "new",
    })
    .select("id");
  if (error || !Array.isArray(data) || data.length !== 1) {
    console.error("[fines] add failed:", error?.code ?? "no row");
    redirect(withToast(BACK, "failed"));
  }
  await logAudit({
    action: "fine_added",
    entity: "fine",
    entityId: (data[0] as any)?.id,
    ctx,
    metadata: { amount_cents: amount.cents, linked_rental: !!rentalId },
  });

  revalidatePath("/fines");
  revalidatePath("/dashboard");
  redirect("/fines?toast=created");
}

export async function setFineStatus(formData: FormData) {
  const ctx = await authorizeOrRedirect("finance.write", BACK, { action: "setFineStatus" });
  const id = String(formData.get("id") || "");
  const status = String(formData.get("status") || "");
  if (!STATUSES.includes(status as any)) redirect(withToast(BACK, "failed"));
  await ownsOrRedirect(ctx, "traffic_fines", id, BACK);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("traffic_fines")
    .update({ status })
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .select("id");
  if (error || !Array.isArray(data) || data.length !== 1) redirect(withToast(BACK, "failed"));
  await logAudit({ action: "fine_status_changed", entity: "fine", entityId: id, ctx, metadata: { status } });
  revalidatePath("/fines");
}

// Hard delete — kept as-is for now but OWNER ONLY (SEC-02 D). ADR-0006 / DAT-01
// 2b replaces it with "Void" (finance.write, reason required).
export async function deleteFine(formData: FormData) {
  const ctx = await authorizeOrRedirect("owner", BACK, { action: "deleteFine" });
  const id = String(formData.get("id") || "");
  await ownsOrRedirect(ctx, "traffic_fines", id, BACK);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("traffic_fines")
    .delete()
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .select("id, amount_cents, fine_date, status");
  if (error || !Array.isArray(data) || data.length !== 1) redirect(withToast(BACK, "failed"));
  const gone = data[0] as any;
  await logAudit({
    action: "fine_deleted",
    entity: "fine",
    entityId: id,
    ctx,
    metadata: { amount_cents: gone?.amount_cents ?? null, fine_date: gone?.fine_date ?? null, status: gone?.status ?? null },
  });
  revalidatePath("/fines");
}
