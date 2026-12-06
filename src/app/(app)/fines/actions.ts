"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { authorizeOrRedirect, ownsOrRedirect, withToast } from "@/lib/action-errors";
import { logAudit } from "@/lib/audit";
import { cleanText, parseIsoDate, parseOptionalAmountCents } from "@/lib/money-rules";
import { parseReason } from "@/lib/void";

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
    .is("voided_at", null) // #84: a voided fine keeps its status
    .select("id");
  if (error || !Array.isArray(data) || data.length !== 1) redirect(withToast(BACK, "failed"));
  await logAudit({ action: "fine_status_changed", entity: "fine", entityId: id, ctx, metadata: { status } });
  revalidatePath("/fines");
}

// DAT-01 2b (ADR-0006): a fine is never deleted — it is voided (e.g. recorded by
// mistake). The row stays (with who/when/why) and drops out of every total; the
// export keeps it. "Waived" stays a normal status for a fine the authority let go.
// finance.write (owner/manager by default), own business, reason required
// (trimmed, ≤ 500). Already voided → nothing changes.
export async function voidFine(formData: FormData) {
  const ctx = await authorizeOrRedirect("finance.write", BACK, { action: "voidFine" });
  const id = String(formData.get("id") || "");
  await ownsOrRedirect(ctx, "traffic_fines", id, BACK);
  const reason = parseReason(formData.get("reason"));
  if (!reason.ok) redirect(withToast(BACK, "void_reason"));
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("traffic_fines")
    .update({ voided_at: new Date().toISOString(), voided_by: ctx.userId, void_reason: reason.reason })
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .is("voided_at", null)
    .select("id");
  if (error) {
    console.error("[fines] void failed:", error.code ?? "unknown");
    redirect(withToast(BACK, "failed"));
  }
  if (!Array.isArray(data) || data.length !== 1) redirect(withToast(BACK, "already_voided"));
  await logAudit({ action: "fine_voided", entity: "fine", entityId: id, ctx, metadata: { reason: reason.reason } });
  revalidatePath("/fines");
  revalidatePath("/dashboard");
  redirect(withToast(BACK, "voided"));
}
