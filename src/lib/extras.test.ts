// Characterisation tests for src/lib/extras.ts (FND-02 phase 1, M1-step2-plan §3.3).
import { describe, expect, it } from "vitest";
import { defaultQty, extraAmount, extrasSum, sanitizeExtras, type ExtraItem } from "./extras";

describe("extraAmount", () => {
  it("flat: unit x qty, qty at least 1", () => {
    expect(extraAmount("flat", 1500, 1)).toBe(1500);
    expect(extraAmount("flat", 1500, 3)).toBe(4500);
    expect(extraAmount("flat", 1500, 0)).toBe(1500); // qty 0 treated as 1
  });

  it("per_day: unit x days, qty 0 -> 0", () => {
    expect(extraAmount("per_day", 500, 7)).toBe(3500);
    expect(extraAmount("per_day", 500, 0)).toBe(0);
  });

  it("qty is rounded, negatives clamp to 0", () => {
    expect(extraAmount("per_day", 500, 2.6)).toBe(1500);
    expect(extraAmount("per_day", 500, -3)).toBe(0);
    expect(extraAmount("flat", -1500, 1)).toBe(0);
    expect(extraAmount("flat", 0, 4)).toBe(0);
  });
});

describe("defaultQty", () => {
  it("per_day defaults to the rental days (min 1); flat to 1", () => {
    expect(defaultQty("per_day", 5)).toBe(5);
    expect(defaultQty("per_day", 0)).toBe(1);
    expect(defaultQty("flat", 5)).toBe(1);
  });
});

describe("extrasSum", () => {
  it("sums snapshot amounts; ignores negatives and non-arrays", () => {
    const items: ExtraItem[] = [
      { name: "Shofer shtesë", kind: "per_day", unit_cents: 500, qty: 3, amount_cents: 1500 },
      { name: "Ulëse fëmije", kind: "flat", unit_cents: 1000, qty: 1, amount_cents: 1000 },
      { name: "bad", kind: "flat", unit_cents: 0, qty: 1, amount_cents: -700 },
    ];
    expect(extrasSum(items)).toBe(2500);
    expect(extrasSum(null)).toBe(0);
    expect(extrasSum(undefined)).toBe(0);
  });
});

describe("sanitizeExtras", () => {
  it("non-array input -> []", () => {
    expect(sanitizeExtras(null)).toEqual([]);
    expect(sanitizeExtras("x")).toEqual([]);
    expect(sanitizeExtras({ name: "x" })).toEqual([]);
  });

  it("drops empty names and zero/negative amounts; trims names", () => {
    expect(
      sanitizeExtras([
        { name: "  ", kind: "flat", unit_cents: 1000, qty: 1 },
        { name: "Pastrim", kind: "flat", unit_cents: -1000, qty: 1 },
        { name: "GPS", kind: "per_day", unit_cents: 300, qty: 0 },
        { name: "  Dërgesë  ", kind: "flat", unit_cents: 2000, qty: 1 },
      ])
    ).toEqual([{ name: "Dërgesë", kind: "flat", unit_cents: 2000, qty: 1, amount_cents: 2000 }]);
  });

  it("recomputes amount_cents (a posted amount is ignored)", () => {
    expect(sanitizeExtras([{ name: "GPS", kind: "per_day", unit_cents: 300, qty: 4, amount_cents: 1 }])).toEqual([
      { name: "GPS", kind: "per_day", unit_cents: 300, qty: 4, amount_cents: 1200 },
    ]);
  });

  it("unknown kind becomes flat; numeric strings are accepted", () => {
    expect(sanitizeExtras([{ name: "Ulëse", kind: "weird", unit_cents: "1500", qty: "2" }])).toEqual([
      { name: "Ulëse", kind: "flat", unit_cents: 1500, qty: 2, amount_cents: 3000 },
    ]);
  });

  it("the posted unit price is trusted (not checked against the catalog)", () => {
    // KNOWN ISSUE #52 (PRC-01): extras prices come from the form; a tampered 1-cent price passes.
    expect(sanitizeExtras([{ name: "Shofer shtesë", kind: "per_day", unit_cents: 1, qty: 5 }])).toEqual([
      { name: "Shofer shtesë", kind: "per_day", unit_cents: 1, qty: 5, amount_cents: 5 },
    ]);
  });

  it("flat extra with qty 0 is kept with qty 0 but charged as qty 1", () => {
    // KNOWN ISSUE #60 (minor): snapshot shows qty 0 while amount_cents = 1 x unit.
    expect(sanitizeExtras([{ name: "Pastrim", kind: "flat", unit_cents: 1000, qty: 0 }])).toEqual([
      { name: "Pastrim", kind: "flat", unit_cents: 1000, qty: 0, amount_cents: 1000 },
    ]);
  });
});
