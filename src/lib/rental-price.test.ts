// SEC-02 phase E2 (M1-step2-plan §4.3 D-8, PRD M1-01 AC12): the calculated
// price shared by the rental forms and the Server Actions. All amounts in cents.
import { describe, expect, it } from "vitest";
import {
  carRates,
  dayCount,
  decidePrice,
  editCalculatedPrice,
  sanitizePriceRules,
  standardRentalPrice,
  totalForRate,
  type StoredPrice,
} from "./rental-price";
import { extrasFromCatalog, type ExtraDef } from "./extras";
import type { PriceRule } from "./pricing";

const CAR = "car-1";
const OTHER_CAR = "car-2";
// €45/day, €250/week, €900/month
const rates = { daily: 4500, weekly: 25000, monthly: 90000 };
const rule = (over: Partial<PriceRule>): PriceRule => ({
  id: "r", vehicle_id: null, label: null, start_date: "2026-07-01", end_date: "2026-08-31", adjust_type: "percent", adjust_value: 20, ...over,
});

describe("dayCount — same rule as rentalDays and the form preview", () => {
  it.each([
    ["2026-12-10", "2026-12-13", 3],
    ["2026-12-10", "2026-12-10", 1],
    ["2026-12-31", "2027-01-02", 2],
    ["2026-03-28", "2026-03-30", 2], // DST weekend
  ])("%s → %s = %i", (a, b, n) => expect(dayCount(a, b)).toBe(n));
  it("missing or malformed → 0", () => {
    expect(dayCount("", "2026-12-10")).toBe(0);
    expect(dayCount("10/12/2026", "2026-12-13")).toBe(0);
  });
});

describe("standardRentalPrice", () => {
  it("days × day price when no week/month price is cheaper", () => {
    expect(standardRentalPrice({ rates, rules: [], vehicleId: CAR, pickupDate: "2026-12-10", days: 3 })).toMatchObject({ dailyCents: 4500, totalCents: 13500 });
  });
  it("uses the week price when cheaper (6 days → 1 week)", () => {
    expect(standardRentalPrice({ rates, rules: [], vehicleId: CAR, pickupDate: "2026-12-10", days: 6 }).totalCents).toBe(25000);
  });
  it("applies the price rule in force on the pickup day (season +20%)", () => {
    const r = standardRentalPrice({ rates, rules: [rule({})], vehicleId: CAR, pickupDate: "2026-07-10", days: 2 });
    expect(r.dailyCents).toBe(5400);
    expect(r.totalCents).toBe(10800);
  });
  it("a car-specific rule beats a business-wide one; another car's rule is ignored", () => {
    const rules = [rule({ id: "all", adjust_value: 20 }), rule({ id: "mine", vehicle_id: CAR, adjust_type: "fixed_daily", adjust_value: 3000 }), rule({ id: "theirs", vehicle_id: OTHER_CAR, adjust_value: -90 })];
    expect(standardRentalPrice({ rates, rules, vehicleId: CAR, pickupDate: "2026-07-10", days: 1 }).dailyCents).toBe(3000);
    expect(standardRentalPrice({ rates, rules, vehicleId: OTHER_CAR, pickupDate: "2026-07-10", days: 1 }).dailyCents).toBe(450); // -90% of 4500
  });
  it("0 days (open-ended) → total 0, day price still worked out", () => {
    expect(standardRentalPrice({ rates, rules: [], vehicleId: CAR, pickupDate: "2026-12-10", days: 0 })).toMatchObject({ dailyCents: 4500, totalCents: 0 });
  });
  it("totalForRate keeps the car's week/month prices (same as the form)", () => {
    expect(totalForRate(3, 5000, rates)).toBe(15000);
    expect(totalForRate(7, 5000, rates)).toBe(25000);
    expect(totalForRate(0, 5000, rates)).toBe(0);
  });
  it("carRates: missing/0 week or month = not offered; junk day price = 0", () => {
    expect(carRates({ daily_price_cents: 4500, weekly_price_cents: 0, monthly_price_cents: null })).toEqual({ daily: 4500, weekly: null, monthly: null });
    expect(carRates({ daily_price_cents: "4500" })).toEqual({ daily: 0, weekly: null, monthly: null });
  });
});

const stored = (over: Partial<StoredPrice> = {}): StoredPrice => ({
  vehicleId: CAR, openEnded: false, days: 3, dailyCents: 4000, totalCents: 20000, discountCents: 0, extrasCents: 0, ...over,
});
const noStd = { dailyCents: 0, totalCents: 0, effective: { daily: 0, weekly: null, monthly: null } };

describe("editCalculatedPrice (QA-E-1 / QA-E-2)", () => {
  it("same car and length → the agreed (owner-typed) total is kept, even if the pickup day moved", () => {
    expect(editCalculatedPrice(stored(), { vehicleId: CAR, openEnded: false, days: 3 }, noStd)).toMatchObject({ dailyCents: 4000, totalCents: 20000, basis: "kept", needsOverride: false });
  });
  it("more / fewer days → agreed total ± days × the rental's own day price", () => {
    expect(editCalculatedPrice(stored(), { vehicleId: CAR, openEnded: false, days: 5 }, noStd).totalCents).toBe(28000);
    expect(editCalculatedPrice(stored(), { vehicleId: CAR, openEnded: false, days: 2 }, noStd).totalCents).toBe(16000);
    expect(editCalculatedPrice(stored({ totalCents: 1000 }), { vehicleId: CAR, openEnded: false, days: 1 }, noStd).totalCents).toBe(0);
  });
  it("fixed → open-ended needs pricing.override (the agreed total would be dropped)", () => {
    expect(editCalculatedPrice(stored(), { vehicleId: CAR, openEnded: true, days: 0 }, noStd)).toMatchObject({ totalCents: 0, needsOverride: true });
    expect(editCalculatedPrice(stored({ openEnded: true, totalCents: 0 }), { vehicleId: CAR, openEnded: true, days: 0 }, noStd)).toMatchObject({ totalCents: 0, needsOverride: false });
  });
  it("open-ended → fixed: days × day price + extras (the same sum as markReturned)", () => {
    expect(editCalculatedPrice(stored({ openEnded: true, totalCents: 0, extrasCents: 900 }), { vehicleId: CAR, openEnded: false, days: 4 }, noStd).totalCents).toBe(16900);
  });
  it("another car → its standard price − the discount already given (capped) + stored extras", () => {
    const std = standardRentalPrice({ rates, rules: [], vehicleId: OTHER_CAR, pickupDate: "2026-12-10", days: 3 });
    expect(editCalculatedPrice(stored({ discountCents: 1000, extrasCents: 600 }), { vehicleId: OTHER_CAR, openEnded: false, days: 3 }, std)).toMatchObject({ dailyCents: 4500, totalCents: 13500 - 1000 + 600, basis: "new_car" });
    expect(editCalculatedPrice(stored({ discountCents: 99999 }), { vehicleId: OTHER_CAR, openEnded: false, days: 3 }, std).totalCents).toBe(0);
  });
  it("with a typed day price, the total follows it the same way", () => {
    expect(editCalculatedPrice(stored(), { vehicleId: CAR, openEnded: false, days: 4 }, noStd, 5000).totalCents).toBe(25000);
  });
});

describe("decidePrice (plan D-8, PRD AC12)", () => {
  const calculated = { dailyCents: 4500, totalCents: 13500 };
  it("same as calculated → saved as calculated, nothing to check (anyone)", () => {
    for (const canOverride of [true, false]) {
      expect(decidePrice({ calculated, submitted: { ...calculated }, canOverride, reason: "" })).toEqual({ ok: true, price: calculated, overridden: false, ignored: false, reason: null });
    }
  });
  it("different without the switch → typed price ignored, calculated saved, flagged", () => {
    for (const submitted of [{ dailyCents: 4000, totalCents: 13500 }, { dailyCents: 4500, totalCents: 1 }, { dailyCents: 9999, totalCents: 99999 }]) {
      expect(decidePrice({ calculated, submitted, canOverride: false, reason: "anything" })).toEqual({ ok: true, price: calculated, overridden: false, ignored: true, reason: null });
    }
  });
  it("different with the switch → reason required (blank / spaces refused)", () => {
    for (const reason of [undefined, null, "", "   "]) {
      expect(decidePrice({ calculated, submitted: { dailyCents: 4000, totalCents: 12000 }, canOverride: true, reason })).toEqual({ ok: false, error: "reason_required" });
    }
  });
  it("different with the switch and a reason → saved as typed; reason trimmed and capped", () => {
    const r = decidePrice({ calculated, submitted: { dailyCents: 4000, totalCents: 12000 }, canOverride: true, reason: `  ${"x".repeat(400)} ` });
    expect(r).toMatchObject({ ok: true, price: { dailyCents: 4000, totalCents: 12000 }, overridden: true });
    expect(r.ok && r.reason!.length).toBe(300);
  });
  it("a change that needs the switch (fixed → open-ended) is refused without it, never 'ignored' into a half state", () => {
    const calc = { dailyCents: 4000, totalCents: 0, needsOverride: true };
    expect(decidePrice({ calculated: calc, submitted: { dailyCents: 4000, totalCents: 0 }, canOverride: false, reason: "x" })).toEqual({ ok: false, error: "not_allowed" });
    expect(decidePrice({ calculated: calc, submitted: { dailyCents: 4000, totalCents: 0 }, canOverride: true, reason: "" })).toEqual({ ok: false, error: "reason_required" });
    expect(decidePrice({ calculated: calc, submitted: { dailyCents: 4000, totalCents: 0 }, canOverride: true, reason: "long trip" })).toMatchObject({ ok: true, overridden: true });
  });
});

describe("sanitizePriceRules", () => {
  it("keeps well-formed rows only", () => {
    const rows = [
      rule({ id: "ok" }),
      { id: "no-start", adjust_type: "percent", adjust_value: 10 },
      { ...rule({}), id: "bad-type", adjust_type: "magic" },
      { ...rule({}), id: "bad-value", adjust_value: "abc" },
      { ...rule({}), id: "bad-end", end_date: "31/08/2026" },
      null,
    ];
    expect(sanitizePriceRules(rows).map((r) => r.id)).toEqual(["ok"]);
    expect(sanitizePriceRules(null)).toEqual([]);
  });
});

describe("extrasFromCatalog (known issues #52, #60)", () => {
  const catalog: ExtraDef[] = [
    { id: "gps", name: "GPS", kind: "per_day", unit_cents: 300 },
    { id: "clean", name: "Cleaning", kind: "flat", unit_cents: 1500 },
  ];
  it("price, name and kind come from the catalog, never from the form", () => {
    const r = extrasFromCatalog([{ id: "gps", qty: 3, unit_cents: 1, name: "FREE", kind: "flat", amount_cents: 1 }], catalog);
    expect(r).toEqual({ ok: true, items: [{ name: "GPS", kind: "per_day", unit_cents: 300, qty: 3, amount_cents: 900 }] });
  });
  it("#60: a flat extra with quantity 0 is stored as the qty it is charged for (1)", () => {
    expect(extrasFromCatalog([{ id: "clean", qty: 0 }], catalog)).toEqual({ ok: true, items: [{ name: "Cleaning", kind: "flat", unit_cents: 1500, qty: 1, amount_cents: 1500 }] });
  });
  it("unknown / another business's / missing id, duplicates or junk → not ok", () => {
    expect(extrasFromCatalog([{ id: "foreign", qty: 1 }], catalog)).toEqual({ ok: false });
    expect(extrasFromCatalog([{ name: "GPS", qty: 1, unit_cents: 300 }], catalog)).toEqual({ ok: false });
    expect(extrasFromCatalog([{ id: "gps", qty: 1 }, { id: "gps", qty: 1 }], catalog)).toEqual({ ok: false });
    expect(extrasFromCatalog("x", catalog)).toEqual({ ok: false });
  });
  it("per-day qty 0 → dropped; qty capped; negative → 0", () => {
    expect(extrasFromCatalog([{ id: "gps", qty: 0 }], catalog)).toEqual({ ok: true, items: [] });
    expect(extrasFromCatalog([{ id: "gps", qty: 1e9 }], catalog)).toMatchObject({ ok: true, items: [{ qty: 1000, amount_cents: 300000 }] });
    expect(extrasFromCatalog([{ id: "gps", qty: -5 }], catalog)).toEqual({ ok: true, items: [] });
  });
});
