// PRC-00 (M1-step3-plan row 3.3 / §4.2, backlog PRC-00, known issues #52 public part, #60):
// the public booking site prices a request with the SAME server-side calculation as the
// back office (rental-price.ts + rental-price.server.ts): car day/week/month prices, the
// price rule on the pickup day, the discount code and extras from the business's own
// catalog. Anything price-like the browser sends is ignored. In-memory Supabase stub with
// real filters (same pattern as sec02-e2-pricing.test.ts); fake ids and names only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRentalRpc, type FakeRpcOptions } from "./test-support/fake-rental-rpc";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CAR = "33333333-3333-4333-8333-333333333333"; // 45/day, 250/week
const CAR_M = "33333333-3333-4333-8333-333333333334"; // 40/day, 220/week, 800/month
const CAR_NOPRICE = "33333333-3333-4333-8333-333333333335";
const CAR_FOREIGN = "44444444-4444-4444-8444-444444444444";
const CLIENT = "55555555-5555-4555-8555-555555555555";
const GPS = "88888888-8888-4888-8888-888888888881"; // per day 3.00
const DELIVERY = "88888888-8888-4888-8888-888888888882"; // flat 15.00
const OLD_EXTRA = "88888888-8888-4888-8888-888888888883"; // inactive
const EXTRA_FOREIGN = "88888888-8888-4888-8888-888888888884";

type Row = Record<string, any>;
const db = { tables: {} as Record<string, Row[]>, audit: [] as any[], seq: 0, failSelect: new Set<string>() };

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let op: "select" | "update" | "delete" | "insert" = "select";
  let patch: any = null;
  const rows = () => (db.tables[table] ??= []);
  const run = () => {
    if (op === "select" && db.failSelect.has(table)) return { data: null, error: { code: "XX000" } };
    if (op === "insert") {
      const list = (Array.isArray(patch) ? patch : [patch]).map((p: Row) => ({ id: `00000000-0000-4000-8000-${String(++db.seq).padStart(12, "0")}`, ...p }));
      rows().push(...list);
      return { data: list.map((r: Row) => ({ ...r })), error: null };
    }
    const hit = rows().filter((r) => filters.every((f) => f(r)));
    if (op === "update") for (const r of hit) Object.assign(r, patch);
    if (op === "delete") db.tables[table] = rows().filter((r) => !hit.includes(r));
    return { data: hit.map((r) => ({ ...r })), error: null };
  };
  const cmp = (c: string, v: any, f: (a: string, b: string) => boolean) => (filters.push((r) => r[c] != null && f(String(r[c]), String(v))), q);
  const q: any = {
    select: () => q,
    update: (p: any) => ((op = "update"), (patch = p), q),
    delete: () => ((op = "delete"), q),
    insert: (p: any) => ((op = "insert"), (patch = p), q),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
    lt: (c: string, v: any) => cmp(c, v, (a, b) => a < b),
    gt: (c: string, v: any) => cmp(c, v, (a, b) => a > b),
    lte: (c: string, v: any) => cmp(c, v, (a, b) => a <= b),
    gte: (c: string, v: any) => cmp(c, v, (a, b) => a >= b),
    limit: () => q,
    order: () => q,
    maybeSingle: async () => {
      const r = run();
      return { data: Array.isArray(r.data) ? r.data[0] ?? null : null, error: r.error };
    },
    single: async () => {
      const r = run();
      return { data: Array.isArray(r.data) ? r.data[0] ?? null : null, error: r.error };
    },
    then: (a: any, b: any) => Promise.resolve(run()).then(a, b),
  };
  return q;
}

// VEH-00b: handover / return / discount-code counter go through supabase.rpc (fake: test-support/fake-rental-rpc.ts).
const rpcOpts: FakeRpcOptions = { calls: [], failWith: {} };
function rentalRpc(fn: string, args: any) {
  return fakeRentalRpc(() => db.tables, rpcOpts)(fn, args);
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: UID } }, error: null }) },
    from: (t: string) => query(t),
    rpc: (fn: string, args: any) => rentalRpc(fn, args),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => query(t), rpc: (fn: string, args: any) => rentalRpc(fn, args) }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async (x: any) => void db.audit.push(x) }));
vi.mock("@/lib/notify", () => ({ notifyBookingConfirmed: async () => {}, notifyNewBooking: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => (k: string) => k }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], delete: () => {}, set: () => {} }),
  headers: async () => new Headers({ "x-forwarded-for": "1.2.3.4" }),
}));
vi.mock("@/lib/ratelimit", () => ({
  clientIp: async () => "1.2.3.4",
  rateLimit: async () => ({ allowed: true, retryAfter: 60 }),
  retryMessage: () => "RATE_LIMITED",
}));

vi.mock("@/lib/authorize", async () => {
  const actual = await vi.importActual<typeof import("./authorize")>("./authorize");
  const authz = await vi.importActual<typeof import("./authz")>("./authz");
  return {
    ...actual,
    authorize: async (need: any) => {
      const caps = Array.isArray(need) ? need : [need];
      const tenant = { kind: "one" as const, businessId: BIZ, role: "staff", overrides: null, viaOwnerFallback: false };
      const d = authz.decideAny(tenant, caps, null);
      if (!d.ok) throw new actual.AuthzError(d.code);
      return {
        userId: UID,
        businessId: BIZ,
        business: (db.tables.businesses ?? []).find((b) => b.id === BIZ),
        role: "staff",
        viaOwnerFallback: false,
        can: (c: any) => authz.decide(tenant, c, null).ok,
        assertOwns: async (table: string, id: unknown) => {
          if (!(db.tables[table] ?? []).find((r) => r.id === id && r.business_id === BIZ)) throw new actual.AuthzError("NOT_FOUND");
        },
      };
    },
  };
});

import * as rentals from "@/app/(app)/rentals/actions";
import * as site from "@/app/s/[slug]/actions";
import { quoteRental } from "./rental-price.server";
import { sanitizePriceRules, standardRentalPrice, carRates } from "./rental-price";

function fd(entries: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

function seed() {
  db.tables = {
    businesses: [
      { id: BIZ, owner_id: UID, name: "A", slug: "biz-a", currency: "EUR", phone: "+38300000100", email: null },
      { id: OTHER, owner_id: "x", name: "B", slug: "biz-b", currency: "EUR", phone: null, email: null },
    ],
    rentals: [],
    payments: [],
    vehicles: [
      { id: CAR, business_id: BIZ, make: "Test", model: "One", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: 4500, weekly_price_cents: 25000, monthly_price_cents: null },
      { id: CAR_M, business_id: BIZ, make: "Test", model: "Two", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: 4000, weekly_price_cents: 22000, monthly_price_cents: 80000 },
      { id: CAR_NOPRICE, business_id: BIZ, make: "Test", model: "Three", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: null },
      { id: CAR_FOREIGN, business_id: OTHER, make: "Test", model: "Four", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: 100 },
    ],
    clients: [{ id: CLIENT, business_id: BIZ, full_name: "C", deleted: false }],
    maintenance_blocks: [],
    promo_codes: [
      { id: "p-ten", business_id: BIZ, code: "TEN", discount_type: "percent", discount_value: 10, active: true, used_count: 0, max_uses: null, min_total_cents: null, valid_from: null, valid_to: null },
      { id: "p-fix", business_id: BIZ, code: "FIX20", discount_type: "fixed", discount_value: 2000, active: true, used_count: 0, max_uses: null, min_total_cents: 20000, valid_from: null, valid_to: null },
      { id: "p-off", business_id: BIZ, code: "OFF", discount_type: "percent", discount_value: 50, active: false, used_count: 0, max_uses: null, min_total_cents: null, valid_from: null, valid_to: null },
      // Same code in another business, much bigger: must never be used for BIZ.
      { id: "p-ten-foreign", business_id: OTHER, code: "TEN", discount_type: "percent", discount_value: 90, active: true, used_count: 0, max_uses: null, min_total_cents: null, valid_from: null, valid_to: null },
      { id: "p-big-foreign", business_id: OTHER, code: "BIG", discount_type: "percent", discount_value: 90, active: true, used_count: 0, max_uses: null, min_total_cents: null, valid_from: null, valid_to: null },
    ],
    price_rules: [
      { id: "rule-summer", business_id: BIZ, vehicle_id: null, label: "Summer", start_date: "2027-07-01", end_date: "2027-08-31", adjust_type: "percent", adjust_value: 20 },
      { id: "rule-car", business_id: BIZ, vehicle_id: CAR_M, label: "Promo car", start_date: "2027-07-01", end_date: "2027-07-31", adjust_type: "fixed_daily", adjust_value: 3500 },
      { id: "rule-foreign", business_id: OTHER, vehicle_id: null, label: "x", start_date: "2020-01-01", end_date: null, adjust_type: "percent", adjust_value: -90 },
    ],
    rental_extras: [
      { id: GPS, business_id: BIZ, name: "GPS", kind: "per_day", unit_cents: 300, active: true },
      { id: DELIVERY, business_id: BIZ, name: "Delivery", kind: "flat", unit_cents: 1500, active: true },
      { id: OLD_EXTRA, business_id: BIZ, name: "Old", kind: "flat", unit_cents: 999, active: false },
      { id: EXTRA_FOREIGN, business_id: OTHER, name: "GPS", kind: "per_day", unit_cents: 1, active: true },
    ],
  };
}

beforeEach(() => {
  db.audit = [];
  db.seq = 0;
  db.failSelect = new Set();
  seed();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  // BKG-01b: the public request checks "tomorrow … 12 months" on local days.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T10:00:00Z"));
  vi.stubEnv("REQUEST_IP_HASH_SECRET", "test-only-not-a-secret-".padEnd(40, "x"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type Case = { name: string; car: string; from: string; to: string; promo?: string; extras?: unknown[] };

const backOffice = async (c: Case) => {
  const f = fd({ client_id: CLIENT, vehicle_id: c.car, pickup_date: c.from, return_date: c.to, promo_code: c.promo ?? "", extras_json: JSON.stringify(c.extras ?? []) });
  await expect(rentals.createRental({}, f)).rejects.toThrow(/REDIRECT:\/rentals\//);
  return db.tables.rentals[db.tables.rentals.length - 1];
};

const publicForm = (c: Case, over: Record<string, string> = {}) =>
  fd({
    slug: "biz-a",
    vehicle_id: c.car,
    pickup_date: c.from,
    return_date: c.to,
    name: "Test Customer",
    phone: "+38300000101",
    promo_code: c.promo ?? "",
    extras_json: JSON.stringify(c.extras ?? []),
    ...over,
  });

const online = async (c: Case, over: Record<string, string> = {}) => {
  const r = await site.createOnlineReservation({}, publicForm(c, over));
  expect(r.error).toBeUndefined();
  expect(r.ok).toBe(true);
  // BKG-01b: the public site stores a BOOKING REQUEST (quote snapshot), never a rental.
  expect(db.tables.rentals).toHaveLength(0);
  const q = db.tables.booking_requests[db.tables.booking_requests.length - 1];
  // The request's price, in the rental's column names (what approval writes).
  return {
    ...q,
    daily_rate_cents: q.quote.daily_cents,
    total_cents: q.quoted_total_cents,
    discount_cents: q.quote.discount_cents,
    promo_code: q.quote.promo_code,
    extras: q.quote.extras,
  };
};

const PRICE_FIELDS = ["daily_rate_cents", "total_cents", "discount_cents", "promo_code", "extras"] as const;
const pick = (r: Row) => Object.fromEntries(PRICE_FIELDS.map((k) => [k, r[k]]));

const CASES: (Case & { total: number })[] = [
  { name: "1 day", car: CAR, from: "2027-01-10", to: "2027-01-11", total: 4500 },
  { name: "3 days", car: CAR, from: "2027-01-10", to: "2027-01-13", total: 13500 },
  { name: "6 days → the week price is cheaper", car: CAR, from: "2027-01-10", to: "2027-01-16", total: 25000 },
  { name: "10 days = 1 week + 3 days", car: CAR, from: "2027-01-10", to: "2027-01-20", total: 25000 + 13500 },
  { name: "31 days with a month price", car: CAR_M, from: "2027-03-01", to: "2027-04-01", total: 80000 + 4000 },
  { name: "summer rule (+20%) on the pickup day", car: CAR, from: "2027-07-10", to: "2027-07-12", total: 2 * 5400 },
  { name: "car-only fixed day price beats the business rule", car: CAR_M, from: "2027-07-10", to: "2027-07-13", total: 3 * 3500 },
  { name: "discount code (10%)", car: CAR, from: "2027-01-10", to: "2027-01-13", promo: "ten", total: 13500 - 1350 },
  { name: "fixed code below its minimum → no discount", car: CAR, from: "2027-01-10", to: "2027-01-13", promo: "FIX20", total: 13500 },
  { name: "fixed code above its minimum", car: CAR, from: "2027-01-10", to: "2027-01-16", promo: "FIX20", total: 25000 - 2000 },
  { name: "switched-off code → no discount", car: CAR, from: "2027-01-10", to: "2027-01-13", promo: "OFF", total: 13500 },
  { name: "another business's code → no discount", car: CAR, from: "2027-01-10", to: "2027-01-13", promo: "BIG", total: 13500 },
  {
    name: "extras: per-day GPS × 3 + flat delivery",
    car: CAR,
    from: "2027-01-10",
    to: "2027-01-13",
    extras: [{ id: GPS, qty: 3 }, { id: DELIVERY, qty: 1 }],
    total: 13500 + 900 + 1500,
  },
  {
    name: "rule + code + extras (extras are not discounted)",
    car: CAR,
    from: "2027-07-10",
    to: "2027-07-20",
    promo: "TEN",
    extras: [{ id: GPS, qty: 10 }, { id: DELIVERY, qty: 0 }],
    // 10 days in summer: week 300.00 + 3 × 54.00 = 462.00; −10% = 415.80; + 30.00 + 15.00
    total: 46200 - 4620 + 3000 + 1500,
  },
];

describe("PRC-00 — public site and back office give the same price", () => {
  it.each(CASES)("$name", async (c) => {
    const bo = await backOffice(c);
    seed(); // fresh car calendar and code counters
    if (Math.round((Date.parse(c.to) - Date.parse(c.from)) / 86_400_000) > 30) {
      // BKG-01b (PDR-0007 D10): longer than 30 days is not accepted online ("Na kontaktoni").
      const r = await site.createOnlineReservation({}, publicForm(c));
      expect(r).toMatchObject({ ok: false, code: "too_long", contact: true });
      expect(db.tables.booking_requests ?? []).toHaveLength(0);
      return;
    }
    const pub = await online(c);
    expect(pub.total_cents).toBe(c.total);
    expect(pick(pub)).toEqual(pick(bo));
    expect(pub).toMatchObject({ business_id: BIZ, source: "public_site", status: "pending" });
  });

  it("the estimate on the page uses the same calculation (labels/ids never sent)", async () => {
    // Shape the page builds for the browser: rules without id/label.
    const pageRules = sanitizePriceRules(db.tables.price_rules.filter((r) => r.business_id === BIZ)).map((x, i) => ({ ...x, id: String(i), label: null }));
    for (const c of CASES.filter((x) => !x.promo && !x.extras)) {
      const car = db.tables.vehicles.find((v) => v.id === c.car)!;
      const days = Math.round((Date.parse(c.to) - Date.parse(c.from)) / 86_400_000);
      const est = standardRentalPrice({ rates: carRates(car), rules: pageRules, vehicleId: c.car, pickupDate: c.from, days });
      expect(est.totalCents, c.name).toBe(c.total);
    }
  });
});

describe("PRC-00 — what the browser sends about money is ignored", () => {
  const c: Case = { name: "3 days", car: CAR, from: "2027-01-10", to: "2027-01-13" };

  it("typed day price / total fields are ignored", async () => {
    const r = await online(c, { daily_rate: "1", total: "1", daily_rate_cents: "1", total_cents: "1", price: "0", discount_cents: "13500" });
    expect(pick(r)).toEqual({ daily_rate_cents: 4500, total_cents: 13500, discount_cents: 0, promo_code: null, extras: [] });
  });

  it("extra name / kind / price / amount sent by the browser are ignored — the catalog decides", async () => {
    const r = await online({
      ...c,
      extras: [{ id: GPS, qty: 3, name: "Free", kind: "flat", unit_cents: 1, amount_cents: 1 }, { id: DELIVERY, qty: 0, unit_cents: 0 }],
    });
    expect(r.extras).toEqual([
      { name: "GPS", kind: "per_day", unit_cents: 300, qty: 3, amount_cents: 900 },
      { name: "Delivery", kind: "flat", unit_cents: 1500, qty: 1, amount_cents: 1500 },
    ]);
    expect(r.total_cents).toBe(13500 + 900 + 1500);
  });

  it("another business's price rule is never applied (its −90% from 2020 exists in the seed)", async () => {
    const r = await online(c);
    expect(r.daily_rate_cents).toBe(4500);
  });

  it("same code name in another business: this business's 10% is used; NO counter is counted at request time (#87, approval counts)", async () => {
    const n0 = rpcOpts.calls!.length;
    const r = await online({ ...c, promo: "TEN" });
    expect(r).toMatchObject({ discount_cents: 1350, promo_code: "TEN", total_cents: 12150 });
    const byId = Object.fromEntries(db.tables.promo_codes.map((p) => [p.id, p.used_count]));
    expect(byId["p-ten"]).toBe(0);
    expect(byId["p-ten-foreign"]).toBe(0);
    expect(rpcOpts.calls!.slice(n0).map((x) => x.fn)).toEqual(["create_online_request"]);
  });
});

describe("PRC-00 — refused extras and prices (nothing is created)", () => {
  const c: Case = { name: "3 days", car: CAR, from: "2027-01-10", to: "2027-01-13" };
  const refused = async (over: Record<string, string>, key: string) => {
    const before = { clients: db.tables.clients.length, rentals: db.tables.rentals.length };
    const r = await site.createOnlineReservation({}, publicForm(c, over));
    expect(r.ok).not.toBe(true);
    expect(r.errorKey).toBe(key);
    expect(db.tables.clients.length).toBe(before.clients);
    expect(db.tables.rentals.length).toBe(before.rentals);
    expect(db.tables.booking_requests ?? []).toHaveLength(0);
  };

  it.each<[string, unknown]>([
    ["unknown id", [{ id: "99999999-9999-4999-8999-999999999999", qty: 1 }]],
    ["another business's extra", [{ id: EXTRA_FOREIGN, qty: 1 }]],
    ["switched-off extra", [{ id: OLD_EXTRA, qty: 1 }]],
    ["same extra twice", [{ id: GPS, qty: 1 }, { id: GPS, qty: 1 }]],
    ["only a name and a price (no id)", [{ name: "GPS", kind: "flat", unit_cents: 1, qty: 1 }]],
    ["not a list", { id: GPS, qty: 1 }],
  ])("%s → extrasChanged", async (_n, extras) => {
    await refused({ extras_json: JSON.stringify(extras) }, "extrasChanged");
  });

  it("extras field that is not JSON → extrasChanged", async () => {
    await refused({ extras_json: "{oops" }, "extrasChanged");
  });

  it("extras catalog unreadable → priceUnavailable (fails closed)", async () => {
    db.failSelect.add("rental_extras");
    await refused({ extras_json: JSON.stringify([{ id: GPS, qty: 1 }]) }, "priceUnavailable");
  });

  it("price rules unreadable → priceUnavailable, never a guessed price", async () => {
    db.failSelect.add("price_rules");
    await refused({}, "priceUnavailable");
  });

  it("car without a valid day price → priceUnavailable (no request at 0.00)", async () => {
    const before = db.tables.clients.length;
    const r = await site.createOnlineReservation({}, publicForm({ ...c, car: CAR_NOPRICE }));
    expect(r.errorKey).toBe("priceUnavailable");
    expect(db.tables.clients.length).toBe(before);
    expect(db.tables.rentals).toHaveLength(0);
  });

  it("another business's car through this business's slug → refused as before", async () => {
    const r = await site.createOnlineReservation({}, publicForm({ ...c, car: CAR_FOREIGN }));
    expect(r.code).toBe("car_unavailable");
    expect(r.error).toBe("Na vjen keq, kjo veturë nuk është e disponueshme.");
    expect(db.tables.rentals).toHaveLength(0);
    expect(db.tables.booking_requests ?? []).toHaveLength(0);
  });

  it("malformed dates → refused before pricing", async () => {
    const r = await site.createOnlineReservation({}, publicForm({ ...c, from: "2027-02-30", to: "2027-03-02" }));
    expect(r.code).toBe("invalid_dates");
    expect(db.tables.rentals).toHaveLength(0);
    expect(db.tables.booking_requests ?? []).toHaveLength(0);
  });
});

describe("PRC-00 — the quote snapshot (what was priced, by which rules)", () => {
  it("names the car prices, the rule, the blocks, the code and the extras", async () => {
    const q = await quoteRental({ from: (t: string) => query(t) }, BIZ, {
      vehicleId: CAR,
      pickupDate: "2027-07-10",
      days: 10,
      promoCode: "TEN",
      extrasRaw: [{ id: GPS, qty: 10 }],
      today: "2027-06-01",
    });
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    expect(q.quote).toEqual({
      version: 1,
      vehicle_id: CAR,
      pickup_date: "2027-07-10",
      days: 10,
      priced_on: "2027-06-01",
      car_rates: { daily: 4500, weekly: 25000, monthly: null },
      price_rule: { id: "rule-summer", label: "Summer", adjust_type: "percent", adjust_value: 20 },
      effective_rates: { daily: 5400, weekly: 30000, monthly: null },
      blocks: { months: 0, weeks: 1, days: 3 },
      daily_cents: 5400,
      base_cents: 46200,
      promo_code: "TEN",
      discount_cents: 4620,
      extras: [{ name: "GPS", kind: "per_day", unit_cents: 300, qty: 10, amount_cents: 3000 }],
      extras_cents: 3000,
      total_cents: 46200 - 4620 + 3000,
    });
    expect(q.promoRow?.id).toBe("p-ten");
  });

  it("a car of another business cannot be quoted for this business", async () => {
    const q = await quoteRental({ from: (t: string) => query(t) }, BIZ, { vehicleId: CAR_FOREIGN, pickupDate: "2027-01-10", days: 2, promoCode: "", extrasRaw: [], today: "2027-01-01" });
    expect(q).toEqual({ ok: false, error: "price_unavailable" });
  });
});
