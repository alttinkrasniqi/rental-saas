// Characterisation tests for src/lib/pricing.ts (FND-02 phase 1, M1-step2-plan §3.3).
// They pin down TODAY's behaviour so later pricing work (PRC-00/PRC-01) cannot change
// a price by accident. All amounts are integer cents.
import { describe, expect, it } from "vitest";
import { applicablePriceRule, bestPrice, effectiveRates, type PriceRule, type Rates } from "./pricing";

// Fixture car: €30/day, €175/week (cheaper than 6 days), €600/month (cheaper than 20 days).
const DAY = 3000;
const WEEK = 17500;
const MONTH = 60000;

describe("bestPrice — daily rate only", () => {
  it.each([1, 6, 7, 8, 13, 14, 29, 30, 31, 60])("%i days = days x daily", (days) => {
    expect(bestPrice(days, DAY)).toEqual({ cents: days * DAY, months: 0, weeks: 0, days });
  });

  it("weekly/monthly of 0 or null mean 'not offered'", () => {
    expect(bestPrice(7, DAY, 0, 0)).toEqual({ cents: 7 * DAY, months: 0, weeks: 0, days: 7 });
    expect(bestPrice(30, DAY, null, null)).toEqual({ cents: 30 * DAY, months: 0, weeks: 0, days: 30 });
  });

  it("0 or negative days cost nothing", () => {
    expect(bestPrice(0, DAY, WEEK, MONTH)).toEqual({ cents: 0, months: 0, weeks: 0, days: 0 });
    expect(bestPrice(-3, DAY, WEEK, MONTH)).toEqual({ cents: 0, months: 0, weeks: 0, days: 0 });
  });
});

describe("bestPrice — with weekly and monthly tiers", () => {
  const cases: Array<[number, { cents: number; months: number; weeks: number; days: number }]> = [
    [1, { cents: 3000, months: 0, weeks: 0, days: 1 }],
    // 6 days x €30 = €180 > one week €175 -> a block may over-cover.
    [6, { cents: 17500, months: 0, weeks: 1, days: 0 }],
    [7, { cents: 17500, months: 0, weeks: 1, days: 0 }],
    [8, { cents: 20500, months: 0, weeks: 1, days: 1 }],
    // 1 week + 6 days = €355 > 2 weeks €350.
    [13, { cents: 35000, months: 0, weeks: 2, days: 0 }],
    [14, { cents: 35000, months: 0, weeks: 2, days: 0 }],
    // 4 weeks + 1 day = €730 > one month €600 (over-cover).
    [29, { cents: 60000, months: 1, weeks: 0, days: 0 }],
    [30, { cents: 60000, months: 1, weeks: 0, days: 0 }],
    [31, { cents: 63000, months: 1, weeks: 0, days: 1 }],
    [60, { cents: 120000, months: 2, weeks: 0, days: 0 }],
  ];
  it.each(cases)("%i days", (days, expected) => {
    expect(bestPrice(days, DAY, WEEK, MONTH)).toEqual(expected);
  });

  it("weekly tier only (no monthly)", () => {
    expect(bestPrice(29, DAY, WEEK, null)).toEqual({ cents: 73000, months: 0, weeks: 4, days: 1 });
    expect(bestPrice(30, DAY, WEEK, null)).toEqual({ cents: 76000, months: 0, weeks: 4, days: 2 });
    expect(bestPrice(31, DAY, WEEK, null)).toEqual({ cents: 79000, months: 0, weeks: 4, days: 3 });
    expect(bestPrice(60, DAY, WEEK, null)).toEqual({ cents: 152000, months: 0, weeks: 8, days: 4 });
  });

  it("monthly tier only (no weekly)", () => {
    expect(bestPrice(19, DAY, null, MONTH)).toEqual({ cents: 57000, months: 0, weeks: 0, days: 19 });
    expect(bestPrice(20, DAY, null, MONTH)).toEqual({ cents: 60000, months: 0, weeks: 0, days: 20 });
    expect(bestPrice(21, DAY, null, MONTH)).toEqual({ cents: 60000, months: 1, weeks: 0, days: 0 });
  });

  it("on a tie, days are kept (a tier must be strictly cheaper)", () => {
    // 6 x €30 = €180 = weekly €180.
    expect(bestPrice(6, DAY, 18000, null)).toEqual({ cents: 18000, months: 0, weeks: 0, days: 6 });
  });

  it("blocks add up to the total and the total is always an integer", () => {
    for (let d = 1; d <= 120; d++) {
      const r = bestPrice(d, 2999, 17999, 59999);
      expect(Number.isInteger(r.cents)).toBe(true);
      expect(r.cents).toBe(r.months * 59999 + r.weeks * 17999 + r.days * 2999);
      expect(r.months * 30 + r.weeks * 7 + r.days).toBeGreaterThanOrEqual(d);
    }
  });

  it("a longer rental never costs less than a shorter one (tiers cheaper per day)", () => {
    let prev = 0;
    for (let d = 1; d <= 90; d++) {
      const c = bestPrice(d, DAY, WEEK, MONTH).cents;
      expect(c).toBeGreaterThanOrEqual(prev);
      prev = c;
    }
  });
});

describe("applicablePriceRule", () => {
  const rule = (p: Partial<PriceRule> & Pick<PriceRule, "id" | "start_date">): PriceRule => ({
    vehicle_id: null,
    label: null,
    end_date: null,
    adjust_type: "percent",
    adjust_value: 10,
    ...p,
  });
  const summer = rule({ id: "summer-all", start_date: "2026-06-01", end_date: "2026-08-31", adjust_value: 20 });
  const julyCarA = rule({ id: "july-car-a", vehicle_id: "car-a", start_date: "2026-07-01", end_date: "2026-07-31", adjust_type: "fixed_daily", adjust_value: 4500 });
  const lateOpen = rule({ id: "late-open", start_date: "2026-07-15", adjust_value: -10 });
  const rules = [summer, julyCarA, lateOpen];

  it("a car-specific rule beats business-wide rules, even newer ones", () => {
    expect(applicablePriceRule(rules, "car-a", "2026-07-20")?.id).toBe("july-car-a");
  });

  it("among business-wide rules the latest start wins", () => {
    expect(applicablePriceRule(rules, "car-b", "2026-07-20")?.id).toBe("late-open");
    expect(applicablePriceRule(rules, "car-b", "2026-07-14")?.id).toBe("summer-all");
  });

  it("a car-specific rule does not apply to other cars", () => {
    expect(applicablePriceRule([julyCarA], "car-b", "2026-07-20")).toBeNull();
  });

  it("start and end dates are inclusive", () => {
    expect(applicablePriceRule([summer], "car-b", "2026-06-01")?.id).toBe("summer-all");
    expect(applicablePriceRule([summer], "car-b", "2026-08-31")?.id).toBe("summer-all");
    expect(applicablePriceRule([summer], "car-b", "2026-05-31")).toBeNull();
    expect(applicablePriceRule([summer], "car-b", "2026-09-01")).toBeNull();
  });

  it("an open end_date applies forever after start", () => {
    expect(applicablePriceRule([lateOpen], "car-b", "2030-01-01")?.id).toBe("late-open");
    expect(applicablePriceRule([lateOpen], "car-b", "2026-07-14")).toBeNull();
  });

  it("no date or no rules -> null", () => {
    expect(applicablePriceRule(rules, "car-a", "")).toBeNull();
    expect(applicablePriceRule([], "car-a", "2026-07-20")).toBeNull();
  });

  it("dates are compared as strings: a full timestamp on the end date falls outside the rule", () => {
    // Callers today pass YYYY-MM-DD (rental-form.tsx). Characterised so a caller that starts
    // passing ISO timestamps notices that "2026-08-31T10:00" > "2026-08-31".
    expect(applicablePriceRule([summer], "car-b", "2026-08-31T10:00:00")).toBeNull();
  });
});

describe("effectiveRates", () => {
  const base: Rates = { daily: DAY, weekly: WEEK, monthly: MONTH };

  it("no rule -> base rates unchanged", () => {
    expect(effectiveRates(base, null)).toBe(base);
  });

  const r = (adjust_type: PriceRule["adjust_type"], adjust_value: number): PriceRule => ({
    id: "r",
    vehicle_id: null,
    label: null,
    start_date: "2026-01-01",
    end_date: null,
    adjust_type,
    adjust_value,
  });

  it("percent +15 scales every tier", () => {
    expect(effectiveRates(base, r("percent", 15))).toEqual({ daily: 3450, weekly: 20125, monthly: 69000 });
  });

  it("percent -20 scales every tier down", () => {
    expect(effectiveRates(base, r("percent", -20))).toEqual({ daily: 2400, weekly: 14000, monthly: 48000 });
  });

  it("percent rounds to whole cents", () => {
    expect(effectiveRates({ daily: 3333, weekly: null, monthly: null }, r("percent", 15))).toEqual({
      daily: 3833, // 3832.95
      weekly: null,
      monthly: null,
    });
  });

  it("percent below -100 floors at 0", () => {
    expect(effectiveRates(base, r("percent", -150))).toEqual({ daily: 0, weekly: 0, monthly: 0 });
  });

  it("tiers that are not offered (null / 0) stay as they are", () => {
    expect(effectiveRates({ daily: DAY, weekly: null, monthly: 0 }, r("percent", 50))).toEqual({
      daily: 4500,
      weekly: null,
      monthly: 0,
    });
  });

  it("fixed_daily sets the daily rate and scales week/month by the same ratio", () => {
    // 4500 / 3000 = 1.5
    expect(effectiveRates(base, r("fixed_daily", 4500))).toEqual({ daily: 4500, weekly: 26250, monthly: 90000 });
  });

  it("fixed_daily on a car with daily 0 keeps the tiers (ratio 1)", () => {
    expect(effectiveRates({ daily: 0, weekly: WEEK, monthly: MONTH }, r("fixed_daily", 4500))).toEqual({
      daily: 4500,
      weekly: WEEK,
      monthly: MONTH,
    });
  });

  it("negative fixed_daily floors at 0 and zeroes the tiers", () => {
    expect(effectiveRates(base, r("fixed_daily", -100))).toEqual({ daily: 0, weekly: 0, monthly: 0 });
  });

  it("rule + bestPrice: summer +20% on a 10-day rental", () => {
    const eff = effectiveRates(base, r("percent", 20)); // 3600 / 21000 / 72000
    expect(bestPrice(10, eff.daily, eff.weekly, eff.monthly)).toEqual({ cents: 31800, months: 0, weeks: 1, days: 3 });
  });
});
