// SEC-02 phase D — the pure money rules (amount parsing, refund cap, deposit
// still held, "money on the rental").
import { describe, expect, it } from "vitest";
import {
  MAX_AMOUNT_CENTS,
  cleanText,
  depositOutstandingCents,
  parseAmountCents,
  parseIsoDate,
  parseOptionalAmountCents,
  refundLimitCents,
  rentalHasMoney,
  sumCents,
} from "./money-rules";

describe("parseAmountCents (required, > 0)", () => {
  it.each([
    ["12", 1200],
    ["12.5", 1250],
    ["12,50", 1250],
    [" 7.05 ", 705],
    ["0.01", 1],
    ["10000", 1_000_000],
    ["1000000", MAX_AMOUNT_CENTS],
  ])("%j → %i cents", (v, cents) => {
    expect(parseAmountCents(v)).toEqual({ ok: true, cents });
  });

  it.each(["", "  ", "0", "0.00", "0.004"])("%j → zero (refused)", (v) => {
    const r = parseAmountCents(v);
    expect(r.ok).toBe(false);
  });

  it.each(["-5", "+5", "1e-3x", "0x10", "12abc", "1.2.3", "1 000", "Infinity", "NaN", "€10", "10,000.50"])("%j → invalid", (v) => {
    expect(parseAmountCents(v)).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses non-strings (File, null, objects)", () => {
    expect(parseAmountCents(null)).toEqual({ ok: false, reason: "invalid" });
    expect(parseAmountCents({} as any)).toEqual({ ok: false, reason: "invalid" });
    expect(parseAmountCents(Number.NaN)).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses more than €1,000,000 in one entry", () => {
    expect(parseAmountCents("1000000.01")).toEqual({ ok: false, reason: "too_large" });
    expect(parseAmountCents("99999999999")).toEqual({ ok: false, reason: "too_large" });
  });
});

describe("parseOptionalAmountCents (empty → 0, else ≥ 0)", () => {
  it("empty / missing is 0", () => {
    expect(parseOptionalAmountCents("")).toEqual({ ok: true, cents: 0 });
    expect(parseOptionalAmountCents(null)).toEqual({ ok: true, cents: 0 });
    expect(parseOptionalAmountCents("0")).toEqual({ ok: true, cents: 0 });
  });
  it("negative is refused (no negative payments or deposits)", () => {
    expect(parseOptionalAmountCents("-1").ok).toBe(false);
  });
  it("normal amount", () => {
    expect(parseOptionalAmountCents("50")).toEqual({ ok: true, cents: 5000 });
  });
});

describe("parseIsoDate", () => {
  it("accepts a real day", () => expect(parseIsoDate("2026-12-05")).toBe("2026-12-05"));
  it.each(["2026-02-30", "2026-13-01", "05/12/2026", "2026-1-5", "", "2026-12-05T10:00", null])("refuses %j", (v) => {
    expect(parseIsoDate(v as any)).toBeNull();
  });
});

describe("refund limit = net paid, the lower of ledger and cached total", () => {
  const ledger = [{ amount_cents: 10000 }, { amount_cents: 5000 }, { amount_cents: -3000 }];
  it("ledger and cache agree → net paid", () => {
    expect(sumCents(ledger)).toBe(12000);
    expect(refundLimitCents(12000, ledger)).toBe(12000);
  });
  it("cache higher than ledger (drift) → ledger wins", () => {
    expect(refundLimitCents(50000, ledger)).toBe(12000);
  });
  it("ledger higher than cache → cache wins", () => {
    expect(refundLimitCents(2000, ledger)).toBe(2000);
  });
  it("nothing paid / fully refunded → 0", () => {
    expect(refundLimitCents(0, [])).toBe(0);
    expect(refundLimitCents(0, [{ amount_cents: 100 }, { amount_cents: -100 }])).toBe(0);
  });
  it("never negative; junk values count as 0", () => {
    expect(refundLimitCents(-500, [{ amount_cents: -500 }])).toBe(0);
    expect(refundLimitCents("100" as any, [{ amount_cents: 100 }])).toBe(0);
    expect(sumCents([{ amount_cents: "100" }, { amount_cents: 1.5 }, { amount_cents: 200 }] as any)).toBe(200);
  });
});

describe("deposit still held", () => {
  it("held minus returns and deductions", () => {
    expect(depositOutstandingCents(20000, [{ amount_cents: 5000 }, { amount_cents: 3000 }])).toBe(12000);
  });
  it("never below 0, missing deposit = 0", () => {
    expect(depositOutstandingCents(1000, [{ amount_cents: 5000 }])).toBe(0);
    expect(depositOutstandingCents(null, [])).toBe(0);
  });
});

describe("rentalHasMoney (PDR-0008 D3b)", () => {
  const none = { paidCents: 0, depositCents: 0, paymentRows: 0, depositMovements: 0 };
  it("no money → false", () => expect(rentalHasMoney(none)).toBe(false));
  it.each([
    ["paid total", { paidCents: 100 }],
    ["fully refunded but has ledger lines", { paymentRows: 2 }],
    ["negative paid total (over-refund legacy)", { paidCents: -100 }],
    ["deposit taken", { depositCents: 5000 }],
    ["deposit movement", { depositMovements: 1 }],
  ])("%s → true", (_n, patch) => expect(rentalHasMoney({ ...none, ...patch })).toBe(true));
});

describe("cleanText", () => {
  it("trims, caps, empties to null", () => {
    expect(cleanText("  hi  ")).toBe("hi");
    expect(cleanText("   ")).toBeNull();
    expect(cleanText("abcdef", 3)).toBe("abc");
    expect(cleanText(null)).toBeNull();
  });
});
