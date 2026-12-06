// SEC-02 phase E2 (M1-step2-plan §4.3): loads what the calculated price needs —
// the car's own prices and the business's price rules — with the caller's RLS
// client, always scoped by business_id. Server only; NOT a "use server" file
// (no browser entry point). PRC-00 reuses it for the public site with the
// admin client and an explicit business id.
import type { Rates, PriceRule } from "./pricing";
import { carRates, sanitizePriceRules } from "./rental-price";
import type { ExtraDef } from "./extras";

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
