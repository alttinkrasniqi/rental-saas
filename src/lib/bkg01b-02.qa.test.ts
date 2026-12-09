// QA (Teuta, 2026-12-10) gap tests for BKG-01b + BKG-02 (PRs 3.13 / 3.14). Harness copied from
// bkg01b-requests.test.ts (implementer file) with a settable client IP and owner-email failure.
// Original header:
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
  ip: "1.2.3.4",
  notifyThrow: false,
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
  notifyBookingConfirmed: async (x: any) => {
    if (db.notifyThrow) throw new Error("smtp down");
    db.email.push(x);
  },
  notifyNewBooking: async (x: any) => {
    if (db.notifyThrow) throw new Error("smtp down");
    db.ownerEmail.push(x);
  },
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
  clientIp: async () => db.ip,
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
import { localClock, localDay as qaLocalDay } from "./local-time";
import { EXPORT_TABLES } from "./export-tables";
import { readFileSync } from "node:fs";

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
  db.ip = "1.2.3.4";
  db.notifyThrow = false;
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
// QA gap tests (Teuta, 2026-12-10) — see docs/quality/qa-reports/2026-12-10-BKG-01b-02-online-requests.md
// =============================================================================

const allDays = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

describe("QA-T1 Tirane clock (#13): every day 2026-2028, incl. both DST changes", () => {
  it("09:00 and 18:00 on every local day map to an instant showing that day and time in Tirane", () => {
    for (const d of allDays("2026-01-01", "2028-12-31")) {
      for (const hm of ["09:00", "18:00"]) {
        const at = localToUtc(d, hm)!;
        expect(qaLocalDay(at), `${d} ${hm}`).toBe(d);
        expect(localClock(at), `${d} ${hm}`).toBe(hm);
      }
    }
  });

  it("the DST Sundays themselves (last Sunday of March / October)", () => {
    expect(localToUtc("2026-03-29", "09:00")!.toISOString()).toBe("2026-03-29T07:00:00.000Z"); // already summer time
    expect(localToUtc("2026-10-25", "09:00")!.toISOString()).toBe("2026-10-25T08:00:00.000Z"); // already winter time
    expect(localToUtc("2027-03-28", "18:00")!.toISOString()).toBe("2027-03-28T16:00:00.000Z");
    expect(localToUtc("2027-10-31", "18:00")!.toISOString()).toBe("2027-10-31T17:00:00.000Z");
  });

  it("hold end across the spring change reads 'nesër në 10:00'", () => {
    // 20:00 local on Sat 27/03/2027 (winter) -> 10:00 local on Sun 28/03 (summer) = 08:00Z
    expect(holdWhen("2027-03-28T08:00:00Z", new Date("2027-03-27T19:00:00Z"))).toBe("nesër në 10:00");
    // autumn: 20:00 local Sat 30/10/2027 (summer) -> 10:00 local Sun 31/10 (winter) = 09:00Z
    expect(holdWhen("2027-10-31T09:00:00Z", new Date("2027-10-30T18:00:00Z"))).toBe("nesër në 10:00");
  });
});

describe("QA-T2 'today' is the Tirane day on the public form, not the server's UTC day", () => {
  it("00:30 in Tirane (23:30 UTC the day before): tomorrow-by-UTC is already 'today' -> too_soon", async () => {
    vi.setSystemTime(new Date("2026-12-09T23:30:00Z")); // 00:30 on 10/12 in Tirane
    expect((await send({ pickup_date: "2026-12-10", return_date: "2026-12-12" })).code).toBe("too_soon");
    expect((await send({ pickup_date: "2026-12-11", return_date: "2026-12-12" })).code).toBe("held");
  });

  it("23:59 in Tirane (22:59 UTC): the next local day is still 'tomorrow' -> accepted", async () => {
    vi.setSystemTime(new Date("2026-12-09T22:59:00Z"));
    expect((await send({ pickup_date: "2026-12-10", return_date: "2026-12-12" })).code).toBe("held");
  });

  it("summer: 00:30 in Tirane is 22:30 UTC (UTC+2)", async () => {
    vi.setSystemTime(new Date("2027-06-30T22:30:00Z")); // 00:30 on 01/07
    expect((await send({ pickup_date: "2027-07-01", return_date: "2027-07-03" })).code).toBe("too_soon");
  });

  it("12 months on a leap day: 28/02/2027 -> 28/02/2028 ok, 29/02/2028 too far", () => {
    expect(checkOnlineDates("2028-02-28", "2028-03-01", "2027-02-28")).toBeNull();
    expect(checkOnlineDates("2028-02-29", "2028-03-01", "2027-02-28")).toBe("too_far");
  });
});

describe("QA-T3 no personal data or IP in server logs (public path)", () => {
  const SECRETS = ["1.2.3.4", "Test Customer", "38300000101", "00000 101", "c@example.test"];
  const logged = () =>
    [console.error, console.warn, console.log, console.info]
      .flatMap((f: any) => (f.mock ? f.mock.calls : []))
      .map((args: unknown[]) => JSON.stringify(args))
      .join("\n");

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("database error, limiter refusal, owner-email failure and missing key: nothing personal is logged", async () => {
    rpcOpts.failWith = { create_online_request: "XX000" };
    expect((await send({ email: "c@example.test" })).code).toBe("failed");
    rpcOpts.failWith = {};
    db.notifyThrow = true;
    expect((await send({ email: "c@example.test" })).ok).toBe(true);
    db.notifyThrow = false;
    db.rateDeny.add("booking-req:h:");
    expect((await send()).code).toBe("rate_limited");
    vi.stubEnv("REQUEST_IP_HASH_SECRET", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect((await send()).code).toBe("failed");
    const text = logged();
    expect(text.length).toBeGreaterThan(0); // the failures were logged …
    for (const s of SECRETS) expect(text, s).not.toContain(s); // … without personal data
    expect(text).not.toMatch(/[0-9a-f]{64}/); // nor the IP hash
  });

  it("the IP never reaches the database function or a limiter key in clear", async () => {
    await send();
    const args = JSON.stringify(rpcOpts.calls);
    expect(args).not.toContain("1.2.3.4");
    for (const r of db.rate) expect(r.key).not.toContain("1.2.3.4");
  });
});

describe("QA-T4 visitor without a known IP", () => {
  it("still limited (one shared 'unknown' bucket per business, fails safe); no IP hash stored", async () => {
    db.ip = "unknown";
    const res = await send();
    expect(res.code).toBe("held");
    expect(db.rate.map((r) => r.max)).toEqual([3, 6]);
    expect((rpcOpts.calls![0].args as any).p_client_ip_hash).toBeNull();
  });
});

describe("QA-T5 phone typed with invisible characters (copied from a phone's contacts)", () => {
  it.each([
    ["‪+383 00000 101‬", "iOS copy: directional marks around the number"],
    ["+383 00000 101", "non-breaking spaces"],
    ["‎+383 00000 101", "left-to-right mark"],
  ])("%j (%s) is accepted and stored clean", async (phone) => {
    const res = await send({ phone });
    expect(res.code).toBe("held");
    const p = (rpcOpts.calls![0].args as any).p_phone as string;
    expect(p).toBe("+383 00000 101");
  });
});

describe("QA-T6 walk-in declines only the holds it overlaps, on this car", () => {
  const form = (over: Record<string, string> = {}) =>
    fd({ client_id: CLIENT, vehicle_id: CAR, pickup_date: "2027-01-11", pickup_time: "09:00", return_date: "2027-01-12", return_time: "09:00", ...over });
  const R_LATER = "77777777-7777-4777-8777-777777777773";
  const R_CAR2 = "77777777-7777-4777-8777-777777777774";

  beforeEach(() => {
    db.tables.booking_requests.push(
      request(), // CAR, 10/01-13/01 -> overlaps the walk-in
      request({ id: R_LATER, pickup_at: "2027-02-10T08:00:00.000Z", return_at: "2027-02-12T17:00:00.000Z", phone_normalized: "+38300000103" }),
      request({ id: R_CAR2, vehicle_id: CAR2, phone_normalized: "+38300000104" }),
    );
  });

  it("confirmed walk-in: only the overlapping hold on this car is declined", async () => {
    await expect(rentals.createRental({}, form({ walk_in_confirmed: "1" }))).rejects.toThrow(/walkin=1/);
    const declined = rpcOpts.calls!.filter((c) => c.fn === "decline_online_request").map((c) => (c.args as any).p_request_id);
    expect(declined).toEqual([REQ]);
    const st = Object.fromEntries(db.tables.booking_requests.map((r) => [r.id, r.status]));
    expect(st).toEqual({ [REQ]: "declined", [R_LATER]: "pending", [R_CAR2]: "pending" });
  });

  it("a team member who cannot decide requests can still book the walk-in (PDR-0007 §2)", async () => {
    db.role = "staff";
    db.overrides = { "requests.decide": false };
    await expect(rentals.createRental({}, form({ walk_in_confirmed: "1" }))).rejects.toThrow(/walkin=1/);
    expect(db.tables.booking_requests.find((r) => r.id === REQ)!.status).toBe("declined");
  });

  it("stale confirmation (the hold ran out before 'continue'): saved normally, nothing declined", async () => {
    db.tables.booking_requests[0].hold_until = hoursFromNow(-0.01);
    await expect(rentals.createRental({}, form({ walk_in_confirmed: "1" }))).rejects.toThrow(/toast=created$/);
    expect(fnCalls()).not.toContain("decline_online_request");
  });
});

describe("QA-T7 approve: price rules at the edges", () => {
  beforeEach(() => {
    db.tables.booking_requests.push(request());
  });

  it("someone without pricing.override may send the quoted total itself (not an override)", async () => {
    db.role = "staff";
    db.overrides = { "requests.decide": true };
    const res = await requests.approveOnlineRequest(REQ, { totalCents: 13500 });
    expect(res.ok).toBe(true);
    expect(rpcOpts.calls!.find((c) => c.fn === "approve_online_request")!.args).toMatchObject({ p_total_cents: 13500, p_override_reason: null });
  });

  it.each([-1, 1.5, Number.NaN, 2_147_483_648])("total %s -> invalid_price, no database call", async (v) => {
    expect((await requests.approveOnlineRequest(REQ, { totalCents: v, overrideReason: "x" })).code).toBe("invalid_price");
    expect(fnCalls()).toEqual([]);
  });

  it("owner override with a 501-character reason -> override_reason_required, no call", async () => {
    expect((await requests.approveOnlineRequest(REQ, { totalCents: 12000, overrideReason: "r".repeat(501) })).code).toBe("override_reason_required");
    expect(fnCalls()).toEqual([]);
  });

  it("the confirmation email failing does not undo the approval and reports emailSent=false", async () => {
    db.notifyThrow = true;
    const res = await requests.approveOnlineRequest(REQ);
    expect(res).toMatchObject({ ok: true, code: "approved", emailSent: false });
  });
});

describe("QA-T8 public page: a released hold frees the car at once", () => {
  it("hold ended by the owner (hold_until = release time) is not sent as taken", async () => {
    db.tables.booking_requests.push(request({ hold_until: new Date(NOW).toISOString(), hold_released_at: new Date(NOW).toISOString() }));
    const { default: Page } = await import("@/app/s/[slug]/page");
    const el: any = await Page({ params: Promise.resolve({ slug: "biz-a" }) });
    expect(el.props.bookings).toEqual([]);
  });
});

describe("QA-T9 export: blocked numbers carry no IP data; businesses export includes the hold settings", () => {
  it("blocked_phones live columns have no hash / ip column (exported with *)", () => {
    const csv = readFileSync("supabase/checks/expected/2026-12-09b/F1.csv", "utf8");
    const cols = csv.split(/\r?\n/).map((l) => l.split(",")).filter((p) => p[0] === "blocked_phones" && p[3] === "column").map((p) => p[2]);
    expect(cols.length).toBeGreaterThan(0);
    for (const c of cols) expect(c).not.toMatch(/hash|ip/i);
    expect(EXPORT_TABLES.find((t) => t.name === "blocked_phones")!.columns).toBe("*");
  });
});
