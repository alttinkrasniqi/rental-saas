// SEC-02 phase E2 (M1-step2-plan §4.3): loads what the calculated price needs —
// the car's own prices and the business's price rules — with the caller's RLS
// client, always scoped by business_id. Server only; NOT a "use server" file
// (no browser entry point). PRC-00 reuses it for the public site with the
// admin client and an explicit business id.
import { applicablePriceRule, type Rates, type PriceRule } from "./pricing";
import { applyPromo, carRates, sanitizePriceRules, standardRentalPrice } from "./rental-price";
import { extrasFromCatalog, extrasSum, type ExtraDef, type ExtraItem } from "./extras";
import type { PromoRow } from "./promo";

// Minimal structural type (Supabase client or a test stub).
type Q = any;
export type PricingDb = { from(table: string): Q };

export type RentalPricing = { ok: true; rates: Rates; rules: PriceRule[] } | { ok: false };

/**
 * Fails closed: an unreadable car, a car of another business or a car without
 * a valid day price → `{ ok: false }` (the action refuses and asks to retry);
 * never a price of 0 by accident.
 */
export async function loadRentalPricing(db: PricingDb, businessId: string, vehicleId: string): Promise<RentalPricing> {
  try {
    const [car, rules] = await Promise.all([
      db
        .from("vehicles")
        .select("id, daily_price_cents, weekly_price_cents, monthly_price_cents")
        .eq("id", vehicleId)
        .eq("business_id", businessId)
        .maybeSingle(),
      db
        .from("price_rules")
        .select("id, vehicle_id, label, start_date, end_date, adjust_type, adjust_value")
        .eq("business_id", businessId),
    ]);
    if (car?.error || !car?.data || rules?.error) return { ok: false };
    const d = (car.data as any).daily_price_cents;
    if (typeof d !== "number" || !Number.isSafeInteger(d) || d < 0) return { ok: false };
    return { ok: true, rates: carRates(car.data as any), rules: sanitizePriceRules(rules.data) };
  } catch {
    return { ok: false };
  }
}

/** The business's active extras catalog (known issue #52). Fails closed. */
export async function loadExtrasCatalog(db: PricingDb, businessId: string): Promise<{ ok: true; catalog: ExtraDef[] } | { ok: false }> {
  try {
    const r = await db.from("rental_extras").select("id, name, kind, unit_cents").eq("business_id", businessId).eq("active", true);
    if (r?.error) return { ok: false };
    return { ok: true, catalog: (Array.isArray(r?.data) ? r.data : []) as ExtraDef[] };
  } catch {
    return { ok: false };
  }
}

// ---------------------------------------------------------------------------
// PRC-00 (M1-step3-plan §4.2): the parts of the price added on top of the car
// price — discount code and extras — and the full quote used by the public
// site. The back office's createRental uses `priceAddOns` after its own
// override decision, the public site uses `quoteRental`; both therefore add the
// code and the extras the same way.

type PromoHit = PromoRow & { id: string };

/** The business's discount code row (always scoped by business_id). Unknown / unreadable → null (no discount). */
export async function loadPromo(db: PricingDb, businessId: string, code: string): Promise<PromoHit | null> {
  if (!code) return null;
  try {
    const r = await db.from("promo_codes").select("*").eq("business_id", businessId).eq("code", code).maybeSingle();
    if (r?.error || !r?.data) return null;
    return r.data as PromoHit;
  } catch {
    return null;
  }
}

export type AddOnsError = "price_unavailable" | "extras_changed";
export type AddOns = {
  discountCents: number;
  promoCode: string | null;
  /** The code row that gave the discount (the caller counts the redemption). */
  promoRow: PromoHit | null;
  extras: ExtraItem[];
  extrasCents: number;
};

/**
 * Discount code on `baseCents` (the car price) + extras priced from the
 * business's own active catalog. `extrasRaw` is the parsed `[{ id, qty }]` the
 * form sent: names, kinds and prices it carries are ignored. Not an array, or
 * an id outside this business's active catalog → `extras_changed` (never
 * silently dropped); catalog unreadable → `price_unavailable` (fails closed).
 */
export async function priceAddOns(
  db: PricingDb,
  businessId: string,
  i: { baseCents: number; promoCode: string; extrasRaw: unknown; today: string },
): Promise<({ ok: true } & AddOns) | { ok: false; error: AddOnsError }> {
  let promoRow: PromoHit | null = null;
  let promo: { discountCents: number; promoCode: string | null } = { discountCents: 0, promoCode: null };
  if (i.promoCode && i.baseCents > 0) {
    const row = await loadPromo(db, businessId, i.promoCode);
    promo = applyPromo(i.baseCents, i.promoCode, row, i.today);
    if (promo.promoCode) promoRow = row;
  }

  let extras: ExtraItem[] = [];
  if (i.extrasRaw !== null && i.extrasRaw !== undefined) {
    if (!Array.isArray(i.extrasRaw)) return { ok: false, error: "extras_changed" };
    if (i.extrasRaw.length > 0) {
      const cat = await loadExtrasCatalog(db, businessId);
      if (!cat.ok) return { ok: false, error: "price_unavailable" };
      const picked = extrasFromCatalog(i.extrasRaw, cat.catalog);
      if (!picked.ok) return { ok: false, error: "extras_changed" };
      extras = picked.items;
    }
  }
  return { ok: true, discountCents: promo.discountCents, promoCode: promo.promoCode, promoRow, extras, extrasCents: extrasSum(extras) };
}

/**
 * What was priced and by which rules — returned to the action with every
 * quote. Plain JSON (snake_case) so the booking request can store it as is
 * once its table exists (BKG-01a `booking_requests.quote`). Server-side only:
 * it names the price rule, which is not shown to the public.
 */
export type RentalQuote = {
  version: 1;
  vehicle_id: string;
  /** Pickup day "YYYY-MM-DD" the price rule was chosen by. */
  pickup_date: string;
  days: number;
  /** Day the discount code was checked on. */
  priced_on: string;
  car_rates: Rates;
  price_rule: { id: string; label: string | null; adjust_type: PriceRule["adjust_type"]; adjust_value: number } | null;
  effective_rates: Rates;
  /** How the car price was made up (months / weeks / days charged). */
  blocks: { months: number; weeks: number; days: number };
  daily_cents: number;
  /** Car price for the dates (before the discount code and extras). */
  base_cents: number;
  promo_code: string | null;
  discount_cents: number;
  extras: ExtraItem[];
  extras_cents: number;
  /** base − discount + extras: what the request stores and approval honours. */
  total_cents: number;
};

/**
 * The full price of a fixed-date rental of a business's car, worked out only
 * from what the server reads (car prices, price rules, discount code, extras
 * catalog). Client-sent prices are never an input. Fails closed.
 */
export async function quoteRental(
  db: PricingDb,
  businessId: string,
  i: { vehicleId: string; pickupDate: string; days: number; promoCode: string; extrasRaw: unknown; today: string },
): Promise<{ ok: true; quote: RentalQuote; promoRow: PromoHit | null } | { ok: false; error: AddOnsError }> {
  if (!i.vehicleId || !i.pickupDate || !(i.days > 0)) return { ok: false, error: "price_unavailable" };
  const pricing = await loadRentalPricing(db, businessId, i.vehicleId);
  if (!pricing.ok) return { ok: false, error: "price_unavailable" };
  const std = standardRentalPrice({ rates: pricing.rates, rules: pricing.rules, vehicleId: i.vehicleId, pickupDate: i.pickupDate, days: i.days });
  const add = await priceAddOns(db, businessId, { baseCents: std.totalCents, promoCode: i.promoCode, extrasRaw: i.extrasRaw, today: i.today });
  if (!add.ok) return add;
  const rule = applicablePriceRule(pricing.rules, i.vehicleId, i.pickupDate);
  const quote: RentalQuote = {
    version: 1,
    vehicle_id: i.vehicleId,
    pickup_date: i.pickupDate,
    days: i.days,
    priced_on: i.today,
    car_rates: pricing.rates,
    price_rule: rule ? { id: rule.id, label: rule.label, adjust_type: rule.adjust_type, adjust_value: rule.adjust_value } : null,
    effective_rates: std.effective,
    blocks: { months: std.months, weeks: std.weeks, days: std.days },
    daily_cents: std.dailyCents,
    base_cents: std.totalCents,
    promo_code: add.promoCode,
    discount_cents: add.discountCents,
    extras: add.extras,
    extras_cents: add.extrasCents,
    total_cents: Math.max(0, std.totalCents - add.discountCents) + add.extrasCents,
  };
  return { ok: true, quote, promoRow: add.promoRow };
}
