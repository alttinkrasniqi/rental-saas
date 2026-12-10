"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { authorize, isAuthzError, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage, authorizeOrRedirect, ownsOrRedirect, withToast } from "@/lib/action-errors";
import { logAudit } from "@/lib/audit";
import {
  CANCELLABLE_STATUSES,
  cleanText,
  depositOutstandingCents,
  parseAmountCents,
  parseIsoDate,
  parseOptionalAmountCents,
  refundLimitCents,
  rentalHasMoney,
} from "@/lib/money-rules";
import { rentalDays, formatMoney } from "@/lib/format";
import { isOverlapViolation } from "@/lib/db-errors";
import { getT } from "@/lib/i18n/server";
import { notifyBookingConfirmed } from "@/lib/notify";
import { extrasSum, parseExtrasField } from "@/lib/extras";
import { decidePrice, editCalculatedPrice, normalizePromoCode, standardRentalPrice, totalForRate } from "@/lib/rental-price";
import { loadRentalPricing, priceAddOns } from "@/lib/rental-price.server";
import { recordReturn, toastFor, claimPromoUse } from "@/lib/rental-functions";
import { bookingDay, checkCarWindow, logPriceDecision, parseExpectedReturn, selectWithExpectedReturn, type WindowVerdict } from "@/lib/rental-guards.server";
import type { RentalStatus } from "@/lib/types";
import { liveHoldsOverlapping, type LiveHold } from "@/lib/booking-requests.server";
import { holdWhen } from "@/lib/booking-requests";

export type RentalFormState = {
  error?: string;
  /**
   * BKG-01b: set when an online request holds this car for these dates. Show the
   * warning (`error`) and offer "Continue" — resubmit the same form with
   * walk_in_confirmed=1; the request is then declined as "walk-in".
   */
  holdConflict?: { count: number; holdUntil: string; requestIds: string[] };
};

// BKG-01b (PDR-0007 §2) i18n keys.
const WALK_IN_WARNING_MSG =
  "There is an online request for these dates, held until {time} — if you continue, the request is declined.";
const WALK_IN_DECLINE_REASON = "Vetura u rezervua në zyrë (klient në vend).";

// i18n keys (src/lib/i18n/dict.ts). Messages are translated here on the server
// because the forms render `state.error` as-is.
const OVERLAP_MSG = "This car is already booked for those dates{who}. Pick different dates or another car.";
const EXTEND_OVERLAP_MSG = "The car is booked again before that date. Choose an earlier return.";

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

// BKG-03a: the verdict of checkCarWindow (overlap incl. open-ended rentals, then
// maintenance) as the friendly, translated message. `extend` has its own overlap text.
async function windowMessage(v: Exclude<WindowVerdict, { ok: true }>, extend = false): Promise<string> {
  const t = await getT();
  if (v.reason === "overlap") return extend ? t(EXTEND_OVERLAP_MSG) : t(OVERLAP_MSG, { who: v.who });
  if (v.reason === "maintenance") return t(MAINTENANCE_MSG);
  return t(AVAILABILITY_READ_MSG);
}

// SEC-02 E2 messages (i18n keys in src/lib/i18n/dict.ts).
const PRICE_LOAD_MSG = "Could not calculate the price. Please try again.";
const PRICE_REASON_MSG = "Write a reason for the price change.";
const PRICE_FORBIDDEN_MSG = "You're not allowed to change the price. Keep the price as it was, or ask the owner.";
const EXTRAS_CHANGED_MSG = "The extras have changed. Reload the page and try again.";
const MAINTENANCE_MSG = "This car is blocked for maintenance on those days. Pick different dates or another car.";
// BKG-03a
const AVAILABILITY_READ_MSG = "Could not check if the car is free. Please try again.";
const EXPECTED_RETURN_MSG = "The expected return must be a date after the pickup.";
const EXTEND_SHORTER_MSG = "The new return date must be after the current one. To shorten the rental, edit it.";


export async function createRental(
  _prev: RentalFormState,
  formData: FormData
): Promise<RentalFormState> {
  const clientId = String(formData.get("client_id") || "");
  const vehicleId = String(formData.get("vehicle_id") || "");

  // SEC-02 D: `rentals`, the car and client must be this business's, and money
  // taken up front (payment or deposit) also needs `payments.record`.
  let ctx: AuthzContext;
  try {
    ctx = await authorize("rentals", { action: "createRental" });
    if (vehicleId) await ctx.assertOwns("vehicles", vehicleId);
    if (clientId && clientId !== "__new__") await ctx.assertOwns("clients", clientId);
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const business = ctx.business;
  const supabase = await createClient();

  if (!clientId) return { error: "Please choose a client." };
  if (!vehicleId) return { error: "Please choose a car." };

  const depositIn = parseOptionalAmountCents(formData.get("deposit"));
  const paidIn = parseOptionalAmountCents(formData.get("paid"));
  if (!depositIn.ok || !paidIn.ok) return { error: (await getT())("Enter a valid amount.") };
  const depositCents = depositIn.cents;
  const paidCents = paidIn.cents;
  if (paidCents > 0 || depositCents > 0) {
    try {
      await authorize("payments.record", { action: "createRental" });
    } catch (e) {
      const error = await actionErrorMessage(e);
      if (error) return { error };
      throw e;
    }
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
  let expectedReturn: Date | null = null;
  if (openEnded) {
    // Placeholder return equal to pickup; the real end is set when returned.
    ret = pickup;
    // BKG-03a: optional expected return; until then the car stays blocked.
    const exp = parseExpectedReturn(formData.get("expected_return_date"), formData.get("expected_return_time"), pickup);
    if (!exp.ok) return { error: (await getT())(EXPECTED_RETURN_MSG) };
    expectedReturn = exp.value;
  } else {
    ret = combine(
      String(formData.get("return_date") || ""),
      String(formData.get("return_time") || ""),
      "18:00"
    );
    if (!ret) return { error: "Please choose a return date (or turn on the flexible option)." };
    if (ret <= pickup) return { error: "The return date must be after the pickup date." };
  }

  // BKG-03a (ADR-0005): the SAME two checks for fixed and open-ended rentals —
  // another open rental on the car (an open-ended one blocks until its expected
  // return, or until returned), then maintenance days (VEH-00a #41: local days
  // typed in the form). An open-ended rental with no expected return needs the
  // car free of other rentals from the pickup on, and of maintenance on the pickup day.
  const pickupDay = bookingDay(formData.get("pickup_date"), pickup);
  const windowEnd = openEnded ? expectedReturn : ret;
  const windowEndDay = openEnded
    ? expectedReturn
      ? bookingDay(formData.get("expected_return_date"), expectedReturn)
      : null
    : bookingDay(formData.get("return_date"), ret);
  const free = await checkCarWindow(supabase, business.id, vehicleId, {
    pickup,
    pickupDay,
    end: windowEnd,
    endDay: windowEndDay,
  });
  if (!free.ok) return { error: await windowMessage(free) };

  // BKG-01b (PDR-0007 §2, "soft for the office"): a LIVE hold of an online
  // request on these dates does not block the office, but the person is warned
  // first. The form resubmits with walk_in_confirmed=1; after the rental is
  // saved those requests are declined as "walk-in" (below). Checked before the
  // discount code is used or a client is created, so a warning leaves nothing
  // behind. Fails closed on a read error (same as the maintenance check).
  let walkInHolds: LiveHold[] = [];
  try {
    walkInHolds = await liveHoldsOverlapping(supabase, business.id, vehicleId, pickup.toISOString(), openEnded ? (expectedReturn ? expectedReturn.toISOString() : null) : ret.toISOString());
  } catch {
    console.error("[rentals] online-hold check failed");
    return { error: (await getT())("Could not check online requests for this car. Please try again.") };
  }
  if (walkInHolds.length > 0 && String(formData.get("walk_in_confirmed") ?? "") !== "1") {
    const last = walkInHolds.reduce((a, b) => (a.holdUntil > b.holdUntil ? a : b));
    const time = holdWhen(last.holdUntil, new Date(), "sq");
    return {
      error: (await getT())(WALK_IN_WARNING_MSG, { time }),
      holdConflict: { count: walkInHolds.length, holdUntil: last.holdUntil, requestIds: walkInHolds.map((h) => h.id) },
    };
  }

  // SEC-02 E2 (plan §4.3 D-8, PRD AC12): the server works out the standard
  // price itself (car prices + price rule on the pickup day + week/month
  // prices — rental-price.ts). A different typed price is saved only for a
  // user with `pricing.override` AND a reason; without the switch it is ignored.
  const t = await getT();
  const pricing = await loadRentalPricing(supabase, business.id, vehicleId);
  if (!pricing.ok) return { error: t(PRICE_LOAD_MSG) };
  const days = openEnded ? 0 : rentalDays(pickup, ret);
  const std = standardRentalPrice({
    rates: pricing.rates,
    rules: pricing.rules,
    vehicleId,
    pickupDate: parseIsoDate(formData.get("pickup_date")) ?? "",
    days,
  });
  const rateField = String(formData.get("daily_rate") ?? "").trim();
  const totalField = String(formData.get("total") ?? "").trim();
  const rateIn = parseOptionalAmountCents(rateField);
  const totalIn = parseOptionalAmountCents(totalField);
  if (!rateIn.ok || !totalIn.ok) return { error: t("Enter a valid amount.") };
  const typedRate = rateField ? rateIn.cents : std.dailyCents;
  // Open-ended rentals have no fixed total yet — it adds up day by day.
  const typedTotal = openEnded ? 0 : totalField ? totalIn.cents : totalForRate(days, typedRate, std.effective);
  const priced = decidePrice({
    calculated: { dailyCents: std.dailyCents, totalCents: openEnded ? 0 : std.totalCents },
    submitted: { dailyCents: typedRate, totalCents: typedTotal },
    canOverride: ctx.can("pricing.override"),
    reason: formData.get("price_reason"),
  });
  if (!priced.ok) return { error: t(priced.error === "reason_required" ? PRICE_REASON_MSG : PRICE_FORBIDDEN_MSG) };
  const dailyRateCents = priced.price.dailyCents;
  const totalCents = openEnded ? 0 : priced.price.totalCents;

  // Discount code (validated here, authoritative; the form only previews it)
  // and extras / fees (2.H.6, SEC-02 E2 #52: priced from the business's own
  // catalog, the form only says which extras and how many; snapshotted on the
  // rental). PRC-00: the same `priceAddOns` the public site's quote uses.
  const extrasField = parseExtrasField(formData.get("extras_json"));
  if (!extrasField.ok) return { error: t(EXTRAS_CHANGED_MSG) };
  const addOns = await priceAddOns(supabase, business.id, {
    baseCents: openEnded ? 0 : totalCents,
    promoCode: normalizePromoCode(formData.get("promo_code")),
    extrasRaw: extrasField.raw,
    today: new Date().toISOString().slice(0, 10),
  });
  if (!addOns.ok) return { error: t(addOns.error === "extras_changed" ? EXTRAS_CHANGED_MSG : PRICE_LOAD_MSG) };
  const { promoRow, extras, extrasCents } = addOns;
  let { discountCents, promoCode } = addOns;
  // Last form check BEFORE the code's use is taken below (QA VEH-00b D-1): a
  // missing new-client name must not use up a discount code.
  if (clientId === "__new__" && !String(formData.get("new_client_name") || "").trim()) {
    return { error: "Enter the new client's name." };
  }
  // VEH-00b (#20): take one use of the code NOW, in one database statement that
  // never goes above the code's limit (use_promo_code). If another booking took
  // the last use since the check above, this booking goes ahead without the
  // discount — the same as when the code was already used up. Done before
  // anything is saved; if the rental then fails to save, that one use stays
  // counted (never more discounts than allowed).
  if (promoCode && promoRow) {
    const use = await claimPromoUse(supabase, business.id, promoRow.id);
    if (use === "error") return { error: t("Could not create the rental.") };
    if (use === "used_up") {
      discountCents = 0;
      promoCode = null;
    }
  }
  const finalTotalCents = Math.max(0, totalCents - discountCents);
  // Open-ended: keep total at 0 now (it adds up on return); extras are re-added then.
  const grandTotalCents = openEnded ? 0 : finalTotalCents + extrasCents;

  // Support creating a brand-new client inline from the rental form. Created
  // only after every check passed (SEC-02 E2), so a refused rental leaves no
  // orphan client behind.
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
      // BKG-03a: only sent when set, so a missing column (migration not applied) never breaks a normal booking.
      ...(expectedReturn ? { expected_return_at: expectedReturn.toISOString() } : {}),
      daily_rate_cents: dailyRateCents,
      total_cents: grandTotalCents,
      discount_cents: discountCents,
      promo_code: promoCode,
      extras,
      deposit_cents: depositCents,
      // Ledger first: the paid total is raised only after the payment line is saved.
      paid_cents: 0,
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

  // BKG-01b (PDR-0007 §2): the walk-in won — decline the online requests whose
  // live hold overlapped, as "walk-in", in their own database calls (separate
  // transactions: no lock cycle with approval, QA BKG-01a R-1). The function
  // checks `rentals` + that an open rental now overlaps; the actor is recorded.
  // A failure here never undoes the rental (it is logged; the hold ends by itself).
  let walkInDeclined = 0;
  for (const h of walkInHolds) {
    try {
      const { data: d, error: dErr } = await supabase.rpc("decline_online_request", {
        p_request_id: h.id,
        p_reason: WALK_IN_DECLINE_REASON,
        p_walk_in: true,
      });
      if (!dErr && (d as any)?.ok === true) walkInDeclined++;
      else console.error("[rentals] walk-in decline failed:", dErr?.code ?? String((d as any)?.code ?? "no answer"));
    } catch {
      console.error("[rentals] walk-in decline failed: exception");
    }
  }
  if (walkInHolds.length > 0) revalidatePath("/requests");

  await logPriceDecision(ctx, inserted.id, "create", priced, { dailyCents: std.dailyCents, totalCents: openEnded ? 0 : std.totalCents }, { dailyCents: typedRate, totalCents: typedTotal });

  let paymentSaved = true;
  if (paidCents > 0) {
    const pay = await supabase
      .from("payments")
      .insert({
        business_id: business.id,
        rental_id: inserted.id,
        amount_cents: paidCents,
        kind: "payment",
        method,
      })
      .select("id");
    paymentSaved = !pay.error && Array.isArray(pay.data) && pay.data.length === 1;
    if (paymentSaved) {
      if ((await shiftPaidCents(supabase, business.id, inserted.id, paidCents)) !== "ok") {
        console.error("[payments] paid total not updated after payment (ledger row saved)");
      }
      await logAudit({
        action: "payment_recorded",
        entity: "rental",
        entityId: inserted.id,
        ctx,
        metadata: { amount_cents: paidCents, kind: "payment", method, at: "create" },
      });
    } else {
      console.error("[payments] upfront payment failed:", pay.error?.code ?? "no row");
    }
  }

  // VEH-00a (ADR-0005): the car's badge is calculated from its rentals — no
  // write to `vehicles.status` here.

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
  // Honest: the rental exists, but the upfront payment did not save.
  redirect(`/rentals/${inserted.id}?toast=${paymentSaved ? "created" : "payment_failed"}${walkInDeclined > 0 ? `&walkin=${walkInDeclined}` : ""}`);
}

// ---- SEC-02 phase D: money actions -----------------------------------------
// Every money action: authorize(capability) first → the rental id must belong
// to the caller's business → the amount is parsed and checked on the server →
// each write is checked (affected rows), never a raw database message.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function rentalBack(id: string): string {
  return UUID_RE.test(id) ? `/rentals/${id}` : "/rentals";
}

type Db = Awaited<ReturnType<typeof createClient>>;
type ShiftResult = "ok" | "refused" | "failed";

// Moves the cached `rentals.paid_cents` by `delta` with a compare-and-swap
// (update … where paid_cents = <value just read>), retried a few times, so two
// payments at the same moment can't overwrite each other (no lost update).
// `allow(current)` is re-checked on every attempt (the refund limit).
// The `payments` rows stay the record; this is the cached total only.
async function shiftPaidCents(
  supabase: Db,
  businessId: string,
  rentalId: string,
  delta: number,
  allow?: (current: number) => boolean
): Promise<ShiftResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await supabase
      .from("rentals")
      .select("paid_cents")
      .eq("id", rentalId)
      .eq("business_id", businessId)
      .maybeSingle();
    if (error || !data) return "failed";
    const raw = (data as any).paid_cents;
    const current = typeof raw === "number" && Number.isSafeInteger(raw) ? raw : 0;
    if (allow && !allow(current)) return "refused";
    let q = supabase
      .from("rentals")
      .update({ paid_cents: current + delta, updated_at: new Date().toISOString() })
      .eq("id", rentalId)
      .eq("business_id", businessId);
    q = raw === null || raw === undefined ? q.is("paid_cents", null) : q.eq("paid_cents", raw);
    const upd = await q.select("id");
    if (upd.error) return "failed";
    if (Array.isArray(upd.data) && upd.data.length === 1) return "ok";
    // Someone changed the total in between — read again and retry.
  }
  return "failed";
}

// "Date received" from the form: empty → now; a real YYYY-MM-DD → noon that day.
function paidAtFrom(v: FormDataEntryValue | null): string | null {
  const raw = String(v ?? "").trim();
  if (!raw) return new Date().toISOString();
  const day = parseIsoDate(raw);
  return day ? new Date(`${day}T12:00:00`).toISOString() : null;
}

export async function recordPayment(formData: FormData) {
  const rentalId = String(formData.get("rental_id") || "");
  const back = rentalBack(rentalId);
  const ctx = await authorizeOrRedirect("payments.record", back, { action: "recordPayment" });
  await ownsOrRedirect(ctx, "rentals", rentalId, back);

  const amount = parseAmountCents(formData.get("amount"));
  if (!amount.ok) redirect(withToast(back, "invalid_amount"));
  const paidAtIso = paidAtFrom(formData.get("paid_on"));
  if (!paidAtIso) redirect(withToast(back, "invalid_date"));
  const method = cleanText(formData.get("method"), 40);
  const supabase = await createClient();

  // The ledger line first — it is the record of the money.
  const ins = await supabase
    .from("payments")
    .insert({
      business_id: ctx.businessId,
      rental_id: rentalId,
      amount_cents: amount.cents,
      kind: "payment",
      method,
      paid_at: paidAtIso,
    })
    .select("id");
  if (ins.error || !Array.isArray(ins.data) || ins.data.length !== 1) {
    console.error("[payments] record failed:", ins.error?.code ?? "no row");
    redirect(withToast(back, "failed"));
  }
  const shifted = await shiftPaidCents(supabase, ctx.businessId, rentalId, amount.cents);
  if (shifted !== "ok") console.error("[payments] paid total not updated after payment (ledger row saved)");

  await logAudit({
    action: "payment_recorded",
    entity: "rental",
    entityId: rentalId,
    ctx,
    metadata: { amount_cents: amount.cents, kind: "payment", method },
  });

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/dashboard");
  revalidatePath("/reports");
  redirect(`/rentals/${rentalId}?toast=payment`);
}

// Record money given back to the client (or a manual correction). Append-only:
// instead of editing a past payment, we add a NEW negative line item, so the
// history stays intact and the day's revenue drops by the amount refunded.
// `kind` is 'refund' (money back) or 'adjustment' (a correction).
// PDR-0008: needs `payments.refund`; capped at what was actually paid (net of
// earlier refunds/corrections) — never more.
export async function recordRefund(formData: FormData) {
  const rentalId = String(formData.get("rental_id") || "");
  const back = rentalBack(rentalId);
  const ctx = await authorizeOrRedirect("payments.refund", back, { action: "recordRefund" });
  await ownsOrRedirect(ctx, "rentals", rentalId, back);

  const amount = parseAmountCents(formData.get("amount"));
  if (!amount.ok) redirect(withToast(back, "invalid_amount"));
  const paidAtIso = paidAtFrom(formData.get("paid_on"));
  if (!paidAtIso) redirect(withToast(back, "invalid_date"));
  const method = cleanText(formData.get("method"), 40);
  const note = cleanText(formData.get("note"), 500);
  const kind = String(formData.get("kind") || "refund") === "adjustment" ? "adjustment" : "refund";
  const supabase = await createClient();

  const ledger = await supabase
    .from("payments")
    .select("amount_cents")
    .eq("rental_id", rentalId)
    .eq("business_id", ctx.businessId);
  if (ledger.error) redirect(withToast(back, "failed"));
  const rows = (ledger.data ?? []) as { amount_cents: unknown }[];

  // Reserve the amount on the cached total first (compare-and-swap, limit
  // re-checked each attempt) so two refunds at once can't both pass the limit.
  const reserved = await shiftPaidCents(supabase, ctx.businessId, rentalId, -amount.cents, (current) =>
    amount.cents <= refundLimitCents(current, rows)
  );
  if (reserved === "refused") redirect(withToast(back, "refund_over"));
  if (reserved !== "ok") redirect(withToast(back, "failed"));

  const ins = await supabase
    .from("payments")
    .insert({
      business_id: ctx.businessId,
      rental_id: rentalId,
      amount_cents: -amount.cents,
      kind,
      method,
      note,
      paid_at: paidAtIso,
    })
    .select("id");
  if (ins.error || !Array.isArray(ins.data) || ins.data.length !== 1) {
    // Put the reserved amount back; nothing was refunded.
    const undo = await shiftPaidCents(supabase, ctx.businessId, rentalId, amount.cents);
    console.error("[payments] refund failed:", ins.error?.code ?? "no row", undo === "ok" ? "" : "(paid total not restored)");
    redirect(withToast(back, "failed"));
  }

  await logAudit({
    action: "refund_recorded",
    entity: "rental",
    entityId: rentalId,
    ctx,
    metadata: { amount_cents: amount.cents, kind, method },
  });

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/dashboard");
  revalidatePath("/reports");
  redirect(`/rentals/${rentalId}?toast=refund`);
}

// Move money OUT of the held deposit: either returned to the client or kept to
// cover damage/fuel/late. Recorded in deposit_transactions (separate from the
// rental balance and from revenue). Never overwrites — each movement is a row.
// PDR-0008: needs `payments.refund`; never more than the deposit still held
// (refused with a message — it used to be cut down silently).
export async function moveDeposit(formData: FormData) {
  const rentalId = String(formData.get("rental_id") || "");
  const back = rentalBack(rentalId);
  const ctx = await authorizeOrRedirect("payments.refund", back, { action: "moveDeposit" });
  await ownsOrRedirect(ctx, "rentals", rentalId, back);

  const kindRaw = String(formData.get("kind") || "");
  if (kindRaw !== "return" && kindRaw !== "deduction") redirect(withToast(back, "failed"));
  const kind = kindRaw as "return" | "deduction";
  const amount = parseAmountCents(formData.get("amount"));
  if (!amount.ok) redirect(withToast(back, "invalid_amount"));
  const reason = cleanText(formData.get("reason"), 200);
  const supabase = await createClient();

  const [rental, moves] = await Promise.all([
    supabase.from("rentals").select("deposit_cents").eq("id", rentalId).eq("business_id", ctx.businessId).maybeSingle(),
    supabase.from("deposit_transactions").select("amount_cents").eq("rental_id", rentalId).eq("business_id", ctx.businessId),
  ]);
  if (rental.error || !rental.data || moves.error) redirect(withToast(back, "failed"));
  const outstanding = depositOutstandingCents((rental.data as any).deposit_cents, (moves.data ?? []) as any[]);
  if (amount.cents > outstanding) redirect(withToast(back, "deposit_over"));

  const ins = await supabase
    .from("deposit_transactions")
    .insert({
      business_id: ctx.businessId,
      rental_id: rentalId,
      kind,
      amount_cents: amount.cents,
      reason,
    })
    .select("id");
  if (ins.error || !Array.isArray(ins.data) || ins.data.length !== 1) {
    console.error("[deposit] move failed:", ins.error?.code ?? "no row");
    redirect(withToast(back, "failed"));
  }

  await logAudit({
    action: kind === "return" ? "deposit_returned" : "deposit_kept",
    entity: "rental",
    entityId: rentalId,
    ctx,
    metadata: { amount_cents: amount.cents, reason },
  });

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/dashboard");
  redirect(`/rentals/${rentalId}?toast=deposit`);
}

// SEC-02 E: `rentals`; the rental must be this business's, and the car whose
// mileage is updated is the RENTAL's car (from the database), never an id from the form.
// VEH-00b (#39): the whole return is one permission-checked database function
// (record_return): status COMPLETED, returned_at, return_mileage; for an
// open-ended rental the real return date and the final total (days x the stored
// day price + stored extras, worked out in the database, never typed); the
// rental's own car odometer goes up to the typed km (never down). No
// `vehicles.status` write (VEH-00a): closing the rental is what frees the car.
export async function markReturned(formData: FormData) {
  const rentalId = String(formData.get("rental_id") || "");
  const back = rentalBack(rentalId);
  const ctx = await authorizeOrRedirect("rentals", back, { action: "markReturned" });
  await ownsOrRedirect(ctx, "rentals", rentalId, back);
  const supabase = await createClient();
  const mileage = intOrNull(formData.get("return_mileage"));
  if (mileage !== null && (mileage < 0 || mileage > 10_000_000)) redirect(withToast(back, "failed"));

  const outcome = await recordReturn(supabase, ctx.businessId, rentalId, mileage);
  if (outcome !== "ok") redirect(withToast(back, toastFor(outcome)));

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/rentals");
  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  revalidatePath("/cars");
  redirect(`/rentals/${rentalId}?toast=returned`);
}

// SEC-02 E: `rentals`; the rental must be this business's. Overlaps and
// maintenance are checked for the rental's own car (from the database), not a
// car id from the form.
// SEC-02 E2 (QA-E-2, decided by Backend): extend only EXTENDS — a return date
// on or before the current one is refused (shortening goes through Edit). The
// new total is never typed: the agreed total is kept and the added days are
// charged at the rental's own day price (rental-price.ts editCalculatedPrice);
// an open-ended rental gets days × its day price + extras (same as return).
export async function extendRental(
  _prev: RentalFormState,
  formData: FormData
): Promise<RentalFormState> {
  const rentalId = String(formData.get("rental_id") || "");
  let ctx: AuthzContext;
  try {
    ctx = await authorize("rentals", { action: "extendRental" });
    await ctx.assertOwns("rentals", rentalId);
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const supabase = await createClient();
  const t = await getT();

  const ret = combine(
    String(formData.get("return_date") || ""),
    String(formData.get("return_time") || ""),
    "18:00"
  );
  if (!ret) return { error: t("Please choose a new return date.") };

  const { data: rental, hasColumn } = await selectWithExpectedReturn(
    (cols) =>
      supabase.from("rentals").select(cols).eq("id", rentalId).eq("business_id", ctx.businessId).maybeSingle(),
    "pickup_at, return_at, open_ended, daily_rate_cents, total_cents, discount_cents, extras, vehicle_id",
  );
  if (!rental) return { error: t("Rental not found.") };
  const vehicleId = String((rental as any).vehicle_id || "");
  const wasOpenEnded = !!(rental as any).open_ended;

  const pickup = new Date(rental.pickup_at);
  if (ret <= pickup) return { error: t("The return date must be after the pickup date.") };
  if (!wasOpenEnded && (rental as any).return_at && ret <= new Date((rental as any).return_at)) {
    return { error: t(EXTEND_SHORTER_MSG) };
  }

  if (vehicleId) {
    // BKG-03a: other open rentals (incl. open-ended ones) then maintenance, for
    // the rental's own car. VEH-00a (#41): Europe/Tirane local days (stored
    // pickup, typed new return).
    const free = await checkCarWindow(supabase, ctx.businessId, vehicleId, {
      pickup,
      pickupDay: bookingDay(null, rental.pickup_at),
      end: ret,
      endDay: bookingDay(formData.get("return_date"), ret),
      excludeId: rentalId,
    });
    if (!free.ok) return { error: await windowMessage(free, true) };
  }

  const days = rentalDays(pickup, ret);
  const calc = editCalculatedPrice(
    {
      vehicleId,
      openEnded: wasOpenEnded,
      days: wasOpenEnded ? 0 : rentalDays(rental.pickup_at, (rental as any).return_at),
      dailyCents: (rental as any).daily_rate_cents,
      totalCents: (rental as any).total_cents,
      discountCents: (rental as any).discount_cents,
      extrasCents: extrasSum((rental as any).extras as any),
    },
    { vehicleId, openEnded: false, days },
    // Same car: the standard price is not used.
    { dailyCents: 0, totalCents: 0, effective: { daily: 0, weekly: null, monthly: null } },
  );
  const totalCents = calc.totalCents;

  const { data: extended, error: extErr } = await supabase
    .from("rentals")
    .update({
      return_at: ret.toISOString(),
      total_cents: totalCents,
      open_ended: false,
      // BKG-03a: it has a real return date now; the expected return is no longer used.
      ...(hasColumn && (rental as any).expected_return_at ? { expected_return_at: null } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", rentalId)
    .eq("business_id", ctx.businessId)
    .select("id");
  if (extErr || !Array.isArray(extended) || extended.length !== 1) {
    // DB guard (rentals_no_overlap) caught a booking that raced past the check.
    if (isOverlapViolation(extErr)) {
      return { error: t(EXTEND_OVERLAP_MSG) };
    }
    console.error("[rentals] extend failed:", extErr?.code ?? "no row");
    return { error: t("Could not save the rental. Please try again.") };
  }

  if (totalCents !== (rental as any).total_cents) {
    await logAudit({
      action: "rental_money_edited",
      entity: "rental",
      entityId: rentalId,
      ctx,
      metadata: { at: "extend", total_cents: [(rental as any).total_cents ?? null, totalCents] },
    });
  }

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/calendar");
  redirect(`/rentals/${rentalId}?toast=saved`);
}

// Cancel a booking (PDR-0008): `rentals` for a booking with no money on it;
// one with any payment, paid total, deposit or deposit movement also needs
// `rentals.void` (owner/manager by default) — then the refund/keep decision is
// recorded separately. Only RESERVED/ACTIVE bookings can be cancelled.
// DAT-01 2a (ADR-0006): cancelling is the only way to take a booking out —
// the row, its payments and deposit movements are kept. A reason is required.
// DAT-01 2b: the reason, who and when are stored on the rental itself
// (cancel_reason / cancelled_by / cancelled_at, migration 202612061200) and
// still in the `rental_cancelled` activity-log metadata (free text the person
// typed; no other personal data is added).
export async function cancelRental(formData: FormData) {
  const rentalId = String(formData.get("id") || "");
  const back = rentalBack(rentalId);
  const ctx = await authorizeOrRedirect("rentals", back, { action: "cancelRental" });
  await ownsOrRedirect(ctx, "rentals", rentalId, back);
  const reason = cleanText(formData.get("reason"), 500);
  if (!reason) redirect(withToast(back, "cancel_reason"));
  const supabase = await createClient();

  const [rental, pays, moves] = await Promise.all([
    supabase
      .from("rentals")
      .select("status, vehicle_id, paid_cents, deposit_cents")
      .eq("id", rentalId)
      .eq("business_id", ctx.businessId)
      .maybeSingle(),
    supabase.from("payments").select("id").eq("rental_id", rentalId).eq("business_id", ctx.businessId).limit(1),
    supabase.from("deposit_transactions").select("id").eq("rental_id", rentalId).eq("business_id", ctx.businessId).limit(1),
  ]);
  if (rental.error || !rental.data || pays.error || moves.error) redirect(withToast(back, "failed"));
  const r = rental.data as { status: string; vehicle_id: string | null; paid_cents: unknown; deposit_cents: unknown };
  if (!(CANCELLABLE_STATUSES as readonly string[]).includes(r.status)) redirect(withToast(back, "not_cancellable"));

  const hasMoney = rentalHasMoney({
    paidCents: r.paid_cents,
    depositCents: r.deposit_cents,
    paymentRows: (pays.data ?? []).length,
    depositMovements: (moves.data ?? []).length,
  });
  if (hasMoney) {
    // Second guard: logs the refusal for the owner like any other.
    let refused: string | null = null;
    try {
      await authorize("rentals.void", { action: "cancelRental" });
    } catch (e) {
      refused = isAuthzError(e) && (e.code === "FORBIDDEN" || e.code === "OWNER_ONLY") ? "cancel_paid" : "failed";
    }
    if (refused) redirect(withToast(back, refused));
  }

  const now = new Date().toISOString();
  const upd = await supabase
    .from("rentals")
    .update({ status: "CANCELLED", updated_at: now, cancel_reason: reason, cancelled_by: ctx.userId, cancelled_at: now })
    .eq("id", rentalId)
    .eq("business_id", ctx.businessId)
    .in("status", [...CANCELLABLE_STATUSES])
    .select("id");
  if (upd.error || !Array.isArray(upd.data) || upd.data.length !== 1) redirect(withToast(back, "failed"));

  // VEH-00a (ADR-0005): no `vehicles.status` write. The old reset to AVAILABLE
  // could show a car as free while it was out with another customer.

  await logAudit({
    action: "rental_cancelled",
    entity: "rental",
    entityId: rentalId,
    ctx,
    metadata: { previous_status: r.status, had_money: hasMoney, reason },
  });

  revalidatePath(`/rentals/${rentalId}`);
  revalidatePath("/rentals");
  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  revalidatePath("/cars");
  redirect(`/rentals/${rentalId}?toast=saved`);
}
