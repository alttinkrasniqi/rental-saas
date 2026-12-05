// Characterisation tests for src/lib/format.ts (FND-02 phase 1, M1-step2-plan §3.3).
// Date results depend on the process time zone (known issue #13 / TIME-01). These tests run
// under TZ=UTC (CI sets it; vitest.config.ts defaults it locally).
import { describe, expect, it } from "vitest";
import {
  centsToNumber,
  effectiveStatus,
  formatDate,
  formatDateTime,
  formatMoney,
  formatTime,
  numberToCents,
  paymentState,
  remainingCents,
  rentalDays,
} from "./format";

describe("test environment", () => {
  it("runs in UTC", () => {
    expect(new Date("2026-07-01T00:00:00Z").getTimezoneOffset()).toBe(0);
  });
});

describe("money conversion", () => {
  it("numberToCents rounds float noise to whole cents", () => {
    expect(numberToCents(19.99)).toBe(1999);
    expect(numberToCents(0.1 + 0.2)).toBe(30);
    // Half-cent inputs follow binary floating point: 1.005 x 100 = 100.4999... -> 100,
    // while 10.005 x 100 = 1000.5000...1 -> 1001. Typed amounts are rarely half-cents.
    expect(numberToCents(1.005)).toBe(100);
    expect(numberToCents(10.005)).toBe(1001);
  });

  it("centsToNumber rounds fractional cents first", () => {
    expect(centsToNumber(1999)).toBe(19.99);
    expect(centsToNumber(1234.5)).toBe(12.35);
  });
});

describe("formatMoney (en-IE number format)", () => {
  it.each([
    [12345, "EUR", "€123.45"],
    [10000, "EUR", "€100"],
    [1050, "EUR", "€10.50"],
    [0, "EUR", "€0"],
    [-2550, "EUR", "-€25.50"],
    [-2500, "EUR", "-€25"],
    [123456789, "EUR", "€1,234,567.89"],
    [5, "EUR", "€0.05"],
  ])("%i cents %s -> %s", (cents, currency, expected) => {
    expect(formatMoney(cents, currency)).toBe(expected);
  });

  it("defaults to EUR", () => {
    expect(formatMoney(2000)).toBe("€20");
  });

  it("other currencies use their code/symbol", () => {
    // ICU puts a no-break space after the code; normalised so the test does not depend on it.
    expect(formatMoney(150000, "ALL").replace(/\u00a0/g, " ")).toBe("ALL 1,500");
  });

  it("an invalid currency code falls back to 'CODE 0.00'", () => {
    expect(formatMoney(1234, "XX")).toBe("XX 12.34");
  });
});

describe("formatDate / formatDateTime / formatTime (dd/MM/yyyy)", () => {
  it("formats an ISO timestamp as dd/MM/yyyy", () => {
    expect(formatDate("2026-12-05T10:00:00Z")).toBe("05/12/2026");
    expect(formatDateTime("2026-12-05T10:07:00Z")).toBe("05/12/2026, 10:07");
    expect(formatTime("2026-12-05T09:05:00Z")).toBe("09:05");
  });

  it("formats a date-only string and a Date object", () => {
    expect(formatDate("2026-03-29")).toBe("29/03/2026");
    expect(formatDate(new Date(Date.UTC(2026, 0, 2, 12)))).toBe("02/01/2026");
  });

  it("uses the server zone, not the business zone, at midnight boundaries", () => {
    // KNOWN ISSUE #13 (TIME-01): 23:30 UTC on 5 Dec is already 00:30 on 6 Dec in
    // Europe/Belgrade (UTC+1), but the server (UTC) prints 05/12/2026.
    expect(formatDate("2026-12-05T23:30:00Z")).toBe("05/12/2026");
    expect(formatDateTime("2026-12-05T23:30:00Z")).toBe("05/12/2026, 23:30");
  });
});

describe("rentalDays", () => {
  it("exactly 24 h = 1 day", () => {
    expect(rentalDays("2026-07-01T10:00:00Z", "2026-07-02T10:00:00Z")).toBe(1);
  });

  it("same-day pickup and return = 1 day (minimum)", () => {
    expect(rentalDays("2026-07-01T08:00:00Z", "2026-07-01T18:00:00Z")).toBe(1);
  });

  it("return before pickup still = 1 day (minimum)", () => {
    expect(rentalDays("2026-07-05T10:00:00Z", "2026-07-01T10:00:00Z")).toBe(1);
  });

  it("date-only strings: 1 Jul -> 8 Jul = 7 days", () => {
    expect(rentalDays("2026-07-01", "2026-07-08")).toBe(7);
  });

  it("24 h + 1 min is still 1 day (counts calendar days, not 24 h periods)", () => {
    // KNOWN ISSUE #54 (P1 money): the comment above rentalDays says "any partial extra day rounds
    // up", but the code counts calendar-date changes. A return 1 minute late is not charged.
    expect(rentalDays("2026-07-01T10:00:00Z", "2026-07-02T10:01:00Z")).toBe(1);
  });

  it("calendar-day counting: 35 h can cost more than 36 h", () => {
    // KNOWN ISSUE #54: 22:00 -> 09:00 two days later (35 h) = 2 days, while
    // 09:00 -> 21:00 next day (36 h) = 1 day. Result also depends on the server zone (#13).
    expect(rentalDays("2026-07-01T22:00:00Z", "2026-07-03T09:00:00Z")).toBe(2);
    expect(rentalDays("2026-07-01T09:00:00Z", "2026-07-02T21:00:00Z")).toBe(1);
  });

  it("across the March DST change (UTC server) a week is 7 days", () => {
    expect(rentalDays("2026-03-25T10:00:00Z", "2026-04-01T10:00:00Z")).toBe(7);
  });
});

describe("paymentState / remainingCents", () => {
  it("unpaid / partial / paid", () => {
    expect(paymentState({ total_cents: 10000, paid_cents: 0 })).toBe("UNPAID");
    expect(paymentState({ total_cents: 10000, paid_cents: 3000 })).toBe("PARTIAL");
    expect(paymentState({ total_cents: 10000, paid_cents: 10000 })).toBe("PAID");
    expect(remainingCents({ total_cents: 10000, paid_cents: 0 })).toBe(10000);
    expect(remainingCents({ total_cents: 10000, paid_cents: 3000 })).toBe(7000);
    expect(remainingCents({ total_cents: 10000, paid_cents: 10000 })).toBe(0);
  });

  it("overpaid shows as PAID with 0 remaining (credit owed to the customer is not visible)", () => {
    // KNOWN ISSUE #56 (product to confirm): overpayment is indistinguishable from exact payment.
    expect(paymentState({ total_cents: 10000, paid_cents: 12000 })).toBe("PAID");
    expect(remainingCents({ total_cents: 10000, paid_cents: 12000 })).toBe(0);
  });

  it("a rental with total 0 is never PAID", () => {
    // KNOWN ISSUE #55: total 0 + paid 0 -> UNPAID; total 0 + paid 5 € -> PARTIAL.
    expect(paymentState({ total_cents: 0, paid_cents: 0 })).toBe("UNPAID");
    expect(paymentState({ total_cents: 0, paid_cents: 500 })).toBe("PARTIAL");
    expect(remainingCents({ total_cents: 0, paid_cents: 0 })).toBe(0);
  });

  it("negative paid (refunds above payments) counts as UNPAID", () => {
    expect(paymentState({ total_cents: 10000, paid_cents: -500 })).toBe("UNPAID");
    expect(remainingCents({ total_cents: 10000, paid_cents: -500 })).toBe(10500);
  });
});

describe("effectiveStatus", () => {
  const at = new Date("2026-07-10T10:00:00Z");
  it("RESERVED flips to ACTIVE once pickup has arrived (inclusive)", () => {
    expect(effectiveStatus({ status: "RESERVED", pickup_at: "2026-07-10T10:00:00Z" }, at)).toBe("ACTIVE");
    expect(effectiveStatus({ status: "RESERVED", pickup_at: "2026-07-09T10:00:00Z" }, at)).toBe("ACTIVE");
  });

  it("future RESERVED stays RESERVED", () => {
    expect(effectiveStatus({ status: "RESERVED", pickup_at: "2026-07-10T10:00:01Z" }, at)).toBe("RESERVED");
  });

  it("terminal and ACTIVE states are returned as-is", () => {
    expect(effectiveStatus({ status: "COMPLETED", pickup_at: "2026-07-01T10:00:00Z" }, at)).toBe("COMPLETED");
    expect(effectiveStatus({ status: "CANCELLED", pickup_at: "2026-07-01T10:00:00Z" }, at)).toBe("CANCELLED");
    expect(effectiveStatus({ status: "ACTIVE", pickup_at: "2026-07-20T10:00:00Z" }, at)).toBe("ACTIVE");
  });
});
