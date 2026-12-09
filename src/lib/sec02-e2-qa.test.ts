// QA (independent) for SEC-02 E2 — 2026-12-06. Harness copied from
// sec02-e2-pricing.test.ts (Backend) and extended: rate-limit keys are recorded and
// the Supabase auth stub also answers verifyOtp / exchangeCodeForSession for the
// /auth/confirm route. Expected prices are worked out independently with
// src/lib/pricing.ts / promo.ts / extras.ts (never with rental-price.ts).
// Original header:
// SEC-02 phase E2 (M1-step2-plan §4.3 D-8, PDR-0008 D2b, PRD M1-01 AC12, QA-E-1/2/3/5,
// known issue #52): the server works out the price of create / edit / extend; a typed
// price is saved only with `pricing.override` AND a reason; updatePassword trusts the
// device only after a real reset link. In-memory Supabase stub with REAL range filters
// and the REAL decision table (authz.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRentalRpc, type FakeRpcOptions } from "./test-support/fake-rental-rpc";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UID2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const R = "66666666-6666-4666-8666-666666666666";
const CAR = "33333333-3333-4333-8333-333333333333";
const CAR2 = "33333333-3333-4333-8333-333333333334";
const CAR_BLOCKED = "33333333-3333-4333-8333-333333333335";
const CAR_FOREIGN = "44444444-4444-4444-8444-444444444444";
const CLIENT = "55555555-5555-4555-8555-555555555555";
const EXTRA = "88888888-8888-4888-8888-888888888885";
const EXTRA_FOREIGN = "88888888-8888-4888-8888-888888888886";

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

const session = { userId: UID as string | null, passwordUpdates: 0, otpOk: true };
// VEH-00b: handover / return / discount-code counter go through supabase.rpc (fake: test-support/fake-rental-rpc.ts).
const rpcOpts: FakeRpcOptions = { calls: [], failWith: {} };
function rentalRpc(fn: string, args: any) {
  return fakeRentalRpc(() => db.tables, rpcOpts)(fn, args);
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: session.userId ? { id: session.userId } : null }, error: null }),
      updateUser: async () => ((session.passwordUpdates += 1), { error: null }),
      verifyOtp: async () => (session.otpOk ? { data: { user: { id: session.userId } }, error: null } : { data: { user: null }, error: { message: "bad" } }),
      exchangeCodeForSession: async () => (session.otpOk ? { data: { user: { id: session.userId } }, error: null } : { data: { user: null }, error: { message: "bad" } }),
    },
    from: (t: string) => query(t),
    rpc: (fn: string, args: any) => rentalRpc(fn, args),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => query(t), rpc: (fn: string, args: any) => rentalRpc(fn, args) }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async (x: any) => void db.audit.push(x) }));
vi.mock("@/lib/notify", () => ({ notifyBookingConfirmed: async () => {}, notifySuspiciousLogin: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => (k: string) => k }));

// Auth-flow doubles (updatePassword).
const jar = new Map<string, string>();
const limited = new Set<string>();
const rlKeys: string[] = [];
const trusted: string[] = [];
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    delete: (n: string) => void jar.delete(n),
    set: (n: string, v: string) => void jar.set(n, v),
  }),
  headers: async () => new Headers({ "x-forwarded-for": "1.2.3.4" }),
}));
vi.mock("@/lib/ratelimit", () => ({
  clientIp: async () => "1.2.3.4",
  rateLimit: async (key: string) => (rlKeys.push(key), { allowed: ![...limited].some((p) => key.startsWith(p)), retryAfter: 60 }),
  retryMessage: () => "RATE_LIMITED",
}));
vi.mock("@/lib/device-trust", () => ({
  getGeo: async () => ({ ip: "", country: "", city: "" }),
  trustCurrentDevice: async (uid: string) => void trusted.push(uid),
}));
vi.mock("@/lib/pwned", () => ({ isPwnedPassword: async () => false }));

const who = { role: "owner" as string, overrides: null as unknown };
vi.mock("@/lib/authorize", async () => {
  const actual = await vi.importActual<typeof import("./authorize")>("./authorize");
  const authz = await vi.importActual<typeof import("./authz")>("./authz");
  return {
    ...actual,
    authorize: async (need: any, opts?: { action?: string }) => {
      const caps = Array.isArray(need) ? need : [need];
      const tenant = { kind: "one" as const, businessId: BIZ, role: who.role, overrides: who.overrides, viaOwnerFallback: false };
      const d = authz.decideAny(tenant, caps, null);
      if (!d.ok) {
        db.audit.push({ action: "permission_denied", metadata: { action: opts?.action, capability: caps.join("|") } });
        throw new actual.AuthzError(d.code);
      }
      return {
        userId: UID,
        businessId: BIZ,
        business: (db.tables.businesses ?? []).find((b) => b.id === BIZ),
        role: who.role,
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
import * as edit from "@/app/(app)/rentals/[id]/edit/actions";
import * as auth from "@/app/(auth)/actions";
import { RECOVERY_COOKIE, DEVICE_COOKIE, createRecoveryToken, createDeviceToken } from "./device";

function fd(entries: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}
const rental = () => db.tables.rentals.find((r) => r.id === R)!;
const created = () => db.tables.rentals.find((r) => r.id !== R)!;
const audits = (action: string) => db.audit.filter((a) => a.action === action);
const local = (d: string, t: string) => new Date(`${d}T${t}`).toISOString();

function seed() {
  db.tables = {
    businesses: [{ id: BIZ, owner_id: UID, name: "A", currency: "EUR" }],
    rentals: [
      {
        id: R, business_id: BIZ, vehicle_id: CAR, client_id: CLIENT, status: "RESERVED", source: "manual",
        // Owner agreed 200.00 for 3 days at 40.00/day (e.g. delivery included).
        daily_rate_cents: 4000, total_cents: 20000, discount_cents: 0, deposit_cents: 0, paid_cents: 0, extras: [],
        pickup_at: local("2026-12-10", "09:00"), return_at: local("2026-12-13", "09:00"), open_ended: false, notes: null,
      },
    ],
    payments: [],
    deposit_transactions: [],
    vehicles: [
      // €45/day, €250/week
      { id: CAR, business_id: BIZ, status: "RESERVED", daily_price_cents: 4500, weekly_price_cents: 25000, monthly_price_cents: null, archived: false },
      { id: CAR2, business_id: BIZ, status: "AVAILABLE", daily_price_cents: 6000, weekly_price_cents: null, monthly_price_cents: null, archived: false },
      { id: CAR_BLOCKED, business_id: BIZ, status: "AVAILABLE", daily_price_cents: 3000, archived: false },
      { id: CAR_FOREIGN, business_id: OTHER, status: "AVAILABLE", daily_price_cents: 1, archived: false },
    ],
    clients: [{ id: CLIENT, business_id: BIZ, full_name: "C", deleted: false }],
    maintenance_blocks: [
      { id: "b1", business_id: BIZ, vehicle_id: CAR_BLOCKED, start_date: "2027-02-10", end_date: "2027-02-11" },
      { id: "b2", business_id: BIZ, vehicle_id: CAR, start_date: "2026-12-20", end_date: "2026-12-21" },
      { id: "b3", business_id: OTHER, vehicle_id: CAR2, start_date: "2027-01-01", end_date: "2027-12-31" },
    ],
    promo_codes: [{ id: "p1", business_id: BIZ, code: "TEN", discount_type: "percent", discount_value: 10, active: true, used_count: 0 }],
    price_rules: [
      { id: "rule1", business_id: BIZ, vehicle_id: null, label: "Summer", start_date: "2027-07-01", end_date: "2027-08-31", adjust_type: "percent", adjust_value: 20 },
      { id: "rule-foreign", business_id: OTHER, vehicle_id: null, label: "x", start_date: "2020-01-01", end_date: null, adjust_type: "percent", adjust_value: -90 },
    ],
    rental_extras: [
      { id: EXTRA, business_id: BIZ, name: "GPS", kind: "per_day", unit_cents: 300, active: true },
      { id: EXTRA_FOREIGN, business_id: OTHER, name: "GPS", kind: "per_day", unit_cents: 1, active: true },
    ],
  };
}

beforeEach(() => {
  who.role = "owner";
  who.overrides = null;
  db.audit = [];
  db.seq = 0;
  db.failSelect = new Set();
  session.userId = UID;
  session.passwordUpdates = 0;
  jar.clear();
  limited.clear();
  rlKeys.length = 0;
  session.otpOk = true;
  trusted.length = 0;
  process.env.DEVICE_TOKEN_SECRET = "test-secret";
  seed();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// ---------------------------------------------------------------------------
// createRental: 3 days in January (no rule) on CAR = 3 × 45 = 135.00
const createForm = (over: Record<string, string> = {}) =>
  fd({ client_id: CLIENT, vehicle_id: CAR, pickup_date: "2027-01-10", pickup_time: "09:00", return_date: "2027-01-13", return_time: "09:00", daily_rate: "45", total: "135", ...over });

import { GET as confirmGET } from "@/app/auth/confirm/route";
import { verifyDeviceToken, verifyRecoveryToken } from "./device";
import { applicablePriceRule, bestPrice, effectiveRates } from "./pricing";
import { evalPromo } from "./promo";

// Independent oracle: the chain pricing.ts exposes (car rates → rule on pickup day → best mix).
function oracle(car: Row, rules: Row[], pickupDate: string, days: number) {
  const eff = effectiveRates(
    { daily: car.daily_price_cents, weekly: car.weekly_price_cents ?? null, monthly: car.monthly_price_cents ?? null },
    applicablePriceRule(rules.filter((r) => r.business_id === BIZ) as any, car.id, pickupDate),
  );
  return { daily: eff.daily, total: bestPrice(days, eff.daily, eff.weekly ?? 0, eff.monthly ?? 0).cents };
}
const CREATED = /REDIRECT:\/rentals\/.+\?toast=created/;
const editForm = (over: Record<string, string> = {}) =>
  fd({
    id: R, client_id: CLIENT, vehicle_id: CAR,
    pickup_date: "2026-12-10", pickup_time: "09:00", return_date: "2026-12-13", return_time: "09:00",
    daily_rate: "40", total: "200", payment_method: "CASH", notes: "", ...over,
  });
const SAVED = `REDIRECT:/rentals/${R}?toast=saved`;
const CAR_M = "33333333-3333-4333-8333-33333333aaaa";
const CAR_F = "33333333-3333-4333-8333-33333333bbbb";
const EXTRA_FLAT = "88888888-8888-4888-8888-88888888aaaa";
const EXTRA_OFF = "88888888-8888-4888-8888-88888888bbbb";
function seedQa() {
  db.tables.vehicles.push(
    { id: CAR_M, business_id: BIZ, status: "AVAILABLE", daily_price_cents: 4000, weekly_price_cents: 24000, monthly_price_cents: 80000, archived: false },
    { id: CAR_F, business_id: BIZ, status: "AVAILABLE", daily_price_cents: 4550, weekly_price_cents: null, monthly_price_cents: null, archived: false },
  );
  db.tables.price_rules.push(
    { id: "qa-fixed", business_id: BIZ, vehicle_id: CAR_M, label: "March", start_date: "2027-03-01", end_date: "2027-03-31", adjust_type: "fixed_daily", adjust_value: 3000 },
    { id: "qa-pct", business_id: BIZ, vehicle_id: CAR_F, label: "+15", start_date: "2027-05-01", end_date: "2027-05-31", adjust_type: "percent", adjust_value: 15 },
    { id: "qa-car2", business_id: BIZ, vehicle_id: CAR2, label: "Summer car2", start_date: "2027-07-01", end_date: "2027-08-31", adjust_type: "fixed_daily", adjust_value: 7000 },
  );
  db.tables.promo_codes.push({ id: "p2", business_id: BIZ, code: "FIX5", discount_type: "fixed", discount_value: 500, min_total_cents: 20000, active: true, used_count: 0 });
  db.tables.rental_extras.push(
    { id: EXTRA_FLAT, business_id: BIZ, name: "Child seat", kind: "flat", unit_cents: 1000, active: true },
    { id: EXTRA_OFF, business_id: BIZ, name: "Old", kind: "flat", unit_cents: 999, active: false },
  );
}
const carRow = (id: string) => db.tables.vehicles.find((v) => v.id === id)!;
const PRICE_KEYS = ["at", "calculated_daily_cents", "calculated_total_cents", "typed_daily_cents", "typed_total_cents"];

describe("QA-E2 create: standard price vs pricing.ts (oracle)", () => {
  beforeEach(seedQa);

  it("QA-P1 month + week tiers: 35 days on a car with day/week/month prices", async () => {
    who.role = "staff";
    const exp = oracle(carRow(CAR_M), db.tables.price_rules, "2027-01-01", 35);
    expect(exp.total).toBe(80000 + 4000 * 5 > 80000 + 24000 ? 80000 + 24000 : 80000 + 4000 * 5); // sanity: 1 month + 5 days or + 1 week
    await expect(rentals.createRental({}, createForm({ vehicle_id: CAR_M, pickup_date: "2027-01-01", return_date: "2027-02-05", daily_rate: "40", total: "" }))).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ daily_rate_cents: exp.daily, total_cents: exp.total });
    expect(audits("price_override_blocked")).toHaveLength(0);
  });

  it("QA-P2 fixed_daily rule: applies on the pickup day only (rental starting the day before the season → base price)", async () => {
    who.role = "staff";
    const before = oracle(carRow(CAR_M), db.tables.price_rules, "2027-02-27", 4);
    expect(before).toEqual({ daily: 4000, total: 16000 });
    await expect(rentals.createRental({}, createForm({ vehicle_id: CAR_M, pickup_date: "2027-02-27", return_date: "2027-03-03", daily_rate: "", total: "" }))).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ daily_rate_cents: 4000, total_cents: 16000 });
    db.tables.rentals = db.tables.rentals.filter((r) => r.id === R);
    const inSeason = oracle(carRow(CAR_M), db.tables.price_rules, "2027-03-01", 8);
    expect(inSeason.daily).toBe(3000);
    await expect(rentals.createRental({}, createForm({ vehicle_id: CAR_M, pickup_date: "2027-03-01", return_date: "2027-03-09", daily_rate: "", total: "" }))).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ daily_rate_cents: 3000, total_cents: inSeason.total });
  });

  it("QA-P3 percent rule with half a cent (45.50 × 1.15 = 52.325) → integer cents, same as pricing.ts; promo 10% rounded", async () => {
    who.role = "staff";
    const exp = oracle(carRow(CAR_F), db.tables.price_rules, "2027-05-10", 3);
    expect(exp.daily).toBe(Math.round(4550 * 1.15));
    await expect(rentals.createRental({}, createForm({ vehicle_id: CAR_F, pickup_date: "2027-05-10", return_date: "2027-05-13", daily_rate: "", total: "", promo_code: "ten" }))).rejects.toThrow(CREATED);
    const disc = evalPromo(db.tables.promo_codes[0] as any, exp.total, "2026-12-06");
    expect(created()).toMatchObject({ daily_rate_cents: exp.daily, discount_cents: (disc as any).discountCents, total_cents: exp.total - (disc as any).discountCents });
    expect(Number.isInteger(created().total_cents)).toBe(true);
  });

  it("QA-P4 promo minimum is checked against the SERVER price, not an agent's tampered total", async () => {
    who.role = "staff";
    // standard 135.00 < FIX5 minimum 200.00; agent claims 300.00 to unlock the code
    await expect(rentals.createRental({}, createForm({ total: "300", promo_code: "FIX5" }))).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ total_cents: 13500, discount_cents: 0, promo_code: null });
    expect(audits("price_override_blocked")).toHaveLength(1);
  });

  it("QA-P5 extras: flat qty 0 → charged and stored as 1; per-day qty 0 dropped; kind/amount tamper ignored; discount before extras", async () => {
    who.role = "staff";
    const x = JSON.stringify([
      { id: EXTRA_FLAT, qty: 0, kind: "per_day", unit_cents: 1, amount_cents: 0 },
      { id: EXTRA, qty: 0 },
    ]);
    await expect(rentals.createRental({}, createForm({ extras_json: x, promo_code: "TEN" }))).rejects.toThrow(CREATED);
    expect(created().extras).toEqual([{ name: "Child seat", kind: "flat", unit_cents: 1000, qty: 1, amount_cents: 1000 }]);
    expect(created()).toMatchObject({ discount_cents: 1350, total_cents: 13500 - 1350 + 1000 });
  });

  it("QA-P6 inactive catalog extra / duplicate id → refused, nothing created (no orphan client)", async () => {
    for (const x of [[{ id: EXTRA_OFF, qty: 1 }], [{ id: EXTRA, qty: 1 }, { id: EXTRA, qty: 2 }]]) {
      const r = await rentals.createRental({}, createForm({ extras_json: JSON.stringify(x), client_id: "__new__", new_client_name: "Test Client" }));
      expect(r.error).toBe("The extras have changed. Reload the page and try again.");
    }
    expect(db.tables.rentals).toHaveLength(1);
    expect(db.tables.clients).toHaveLength(1);
  });

  it("QA-P7 fails closed: vehicles read error / extras catalog read error → refused, never priced at 0", async () => {
    db.failSelect.add("vehicles");
    expect((await rentals.createRental({}, createForm())).error).toBe("Could not calculate the price. Please try again.");
    db.failSelect = new Set(["rental_extras"]);
    expect((await rentals.createRental({}, createForm({ extras_json: JSON.stringify([{ id: EXTRA, qty: 1 }]) }))).error).toBe("Could not calculate the price. Please try again.");
    db.failSelect = new Set(["maintenance_blocks"]);
    expect((await rentals.createRental({}, createForm())).error).toMatch(/blocked for maintenance/);
    expect(db.tables.rentals).toHaveLength(1);
  });

  it("QA-P8 (observation) a car whose day price is 0 is priced at 0 (treated as the owner's price, not refused)", async () => {
    carRow(CAR).daily_price_cents = 0;
    carRow(CAR).weekly_price_cents = null;
    await expect(rentals.createRental({}, createForm({ daily_rate: "", total: "" }))).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ daily_rate_cents: 0, total_cents: 0 });
  });

  it("QA-P9 owner: same price typed differently → no override, no log; blank/space reason refused", async () => {
    await expect(rentals.createRental({}, createForm({ daily_rate: "45.0", total: "135.00" }))).rejects.toThrow(CREATED);
    expect(audits("price_overridden")).toHaveLength(0);
    expect(audits("price_override_blocked")).toHaveLength(0);
    db.tables.rentals = db.tables.rentals.filter((r) => r.id === R);
    for (const reason of ["", "   ", "\n\t"]) {
      expect((await rentals.createRental({}, createForm({ total: "100", price_reason: reason }))).error).toBe("Write a reason for the price change.");
    }
    expect(db.tables.rentals).toHaveLength(1);
  });

  it("QA-P10 owner override: reason capped at 300 chars; audit metadata holds prices + reason only (no client data)", async () => {
    const long = "x".repeat(5000);
    await expect(rentals.createRental({}, createForm({ daily_rate: "40", total: "100", price_reason: long }))).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ daily_rate_cents: 4000, total_cents: 10000 });
    const a = audits("price_overridden");
    expect(a).toHaveLength(1);
    expect(a[0].metadata.reason).toHaveLength(300);
    expect(Object.keys(a[0].metadata).sort()).toEqual([...PRICE_KEYS, "reason"].sort());
    expect(a[0].metadata).toMatchObject({ calculated_daily_cents: 4500, calculated_total_cents: 13500, typed_daily_cents: 4000, typed_total_cents: 10000 });
    expect(JSON.stringify(a[0])).not.toMatch(/"C"|full_name|phone|email/);
  });

  it("QA-P11 agent tampered audit row: only prices, no reason even if one was sent", async () => {
    who.role = "staff";
    await expect(rentals.createRental({}, createForm({ total: "1", price_reason: "please" }))).rejects.toThrow(CREATED);
    const a = audits("price_override_blocked");
    expect(Object.keys(a[0].metadata).sort()).toEqual([...PRICE_KEYS].sort());
    expect(created().total_cents).toBe(13500);
  });

  it("QA-P12 invalid / negative typed amounts → refused (not read as 0)", async () => {
    for (const total of ["-5", "abc", "1.2.3", "99999999999999"]) {
      expect((await rentals.createRental({}, createForm({ total }))).error, total).toBe("Enter a valid amount.");
    }
    expect(db.tables.rentals).toHaveLength(1);
  });
});

describe("QA-E2 edit / extend", () => {
  beforeEach(seedQa);

  it("QA-E1 change car AND dates into that car's season → standard price on the new pickup day − discount + stored extras", async () => {
    who.role = "staff";
    Object.assign(rental(), { discount_cents: 1000, extras: [{ name: "GPS", kind: "flat", unit_cents: 500, qty: 1, amount_cents: 500 }] });
    const exp = oracle(carRow(CAR2), db.tables.price_rules, "2027-07-10", 3);
    expect(exp).toEqual({ daily: 7000, total: 21000 });
    await expect(edit.updateRentalAction({}, editForm({ vehicle_id: CAR2, pickup_date: "2027-07-10", return_date: "2027-07-13", total: "1", daily_rate: "1" }))).rejects.toThrow(SAVED);
    expect(rental()).toMatchObject({ vehicle_id: CAR2, daily_rate_cents: 7000, total_cents: 21000 - 1000 + 500 });
  });

  it("QA-E2 discount larger than the new car's price is capped (total never below the extras)", async () => {
    Object.assign(rental(), { discount_cents: 999999 });
    await expect(edit.updateRentalAction({}, editForm({ vehicle_id: CAR2, total: "", daily_rate: "", }))).rejects.toThrow(SAVED);
    expect(rental().total_cents).toBe(0);
  });

  it("QA-E3 agent removes a day → agreed 200.00 − 40.00", async () => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ return_date: "2026-12-12", total: "160" }))).rejects.toThrow(SAVED);
    expect(rental().total_cents).toBe(16000);
    expect(audits("price_override_blocked")).toHaveLength(0);
  });

  it("QA-E4 agent on an open-ended rental types a day price → ignored, stays open-ended at its own day price", async () => {
    who.role = "staff";
    Object.assign(rental(), { open_ended: true, total_cents: 0, return_at: rental().pickup_at });
    await expect(edit.updateRentalAction({}, editForm({ open_ended: "on", daily_rate: "1", total: "" }))).rejects.toThrow(SAVED);
    expect(rental()).toMatchObject({ open_ended: true, daily_rate_cents: 4000, total_cents: 0 });
    expect(audits("price_override_blocked")).toHaveLength(1);
  });

  it("QA-E5 availability on edit: overlap refused; back-to-back allowed; cancelled/completed do not block", async () => {
    const R2 = "66666666-6666-4666-8666-666666666667";
    db.tables.rentals.push({ id: R2, business_id: BIZ, vehicle_id: CAR, client_id: CLIENT, status: "RESERVED", pickup_at: local("2026-12-14", "09:00"), return_at: local("2026-12-16", "09:00"), open_ended: false });
    expect((await edit.updateRentalAction({}, editForm({ return_date: "2026-12-15", total: "" }))).error).toMatch(/already booked/);
    expect(rental().return_at).toBe(local("2026-12-13", "09:00"));
    await expect(edit.updateRentalAction({}, editForm({ return_date: "2026-12-14", total: "" }))).rejects.toThrow(SAVED); // return = next pickup
    for (const st of ["CANCELLED", "COMPLETED"]) {
      db.tables.rentals.find((r) => r.id === R2)!.status = st;
      await expect(edit.updateRentalAction({}, editForm({ return_date: "2026-12-15", total: "" }))).rejects.toThrow(SAVED);
    }
  });

  it("QA-E6 maintenance read error on edit → refused (fail closed), nothing written", async () => {
    const before = JSON.stringify(rental());
    db.failSelect.add("maintenance_blocks");
    expect((await edit.updateRentalAction({}, editForm({ notes: "x" }))).error).toMatch(/blocked for maintenance/);
    expect(JSON.stringify(rental())).toBe(before);
  });

  it("QA-E7 extend: earlier than pickup / earlier than current return refused; later hour same day keeps the agreed total", async () => {
    const ext = (d: string, t = "09:00") => rentals.extendRental({}, fd({ rental_id: R, return_date: d, return_time: t }));
    expect((await ext("2026-12-09")).error).toBe("The return date must be after the pickup date.");
    expect((await ext("2026-12-13", "08:59")).error).toMatch(/must be after the current one/);
    await expect(ext("2026-12-13", "18:00")).rejects.toThrow(SAVED);
    expect(rental().total_cents).toBe(20000);
    expect(audits("rental_money_edited")).toHaveLength(0);
  });

  it("QA-E8 extend pricing with a discounted rental: + extra days × own day price (discount and agreed total kept)", async () => {
    Object.assign(rental(), { discount_cents: 2000, total_cents: 10000, daily_rate_cents: 4000 });
    await expect(rentals.extendRental({}, fd({ rental_id: R, return_date: "2026-12-16", return_time: "09:00" }))).rejects.toThrow(SAVED);
    expect(rental().total_cents).toBe(10000 + 3 * 4000);
    expect(rental().discount_cents).toBe(2000);
  });
});

describe("QA-E2 updatePassword / recovery proof (QA-E-5)", () => {
  const pw = () => fd({ password: "Kujdes-2026x", password2: "Kujdes-2026x" });
  afterEach(() => vi.useRealTimers());

  it("QA-W1 proof valid at 14:59, refused at 15:01 (expiry)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = new Date("2026-12-06T10:00:00Z").getTime();
    vi.setSystemTime(t0);
    const tok = await createRecoveryToken(UID, "test-secret");
    vi.setSystemTime(t0 + 14 * 60_000 + 59_000);
    jar.set(RECOVERY_COOKIE, tok);
    await expect(auth.updatePassword({}, pw())).rejects.toThrow("REDIRECT:/dashboard");
    expect(trusted).toEqual([UID]);
    vi.setSystemTime(t0 + 15 * 60_000 + 1_000);
    jar.set(RECOVERY_COOKIE, tok);
    await expect(auth.updatePassword({}, pw())).rejects.toThrow("REDIRECT:/dashboard");
    expect(trusted).toEqual([UID]);
    expect(jar.has(RECOVERY_COOKIE)).toBe(false); // expired proof also removed
  });

  it("QA-W2 proof is removed after use; a second change without it does not trust", async () => {
    jar.set(RECOVERY_COOKIE, await createRecoveryToken(UID, "test-secret"));
    await expect(auth.updatePassword({}, pw())).rejects.toThrow("REDIRECT:/dashboard");
    await expect(auth.updatePassword({}, pw())).rejects.toThrow("REDIRECT:/dashboard");
    expect(trusted).toEqual([UID]);
  });

  it("QA-W3 (residual, documented) the proof is stateless: the SAME value replayed within 15 min is accepted again", async () => {
    const tok = await createRecoveryToken(UID, "test-secret");
    for (let i = 0; i < 2; i++) {
      jar.set(RECOVERY_COOKIE, tok);
      await expect(auth.updatePassword({}, pw())).rejects.toThrow("REDIRECT:/dashboard");
    }
    expect(trusted).toEqual([UID, UID]);
  });

  it("QA-W4 key separation both ways: a recovery proof is NOT a valid device token", async () => {
    const rec = await createRecoveryToken(UID, "test-secret");
    expect(await verifyDeviceToken(rec, UID, "test-secret")).toBe(false);
    expect(await verifyRecoveryToken(rec, UID, "test-secret")).toBe(true);
    expect(await verifyRecoveryToken(rec, UID2, "test-secret")).toBe(false);
    const [p, s] = rec.split(".");
    const forged = Buffer.from(JSON.stringify({ uid: UID2, exp: Date.now() + 60_000 })).toString("base64url");
    expect(await verifyRecoveryToken(`${forged}.${s}`, UID2, "test-secret")).toBe(false);
    expect(await verifyRecoveryToken(`${p}.${s.slice(0, -1)}A`, UID, "test-secret")).toBe(s.endsWith("A"));
  });

  it("QA-W5 no DEVICE_TOKEN_SECRET → never trusted, even with a proof", async () => {
    jar.set(RECOVERY_COOKIE, await createRecoveryToken(UID, "test-secret"));
    delete process.env.DEVICE_TOKEN_SECRET;
    await expect(auth.updatePassword({}, pw())).rejects.toThrow("REDIRECT:/dashboard");
    expect(trusted).toEqual([]);
  });

  it("QA-W6 rate-limit keys use the awaited client IP and the user id", async () => {
    await expect(auth.updatePassword({}, pw())).rejects.toThrow("REDIRECT:/dashboard");
    expect(rlKeys).toEqual(["pwupdate:ip:1.2.3.4", `pwupdate:user:${UID}`]);
    expect(rlKeys.join()).not.toMatch(/object|Promise|undefined/);
  });
});

describe("QA-E2 /auth/confirm sets the recovery proof only after a verified link", () => {
  const call = (q: string) => confirmGET(new Request(`https://app.test/auth/confirm?${q}`) as any);
  const proofOf = (res: Response) => (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith(`${RECOVERY_COOKIE}=`));

  it("QA-C1 recovery token_hash → redirect to /reset-password with an HttpOnly, Secure, SameSite=Lax, 900 s proof for that user", async () => {
    const res = await call("token_hash=h&type=recovery&next=/reset-password");
    expect(res.headers.get("location")).toBe("https://app.test/reset-password");
    const c = proofOf(res)!;
    expect(c).toBeTruthy();
    expect(c).toMatch(/Max-Age=900/i);
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/Secure/i);
    expect(c).toMatch(/SameSite=lax/i);
    const value = decodeURIComponent(c.split(";")[0].split("=").slice(1).join("="));
    expect(await verifyRecoveryToken(value, UID, "test-secret")).toBe(true);
    expect(await verifyRecoveryToken(value, UID2, "test-secret")).toBe(false);
  });

  it("QA-C2 PKCE code flow to /reset-password → proof set", async () => {
    expect(proofOf(await call("code=abc&next=/reset-password"))).toBeTruthy();
  });

  it("QA-C3 signup confirmation to /onboarding → no proof; failed verification → no proof, /login?confirm=failed", async () => {
    expect(proofOf(await call("token_hash=h&type=signup&next=/onboarding"))).toBeUndefined();
    session.otpOk = false;
    const res = await call("token_hash=h&type=recovery&next=/reset-password");
    expect(res.headers.get("location")).toBe("https://app.test/login?confirm=failed");
    expect(proofOf(res)).toBeUndefined();
  });

  it("QA-C4 no secret → no proof", async () => {
    delete process.env.DEVICE_TOKEN_SECRET;
    expect(proofOf(await call("token_hash=h&type=recovery&next=/reset-password"))).toBeUndefined();
  });

  it.each(["//evil.example/x", "/\evil.example/x", "https://evil.example/x", "/%0d%0aevil"])("QA-C5 (fixed) next=%j never leaves the site", async (n) => {
    const res = await call(`token_hash=h&type=signup&next=${encodeURIComponent(n)}`);
    expect(new URL(res.headers.get("location")!).host).not.toBe("evil.example");
  });
});
