// Characterisation tests for src/lib/loyalty.ts (FND-02 phase 1, M1-step2-plan §3.3).
// Fixtures are fictional: no real names, phones or e-mails.
import { describe, expect, it } from "vitest";
import { computeLoyalty, DEFAULT_LOYALTY, waNumber, type ClientLite, type RentalLite } from "./loyalty";

const NOW = Date.parse("2026-12-05T12:00:00Z");
const client = (id: string): ClientLite => ({ id, full_name: `Klient ${id}`, phone: null, email: null });
const rental = (client_id: string, pickup_at: string, return_at: string, p: Partial<RentalLite> = {}): RentalLite => ({
  client_id,
  status: "COMPLETED",
  paid_cents: 10000,
  total_cents: 10000,
  pickup_at,
  return_at,
  ...p,
});

describe("computeLoyalty — VIP", () => {
  it("VIP at minRentals (default 3); cancelled rentals don't count", () => {
    const clients = [client("a"), client("b")];
    const rentals = [
      rental("a", "2026-01-10T10:00:00Z", "2026-01-12T10:00:00Z"),
      rental("a", "2026-03-10T10:00:00Z", "2026-03-12T10:00:00Z"),
      rental("a", "2026-05-10T10:00:00Z", "2026-05-12T10:00:00Z"),
      rental("b", "2026-01-10T10:00:00Z", "2026-01-12T10:00:00Z"),
      rental("b", "2026-03-10T10:00:00Z", "2026-03-12T10:00:00Z"),
      rental("b", "2026-05-10T10:00:00Z", "2026-05-12T10:00:00Z", { status: "CANCELLED" }),
    ];
    const { vip } = computeLoyalty(clients, rentals, DEFAULT_LOYALTY, NOW);
    expect(vip.map((s) => s.id)).toEqual(["a"]);
    expect(vip[0]).toMatchObject({ count: 3, spentCents: 30000, lastAt: "2026-05-10T10:00:00Z" });
  });

  it("spent = sum of paid_cents (not total); VIPs sorted by count then spent", () => {
    const clients = [client("a"), client("b"), client("c")];
    const r = (id: string, paid: number | null) => rental(id, "2026-02-01T10:00:00Z", "2026-02-02T10:00:00Z", { paid_cents: paid, total_cents: 50000 });
    const rentals = [r("a", 100), r("a", 100), r("a", 100), r("b", 5000), r("b", 5000), r("b", null), r("c", 1), r("c", 1), r("c", 1), r("c", 1)];
    const { vip } = computeLoyalty(clients, rentals, DEFAULT_LOYALTY, NOW);
    expect(vip.map((s) => [s.id, s.count, s.spentCents])).toEqual([
      ["c", 4, 4],
      ["b", 3, 10000],
      ["a", 3, 300],
    ]);
  });

  it("rentals of unknown clients are ignored", () => {
    const { vip, winback } = computeLoyalty([], [rental("ghost", "2026-01-01T10:00:00Z", "2026-01-02T10:00:00Z")], DEFAULT_LOYALTY, NOW);
    expect(vip).toEqual([]);
    expect(winback).toEqual([]);
  });
});

describe("computeLoyalty — win-back", () => {
  it("past customer with last pickup >= winbackDays ago and nothing open", () => {
    // 2026-10-06T12:00Z is exactly 60 days before NOW.
    const { winback } = computeLoyalty(
      [client("a"), client("b")],
      [rental("a", "2026-10-06T12:00:00Z", "2026-10-08T12:00:00Z"), rental("b", "2026-10-06T12:00:01Z", "2026-10-08T12:00:00Z")],
      DEFAULT_LOYALTY,
      NOW
    );
    expect(winback.map((s) => [s.id, s.daysSince])).toEqual([["a", 60]]); // b is 59.99 days -> 59
  });

  it("sorted by longest absence first", () => {
    const { winback } = computeLoyalty(
      [client("a"), client("b")],
      [rental("a", "2026-08-01T10:00:00Z", "2026-08-03T10:00:00Z"), rental("b", "2026-05-01T10:00:00Z", "2026-05-03T10:00:00Z")],
      DEFAULT_LOYALTY,
      NOW
    );
    expect(winback.map((s) => s.id)).toEqual(["b", "a"]);
  });

  it("a client with an open-ended, ongoing or upcoming rental is not a win-back target", () => {
    const old = "2026-01-01T10:00:00Z";
    const { winback } = computeLoyalty(
      [client("open"), client("ongoing"), client("upcoming")],
      [
        rental("open", old, "2026-01-02T10:00:00Z", { status: "ACTIVE", open_ended: true }),
        rental("ongoing", old, "2026-12-20T10:00:00Z", { status: "ACTIVE" }),
        rental("upcoming", old, "2026-01-02T10:00:00Z"),
        rental("upcoming", "2026-12-24T10:00:00Z", "2026-12-28T10:00:00Z", { status: "RESERVED" }),
      ],
      DEFAULT_LOYALTY,
      NOW
    );
    expect(winback).toEqual([]);
  });

  it("days since are counted from the last PICKUP, not the last return", () => {
    // KNOWN ISSUE #58 (product to confirm): a 3-month rental returned 5 days ago
    // already counts as ~95 days absent and lands on the win-back list.
    const { winback } = computeLoyalty(
      [client("long")],
      [rental("long", "2026-09-01T10:00:00Z", "2026-11-30T10:00:00Z")],
      DEFAULT_LOYALTY,
      NOW
    );
    expect(winback.map((s) => [s.id, s.daysSince])).toEqual([["long", 95]]);
  });

  it("clients with no rentals are in neither list", () => {
    const { vip, winback } = computeLoyalty([client("new")], [], DEFAULT_LOYALTY, NOW);
    expect(vip).toEqual([]);
    expect(winback).toEqual([]);
  });
});

describe("waNumber (wa.me target)", () => {
  it("empty / no digits -> null", () => {
    expect(waNumber(null)).toBeNull();
    expect(waNumber(undefined)).toBeNull();
    expect(waNumber("")).toBeNull();
    expect(waNumber("n/a")).toBeNull();
  });

  it("international +383 form keeps its digits", () => {
    expect(waNumber("+383 49 000 000")).toBe("38349000000");
  });

  it("local 0-prefixed number becomes 383 (Kosovo default)", () => {
    expect(waNumber("049 000 000")).toBe("38349000000");
    expect(waNumber("049-000-000")).toBe("38349000000");
  });

  it("+355 (Albania) in international form is kept", () => {
    expect(waNumber("+355 69 000 0000")).toBe("355690000000");
  });

  it("00-prefixed international numbers keep their country (#57 fixed by BKG-02 phone.ts)", () => {
    expect(waNumber("00383 49 000 000")).toBe("38349000000");
    expect(waNumber("00355 69 000 0000")).toBe("355690000000");
  });

  it("Albanian local 06… mobiles get +355, not Kosovo's code (#57 fixed)", () => {
    expect(waNumber("069 000 0000")).toBe("355690000000");
  });

  it("free text around a number is still read (lenient); no digits -> null", () => {
    expect(waNumber("tel. 049 000 000")).toBe("38349000000");
    expect(waNumber("phone: +383 49 000 000")).toBe("38349000000");
    expect(waNumber("call me")).toBeNull();
  });
});
