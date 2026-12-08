// SEC-02 phase E2 (M1-step2-plan §4.3 / D-8, PDR-0008 D2b, PRD M1-01 AC12):
// the ONE "calculated price" of a back-office rental, shared by the rental
// forms (preview) and the Server Actions (authoritative). Pure — no Next,
// React or Supabase imports — so PRC-00 can reuse it for the public site and
// every rule is unit-tested (rental-price.test.ts).
//
// Built only from src/lib/pricing.ts (applicablePriceRule → effectiveRates →
// bestPrice), i.e. the exact chain the new-rental form already used.
//
// Words used below:
// - "standard price": what the car costs for these dates by the business's own
//   prices (car day/week/month price + the price rule in force on the pickup day).
// - "calculated price": what the rental should cost if nobody types a price.
//   New rental → the standard price. Edit → keeps the agreed price and only moves
//   it for what changed (see editCalculatedPrice).
// - "override": a saved price different from the calculated one. Needs the
//   `pricing.override` switch and a reason (decidePrice).

import { applicablePriceRule, bestPrice, effectiveRates, type PriceRule, type Rates } from "./pricing";
import { evalPromo, type PromoRow } from "./promo";

export type Money = { dailyCents: number; totalCents: number };

function int(v: unknown): number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Days charged between two calendar dates "YYYY-MM-DD" — at least 1. Same rule
 * as `rentalDays` (format.ts, known issue #54) and the forms' preview: calendar
 * days, times ignored. Returns 0 when a date is missing or malformed.
 */
export function dayCount(pickupDate: string, returnDate: string): number {
  const a = DATE_RE.exec(String(pickupDate ?? ""));
  const b = DATE_RE.exec(String(returnDate ?? ""));
  if (!a || !b) return 0;
  const da = Date.UTC(+a[1], +a[2] - 1, +a[3]);
  const db = Date.UTC(+b[1], +b[2] - 1, +b[3]);
  if (Number.isNaN(da) || Number.isNaN(db)) return 0;
  return Math.max(1, Math.round((db - da) / 86_400_000));
}

/** Normalises a car's stored prices (cents). Missing/invalid weekly or monthly = not offered. */
export function carRates(car: { daily_price_cents?: unknown; weekly_price_cents?: unknown; monthly_price_cents?: unknown }): Rates {
  const w = int(car.weekly_price_cents);
  const m = int(car.monthly_price_cents);
  return { daily: int(car.daily_price_cents), weekly: w > 0 ? w : null, monthly: m > 0 ? m : null };
}

/** The car's prices on `pickupDate` after the price rule in force (if any). */
export function ratesOn(rates: Rates, rules: PriceRule[], vehicleId: string, pickupDate: string): Rates {
  return effectiveRates(rates, applicablePriceRule(Array.isArray(rules) ? rules : [], vehicleId, pickupDate));
}

/**
 * Rental price (before discount code and extras) for `days` at a day price of
 * `dailyCents`, keeping the car's week/month prices — exactly what the form
 * fills in when the day price is left as calculated or changed.
 */
export function totalForRate(days: number, dailyCents: number, eff: Rates): number {
  if (days <= 0) return 0;
  return bestPrice(days, int(dailyCents), eff.weekly ?? 0, eff.monthly ?? 0).cents;
}

export type StandardPriceInput = {
  rates: Rates;
  rules: PriceRule[];
  vehicleId: string;
  /** The submitted pickup day "YYYY-MM-DD" (as the form sends it). */
  pickupDate: string;
  days: number;
};

/** Standard price for a car and dates: day price + total (before discount code and extras). */
export function standardRentalPrice(i: StandardPriceInput): Money & { effective: Rates; months: number; weeks: number; days: number } {
  const eff = ratesOn(i.rates, i.rules, i.vehicleId, i.pickupDate);
  const bp = i.days > 0 ? bestPrice(i.days, eff.daily, eff.weekly ?? 0, eff.monthly ?? 0) : { cents: 0, months: 0, weeks: 0, days: 0 };
  return { dailyCents: eff.daily, totalCents: bp.cents, effective: eff, months: bp.months, weeks: bp.weeks, days: bp.days };
}

// ---------------------------------------------------------------------------
// Edit / extend

/** What is stored on the rental today (the price that was agreed). */
export type StoredPrice = {
  vehicleId: string;
  openEnded: boolean;
  /** Days of the stored period (rentalDays(pickup_at, return_at)). Ignored when open-ended. */
  days: number;
  dailyCents: unknown;
  /** Full total as stored: after the discount code, extras included. */
  totalCents: unknown;
  discountCents: unknown;
  extrasCents: number;
};

export type EditTarget = { vehicleId: string; openEnded: boolean; days: number };

export type CalculatedPrice = Money & {
  /**
   * True when the change itself can only be made with `pricing.override`
   * (a fixed-price rental turned into an open-ended one: the agreed total is
   * dropped and the price is worked out only at return — QA-E-1).
   */
  needsOverride: boolean;
  basis: "kept" | "days_changed" | "closed" | "open_ended" | "new_car";
};

/**
 * The calculated price after an edit (or an extension = edit of the return
 * date only). Decided by Backend for SEC-02 E2 (QA-E-2):
 * - same car, fixed → fixed: the agreed total is KEPT and only moves by the
 *   added/removed days × the rental's own day price. Changing only the pickup
 *   day (same length) keeps the price.
 * - open-ended → fixed (closing it): days × the rental's day price + its
 *   extras — the same sum `markReturned` uses.
 * - open-ended → open-ended: total stays 0, day price kept.
 * - fixed → open-ended: needs `pricing.override` (see `needsOverride`).
 * - another car: the standard price of that car for the new dates, minus the
 *   discount already given (as an amount, capped), plus the stored extras.
 *
 * `rateCents` (optional): the day price the user typed — the total is then
 * worked out the same way with that day price (used when the total field is
 * empty, and for the form's live preview). Without it: the stored day price
 * (same car) or the car's standard day price (another car).
 */
export function editCalculatedPrice(
  stored: StoredPrice,
  target: EditTarget,
  standard: Money & { effective: Rates },
  rateCents?: number,
): CalculatedPrice {
  const sameCar = stored.vehicleId === target.vehicleId;
  const storedDaily = int(stored.dailyCents);
  const storedTotal = int(stored.totalCents);
  const extras = int(stored.extrasCents);
  const baseDaily = sameCar ? storedDaily : standard.dailyCents;
  const rate = rateCents === undefined ? baseDaily : int(rateCents);

  if (target.openEnded) {
    return { dailyCents: rate, totalCents: 0, needsOverride: !stored.openEnded, basis: "open_ended" };
  }
  if (!sameCar) {
    const base = rateCents === undefined ? standard.totalCents : totalForRate(target.days, rate, standard.effective);
    const discount = Math.min(int(stored.discountCents), base);
    return { dailyCents: rate, totalCents: base - discount + extras, needsOverride: false, basis: "new_car" };
  }
  if (stored.openEnded) {
    return { dailyCents: rate, totalCents: Math.max(0, target.days * rate + extras), needsOverride: false, basis: "closed" };
  }
  const delta = target.days - Math.max(0, Math.round(stored.days || 0));
  if (delta === 0 && rate === storedDaily) {
    return { dailyCents: rate, totalCents: storedTotal, needsOverride: false, basis: "kept" };
  }
  return {
    dailyCents: rate,
    totalCents: Math.max(0, storedTotal + delta * rate),
    needsOverride: false,
    basis: delta === 0 ? "kept" : "days_changed",
  };
}

// ---------------------------------------------------------------------------
// The decision (create and edit)

export const PRICE_REASON_MAX = 300;

export type PriceDecisionInput = {
  calculated: Money & { needsOverride?: boolean };
  /** What the form sent, already parsed and filled (empty total → worked out from the typed day price). */
  submitted: Money;
  /** The user has `pricing.override`. */
  canOverride: boolean;
  /** The reason typed by the user (raw). */
  reason: unknown;
};

export type PriceDecision =
  | {
      ok: true;
      price: Money;
      /** The saved price differs from the calculated one (user with the switch, reason given). */
      overridden: boolean;
      /** The user sent a different price without the switch; it was ignored (tamper signal). */
      ignored: boolean;
      reason: string | null;
    }
  | { ok: false; error: "reason_required" | "not_allowed" };

/**
 * - Same as calculated → saved as calculated, nothing to check.
 * - Different, without the switch → the typed price is ignored and the
 *   calculated price is saved (plan D-8); a change that cannot be "ignored"
 *   into a coherent rental (fixed → open-ended) is refused instead.
 * - Different, with the switch → saved as typed, but only with a reason
 *   (PRD AC12 — owners too).
 */
export function decidePrice(i: PriceDecisionInput): PriceDecision {
  const calc = { dailyCents: int(i.calculated.dailyCents), totalCents: int(i.calculated.totalCents) };
  const sub = { dailyCents: int(i.submitted.dailyCents), totalCents: int(i.submitted.totalCents) };
  const differs = !!i.calculated.needsOverride || sub.dailyCents !== calc.dailyCents || sub.totalCents !== calc.totalCents;
  const reason = typeof i.reason === "string" ? i.reason.trim().slice(0, PRICE_REASON_MAX) : "";

  if (!differs) return { ok: true, price: calc, overridden: false, ignored: false, reason: null };
  if (!i.canOverride) {
    if (i.calculated.needsOverride) return { ok: false, error: "not_allowed" };
    return { ok: true, price: calc, overridden: false, ignored: true, reason: null };
  }
  if (!reason) return { ok: false, error: "reason_required" };
  return { ok: true, price: sub, overridden: true, ignored: false, reason };
}

/** Keeps only well-formed price-rule rows (anything else is ignored, never guessed). */
export function sanitizePriceRules(rows: unknown): PriceRule[] {
  if (!Array.isArray(rows)) return [];
  const out: PriceRule[] = [];
  for (const r of rows as any[]) {
    if (!r || typeof r !== "object") continue;
    if (typeof r.start_date !== "string" || !DATE_RE.test(r.start_date)) continue;
    if (r.end_date != null && (typeof r.end_date !== "string" || !DATE_RE.test(r.end_date))) continue;
    if (r.adjust_type !== "percent" && r.adjust_type !== "fixed_daily") continue;
    const v = Number(r.adjust_value);
    if (!Number.isFinite(v)) continue;
    if (r.vehicle_id != null && typeof r.vehicle_id !== "string") continue;
    out.push({
      id: String(r.id ?? ""),
      vehicle_id: r.vehicle_id ?? null,
      label: typeof r.label === "string" ? r.label : null,
      start_date: r.start_date,
      end_date: r.end_date ?? null,
      adjust_type: r.adjust_type,
      adjust_value: v,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Discount code (PRC-00): one rule for the back office and the public site.

/** The code as typed → the stored form (trimmed, upper case). Empty = no code. */
export function normalizePromoCode(v: unknown): string {
  return typeof v === "string" ? v.trim().toUpperCase() : "";
}

/**
 * Discount on the rental price (before extras — extras are never discounted).
 * No code, no row, a code that does not apply, or a price of 0 → no discount.
 */
export function applyPromo(
  baseCents: number,
  code: string,
  row: PromoRow | null | undefined,
  today: string,
): { discountCents: number; promoCode: string | null } {
  const base = int(baseCents);
  if (!code || !row || base <= 0) return { discountCents: 0, promoCode: null };
  const ev = evalPromo(row, base, today);
  if (!ev.ok || ev.discountCents <= 0) return { discountCents: 0, promoCode: null };
  return { discountCents: Math.min(int(ev.discountCents), base), promoCode: code };
}
