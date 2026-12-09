// BKG-01b + BKG-02 (PRs 3.13 / 3.14, PDR-0007 incl. founder addendum F1): the app
// side of online booking requests. In-memory Supabase stub (same pattern as
// prc00-public-pricing.test.ts) + test-support/fake-booking-rpc.ts for the database
// functions (their real rules are pgTAP 060/061/062). Fake ids and names; phones in
// the +38300000xxx range only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRentalRpc, type FakeRpcOptions } from "./test-support/fake-rental-rpc";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CAR = "33333333-3333-4333-8333-333333333333";
const CAR2 = "33333333-3333-4333-8333-333333333334";
const CAR_OTHER = "44444444-4444-4444-8444-444444444444";
const CLIENT = "55555555-5555-4555-8555-555555555555";
const REQ = "77777777-7777-4777-8777-777777777771";
const REQ_OTHER = "77777777-7777-4777-8777-777777777772";
const BLOCKED = "99999999-9999-4999-8999-999999999991";
const NOW = "2026-12-09T10:00:00Z"; // 11:00 in Tirane (winter, UTC+1)

type Row = Record<string, any>;
const db = {
  tables: {} as Record<string, Row[]>,
  seq: 0,
  fail: {} as Record<string, "error" | undefined>,
  updates: [] as { table: string; patch: Row; admin: boolean }[],
  email: [] as Row[],
  ownerEmail: [] as Row[],
  rate: [] as { key: string; max: number; win: number }[],
  rateDeny: new Set<string>(),
  role: "owner" as "owner" | "manager" | "staff",
  overrides: null as Record<string, boolean> | null,
};

function query(table: string, admin: boolean) {
  const filters: ((r: Row) => boolean)[] = [];
  let op: "select" | "update" | "insert" = "select";
  let patch: any = null;
  const rows = () => (db.tables[table] ??= []);
  const run = () => {
    if (op === "select" && db.fail[table] === "error") return { data: null, error: { code: "XX000" } };
    if (op === "insert") {
      const list = (Array.isArray(patch) ? patch : [patch]).map((p: Row) => ({ id: `00000000-0000-4000-8000-${String(++db.seq).padStart(12, "0")}`, ...p }));
      rows().push(...list);
      return { data: list.map((r: Row) => ({ ...r })), error: null };
    }
    const hit = rows().filter((r) => filters.every((f) => f(r)));
    if (op === "update") {
      db.updates.push({ table, patch, admin });
      for (const r of hit) Object.assign(r, patch);
    }
    // Embedded car for booking_requests (PostgREST join).
    return {
      data: hit.map((r) => (table === "booking_requests" ? { ...r, vehicle: (db.tables.vehicles ?? []).find((v) => v.id === r.vehicle_id) ?? null } : { ...r })),
      error: null,
    };
  };
  const cmp = (c: string, v: any, f: (a: string, b: string) => boolean) => (filters.push((r) => r[c] != null && f(String(r[c]), String(v))), q);
  const q: any = {
    select: () => q,
    update: (p: any) => ((op = "update"), (patch = p), q),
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

const rpcOpts: FakeRpcOptions = { calls: [], failWith: {}, booking: { uid: UID, businessId: BIZ } };
const rpc = (fn: string, args: any) => fakeRentalRpc(() => db.tables, rpcOpts)(fn, args);
const fnCalls = () => rpcOpts.calls!.map((c) => c.fn);

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: UID } }, error: null }) },
    from: (t: string) => query(t, false),
    rpc: (fn: string, args: any) => rpc(fn, args),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (t: string) => query(t, true), rpc: (fn: string, args: any) => rpc(fn, args) }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/notify", () => ({
  notifyBookingConfirmed: async (x: any) => void db.email.push(x),
  notifyNewBooking: async (x: any) => void db.ownerEmail.push(x),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => (k: string, v?: Record<string, string>) => (v ? k.replace(/\{(\w+)\}/g, (_m, n) => v[n] ?? "") : k) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], delete: () => {}, set: () => {} }),
  headers: async () => new Headers({ "x-forwarded-for": "1.2.3.4" }),
}));
vi.mock("@/lib/ratelimit", () => ({
  clientIp: async () => "1.2.3.4",
  rateLimit: async (key: string, max: number, win: number) => {
    db.rate.push({ key, max, win });
    const denied = [...db.rateDeny].some((p) => key.startsWith(p));
    return { allowed: !denied, retryAfter: denied ? 60 : 0 };
  },
  retryMessage: () => "RATE_LIMITED",
}));
vi.mock("@/app/s/[slug]/booking-app", () => ({ BookingApp: () => null }));
vi.mock("@/lib/site", () => ({ mergeSettings: (x: any) => x }));
vi.mock("@/lib/authorize", async () => {
  const actual = await vi.importActual<typeof import("./authorize")>("./authorize");
  const authz = await vi.importActual<typeof import("./authz")>("./authz");
  return {
    ...actual,
    authorize: async (need: any) => {
      const caps = Array.isArray(need) ? need : [need];
      const tenant = { kind: "one" as const, businessId: BIZ, role: db.role, overrides: db.overrides, viaOwnerFallback: false };
      const d = authz.decideAny(tenant, caps, null);
      if (!d.ok) throw new actual.AuthzError(d.code);
      return {
        userId: UID,
        businessId: BIZ,
        business: (db.tables.businesses ?? []).find((b) => b.id === BIZ),
        role: db.role,
        viaOwnerFallback: false,
        can: (c: any) => authz.decide(tenant, c, null).ok,
        assertOwns: async (table: string, id: unknown) => {
          if (!(db.tables[table] ?? []).find((r) => r.id === id && r.business_id === BIZ)) throw new actual.AuthzError("NOT_FOUND");
        },
      };
    },
  };
});

import * as site from "@/app/s/[slug]/actions";
import * as requests from "@/app/(app)/requests/actions";
import * as rentals from "@/app/(app)/rentals/actions";
import * as holdSettings from "@/app/(app)/settings/request-hold-actions";
import { loadBlockedPhones, loadRequestsBoard } from "./booking-requests.server";
import {
  PUBLIC_REQUEST_MESSAGES,
  REQUEST_ACTION_MESSAGES,
  checkOnlineDates,
  customerWaText,
  holdWhen,
  publicCodeForDb,
  requestCodeForDb,
  walkInDeclineWaText,
} from "./booking-requests";
import { addTwelveMonths, localToUtc } from "./local-time";
import { hashIp, ipHashKey } from "./request-ip";
import { SQ } from "./i18n/dict";

function fd(entries: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

const hoursFromNow = (h: number) => new Date(Date.parse(NOW) + h * 3_600_000).toISOString();

function request(over: Row = {}): Row {
  return {
    id: REQ, business_id: BIZ, vehicle_id: CAR, status: "pending", source: "public_site",
    customer_name: "Test Customer", phone: "+38300000101", phone_normalized: "+38300000101", email: "c@example.test",
    customer_note: null, client_id: null,
    pickup_at: "2027-01-10T08:00:00.000Z", return_at: "2027-01-13T17:00:00.000Z",
    quoted_total_cents: 13500, quote: { vehicle_id: CAR, pickup_date: "2027-01-10", days: 3, base_cents: 13500, total_cents: 13500, daily_cents: 4500, discount_cents: 0, extras: [], promo_code: null },
    hold_until: hoursFromNow(4), no_hold_reason: null, hold_released_at: null,
    decided_at: null, decline_kind: null, decline_reason: null, rental_id: null, approved_total_cents: null,
    created_at: NOW,
    ...over,
  };
}

function seed() {
  db.tables = {
    businesses: [
      { id: BIZ, owner_id: UID, name: "A", slug: "biz-a", currency: "EUR", phone: "+38300000100", email: "biz@example.test", request_hold_hours: 6, request_hold_cap: 3 },
      { id: OTHER, owner_id: "x", name: "B", slug: "biz-b", currency: "EUR", phone: null, email: null, request_hold_hours: 6, request_hold_cap: 3 },
    ],
    vehicles: [
      { id: CAR, business_id: BIZ, make: "Test", model: "One", plate: "T-1", status: "AVAILABLE", archived: false, daily_price_cents: 4500, weekly_price_cents: 25000, monthly_price_cents: null },
      { id: CAR2, business_id: BIZ, make: "Test", model: "Two", plate: "T-2", status: "AVAILABLE", archived: false, daily_price_cents: 5000, weekly_price_cents: null, monthly_price_cents: null },
      { id: CAR_OTHER, business_id: OTHER, make: "Other", model: "Car", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: 100 },
    ],
    clients: [{ id: CLIENT, business_id: BIZ, full_name: "C", phone: "+38300000102", deleted: false }],
    rentals: [],
    payments: [],
    booking_requests: [],
    blocked_phones: [],
    maintenance_blocks: [],
    promo_codes: [
      { id: "p-ten", business_id: BIZ, code: "TEN", discount_type: "percent", discount_value: 10, active: true, used_count: 0, max_uses: 5, min_total_cents: null, valid_from: null, valid_to: null },
    ],
    price_rules: [],
    rental_extras: [],
    site_settings: [],
  };
}

beforeEach(() => {
  db.seq = 0;
  db.fail = {};
  db.updates = [];
  db.email = [];
  db.ownerEmail = [];
  db.rate = [];
  db.rateDeny = new Set();
  db.role = "owner";
  db.overrides = null;
  rpcOpts.calls = [];
  rpcOpts.failWith = {};
  rpcOpts.booking = { uid: UID, businessId: BIZ };
  seed();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  vi.stubEnv("REQUEST_IP_HASH_SECRET", "test-only-not-a-secret-".padEnd(40, "x"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const publicForm = (over: Record<string, string> = {}) =>
  fd({ slug: "biz-a", vehicle_id: CAR, pickup_date: "2027-01-10", return_date: "2027-01-13", name: "Test Customer", phone: "+38300000101", extras_json: "[]", ...over });
const send = (over: Record<string, string> = {}) => site.createOnlineReservation({}, publicForm(over));

// =============================================================================
describe("pure rules (src/lib/booking-requests.ts, local-time.ts)", () => {
  it("date limits on local days: tomorrow … 12 months, ≤ 30 days, return not before pickup", () => {
    const today = "2026-12-09";
    expect(checkOnlineDates("2026-12-09", "2026-12-10", today)).toBe("too_soon");
    expect(checkOnlineDates("2026-12-10", "2026-12-10", today)).toBeNull(); // tomorrow, same-day return
    expect(checkOnlineDates("2027-12-09", "2027-12-10", today)).toBeNull(); // exactly 12 months
    expect(checkOnlineDates("2027-12-10", "2027-12-11", today)).toBe("too_far");
    expect(checkOnlineDates("2027-01-01", "2027-01-31", today)).toBeNull(); // 30 days
    expect(checkOnlineDates("2027-01-01", "2027-02-01", today)).toBe("too_long"); // 31
    expect(checkOnlineDates("2027-01-05", "2027-01-04", today)).toBe("invalid_dates");
    expect(checkOnlineDates("2027-1-5", "2027-01-06", today)).toBe("invalid_dates");
    expect(addTwelveMonths("2028-02-29")).toBe("2029-02-28"); // like Postgres
  });

  it("#13: 09:00 / 18:00 are read on the Tirane clock in winter and summer, whatever the server zone", () => {
    expect(localToUtc("2027-01-10", "09:00")!.toISOString()).toBe("2027-01-10T08:00:00.000Z");
    expect(localToUtc("2027-07-10", "18:00")!.toISOString()).toBe("2027-07-10T16:00:00.000Z");
    expect(localToUtc("2027-03-28", "09:00")!.toISOString()).toBe("2027-03-28T07:00:00.000Z"); // DST day
    expect(localToUtc("2027-02-30", "09:00")).toBeNull();
  });

  it("hold end in words: today / tomorrow / date (Tirane time)", () => {
    const now = new Date(NOW);
    expect(holdWhen("2026-12-09T17:30:00Z", now)).toBe("sot në 18:30");
    expect(holdWhen("2026-12-10T09:00:00Z", now)).toBe("nesër në 10:00");
    expect(holdWhen("2026-12-12T09:00:00Z", now)).toBe("më 12/12 në 10:00");
    expect(holdWhen("2026-12-09T17:30:00Z", now, "en")).toBe("today at 18:30");
  });

  it("every public code has Albanian and English text; no text says 'e rezervova' (AC11)", () => {
    for (const [code, t] of Object.entries(PUBLIC_REQUEST_MESSAGES)) {
      expect(t.sq, code).toBeTruthy();
      expect(t.en, code).toBeTruthy();
      expect(t.sq).not.toMatch(/rezervova/i);
    }
    expect(customerWaText("Test One", "10/01/2027", "13/01/2027")).not.toMatch(/rezervova/);
    expect(customerWaText("Test One", "10/01/2027", "13/01/2027")).toMatch(/sapo dërgova një kërkesë/);
    expect(walkInDeclineWaText("Test One", "a", "b")).toMatch(/u zu ndërkohë/);
    expect(PUBLIC_REQUEST_MESSAGES.phone_blocked.sq).not.toMatch(/blloku/i); // polite, does not say "blocked"
  });

  it("database codes map to site codes; unknown -> failed", () => {
    expect(publicCodeForDb("car_held", true)).toBe("already_requested");
    expect(publicCodeForDb("car_held", false)).toBe("car_held");
    expect(publicCodeForDb("business_not_found", null)).toBe("not_available");
    expect(publicCodeForDb("invalid_quote", null)).toBe("failed");
    expect(publicCodeForDb("something_new", null)).toBe("failed");
    expect(requestCodeForDb("already_handled")).toBe("already_handled");
    expect(requestCodeForDb("weird")).toBe("failed");
    expect(requestCodeForDb(42)).toBe("failed");
  });

  it("every back-office message has an Albanian translation", () => {
    for (const k of Object.values(REQUEST_ACTION_MESSAGES)) expect(SQ[k], k).toBeTruthy();
    expect(SQ["There is an online request for these dates, held until {time} — if you continue, the request is declined."]).toMatch(/mbahet deri \{time\}/);
  });
});

// =============================================================================
describe("IP hash (src/lib/request-ip.ts)", () => {
  it("uses REQUEST_IP_HASH_SECRET (≥ 32 chars); deterministic; never contains the IP", () => {
    const env = { REQUEST_IP_HASH_SECRET: "s".repeat(32) };
    const a = hashIp("1.2.3.4", env)!;
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(hashIp("1.2.3.4", env)).toBe(a);
    expect(hashIp("1.2.3.5", env)).not.toBe(a);
    expect(a).not.toContain("1.2.3.4");
  });

  it("missing or short secret -> key derived from the service key (not the service key itself); none -> null", () => {
    const svc = { SUPABASE_SERVICE_ROLE_KEY: "service-key-test" };
    expect(ipHashKey(svc)).not.toBeNull();
    expect(ipHashKey(svc)!.toString("utf8")).not.toContain("service-key-test");
    expect(hashIp("1.2.3.4", { ...svc, REQUEST_IP_HASH_SECRET: "short" })).toBe(hashIp("1.2.3.4", svc));
    expect(hashIp("1.2.3.4", { REQUEST_IP_HASH_SECRET: "s".repeat(32) })).not.toBe(hashIp("1.2.3.4", svc));
    expect(hashIp("1.2.3.4", {})).toBeNull();
  });
});

// =============================================================================
describe("public site: create_online_request, never a rental or client (BKG-01b)", () => {
  it("held: stores a request with the server quote, Tirane times and an IP hash; nothing else is written", async () => {
    const res = await send({ promo_code: "ten" });
    expect(res).toMatchObject({ ok: true, code: "held", carName: "Test One", from: "10/01/2027", to: "13/01/2027" });
    expect(res.message).toBe("Kërkesa juaj u dërgua. Vetura mbahet për ju deri sot në 17:00. Biznesi do t'ju konfirmojë me telefon ose WhatsApp.");
    expect(res.holdUntil).toBe(hoursFromNow(6));
    expect(res.waText).toMatch(/sapo dërgova një kërkesë për Test One/);
    expect(res.waPhone).toBe("38300000100");
    expect(res.callPhone).toBe("tel:+38300000100");
    expect(fnCalls()).toEqual(["create_online_request"]); // no use_promo_code (#87)
    const args = rpcOpts.calls![0].args as any;
    expect(args.p_pickup_at).toBe("2027-01-10T08:00:00.000Z");
    expect(args.p_return_at).toBe("2027-01-13T17:00:00.000Z");
    expect(args.p_client_ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(args.p_quote).toMatchObject({ vehicle_id: CAR, days: 3, base_cents: 13500, discount_cents: 1350, promo_code: "TEN", total_cents: 12150 });
    expect(db.tables.rentals).toHaveLength(0);
    expect(db.tables.clients).toHaveLength(1);
    expect(db.tables.promo_codes[0].used_count).toBe(0);
    expect(db.tables.booking_requests).toHaveLength(1);
    expect(db.ownerEmail).toHaveLength(1); // owner alert (abuse is seen quickly)
  });

  it("per-IP limit: 3 per hour and 6 per day, per business, keyed by the hash (never the raw IP)", async () => {
    await send();
    expect(db.rate.map((r) => [r.max, r.win])).toEqual([[3, 3600], [6, 86400]]);
    for (const r of db.rate) {
      expect(r.key).toContain(BIZ);
      expect(r.key).not.toContain("1.2.3.4");
    }
  });

  it.each(["booking-req:h:", "booking-req:d:"])("limit %s reached (or its check failed — fails closed) -> rate_limited, nothing stored", async (prefix) => {
    db.rateDeny.add(prefix);
    const res = await send();
    expect(res).toMatchObject({ ok: false, code: "rate_limited", contact: true });
    expect(fnCalls()).toEqual([]);
    expect(db.tables.booking_requests).toHaveLength(0);
  });

  it("no key for the IP hash at all -> refused (fails closed), nothing stored", async () => {
    vi.stubEnv("REQUEST_IP_HASH_SECRET", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const res = await send();
    expect(res).toMatchObject({ ok: false, code: "failed" });
    expect(fnCalls()).toEqual([]);
  });

  it("stored without a hold when the business cap is reached", async () => {
    db.tables.businesses[0].request_hold_cap = 1;
    db.tables.booking_requests.push(request({ id: REQ, vehicle_id: CAR2, phone_normalized: "+38300000109" }));
    const res = await send();
    expect(res).toMatchObject({ ok: true, code: "stored_without_hold", holdUntil: null });
    expect(res.message).toMatch(/Vetura është e juaja vetëm pasi ta konfirmojnë/);
  });

  it("too_soon (pickup today) -> 'Për sot, na thirrni' with tap-to-call / WhatsApp; no limit used, nothing stored", async () => {
    const res = await send({ pickup_date: "2026-12-09", return_date: "2026-12-11" });
    expect(res).toMatchObject({ ok: false, code: "too_soon", contact: true, callPhone: "tel:+38300000100", waPhone: "38300000100" });
    expect(res.error).toMatch(/^Për sot, na thirrni/);
    expect(db.rate).toEqual([]);
    expect(fnCalls()).toEqual([]);
  });

  it("too_long (> 30 days) -> 'Na kontaktoni'; too_far (> 12 months)", async () => {
    const long = await send({ pickup_date: "2027-01-10", return_date: "2027-02-10" });
    expect(long).toMatchObject({ code: "too_long", contact: true });
    expect(long.error).toMatch(/na kontaktoni/i);
    expect((await send({ pickup_date: "2027-12-10", return_date: "2027-12-12" })).code).toBe("too_far");
    expect(fnCalls()).toEqual([]);
  });

  it("invalid phone / missing fields / bad email -> refused before the limit and the database", async () => {
    expect((await send({ phone: "call me" })).code).toBe("invalid_phone");
    expect((await send({ name: "" })).code).toBe("missing_fields");
    expect((await send({ email: "not-an-email" })).code).toBe("invalid_email");
    expect(db.rate).toEqual([]);
    expect(fnCalls()).toEqual([]);
  });

  it("unknown slug -> not_available", async () => {
    expect((await send({ slug: "nope" })).code).toBe("not_available");
  });

  it("blocked phone -> polite refusal that does not say 'blocked'", async () => {
    db.tables.blocked_phones.push({ id: BLOCKED, business_id: BIZ, phone_normalized: "+38300000101", unblocked_at: null });
    const res = await send({ phone: "00383 00000 101" });
    expect(res).toMatchObject({ ok: false, code: "phone_blocked", contact: true });
    expect(res.error).toBe(PUBLIC_REQUEST_MESSAGES.phone_blocked.sq);
  });

  it("another customer's live hold -> car_held; the same customer again -> already_requested; an ended hold frees the slot", async () => {
    db.tables.booking_requests.push(request({ phone_normalized: "+38300000109" }));
    expect((await send()).code).toBe("car_held");
    db.tables.booking_requests[0].phone_normalized = "+38300000101";
    expect((await send({ phone: "00383 00000-101" })).code).toBe("already_requested");
    db.tables.booking_requests[0].hold_until = NOW; // ends exactly now -> free (AC3)
    expect((await send()).code).toBe("held");
  });

  it("archived / other business's car -> car_unavailable", async () => {
    expect((await send({ vehicle_id: CAR_OTHER })).code).toBe("car_unavailable");
    db.tables.vehicles[0].archived = true;
    expect((await send()).code).toBe("car_unavailable");
  });

  it("an open rental on the dates -> car_booked (checked in the database function)", async () => {
    db.tables.rentals.push({ id: "r1", business_id: BIZ, vehicle_id: CAR, status: "RESERVED", pickup_at: "2027-01-12T08:00:00.000Z", return_at: "2027-01-15T08:00:00.000Z", open_ended: false });
    expect((await send()).code).toBe("car_booked");
  });
});

// =============================================================================
describe("public page: live holds count as taken — car and dates only", () => {
  it("live hold shown; expired hold, other business's hold and personal data never sent", async () => {
    db.tables.booking_requests.push(
      request(),
      request({ id: "r-exp", vehicle_id: CAR2, hold_until: hoursFromNow(-1) }),
      request({ id: "r-oth", business_id: OTHER, vehicle_id: CAR_OTHER }),
    );
    const { default: Page } = await import("@/app/s/[slug]/page");
    const el: any = await Page({ params: Promise.resolve({ slug: "biz-a" }) });
    const bookings = el.props.bookings as any[];
    expect(bookings).toEqual([{ vehicle_id: CAR, pickup_at: "2027-01-10T08:00:00.000Z", return_at: "2027-01-13T17:00:00.000Z" }]);
    const text = JSON.stringify(el.props);
    for (const s of ["Test Customer", "+38300000101", "c@example.test", REQ]) expect(text).not.toContain(s);
  });
});

// =============================================================================
describe("Requests: approve (requests.decide) — email only on ok (#42)", () => {
  beforeEach(() => {
    db.tables.booking_requests.push(request(), request({ id: REQ_OTHER, business_id: OTHER, vehicle_id: CAR_OTHER }));
  });

  it("ok: one rental via the function, one email; a second click -> already_handled, no second email", async () => {
    const r1 = await requests.approveOnlineRequest(REQ);
    expect(r1).toMatchObject({ ok: true, code: "approved", emailSent: true, clientCreated: true });
    expect(r1.rentalId).toBeTruthy();
    expect(db.email).toHaveLength(1);
    expect(db.email[0]).toMatchObject({ to: "c@example.test", totalText: expect.stringContaining("135") });
    const r2 = await requests.approveOnlineRequest(REQ);
    expect(r2).toEqual({ ok: false, code: "already_handled", error: "This request was already handled by a colleague." });
    expect(db.email).toHaveLength(1);
    expect(db.tables.rentals).toHaveLength(1);
  });

  it("conflict codes from the database -> clear message, no email", async () => {
    db.tables.rentals.push({ id: "r1", business_id: BIZ, vehicle_id: CAR, status: "ACTIVE", pickup_at: "2027-01-11T08:00:00.000Z", return_at: "2027-01-12T08:00:00.000Z", open_ended: false });
    expect(await requests.approveOnlineRequest(REQ)).toEqual({ ok: false, code: "car_booked", error: "This car is no longer free for these dates." });
    expect(db.email).toHaveLength(0);
  });

  it.each(["car_held", "car_maintenance", "car_on_hold", "dates_past", "changed_retry", "car_unavailable", "override_forbidden"])(
    "database code %s -> its message",
    async (code) => {
      rpcOpts.booking!.answers = { approve_online_request: () => ({ ok: false, code }) };
      const r = await requests.approveOnlineRequest(REQ);
      expect(r).toEqual({ ok: false, code, error: (REQUEST_ACTION_MESSAGES as any)[code] });
      expect(db.email).toHaveLength(0);
    },
  );

  it("transport error (function missing) -> failed, no email", async () => {
    rpcOpts.failWith = { approve_online_request: "PGRST202" };
    expect((await requests.approveOnlineRequest(REQ)).code).toBe("failed");
    expect(db.email).toHaveLength(0);
  });

  it("price override: staff without pricing.override refused before the database; owner needs a reason", async () => {
    db.role = "staff";
    expect((await requests.approveOnlineRequest(REQ, { totalCents: 10000, overrideReason: "x" })).code).toBe("override_forbidden");
    db.role = "owner";
    expect((await requests.approveOnlineRequest(REQ, { totalCents: 10000 })).code).toBe("override_reason_required");
    expect((await requests.approveOnlineRequest(REQ, { totalCents: -1 })).code).toBe("invalid_price");
    expect((await requests.approveOnlineRequest(REQ, { totalCents: 1.5 })).code).toBe("invalid_price");
    expect(fnCalls()).toEqual([]);
    // the same total as quoted needs no reason
    expect((await requests.approveOnlineRequest(REQ, { totalCents: 13500 })).ok).toBe(true);
    expect(rpcOpts.calls![0].args).toEqual({ p_request_id: REQ, p_total_cents: 13500, p_override_reason: null });
  });

  it("owner override with a reason is passed to the database", async () => {
    const r = await requests.approveOnlineRequest(REQ, { totalCents: 12000, overrideReason: " regular client " });
    expect(r.ok).toBe(true);
    expect(rpcOpts.calls![0].args).toEqual({ p_request_id: REQ, p_total_cents: 12000, p_override_reason: "regular client" });
  });

  it("another business's request id / garbage id -> not_found, no function call", async () => {
    expect((await requests.approveOnlineRequest(REQ_OTHER)).code).toBe("not_found");
    expect((await requests.approveOnlineRequest("x' or 1=1")).code).toBe("not_found");
    expect(fnCalls()).toEqual([]);
  });

  it("a team member whose 'approve online requests' switch is off -> forbidden, no function call", async () => {
    db.role = "staff";
    db.overrides = { "requests.decide": false };
    expect((await requests.approveOnlineRequest(REQ)).code).toBe("forbidden");
    expect((await requests.declineOnlineRequest(REQ)).code).toBe("forbidden");
    expect((await requests.releaseRequestHold(REQ)).code).toBe("forbidden");
    expect(fnCalls()).toEqual([]);
  });
});

describe("Requests: decline / release / block / unblock", () => {
  beforeEach(() => {
    db.tables.booking_requests.push(request(), request({ id: REQ_OTHER, business_id: OTHER, vehicle_id: CAR_OTHER }));
  });

  it("decline: never deletes; reason trimmed to 500; second time -> already_handled", async () => {
    expect(await requests.declineOnlineRequest(REQ, " x".repeat(400))).toEqual({ ok: true, code: "declined" });
    expect((rpcOpts.calls![0].args as any).p_reason).toHaveLength(500);
    expect((rpcOpts.calls![0].args as any).p_walk_in).toBe(false);
    expect(db.tables.booking_requests.find((r) => r.id === REQ)).toMatchObject({ status: "declined", decline_kind: "owner" });
    expect((await requests.declineOnlineRequest(REQ)).code).toBe("already_handled");
    expect((await requests.declineOnlineRequest(REQ_OTHER)).code).toBe("not_found");
  });

  it("release hold: live -> released; again -> no_live_hold", async () => {
    expect(await requests.releaseRequestHold(REQ)).toEqual({ ok: true, code: "released" });
    expect((await requests.releaseRequestHold(REQ)).code).toBe("no_live_hold");
  });

  it("block from a request (number read on the server): owner/manager only; holds end", async () => {
    db.role = "staff";
    expect((await requests.blockRequestPhone({ requestId: REQ })).code).toBe("forbidden");
    db.role = "manager";
    const r = await requests.blockRequestPhone({ requestId: REQ, reason: "spam" });
    expect(r).toEqual({ ok: true, code: "blocked", holdsReleased: 1 });
    expect(rpcOpts.calls![0].args).toEqual({ p_phone: "+38300000101", p_reason: "spam" });
    expect((await requests.blockRequestPhone({ phone: "00383 00000-101" })).code).toBe("already_blocked");
  });

  it("block a typed number: invalid -> invalid_phone without a call; another business's request -> not_found", async () => {
    expect((await requests.blockRequestPhone({ phone: "abc" })).code).toBe("invalid_phone");
    expect((await requests.blockRequestPhone({ requestId: REQ_OTHER })).code).toBe("not_found");
    expect(fnCalls()).toEqual([]);
  });

  it("unblock: row kept with unblocked_at; foreign id -> not_found; staff -> forbidden", async () => {
    db.tables.blocked_phones.push(
      { id: BLOCKED, business_id: BIZ, phone_normalized: "+38300000101", unblocked_at: null },
      { id: "b-oth", business_id: OTHER, phone_normalized: "+38300000101", unblocked_at: null },
    );
    db.role = "staff";
    expect((await requests.unblockPhone(BLOCKED)).code).toBe("forbidden");
    db.role = "owner";
    expect(await requests.unblockPhone(BLOCKED)).toEqual({ ok: true, code: "unblocked" });
    expect(db.tables.blocked_phones.find((b) => b.id === BLOCKED)!.unblocked_at).toBeTruthy();
    expect(db.tables.blocked_phones).toHaveLength(2);
    expect((await requests.unblockPhone("b-oth")).code).toBe("not_found");
  });
});

// =============================================================================
describe("walk-in over a live hold (office createRental, PDR-0007 §2)", () => {
  const form = (over: Record<string, string> = {}) =>
    fd({ client_id: CLIENT, vehicle_id: CAR, pickup_date: "2027-01-11", pickup_time: "09:00", return_date: "2027-01-12", return_time: "09:00", promo_code: "TEN", ...over });

  beforeEach(() => {
    db.tables.booking_requests.push(request());
  });

  it("first submit: warning with the hold end, nothing saved, discount code not used", async () => {
    const res = await rentals.createRental({}, form());
    expect(res.holdConflict).toEqual({ count: 1, holdUntil: hoursFromNow(4), requestIds: [REQ] });
    expect(res.error).toBe("There is an online request for these dates, held until sot në 15:00 — if you continue, the request is declined.");
    expect(db.tables.rentals).toHaveLength(0);
    expect(db.tables.promo_codes[0].used_count).toBe(0);
  });

  it("confirmed: rental saved, then the request is declined as walk-in in its own call", async () => {
    await expect(rentals.createRental({}, form({ walk_in_confirmed: "1" }))).rejects.toThrow(/REDIRECT:\/rentals\/.+toast=created&walkin=1/);
    expect(db.tables.rentals).toHaveLength(1);
    expect(db.tables.booking_requests[0]).toMatchObject({ status: "declined", decline_kind: "walk_in" });
    const decline = rpcOpts.calls!.find((c) => c.fn === "decline_online_request")!;
    expect(decline.args).toMatchObject({ p_request_id: REQ, p_walk_in: true });
  });

  it("an expired / released hold or another car does not warn", async () => {
    db.tables.booking_requests[0].hold_until = hoursFromNow(-1);
    await expect(rentals.createRental({}, form())).rejects.toThrow(/toast=created/);
    expect(fnCalls()).not.toContain("decline_online_request");
  });

  it("back-to-back with the held dates does not warn", async () => {
    await expect(rentals.createRental({}, form({ pickup_date: "2027-01-13", pickup_time: "17:00", return_date: "2027-01-14" }))).rejects.toThrow(/toast=created/);
  });

  it("open-ended rental before the hold warns (it blocks to infinity)", async () => {
    const res = await rentals.createRental({}, form({ pickup_date: "2027-01-05", open_ended: "on", promo_code: "" }));
    expect(res.holdConflict?.count).toBe(1);
  });

  it("requests unreadable -> refused (fails closed), nothing saved", async () => {
    db.fail.booking_requests = "error";
    const res = await rentals.createRental({}, form());
    expect(res.error).toBe("Could not check online requests for this car. Please try again.");
    expect(db.tables.rentals).toHaveLength(0);
  });
});

// =============================================================================
describe("Settings: hold length and cap (owner / manager)", () => {
  const save = (h: string, c: string) => holdSettings.updateRequestHoldSettings({}, fd({ request_hold_hours: h, request_hold_cap: c }));

  it("owner and manager can save 2/6/12/24 h and 1-10; only those two columns, only this business", async () => {
    expect(await save("12", "5")).toEqual({ ok: true, code: "saved" });
    db.role = "manager";
    expect(await save("2", "1")).toEqual({ ok: true, code: "saved" });
    expect(db.tables.businesses[0]).toMatchObject({ request_hold_hours: 2, request_hold_cap: 1 });
    expect(db.tables.businesses[1]).toMatchObject({ request_hold_hours: 6, request_hold_cap: 3 });
    for (const u of db.updates) expect(Object.keys(u.patch).sort()).toEqual(["request_hold_cap", "request_hold_hours"]);
  });

  it.each([["5", "3"], ["6", "0"], ["6", "11"], ["six", "3"], ["6", "2.5"], ["", ""]])("hours %s cap %s -> invalid_input", async (h, c) => {
    expect((await save(h, c)).code).toBe("invalid_input");
    expect(db.updates).toEqual([]);
  });

  it("staff -> forbidden", async () => {
    db.role = "staff";
    expect((await save("6", "3")).code).toBe("forbidden");
    expect(db.updates).toEqual([]);
  });
});

// =============================================================================
describe("Requests screen data (loadRequestsBoard)", () => {
  it("groups pending (live first, then no hold) / expired / decided, with countdown and Albanian hold label; plus legacy rentals", async () => {
    db.tables.booking_requests.push(
      request({ id: "a", hold_until: hoursFromNow(5) }),
      request({ id: "b", hold_until: hoursFromNow(2), vehicle_id: CAR2, client_id: CLIENT }),
      request({ id: "c", hold_until: null, no_hold_reason: "phone_limit" }),
      request({ id: "d", hold_until: hoursFromNow(-1) }),
      request({ id: "e", hold_until: NOW, hold_released_at: NOW }),
      request({ id: "f", status: "declined", decline_kind: "walk_in", decided_at: NOW }),
      request({ id: "g", business_id: OTHER, vehicle_id: CAR_OTHER }),
    );
    db.tables.rentals.push({ id: "legacy", business_id: BIZ, vehicle_id: CAR, client_id: CLIENT, status: "RESERVED", source: "online", approved: false, pickup_at: "2027-02-01T08:00:00Z", return_at: "2027-02-02T17:00:00Z", created_at: NOW });
    const { from } = { from: (t: string) => query(t, false) };
    const board = await loadRequestsBoard({ from }, BIZ, new Date(NOW));
    expect(board.error).toBe(false);
    expect(board.pending.map((x) => [x.id, x.holdState])).toEqual([["b", "live"], ["a", "live"], ["c", "none"]]);
    expect(board.pending[0]).toMatchObject({ holdMinutesLeft: 120, holdEndsLabel: "sot në 13:00", existingClient: true, carName: "Test Two", fromLabel: "10/01/2027", toLabel: "13/01/2027" });
    expect(board.pending[2].noHoldReason).toBe("phone_limit");
    expect(board.expired.map((x) => [x.id, x.holdState])).toEqual([["d", "expired"], ["e", "released"]]);
    expect(board.decided.map((x) => x.id)).toEqual(["f"]);
    expect(decodeURIComponent(board.decided[0].waHref!)).toMatch(/u zu ndërkohë/);
    expect(board.legacy.map((x) => x.id)).toEqual(["legacy"]);
    expect(JSON.stringify(board)).not.toContain(CAR_OTHER);
  });

  it("price note: today's car price vs the quoted one", async () => {
    db.tables.booking_requests.push(request());
    db.tables.vehicles[0].daily_price_cents = 5000;
    const board = await loadRequestsBoard({ from: (t: string) => query(t, false) }, BIZ, new Date(NOW));
    expect(board.pending[0]).toMatchObject({ quotedCarCents: 13500, todayCarCents: 15000, priceChanged: true });
  });

  it("read error -> error flag, empty lists", async () => {
    db.fail.booking_requests = "error";
    const board = await loadRequestsBoard({ from: (t: string) => query(t, false) }, BIZ, new Date(NOW));
    expect(board.error).toBe(true);
  });

  it("blocked numbers: active ones of this business only", async () => {
    db.tables.blocked_phones.push(
      { id: "x1", business_id: BIZ, phone_normalized: "+38300000101", reason: null, blocked_at: NOW, unblocked_at: null },
      { id: "x2", business_id: BIZ, phone_normalized: "+38300000102", reason: null, blocked_at: NOW, unblocked_at: NOW },
      { id: "x3", business_id: OTHER, phone_normalized: "+38300000103", reason: null, blocked_at: NOW, unblocked_at: null },
    );
    const r = await loadBlockedPhones({ from: (t: string) => query(t, false) }, BIZ);
    expect(r).toEqual({ items: [{ id: "x1", phone: "+38300000101", reason: null, blockedAt: NOW }], error: false });
  });
});

// =============================================================================
describe("legacy path (old unapproved online rentals) still works until F4 = 0 (3.15)", () => {
  it("approveRequest / declineRequest on an old online rental", async () => {
    db.tables.rentals.push(
      { id: "66666666-6666-4666-8666-666666666667", business_id: BIZ, vehicle_id: CAR2, client_id: CLIENT, status: "RESERVED", source: "online", approved: false, paid_cents: 0, deposit_cents: 0, pickup_at: "2027-01-20T09:00:00.000Z", return_at: "2027-01-24T18:00:00.000Z", open_ended: false },
      { id: "66666666-6666-4666-8666-666666666668", business_id: BIZ, vehicle_id: CAR, client_id: CLIENT, status: "RESERVED", source: "online", approved: false, paid_cents: 0, deposit_cents: 0, pickup_at: "2027-03-20T09:00:00.000Z", return_at: "2027-03-24T18:00:00.000Z", open_ended: false },
    );
    expect(await requests.approveRequest("66666666-6666-4666-8666-666666666667")).toEqual({ ok: true });
    expect(await requests.declineRequest("66666666-6666-4666-8666-666666666668", "no")).toEqual({ ok: true });
    expect(db.tables.rentals.map((r) => [r.approved, r.status])).toEqual([[true, "RESERVED"], [false, "CANCELLED"]]);
  });
});
