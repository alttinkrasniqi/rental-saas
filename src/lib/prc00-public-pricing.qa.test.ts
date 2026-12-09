// QA (independent, PR 3.3 PRC-00): gap tests on top of prc00-public-pricing.test.ts.
// Same in-memory Supabase stub (copied: vi.mock is hoisted per file, so it cannot be
// shared). Fake ids and names only. Covers: back-office regressions (open-ended + code,
// code typed in lower case with spaces), fail-safe on an unreadable code, a code bigger
// than the price, a used-up code, a foreign price rule aimed at this business's car,
// what the public action returns, what the public page sends to the browser, and one
// pinned P3 (rule tie-break depends on row order).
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

vi.mock("@/app/s/[slug]/booking-app", () => ({ BookingApp: () => null }));
vi.mock("@/lib/site", () => ({ mergeSettings: (x: any) => x }));

import * as rentals from "@/app/(app)/rentals/actions";
import * as site from "@/app/s/[slug]/actions";
import { applicablePriceRule } from "./pricing";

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
  // BKG-01b: public requests check "tomorrow … 12 months" on local days and hash the IP.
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
  // BKG-01b: a booking REQUEST with the quote snapshot (never a rental); its price in rental column names.
  const q = db.tables.booking_requests[db.tables.booking_requests.length - 1];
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

const c3: Case = { name: "3 days", car: CAR, from: "2027-01-10", to: "2027-01-13" };
const used = (id: string) => db.tables.promo_codes.find((p) => p.id === id)!.used_count;

describe("QA PRC-00 — back office unchanged for existing inputs", () => {
  it("code typed in lower case with spaces still applies (same normalisation as before)", async () => {
    const r = await backOffice({ ...c3, promo: "  ten " });
    expect(pick(r)).toEqual({ daily_rate_cents: 4500, total_cents: 12150, discount_cents: 1350, promo_code: "TEN", extras: [] });
    expect(used("p-ten")).toBe(1);
  });

  it("open-ended rental: no discount, code not counted, total 0, extras still snapshotted", async () => {
    const f = fd({ client_id: CLIENT, vehicle_id: CAR, pickup_date: "2027-01-10", open_ended: "on", promo_code: "TEN", extras_json: JSON.stringify([{ id: DELIVERY, qty: 1 }]) });
    await expect(rentals.createRental({}, f)).rejects.toThrow(/REDIRECT:\/rentals\//);
    const r = db.tables.rentals[db.tables.rentals.length - 1];
    expect(r).toMatchObject({ open_ended: true, total_cents: 0, discount_cents: 0, promo_code: null });
    expect(r.extras).toEqual([{ name: "Delivery", kind: "flat", unit_cents: 1500, qty: 1, amount_cents: 1500 }]);
    expect(used("p-ten")).toBe(0);
  });

  it("no extras_json field at all → rental without extras (as before)", async () => {
    const f = fd({ client_id: CLIENT, vehicle_id: CAR, pickup_date: "2027-01-10", return_date: "2027-01-13" });
    await expect(rentals.createRental({}, f)).rejects.toThrow(/REDIRECT:\/rentals\//);
    expect(pick(db.tables.rentals[0])).toEqual({ daily_rate_cents: 4500, total_cents: 13500, discount_cents: 0, promo_code: null, extras: [] });
  });

  it('extras_json "null" is now read as "no extras" (before: refused). Harmless — no money added', async () => {
    const f = fd({ client_id: CLIENT, vehicle_id: CAR, pickup_date: "2027-01-10", return_date: "2027-01-13", extras_json: "null" });
    await expect(rentals.createRental({}, f)).rejects.toThrow(/REDIRECT:\/rentals\//);
    expect(db.tables.rentals[0].total_cents).toBe(13500);
  });
});

describe("QA PRC-00 — public money edge cases", () => {
  it("code table unreadable → request saved at the FULL price (never 0, never a guessed discount)", async () => {
    db.failSelect.add("promo_codes");
    const r = await online({ ...c3, promo: "TEN" });
    expect(pick(r)).toEqual({ daily_rate_cents: 4500, total_cents: 13500, discount_cents: 0, promo_code: null, extras: [] });
  });

  it("fixed code bigger than the car price → discount capped at the car price; extras still charged", async () => {
    db.tables.promo_codes.push({ id: "p-huge", business_id: BIZ, code: "HUGE", discount_type: "fixed", discount_value: 999_999, active: true, used_count: 0, max_uses: null, min_total_cents: null, valid_from: null, valid_to: null });
    const r = await online({ ...c3, promo: "HUGE", extras: [{ id: DELIVERY, qty: 1 }] });
    expect(r).toMatchObject({ discount_cents: 13500, total_cents: 1500, promo_code: "HUGE" });
  });

  it("used-up code (max_uses reached) → no discount, counter not touched", async () => {
    const p = db.tables.promo_codes.find((x) => x.id === "p-ten")!;
    p.max_uses = 2;
    p.used_count = 2;
    const r = await online({ ...c3, promo: "TEN" });
    expect(r).toMatchObject({ discount_cents: 0, promo_code: null, total_cents: 13500 });
    expect(p.used_count).toBe(2);
  });

  it("another business's rule aimed at THIS business's car id is never applied", async () => {
    db.tables.price_rules.push({ id: "rule-x", business_id: OTHER, vehicle_id: CAR, label: "x", start_date: "2020-01-01", end_date: null, adjust_type: "fixed_daily", adjust_value: 1 });
    const r = await online(c3);
    expect(r).toMatchObject({ daily_rate_cents: 4500, total_cents: 13500 });
  });

  it("the public action returns no price details (no quote, rule, code row or ids)", async () => {
    const res = await site.createOnlineReservation({}, publicForm({ ...c3, promo: "TEN", extras: [{ id: GPS, qty: 3 }] }));
    // BKG-01b: answer code + texts + contact links; still no price, rule, code row or ids.
    expect(Object.keys(res).sort()).toEqual(["callPhone", "carName", "code", "from", "holdUntil", "message", "messageEn", "ok", "to", "waPhone", "waText"]);
    const text = JSON.stringify(res);
    for (const s of ["p-ten", "rule-", GPS, "1350", "TEN"]) expect(text).not.toContain(s);
  });

  it("refused price → error shown through the site dict key (Albanian on an SQ page), nothing created", async () => {
    db.failSelect.add("price_rules");
    const res = await site.createOnlineReservation({}, publicForm(c3));
    expect(res.errorKey).toBe("priceUnavailable");
    const { dict } = await import("@/app/s/[slug]/i18n");
    expect(dict.sq.priceUnavailable).toMatch(/çmimin/);
    expect(dict.sq.extrasChanged).toMatch(/Shtesat/);
    expect(db.tables.clients).toHaveLength(1); // only the seeded one
    expect(db.tables.booking_requests ?? []).toHaveLength(0);
  });
});

describe("QA PRC-00 — what the public page sends to the browser", () => {
  it("price rules: only this business's, no label / business id / real id", async () => {
    const { default: Page } = await import("@/app/s/[slug]/page");
    const el: any = await Page({ params: Promise.resolve({ slug: "biz-a" }) });
    const rules = el.props.priceRules as any[];
    expect(rules).toHaveLength(2); // rule-summer + rule-car; the OTHER business's rule is not sent
    for (const r of rules) {
      expect(Object.keys(r).sort()).toEqual(["adjust_type", "adjust_value", "end_date", "id", "label", "start_date", "vehicle_id"]);
      expect(r.label).toBeNull();
      expect(r.id).toMatch(/^\d+$/);
    }
    const text = JSON.stringify(rules);
    for (const s of ["Summer", "Promo car", "rule-", BIZ, OTHER]) expect(text).not.toContain(s);
  });
});

describe("QA PRC-00 — known P3 pinned", () => {
  // Two rules for the same car scope starting the same day: the winner depends on
  // the order the rows come back (no ORDER BY on the page's or the server's query,
  // no tie-break in applicablePriceRule). Page estimate and stored price come from
  // separate queries, so in theory they could disagree. it.fails = "not fixed yet".
  it("same rules in a different row order give the same rule (#88 fixed)", () => {
    const a = { id: "a", vehicle_id: null, label: null, start_date: "2027-07-01", end_date: null, adjust_type: "percent" as const, adjust_value: 10 };
    const b = { ...a, id: "b", adjust_value: 30 };
    expect(applicablePriceRule([a, b], CAR, "2027-07-10")?.adjust_value).toBe(applicablePriceRule([b, a], CAR, "2027-07-10")?.adjust_value);
  });
});
