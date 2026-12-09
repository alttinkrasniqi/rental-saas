"use server";

// SEC-02 phase E (plan §4.5 row 17, F-2, known issue #31, QA-D-3) and E2
// (plan §4.3 D-8, PRD M1-01 AC12, QA-E-1/2/3).
//
// Order: authorize("rentals") → the rental, car and client must be this
// business's → dates → overlap + maintenance (QA-E-3) → price → deposit → save.
//
// Price (rental-price.ts): the server works out the CALCULATED price for the
// edit — same car and length keeps the agreed price; more/fewer days move it by
// the rental's own day price; another car → that car's standard price. A
// different price needs `pricing.override` AND a reason (owners too); without
// the switch the typed price is ignored and the calculated one is saved.
// Turning a fixed-price rental into an open-ended one needs the switch (QA-E-1).
// Deposit (rental-edit-rules.ts): raised → `payments.record`, lowered →
// `payments.refund`, never below what was already returned or kept.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorize, isAuthzError, type AuthzContext } from "@/lib/authorize";
import { actionErrorMessage } from "@/lib/action-errors";
import { logAudit } from "@/lib/audit";
import { rentalDays } from "@/lib/format";
import { isOverlapViolation } from "@/lib/db-errors";
import { extrasSum } from "@/lib/extras";
import { parseIsoDate, parseOptionalAmountCents, sumCents } from "@/lib/money-rules";
import { editDepositNeeds } from "@/lib/rental-edit-rules";
import { decidePrice, editCalculatedPrice, standardRentalPrice } from "@/lib/rental-price";
import { loadRentalPricing } from "@/lib/rental-price.server";
import { bookingDay, checkCarWindow, logPriceDecision, parseExpectedReturn, selectWithExpectedReturn } from "@/lib/rental-guards.server";
import type { Switch } from "@/lib/permissions";
import { getT } from "@/lib/i18n/server";
import type { EditState } from "../edit-rental-form";

function combine(dateStr: string, timeStr: string, fallbackTime: string): Date | null {
  if (!dateStr) return null;
  const t = timeStr || fallbackTime;
  const d = new Date(`${dateStr}T${t}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// i18n keys (src/lib/i18n/dict.ts); translated on the server because the form
// renders `state.error` as-is.
const OVERLAP_MSG = "This car is already booked for those dates{who}. Pick different dates or another car.";
const MAINTENANCE_MSG = "This car is blocked for maintenance on those days. Pick different dates or another car.";
// BKG-03a
const AVAILABILITY_READ_MSG = "Could not check if the car is free. Please try again.";
const EXPECTED_RETURN_MSG = "The expected return must be a date after the pickup.";
const PRICE_LOAD_MSG = "Could not calculate the price. Please try again.";
const PRICE_REASON_MSG = "Write a reason for the price change.";
const SWITCH_MSG: Record<Switch, string> = {
  "pricing.override": "You're not allowed to change the price. Keep the price as it was, or ask the owner.",
  "payments.record": "You're not allowed to take a deposit. Ask the owner.",
  "payments.refund": "You're not allowed to lower the deposit. To give it back, the owner or a manager records it in the Deposit section.",
  "rentals.void": "You're not allowed to do this. If you need it, ask the owner.",
  "requests.decide": "You're not allowed to do this. If you need it, ask the owner.",
  "finance.write": "You're not allowed to do this. If you need it, ask the owner.",
};
const DEPOSIT_BELOW_MOVED = "The deposit can't be lower than what was already returned or kept. Nothing was changed.";

export async function updateRentalAction(_prev: EditState, formData: FormData): Promise<EditState> {
  const id = String(formData.get("id") || "");
  const clientId = String(formData.get("client_id") || "");
  const vehicleId = String(formData.get("vehicle_id") || "");

  let ctx: AuthzContext;
  try {
    ctx = await authorize("rentals", { action: "updateRentalAction" });
    await ctx.assertOwns("rentals", id);
    if (vehicleId) await ctx.assertOwns("vehicles", vehicleId);
    if (clientId) await ctx.assertOwns("clients", clientId);
  } catch (e) {
    const error = await actionErrorMessage(e);
    if (error) return { error };
    throw e;
  }
  const t = await getT();
  if (!clientId) return { error: t("Please choose a client.") };
  if (!vehicleId) return { error: t("Please choose a car.") };

  const supabase = await createClient();
  const openEnded = !!formData.get("open_ended");

  const pickup = combine(String(formData.get("pickup_date") || ""), String(formData.get("pickup_time") || ""), "09:00");
  if (!pickup) return { error: t("Please choose a pickup date.") };

  let ret: Date;
  let expectedReturn: Date | null = null;
  if (openEnded) {
    ret = pickup;
    // BKG-03a: optional expected return; without one the car stays blocked until returned.
    const exp = parseExpectedReturn(formData.get("expected_return_date"), formData.get("expected_return_time"), pickup);
    if (!exp.ok) return { error: t(EXPECTED_RETURN_MSG) };
    expectedReturn = exp.value;
  } else {
    const parsed = combine(String(formData.get("return_date") || ""), String(formData.get("return_time") || ""), "18:00");
    if (!parsed) return { error: t("Please choose a return date (or turn on the flexible option).") };
    if (parsed <= pickup) return { error: t("The return date must be after the pickup date.") };
    ret = parsed;
  }

  // BKG-03a (ADR-0005) + QA-E-3: the SAME two checks for fixed and open-ended
  // rentals, excluding this rental itself: another open rental on the car (an
  // open-ended one blocks until its expected return, or until returned), then
  // maintenance. VEH-00a (#41): compared on the local days typed in the form.
  const pickupDay = bookingDay(formData.get("pickup_date"), pickup);
  const free = await checkCarWindow(supabase, ctx.businessId, vehicleId, {
    pickup,
    pickupDay,
    end: openEnded ? expectedReturn : ret,
    endDay: openEnded
      ? expectedReturn
        ? bookingDay(formData.get("expected_return_date"), expectedReturn)
        : null
      : bookingDay(formData.get("return_date"), ret),
    excludeId: id,
  });
  if (!free.ok) {
    if (free.reason === "overlap") return { error: t(OVERLAP_MSG, { who: free.who }) };
    if (free.reason === "maintenance") return { error: t(MAINTENANCE_MSG) };
    return { error: t(AVAILABILITY_READ_MSG) };
  }

  // Current state: the agreed price (for the calculated price), the deposit
  // rules, and the current car (for the calculated price).
  const [curRes, movesRes] = await Promise.all([
    selectWithExpectedReturn(
      (cols) => supabase.from("rentals").select(cols).eq("id", id).eq("business_id", ctx.businessId).maybeSingle(),
      "vehicle_id, status, open_ended, pickup_at, return_at, extras, daily_rate_cents, total_cents, discount_cents, deposit_cents",
    ),
    supabase.from("deposit_transactions").select("amount_cents").eq("rental_id", id).eq("business_id", ctx.businessId),
  ]);
  if (curRes.error || !curRes.data || movesRes.error) return { error: t("Could not save the rental. Please try again.") };
  const cur = curRes.data as any;

  // Money: parsed on the server; invalid input is refused, never read as 0.
  const rateField = String(formData.get("daily_rate") ?? "").trim();
  const totalField = String(formData.get("total") ?? "").trim();
  const rateIn = parseOptionalAmountCents(rateField);
  const totalIn = parseOptionalAmountCents(totalField);
  // The deposit field is not rendered when deposits are off and none was
  // taken: a missing field means "unchanged", an emptied field means 0.
  const depositRaw = formData.get("deposit");
  const depositIn = depositRaw === null ? { ok: true as const, cents: typeof cur.deposit_cents === "number" ? cur.deposit_cents : 0 } : parseOptionalAmountCents(depositRaw);
  if (!rateIn.ok || !totalIn.ok || !depositIn.ok) return { error: t("Enter a valid amount.") };

  // The calculated price for this edit (rental-price.ts). Another car needs
  // its standard price (car prices + price rule on the new pickup day).
  const days = openEnded ? 0 : rentalDays(pickup, ret);
  const stored = {
    vehicleId: String(cur.vehicle_id ?? ""),
    openEnded: !!cur.open_ended,
    days: cur.open_ended ? 0 : rentalDays(cur.pickup_at, cur.return_at),
    dailyCents: cur.daily_rate_cents,
    totalCents: cur.total_cents,
    discountCents: cur.discount_cents,
    extrasCents: extrasSum((cur.extras as any) ?? []),
  };
  const target = { vehicleId, openEnded, days };
  let std = { dailyCents: 0, totalCents: 0, effective: { daily: 0, weekly: null as number | null, monthly: null as number | null } };
  if (stored.vehicleId !== vehicleId) {
    const pricing = await loadRentalPricing(supabase, ctx.businessId, vehicleId);
    if (!pricing.ok) return { error: t(PRICE_LOAD_MSG) };
    std = standardRentalPrice({ rates: pricing.rates, rules: pricing.rules, vehicleId, pickupDate: parseIsoDate(formData.get("pickup_date")) ?? "", days });
  }
  const calc = editCalculatedPrice(stored, target, std);
  const typedRate = rateField ? rateIn.cents : calc.dailyCents;
  // Open-ended: no total until return. Empty total field: worked out from the typed day price.
  const typedTotal = openEnded ? 0 : totalField ? totalIn.cents : editCalculatedPrice(stored, target, std, typedRate).totalCents;
  const priced = decidePrice({
    calculated: calc,
    submitted: { dailyCents: typedRate, totalCents: typedTotal },
    canOverride: ctx.can("pricing.override"),
    reason: formData.get("price_reason"),
  });
  if (!priced.ok) {
    if (priced.error === "reason_required") return { error: t(PRICE_REASON_MSG) };
    // Second guard: logs the refusal for the owner like any other.
    try {
      await authorize("pricing.override", { action: "updateRentalAction" });
    } catch {}
    return { error: t(SWITCH_MSG["pricing.override"]) };
  }
  const dailyRateCents = priced.price.dailyCents;
  const totalCents = openEnded ? 0 : priced.price.totalCents;
  const depositCents = depositIn.cents;

  const verdict = editDepositNeeds({
    beforeDepositCents: cur.deposit_cents,
    afterDepositCents: depositCents,
    depositMovedCents: sumCents((movesRes.data ?? []) as any[]),
  });
  if (!verdict.ok) return { error: t(DEPOSIT_BELOW_MOVED) };
  for (const sw of verdict.needs) {
    // Second guard per switch: refusals are logged for the owner like any other.
    try {
      await authorize(sw, { action: "updateRentalAction" });
    } catch (e) {
      if (isAuthzError(e) && (e.code === "FORBIDDEN" || e.code === "OWNER_ONLY")) return { error: t(SWITCH_MSG[sw]) };
      const error = await actionErrorMessage(e);
      if (error) return { error };
      throw e;
    }
  }

  const method = String(formData.get("payment_method") || "").trim().slice(0, 40) || null;
  const notes = String(formData.get("notes") || "").trim() || null;

  const { data: updated, error } = await supabase
    .from("rentals")
    .update({
      client_id: clientId,
      vehicle_id: vehicleId,
      open_ended: openEnded,
      pickup_at: pickup.toISOString(),
      return_at: ret.toISOString(),
      // BKG-03a: set while open-ended, cleared otherwise. Not sent at all when the
      // column does not exist yet (migration not applied) and nothing was entered.
      ...(curRes.hasColumn || expectedReturn
        ? { expected_return_at: openEnded && expectedReturn ? expectedReturn.toISOString() : null }
        : {}),
      daily_rate_cents: dailyRateCents,
      total_cents: totalCents,
      deposit_cents: depositCents,
      payment_method: method,
      notes,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("business_id", ctx.businessId)
    .select("id");
  if (error || !Array.isArray(updated) || updated.length !== 1) {
    // DB guard (rentals_no_overlap) caught a booking that raced past the check.
    if (isOverlapViolation(error)) return { error: t(OVERLAP_MSG, { who: "" }) };
    console.error("[rentals] edit failed:", error?.code ?? "no row");
    return { error: t("Could not save the rental. Please try again.") };
  }

  // Any money change is in the activity log (before → after), whoever made it.
  const moneyChanged =
    dailyRateCents !== cur.daily_rate_cents || totalCents !== cur.total_cents || depositCents !== cur.deposit_cents;
  if (moneyChanged) {
    await logAudit({
      action: "rental_money_edited",
      entity: "rental",
      entityId: id,
      ctx,
      metadata: {
        at: "edit",
        daily_rate_cents: [cur.daily_rate_cents ?? null, dailyRateCents],
        total_cents: [cur.total_cents ?? null, totalCents],
        deposit_cents: [cur.deposit_cents ?? null, depositCents],
      },
    });
  }
  await logPriceDecision(ctx, id, "edit", priced, { dailyCents: calc.dailyCents, totalCents: openEnded ? 0 : calc.totalCents }, { dailyCents: typedRate, totalCents: typedTotal });

  // VEH-00a (ADR-0005): no `vehicles.status` writes — both cars' badges are
  // calculated from their rentals.

  revalidatePath(`/rentals/${id}`);
  revalidatePath("/rentals");
  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  redirect(`/rentals/${id}?toast=saved`);
}
