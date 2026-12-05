// Characterisation tests for src/lib/promo.ts (FND-02 phase 1, M1-step2-plan §3.3).
// Error strings are English keys translated through i18n (dict.ts has the Albanian text).
import { describe, expect, it } from "vitest";
import { evalPromo, type PromoRow } from "./promo";

const TODAY = "2026-12-05";
const code = (p: Partial<PromoRow> = {}): PromoRow => ({
  code: "TEST10",
  discount_type: "percent",
  discount_value: 10,
  min_total_cents: null,
  valid_from: null,
  valid_to: null,
  max_uses: null,
  used_count: 0,
  active: true,
  ...p,
});

describe("evalPromo — rejections", () => {
  it("inactive code", () => {
    expect(evalPromo(code({ active: false }), 10000, TODAY)).toEqual({ ok: false, discountCents: 0, error: "This code is turned off." });
  });

  it("not yet valid / valid from today", () => {
    expect(evalPromo(code({ valid_from: "2026-12-06" }), 10000, TODAY)).toEqual({ ok: false, discountCents: 0, error: "This code isn't active yet." });
    expect(evalPromo(code({ valid_from: TODAY }), 10000, TODAY).ok).toBe(true);
  });

  it("expired / last valid day is inclusive", () => {
    expect(evalPromo(code({ valid_to: "2026-12-04" }), 10000, TODAY)).toEqual({ ok: false, discountCents: 0, error: "This code has expired." });
    expect(evalPromo(code({ valid_to: TODAY }), 10000, TODAY).ok).toBe(true);
  });

  it("usage limit reached / one use left", () => {
    expect(evalPromo(code({ max_uses: 5, used_count: 5 }), 10000, TODAY)).toEqual({ ok: false, discountCents: 0, error: "This code has reached its usage limit." });
    expect(evalPromo(code({ max_uses: 5, used_count: 6 }), 10000, TODAY).ok).toBe(false);
    expect(evalPromo(code({ max_uses: 0, used_count: 0 }), 10000, TODAY).ok).toBe(false);
    expect(evalPromo(code({ max_uses: 5, used_count: 4 }), 10000, TODAY).ok).toBe(true);
  });

  it("below minimum total / exactly at minimum", () => {
    expect(evalPromo(code({ min_total_cents: 5000 }), 4999, TODAY)).toEqual({ ok: false, discountCents: 0, error: "The total is below this code's minimum." });
    expect(evalPromo(code({ min_total_cents: 5000 }), 5000, TODAY).ok).toBe(true);
  });

  it("the first failing check wins (inactive before expired)", () => {
    expect(evalPromo(code({ active: false, valid_to: "2020-01-01" }), 10000, TODAY).error).toBe("This code is turned off.");
  });
});

describe("evalPromo — discount amount", () => {
  it("percent of the total, rounded to whole cents", () => {
    expect(evalPromo(code({ discount_value: 10 }), 10000, TODAY)).toEqual({ ok: true, discountCents: 1000 });
    expect(evalPromo(code({ discount_value: 10 }), 12345, TODAY)).toEqual({ ok: true, discountCents: 1235 }); // 1234.5 -> 1235
  });

  it("fixed amount in cents", () => {
    expect(evalPromo(code({ discount_type: "fixed", discount_value: 2000 }), 10000, TODAY)).toEqual({ ok: true, discountCents: 2000 });
  });

  it("discount never exceeds the total", () => {
    expect(evalPromo(code({ discount_type: "fixed", discount_value: 2000 }), 1500, TODAY)).toEqual({ ok: true, discountCents: 1500 });
    expect(evalPromo(code({ discount_value: 150 }), 10000, TODAY)).toEqual({ ok: true, discountCents: 10000 });
  });

  it("discount is never negative", () => {
    expect(evalPromo(code({ discount_type: "fixed", discount_value: -500 }), 10000, TODAY)).toEqual({ ok: true, discountCents: 0 });
    expect(evalPromo(code({ discount_value: -10 }), 10000, TODAY)).toEqual({ ok: true, discountCents: 0 });
  });

  it("total 0 -> discount 0", () => {
    expect(evalPromo(code(), 0, TODAY)).toEqual({ ok: true, discountCents: 0 });
  });
});
