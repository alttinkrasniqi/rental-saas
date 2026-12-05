"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireBusiness } from "@/lib/business";
import { numberToCents, rentalDays, formatMoney } from "@/lib/format";
import { evalPromo } from "@/lib/promo";
import { isOverlapViolation } from "@/lib/db-errors";
import { getT } from "@/lib/i18n/server";
import { notifyBookingConfirmed } from "@/lib/notify";
import { sanitizeExtras, extrasSum, type ExtraItem } from "@/lib/extras";
import type { RentalStatus } from "@/lib/types";

export type RentalFormState = { error?: string };

// i18n keys (src/lib/i18n/dict.ts). Messages are translated here on the server
// because the forms render `state.error` as-is.
const OVERLAP_MSG = "This car is already booked for those dates{who}. Pick different dates or another car.";
const EXTEND_OVERLAP_MSG = "The car is booked again before that date. Choose an earlier return.";

function moneyToCents(v: FormDataEntryValue | null): number {
  const s = String(v ?? "").trim().replace(",", ".");
  if (!s) return 0;
  const n = Number(s);
  return Number.isNaN(n) ? 0 : numberToCents(n);
}

function intOrNull(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = parseInt(s, 10);
  return Number.isNaN(n) ? null : n;
}

function combine(dateStr: string, timeStr: string, fallbackTime: string): Date | null {
  if (!dateStr) return null;
  const t = timeStr || fallbackTime;
  const d = new Date(`${dateStr}T${t}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function findOverlaps(
  vehicleId: string,
  pickupISO: string,
  returnISO: string,
  excludeId?: string
) {
  const supabase = await createClient();
  let q = supabase
    .from("rentals")
    .select("id, pickup_at, return_at, client:clients(full_name)")
    .eq("vehicle_id", vehicleId)
    // Only OPEN rentals block a car. A returned (COMPLETED) or cancelled
    // rental must never cause an "already booked" error — same rule the
    // rest of the app uses (see src/lib/availability.ts).
    .in("status", ["ACTIVE", "RESERVED"])
    .lt("pickup_at", returnISO)
    .gt("return_at", pickupISO);
  if (excludeId) q = q.neq("id", excludeId);
  const { data } = await q;
  return (data ?? []) as any[];
}

// Maintenance blocks that overlap a requested booking window (inclusive dates).
async function maintenanceOverlaps(vehicleId: string, pickupISO: string, returnISO: string) {
  const supabase = await createClient();
  const startDate = pickupISO.slice(0, 10);
  const endDate = returnISO.slice(0, 10);
  const { data } = await supabase
    .from("maintenance_blocks")
    .select("id")
    .eq("vehicle_id", vehicleId)
    .lte("start_date", endDate)
    .gte("end_date", startDate);
  return (data ?? []) as any[];
}

export async function createRental(
  _prev: RentalFormState,
  formData: FormData
): Promise<RentalFormState> {
  const business = await requireBusiness();
  const supabase = await createClient();

  const clientId = String(formData.get("client_id") || "");
  const vehicleId = String(formData.get("vehicle_id") || "");
  if (!clientId) return { error: "Please choose a client." };
  if (!vehicleId) return { error: "Please choose a car." };

  // Support creating a brand-new client inline from the rental form.
  let resolvedClientId = clientId;
  if (clientId === "__new__") {
    const name = String(formData.get("new_client_name") || "").trim();
    const phone = String(formData.get("new_client_phone") || "").trim() || null;
    const email = String(formData.get("new_client_email") || "").trim() || null;
    if (!name) return { error: "Enter the new client's name." };
    const { data: newClient, error: clientErr } = await supabase
      .from("clients")
      .insert({ business_id: business.id, full_name: name, phone, email })
      .select("id")
      .single();
    if (clientErr || !newClient) return { error: "Could not create the new client." };
    resolvedClientId = newClient.id;
  }

  // Open-ended ("flexible") rental: no fixed return date.
  const openEnded = !!formData.get("open_ended");

  const pickup = combine(
    String(formData.get("pickup_date") || ""),
    String(formData.get("pickup_time") || ""),
    "09:00"
  );
  if (!pickup) return { error: "Please choose a pickup date." };

  let ret: Date | null;
  if (openEnded) {
    // Placeholder return equal to pickup; the real end is set when returned.
    ret = pickup;
  } else {
    ret = combine(
      String(formData.get("return_date") || ""),
      String(formData.get("return_time") || ""),
      "18:00"
    );
    if (!ret) return { error: "Please choose a return date (or turn on the flexible option)." };
    if (ret <= pickup) return { error: "The return date must be after the pickup date." };

    const overlaps = await findOverlaps(vehicleId, pickup.toISOString(), ret.toISOString());
    if (overlaps.length > 0) {
      const o = overlaps[0];
      const who = o.client?.full_name ? ` (${o.client.full_name})` : "";
      return { error: (await getT())(OVERLAP_MSG, { who }) };
    }
  }

  const maintBlocks = await maintenanceOverlaps(vehicleId, pickup.toISOString(), ret.toISOString());
  if (maintBlocks.length > 0) {
    return { error: "This car is blocked for maintenance on those days. Pick different dates or another car." };
  }

  const days = rentalDays(pickup, ret);
  const dailyRateCents = moneyToCents(formData.get("daily_rate"));
  const totalOverride = String(formData.get("total") || "").trim();
  // Open-ended rentals have no fixed total yet — it adds up day by day.
  const totalCents = openEnded
    ? 0
    : totalOverride
    ? moneyToCents(formData.get("total"))
    : days * dailyRateCents;

  // Discount code — validated here (authoritative); the form only previews it.
  let promoCode: string | null = null;
  let discountCents = 0;
  let promoRow: any = null;
  const promoRaw = String(formData.get("promo_code") || "").trim().toUpperCase();
  if (!openEnded && promoRaw && totalCents > 0) {
    const { data: promo } = await supabase.from("promo_codes").select("*").eq("code", promoRaw).maybeSingle();
    if (promo) {
      const today = new Date().toISOString().slice(0, 10);
      const ev = evalPromo(promo as any, totalCents, today);
      if (ev.ok && ev.discountCents > 0) {
        discountCents = ev.discountCents;
        promoCode = promoRaw;
        promoRow = promo;
      }
    }
  }
  const finalTotalCents = Math.max(0, totalCents - discountCents);

  // Extras / fees (2.H.6): snapshot the chosen extras and add their sum on top.
  // Stored on the rental (jsonb) so later catalog edits never change past rentals.
  let extras: ExtraItem[] = [];
  try {
    extras = sanitizeExtras(JSON.parse(String(formData.get("extras_json") || "[]")));
  } catch {
    extras = [];
  }
  const extrasCents = extrasSum(extras);
  // Open-ended: keep total at 0 now (it adds up on return); extras are re-added then.
  const grandTotalCents = openEnded ? 0 : finalTotalCents + extrasCents;

  const depositCents = moneyToCents(formData.get("deposit"));
  const paidCents = moneyToCents(formData.get("paid"));
  const method = String(formData.get("payment_method") || "").trim() || null;
  const notes = String(formData.get("notes") || "").trim() || null;

  const now = new Date();
  const status: RentalStatus = pickup <= now ? "ACTIVE" : "RESERVED";

  const { data: inserted, error } = await supabase
    .from("rentals")
    .insert({
      business_id: business.id,
      vehicle_id: vehicleId,
      client_id: resolvedClientId,
      status,
      open_ended: openEnded,
      pickup_at: pickup.toISOString(),
      return_at: ret.toISOString(),
      daily_rate_cents: dailyRateCents,
      total_cents: grandTotalCents,
      discount_cents: discountCents,
      promo_code: promoCode,
      extras,
      deposit_cents: depositCents,
      paid_cents: paidCents,
      payment_method: method,
      notes,
    })
    .select("id")
    .single();

  if (error || !inserted) {
    // The DB's no-overlap guard caught a double-booking that raced past the
    // check above — show the same friendly message, not a raw SQL error.
    if (isOverlapViolation(error)) {
      return { error: (await getT())(OVERLAP_MSG, { who: "" }) };
    }
    console.error("[rentals] create failed:", error?.code ?? "no row");
    return { error: (await getT())("Could not create the rental.") };
  }

  // Count the redemption (best-effort).
  if (promoCode && promoRow) {
    await supabase
      .from("promo_codes")
      .update({ used_count: (promoRow.used_count ?? 0) + 1 })
      .eq("id", promoRow.id)
      .eq("business_id", business.id);
  }

  if (paidCents > 0) {
    await supabase.from("payments").insert({
      business_id: business.id,
      rental_id: inserted.id,
      amount_cents: paidCents,
      method,
    });
  }

  await supabase
    .from("vehicles")
    .update({ status: status === "ACTIVE" ? "RENTED" : "RESERVED", updated_at: now.toISOString() })
    .eq("id", vehicleId);

  // Best-effort confirmation email to the client.
  try {
    const [{ data: cli }, { data: veh }] = await Promise.all([
      supabase.from("clients").select("full_name, email").eq("id", resolvedClientId).single(),
      supabase.from("vehicles").select("make, model, plate").eq("id", vehicleId).single(),
    ]);
    if (cli?.email) {
      await notifyBookingConfirmed({
        to: cli.email,
        replyTo: business.email || undefined,
        businessName: business.name,
        businessPhone: business.phone,
        carName: veh ? `${veh.make} ${veh.model}` : undefined,
        plate: veh?.plate,
        from: pickup.toISOString(),
        to_date: ret.toISOString(),
        totalText: openEnded ? null : formatMoney(grandTotalCents, business.currency || "EUR"),
        openEnded,
        businessId: business.id,
      });
    }
  } catch {}

  revalidatePath("/rentals");
  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  redirect(`/rentals/${inserted.id}?toast=created`);
}

export async function recordPayment(formData: FormData) {
  const business = await requireBusiness();
  const supabase = await createClient();
  const rentalId = String(formData.get("rental_id") || "");
  const amount = moneyToCents(formData.get("amount"));
  const method = String(formData.get("method") || "").trim() || null;
  if (!rentalId || amount <= 0) return;

  // The date the money was actually received (defaults to today). This is what
  // revenue is counted by everywhere, so a payment taken today for an older
  // rental lands in today's month — consistently on the dashboard and reports.
  const paidOn = String(formData.get("paid_on") || "").trim();
  const paidAtIso = paidOn ? new Date(`${paidOn}T12:00:00`).toISOString() : new Date().toISOString();

  const { data: rental } = await supabase
    .from("rentals")
    .select("paid_cents")
    .eq("id", rentalId)
    .single();
  if (!rental) return;

  await supabase.from("payments").insert({
    business_id: business.id,
    rental_id: rentalId,
    amount_cents: amount,
    kind: "payment",
    method,
    paid_at: paidAtIso,
  });
  await supabase
    .from("rentals")
    .update({ paid_cents: (rental.paid_cents ?? 0) + amount, updated_at: new Date().toISOString() })
    .eq("id", rentalId);

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/dashboard");
  revalidatePath("/reports");
  redirect(`/rentals/${rentalId}?toast=payment`);
}

// Record money given back to the client (or a manual correction). Append-only:
// instead of editing a past payment, we add a NEW negative line item, so the
// history stays intact and the day's revenue drops by the amount refunded.
// `kind` is 'refund' (money back) or 'adjustment' (a signed correction).
export async function recordRefund(formData: FormData) {
  const business = await requireBusiness();
  const supabase = await createClient();
  const rentalId = String(formData.get("rental_id") || "");
  const amount = moneyToCents(formData.get("amount"));
  const method = String(formData.get("method") || "").trim() || null;
  const note = String(formData.get("note") || "").trim() || null;
  const kind = String(formData.get("kind") || "refund") === "adjustment" ? "adjustment" : "refund";
  if (!rentalId || amount <= 0) return;

  const paidOn = String(formData.get("paid_on") || "").trim();
  const paidAtIso = paidOn ? new Date(`${paidOn}T12:00:00`).toISOString() : new Date().toISOString();

  const { data: rental } = await supabase
    .from("rentals")
    .select("paid_cents")
    .eq("id", rentalId)
    .single();
  if (!rental) return;

  // Negative line: money leaving the rental balance.
  await supabase.from("payments").insert({
    business_id: business.id,
    rental_id: rentalId,
    amount_cents: -amount,
    kind,
    method,
    note,
    paid_at: paidAtIso,
  });
  await supabase
    .from("rentals")
    .update({ paid_cents: (rental.paid_cents ?? 0) - amount, updated_at: new Date().toISOString() })
    .eq("id", rentalId);

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/dashboard");
  revalidatePath("/reports");
  redirect(`/rentals/${rentalId}?toast=refund`);
}

// Move money OUT of the held deposit: either returned to the client or kept to
// cover damage/fuel/late. Recorded in deposit_transactions (separate from the
// rental balance and from revenue). Never overwrites — each movement is a row.
export async function moveDeposit(formData: FormData) {
  const business = await requireBusiness();
  const supabase = await createClient();
  const rentalId = String(formData.get("rental_id") || "");
  const amount = moneyToCents(formData.get("amount"));
  const kind = String(formData.get("kind") || "") === "deduction" ? "deduction" : "return";
  const reason = String(formData.get("reason") || "").trim() || null;
  if (!rentalId || amount <= 0) return;

  // Guard: never let more leave the pot than is actually held.
  const { data: rental } = await supabase
    .from("rentals")
    .select("deposit_cents")
    .eq("id", rentalId)
    .single();
  if (!rental) return;

  const { data: txRows } = await supabase
    .from("deposit_transactions")
    .select("amount_cents")
    .eq("rental_id", rentalId);
  const alreadyOut = (txRows ?? []).reduce((s: number, x: any) => s + (x.amount_cents ?? 0), 0);
  const outstanding = Math.max(0, (rental.deposit_cents ?? 0) - alreadyOut);
  const capped = Math.min(amount, outstanding);
  if (capped <= 0) {
    redirect(`/rentals/${rentalId}?toast=deposit`);
  }

  await supabase.from("deposit_transactions").insert({
    business_id: business.id,
    rental_id: rentalId,
    kind,
    amount_cents: capped,
    reason,
  });

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/dashboard");
  redirect(`/rentals/${rentalId}?toast=deposit`);
}

export async function markReturned(formData: FormData) {
  await requireBusiness();
  const supabase = await createClient();
  const rentalId = String(formData.get("rental_id") || "");
  const vehicleId = String(formData.get("vehicle_id") || "");
  const mileage = intOrNull(formData.get("return_mileage"));
  if (!rentalId) return;

  const nowIso = new Date().toISOString();

  // For an open-ended rental, lock in the real return date and final total now.
  const { data: rental } = await supabase
    .from("rentals")
    .select("open_ended, pickup_at, daily_rate_cents, extras")
    .eq("id", rentalId)
    .single();

  const patch: Record<string, unknown> = {
    status: "COMPLETED",
    returned_at: nowIso,
    return_mileage: mileage,
    updated_at: nowIso,
  };
  if (rental?.open_ended) {
    const days = rentalDays(rental.pickup_at, new Date());
    patch.return_at = nowIso;
    patch.total_cents = days * (rental.daily_rate_cents ?? 0) + extrasSum(rental.extras as any);
  }

  await supabase.from("rentals").update(patch).eq("id", rentalId);

  if (vehicleId) {
    const vPatch: Record<string, unknown> = { status: "AVAILABLE", updated_at: nowIso };
    if (mileage != null) vPatch.mileage = mileage;
    await supabase.from("vehicles").update(vPatch).eq("id", vehicleId);
  }

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/rentals");
  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  revalidatePath("/cars");
  redirect(`/rentals/${rentalId}?toast=returned`);
}

export async function extendRental(
  _prev: RentalFormState,
  formData: FormData
): Promise<RentalFormState> {
  await requireBusiness();
  const supabase = await createClient();
  const rentalId = String(formData.get("rental_id") || "");
  const vehicleId = String(formData.get("vehicle_id") || "");
  if (!rentalId) return { error: "Missing rental." };

  const ret = combine(
    String(formData.get("return_date") || ""),
    String(formData.get("return_time") || ""),
    "18:00"
  );
  if (!ret) return { error: "Please choose a new return date." };

  const { data: rental } = await supabase
    .from("rentals")
    .select("pickup_at, daily_rate_cents, extras")
    .eq("id", rentalId)
    .single();
  if (!rental) return { error: "Rental not found." };

  const pickup = new Date(rental.pickup_at);
  if (ret <= pickup) return { error: "The return date must be after the pickup date." };

  const overlaps = await findOverlaps(vehicleId, rental.pickup_at, ret.toISOString(), rentalId);
  if (overlaps.length > 0) {
    return { error: (await getT())(EXTEND_OVERLAP_MSG) };
  }

  const maintBlocks = await maintenanceOverlaps(vehicleId, rental.pickup_at, ret.toISOString());
  if (maintBlocks.length > 0) {
    return { error: "This car is blocked for maintenance on those days. Pick different dates or another car." };
  }

  const days = rentalDays(pickup, ret);
  const totalCents = days * (rental.daily_rate_cents ?? 0) + extrasSum(rental.extras as any);

  const { error: extErr } = await supabase
    .from("rentals")
    .update({ return_at: ret.toISOString(), total_cents: totalCents, open_ended: false, updated_at: new Date().toISOString() })
    .eq("id", rentalId);
  if (extErr) {
    // DB guard (rentals_no_overlap) caught a booking that raced past the check.
    if (isOverlapViolation(extErr)) {
      return { error: (await getT())(EXTEND_OVERLAP_MSG) };
    }
    console.error("[rentals] extend failed:", extErr.code);
    return { error: (await getT())("Could not save the rental. Please try again.") };
  }

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/calendar");
  redirect(`/rentals/${rentalId}?toast=saved`);
}

export async function cancelRental(formData: FormData) {
  await requireBusiness();
  const supabase = await createClient();
  const rentalId = String(formData.get("id") || "");
  if (!rentalId) return;

  const { data: rental } = await supabase
    .from("rentals")
    .select("vehicle_id")
    .eq("id", rentalId)
    .single();

  await supabase
    .from("rentals")
    .update({ status: "CANCELLED", updated_at: new Date().toISOString() })
    .eq("id", rentalId);

  if (rental?.vehicle_id) {
    await supabase
      .from("vehicles")
      .update({ status: "AVAILABLE", updated_at: new Date().toISOString() })
      .eq("id", rental.vehicle_id);
  }

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/rentals");
  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  revalidatePath("/cars");
  redirect(`/rentals/${rentalId}?toast=saved`);
}
