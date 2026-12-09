// QA PR 3.4 (VEH-00a, ADR-0005) — independent gap tests, written by QA (not the implementer).
// Covers what the implementer's tests do not:
//  - fail closed on EVERY booking path when maintenance blocks can't be read
//    (error, thrown, null data) — create, edit, extend, public request, approve;
//  - the overlap rule is unchanged (back-to-back allowed, 1 minute overlap refused)
//    on the office and public paths;
//  - maintenance block query is scoped by business_id (admin client on the public path);
//  - DST edge cases of the "soon" window and "maintenance today" (last Sunday of
//    March 2027 / October 2026, Europe/Tirane);
//  - what the public page sends to the browser for maintenance blocks (no reason,
//    no block id, only this business);
//  - a manual MAINTENANCE / UNAVAILABLE hold refuses the public request.
// In-memory Supabase stub copied from veh00a-actions.test.ts (vi.mock is hoisted per
// file) plus error injection per table and a recorder of filters per query.
// TZ=UTC (vitest.config.mts), like CI and Vercel.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRentalRpc } from "./test-support/fake-rental-rpc";
import {
  calculatedStatuses,
  carsReservedSoon,
  carsOutNow,
  localDay,
} from "./availability";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const R = "66666666-6666-4666-8666-666666666666";
const R_ONLINE = "66666666-6666-4666-8666-666666666667";
const CAR = "33333333-3333-4333-8333-333333333333";
const CAR2 = "33333333-3333-4333-8333-333333333334";
const CAR_OTHER = "33333333-3333-4333-8333-33333333aaaa";
const CLIENT = "55555555-5555-4555-8555-555555555555";

type Row = Record<string, any>;
type Fail = "error" | "throw" | "null";
const db = {
  tables: {} as Record<string, Row[]>,
  seq: 0,
  fail: {} as Record<string, Fail | undefined>,
  log: [] as { table: string; filters: string[] }[],
};

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  const desc: string[] = [];
  let op: "select" | "update" | "delete" | "insert" = "select";
  let patch: any = null;
  const rows = () => (db.tables[table] ??= []);
  const run = () => {
    db.log.push({ table, filters: desc });
    const f = op === "select" ? db.fail[table] : undefined;
    if (f === "throw") throw new Error("network down");
    if (f === "error") return { data: null, error: { code: "XX000", message: "boom" } };
    if (f === "null") return { data: null, error: null };
    if (op === "insert") {
      const list = (Array.isArray(patch) ? patch : [patch]).map((p: Row) => ({ id: `00000000-0000-4000-8000-${String(++db.seq).padStart(12, "0")}`, ...p }));
      rows().push(...list);
      return { data: list.map((r: Row) => ({ ...r })), error: null };
    }
    const hit = rows().filter((r) => filters.every((fn) => fn(r)));
    if (op === "update") for (const r of hit) Object.assign(r, patch);
    if (op === "delete") db.tables[table] = rows().filter((r) => !hit.includes(r));
    return { data: hit.map((r) => ({ ...r })), error: null };
  };
  const cmp = (name: string, c: string, v: any, fn: (a: string, b: string) => boolean) => (
    desc.push(`${name}:${c}=${v}`), filters.push((r) => r[c] != null && fn(String(r[c]), String(v))), q
  );
  const q: any = {
    select: () => q,
    update: (p: any) => ((op = "update"), (patch = p), q),
    delete: () => ((op = "delete"), q),
    insert: (p: any) => ((op = "insert"), (patch = p), q),
    eq: (c: string, v: unknown) => (desc.push(`eq:${c}=${v}`), filters.push((r) => r[c] === v), q),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
    lt: (c: string, v: any) => cmp("lt", c, v, (a, b) => a < b),
    gt: (c: string, v: any) => cmp("gt", c, v, (a, b) => a > b),
    lte: (c: string, v: any) => cmp("lte", c, v, (a, b) => a <= b),
    gte: (c: string, v: any) => cmp("gte", c, v, (a, b) => a >= b),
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
    then: (a: any, b: any) => {
      try {
        return Promise.resolve(run()).then(a, b);
      } catch (e) {
        return Promise.reject(e).then(a, b);
      }
    },
  };
  return q;
}

// BKG-01b: the public request goes through create_online_request (test-support fake).
const rpc = (fn: string, args: any) => fakeRentalRpc(() => db.tables, {})(fn, args);
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: UID } }, error: null }) },
    from: (t: string) => query(t),
    rpc: (fn: string, args: any) => rpc(fn, args),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => query(t), rpc: (fn: string, args: any) => rpc(fn, args) }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/notify", () => ({ notifyBookingConfirmed: async () => {}, notifyNewBooking: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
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
vi.mock("@/app/s/[slug]/booking-app", () => ({ BookingApp: () => null }));
vi.mock("@/lib/site", () => ({ mergeSettings: (x: any) => x }));
vi.mock("@/lib/authorize", async () => {
  const actual = await vi.importActual<typeof import("./authorize")>("./authorize");
  const authz = await vi.importActual<typeof import("./authz")>("./authz");
  return {
    ...actual,
    authorize: async (need: any) => {
      const caps = Array.isArray(need) ? need : [need];
      const tenant = { kind: "one" as const, businessId: BIZ, role: "owner", overrides: null, viaOwnerFallback: false };
      const d = authz.decideAny(tenant, caps, null);
      if (!d.ok) throw new actual.AuthzError(d.code);
      return {
        userId: UID,
        businessId: BIZ,
        business: (db.tables.businesses ?? []).find((b) => b.id === BIZ),
        role: "owner",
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
import * as requests from "@/app/(app)/requests/actions";
import * as site from "@/app/s/[slug]/actions";
import { maintenanceBlocksFor } from "./rental-guards.server";

const MAINT = "This car is blocked for maintenance on those days. Pick different dates or another car.";
const APPROVE_MAINT = "This car is blocked for maintenance on those days. Move the maintenance or decline the request.";

function fd(entries: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

function seed() {
  db.tables = {
    businesses: [
      { id: BIZ, owner_id: UID, name: "A", slug: "biz-a", currency: "EUR", phone: "+38300000100", email: null, address: null },
      { id: OTHER, owner_id: "x", name: "B", slug: "biz-b", currency: "EUR", phone: null, email: null, address: null },
    ],
    rentals: [
      {
        id: R, business_id: BIZ, vehicle_id: CAR, client_id: CLIENT, status: "RESERVED", source: "manual", approved: true,
        daily_rate_cents: 4000, total_cents: 12000, discount_cents: 0, deposit_cents: 0, paid_cents: 0, extras: [],
        pickup_at: "2027-01-10T09:00:00.000Z", return_at: "2027-01-13T09:00:00.000Z", open_ended: false, notes: null,
      },
      {
        id: R_ONLINE, business_id: BIZ, vehicle_id: CAR2, client_id: CLIENT, status: "RESERVED", source: "online", approved: false,
        daily_rate_cents: 5000, total_cents: 20000, discount_cents: 0, deposit_cents: 0, paid_cents: 0, extras: [],
        pickup_at: "2027-01-20T09:00:00.000Z", return_at: "2027-01-24T18:00:00.000Z", open_ended: false, notes: null,
      },
    ],
    payments: [],
    deposit_transactions: [],
    vehicles: [
      { id: CAR, business_id: BIZ, make: "Test", model: "One", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: 4000, weekly_price_cents: null, monthly_price_cents: null, mileage: 1000 },
      { id: CAR2, business_id: BIZ, make: "Test", model: "Two", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: 5000, weekly_price_cents: null, monthly_price_cents: null, mileage: 2000 },
      { id: CAR_OTHER, business_id: OTHER, make: "Other", model: "Biz", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: 3000, weekly_price_cents: null, monthly_price_cents: null, mileage: 0 },
    ],
    clients: [{ id: CLIENT, business_id: BIZ, full_name: "C", deleted: false }],
    maintenance_blocks: [],
    promo_codes: [],
    price_rules: [],
    rental_extras: [],
    site_settings: [],
  };
}

beforeEach(() => {
  db.seq = 0;
  db.fail = {};
  db.log = [];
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

const createForm = (over: Record<string, string> = {}) =>
  fd({ client_id: CLIENT, vehicle_id: CAR, pickup_date: "2027-02-01", pickup_time: "09:00", return_date: "2027-02-04", return_time: "09:00", ...over });
const editForm = (over: Record<string, string> = {}) =>
  fd({
    id: R, client_id: CLIENT, vehicle_id: CAR,
    pickup_date: "2027-01-10", pickup_time: "09:00", return_date: "2027-01-13", return_time: "09:00",
    daily_rate: "40", total: "120", notes: "", ...over,
  });
const publicForm = (over: Record<string, string> = {}) =>
  fd({ slug: "biz-a", vehicle_id: CAR, pickup_date: "2027-02-01", return_date: "2027-02-04", name: "Test Customer", phone: "+38300000101", extras_json: "[]", ...over });
const rentalCount = () => db.tables.rentals.length;
/** createRental redirects on success; returns "created" or the error message. */
async function create(over: Record<string, string> = {}): Promise<string> {
  try {
    const res = await rentals.createRental({}, createForm(over));
    return res?.error ?? "no-redirect";
  } catch (e: any) {
    if (String(e?.message).includes("toast=created")) return "created";
    throw e;
  }
}

// ---------------------------------------------------------------------------
describe("QA VEH-00a — maintenanceBlocksFor fails closed and is scoped", () => {
  const stubDb = { from: (t: string) => query(t) };
  for (const mode of ["error", "throw", "null"] as Fail[]) {
    it(`read ${mode} → blocked`, async () => {
      db.fail.maintenance_blocks = mode;
      expect(await maintenanceBlocksFor(stubDb, BIZ, CAR, "2027-02-01", "2027-02-04")).toEqual({ blocked: true });
    });
  }
  it("malformed or empty day → blocked without querying", async () => {
    for (const [a, b] of [["", "2027-02-04"], ["2027-2-1", "2027-02-04"], ["2027-02-01", "2027-02-04T00:00"], ["01/02/2027", "04/02/2027"]]) {
      db.log = [];
      expect(await maintenanceBlocksFor(stubDb, BIZ, CAR, a, b)).toEqual({ blocked: true });
      expect(db.log.filter((l) => l.table === "maintenance_blocks")).toHaveLength(0);
    }
  });
  it("query is filtered by business_id AND vehicle_id; another business's block on the same car id never counts", async () => {
    db.tables.maintenance_blocks.push({ id: "bx", business_id: OTHER, vehicle_id: CAR, start_date: "2027-02-02", end_date: "2027-02-02" });
    expect(await maintenanceBlocksFor(stubDb, BIZ, CAR, "2027-02-01", "2027-02-04")).toEqual({ blocked: false });
    const q = db.log.find((l) => l.table === "maintenance_blocks")!;
    expect(q.filters).toContain(`eq:business_id=${BIZ}`);
    expect(q.filters).toContain(`eq:vehicle_id=${CAR}`);
  });
});

describe("QA VEH-00a — every booking path fails closed when blocks can't be read", () => {
  for (const mode of ["error", "throw", "null"] as Fail[]) {
    it(`office create (${mode}) → refused, nothing inserted`, async () => {
      db.fail.maintenance_blocks = mode;
      const before = rentalCount();
      expect(await rentals.createRental({}, createForm())).toEqual({ error: MAINT });
      expect(rentalCount()).toBe(before);
    });
    it(`edit (${mode}) → refused, dates unchanged`, async () => {
      db.fail.maintenance_blocks = mode;
      const res = await edit.updateRentalAction({} as any, editForm({ return_date: "2027-01-14", total: "160" }));
      expect(res).toEqual({ error: MAINT });
      expect(db.tables.rentals.find((r) => r.id === R)!.return_at).toBe("2027-01-13T09:00:00.000Z");
    });
    it(`extend (${mode}) → refused, return unchanged`, async () => {
      db.fail.maintenance_blocks = mode;
      const res = await rentals.extendRental({} as any, fd({ rental_id: R, return_date: "2027-01-15", return_time: "09:00" }));
      expect(res).toEqual({ error: MAINT });
      expect(db.tables.rentals.find((r) => r.id === R)!.return_at).toBe("2027-01-13T09:00:00.000Z");
    });
    it(`public request (${mode}): BKG-01b — the app no longer reads blocks; the database function checks them; never a client or rental`, async () => {
      db.fail.maintenance_blocks = mode;
      const before = rentalCount();
      db.tables.maintenance_blocks.push({ id: "bm", business_id: BIZ, vehicle_id: CAR, start_date: "2027-02-02", end_date: "2027-02-02" });
      const res = await site.createOnlineReservation({}, publicForm());
      // create_online_request (in one transaction, inside the database) refuses the blocked day.
      expect(res.ok).toBeFalsy();
      expect(res.errorKey).toBe("carNotAvailableDates");
      expect(db.log.filter((l) => l.table === "maintenance_blocks")).toHaveLength(0);
      expect(rentalCount()).toBe(before);
      expect(db.tables.clients).toHaveLength(1);
      expect(db.tables.booking_requests ?? []).toHaveLength(0);
    });
    it(`approve (${mode}) → refused, request stays pending`, async () => {
      db.fail.maintenance_blocks = mode;
      const res = await requests.approveRequest(R_ONLINE);
      expect(res).toEqual({ ok: false, error: APPROVE_MAINT });
      expect(db.tables.rentals.find((r) => r.id === R_ONLINE)!.approved).toBe(false);
    });
  }
});

describe("QA VEH-00a — overlap rule unchanged (pickup < otherReturn AND return > otherPickup)", () => {
  // Existing booking R on CAR: 2027-01-10T09:00Z .. 2027-01-13T09:00Z (TZ=UTC, so typed times = Z).
  it("office: back-to-back after (new pickup = existing return) is allowed", async () => {
    expect(await create({ pickup_date: "2027-01-13", pickup_time: "09:00", return_date: "2027-01-15", return_time: "09:00" })).toBe("created");
  });
  it("office: back-to-back before (new return = existing pickup) is allowed", async () => {
    expect(await create({ pickup_date: "2027-01-08", pickup_time: "09:00", return_date: "2027-01-10", return_time: "09:00" })).toBe("created");
  });
  it("office: one minute of overlap at either end is refused", async () => {
    const a = await create({ pickup_date: "2027-01-13", pickup_time: "08:59", return_date: "2027-01-15", return_time: "09:00" });
    const b = await create({ pickup_date: "2027-01-08", pickup_time: "09:00", return_date: "2027-01-10", return_time: "09:01" });
    for (const x of [a, b]) {
      expect(x).not.toBe("created");
      expect(x).not.toBe(MAINT);
    }
  });
  for (const closed of ["CANCELLED", "COMPLETED"]) {
    it(`office: a ${closed} rental on the same dates doesn't block`, async () => {
      db.tables.rentals.find((r) => r.id === R)!.status = closed;
      expect(await create({ pickup_date: "2027-01-11", return_date: "2027-01-12" })).toBe("created");
    });
  }
  it("public: overlapping request refused, request on other dates accepted", async () => {
    const clash = await site.createOnlineReservation({}, publicForm({ pickup_date: "2027-01-12", return_date: "2027-01-14" }));
    expect(clash.ok).toBeFalsy();
    const ok = await site.createOnlineReservation({}, publicForm({ pickup_date: "2027-01-14", return_date: "2027-01-16" }));
    expect(ok.error).toBeUndefined();
    expect(ok.ok).toBe(true);
  });
});

describe("QA VEH-00a — maintenance day boundaries on the public path", () => {
  it("request ending on the block's first day is refused; starting the day after the block's last day is accepted", async () => {
    db.tables.maintenance_blocks.push({ id: "b1", business_id: BIZ, vehicle_id: CAR, start_date: "2027-03-05", end_date: "2027-03-06" });
    const endsOnStart = await site.createOnlineReservation({}, publicForm({ pickup_date: "2027-03-03", return_date: "2027-03-05" }));
    expect(endsOnStart.errorKey).toBe("carNotAvailableDates");
    const afterEnd = await site.createOnlineReservation({}, publicForm({ pickup_date: "2027-03-07", return_date: "2027-03-09" }));
    expect(afterEnd.ok).toBe(true);
  });
  it("another business's block on a car id that is not ours does not refuse", async () => {
    db.tables.maintenance_blocks.push({ id: "b2", business_id: OTHER, vehicle_id: CAR, start_date: "2027-02-01", end_date: "2027-02-28" });
    expect((await site.createOnlineReservation({}, publicForm())).ok).toBe(true);
  });
  it("manual MAINTENANCE / UNAVAILABLE hold refuses the public request; a stale stored RENTED does not", async () => {
    for (const s of ["MAINTENANCE", "UNAVAILABLE"]) {
      db.tables.vehicles[0].status = s;
      expect((await site.createOnlineReservation({}, publicForm())).ok).toBeFalsy();
    }
    db.tables.vehicles[0].status = "RENTED"; // stale value from before VEH-00a
    expect((await site.createOnlineReservation({}, publicForm())).ok).toBe(true);
  });
});

describe("QA VEH-00a — what the public page sends for maintenance blocks", () => {
  it("only this business's current blocks, as car + day range; no reason, no block id", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-15T10:00:00Z"));
    try {
      db.tables.maintenance_blocks.push(
        { id: "blk-1", business_id: BIZ, vehicle_id: CAR, start_date: "2027-01-20", end_date: "2027-01-21", reason: "Engine — client Filan Fisteku damaged it" },
        { id: "blk-old", business_id: BIZ, vehicle_id: CAR, start_date: "2027-01-01", end_date: "2027-01-14", reason: "old" },
        { id: "blk-other", business_id: OTHER, vehicle_id: CAR_OTHER, start_date: "2027-01-20", end_date: "2027-01-25", reason: "other biz" },
      );
      const { default: Page } = await import("@/app/s/[slug]/page");
      const el: any = await Page({ params: Promise.resolve({ slug: "biz-a" }) });
      const bookings = el.props.bookings as any[];
      const json = JSON.stringify(el.props);
      expect(json).not.toContain("Engine");
      expect(json).not.toContain("blk-");
      expect(json).not.toContain(CAR_OTHER);
      expect(json).not.toContain("other biz");
      const blockRows = bookings.filter((b) => b.pickup_at.endsWith("T00:00:00"));
      expect(blockRows).toEqual([{ vehicle_id: CAR, pickup_at: "2027-01-20T00:00:00", return_at: "2027-01-22T00:00:00" }]);
      for (const b of bookings) expect(Object.keys(b).sort()).toEqual(["pickup_at", "return_at", "vehicle_id"]);
      const q = db.log.find((l) => l.table === "maintenance_blocks")!;
      expect(q.filters).toContain(`eq:business_id=${BIZ}`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("QA-VEH00a-3 (fixed): rentals and blocks of an archived (hidden) car are not sent", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-15T10:00:00Z"));
    try {
      const ARCH = "33333333-3333-4333-8333-3333333aaaaa";
      db.tables.vehicles.push({ id: ARCH, business_id: BIZ, make: "Old", model: "Gone", plate: "", status: "UNAVAILABLE", archived: true, daily_price_cents: 1000 });
      db.tables.rentals.push({ id: "r-arch", business_id: BIZ, vehicle_id: ARCH, status: "RESERVED", pickup_at: "2027-02-01T09:00:00Z", return_at: "2027-02-03T09:00:00Z" });
      db.tables.maintenance_blocks.push({ id: "b-arch", business_id: BIZ, vehicle_id: ARCH, start_date: "2027-01-20", end_date: "2027-01-21" });
      const { default: Page } = await import("@/app/s/[slug]/page");
      const el: any = await Page({ params: Promise.resolve({ slug: "biz-a" }) });
      expect(JSON.stringify(el.props)).not.toContain(ARCH);
      // the shown cars' open rentals are still there
      expect((el.props.bookings as any[]).map((b) => b.vehicle_id)).toEqual(expect.arrayContaining([CAR, CAR2]));
    } finally {
      vi.useRealTimers();
    }
  });
});

// ---------------------------------------------------------------------------
// Pure status logic — QA's own DST / midnight edge cases (Europe/Tirane).
describe("QA VEH-00a — Tirane days across DST and midnight", () => {
  const car = [{ id: CAR, status: "AVAILABLE" }];
  const booking = (pickup: string) => [{ vehicle_id: CAR, status: "RESERVED", pickup_at: pickup, return_at: "2027-12-31T00:00:00Z" }];

  it("spring forward (Sun 28 Mar 2027): now 00:30 CET Sunday; pickup 23:59 CEST Monday is 'tomorrow', 00:00 CEST Tuesday is not", () => {
    const now = new Date("2027-03-27T23:30:00Z"); // 00:30 Tirane, Sunday 28 Mar (still UTC+1)
    expect(localDay(now)).toBe("2027-03-28");
    expect(calculatedStatuses(car, booking("2027-03-29T21:59:00Z"), [], now).get(CAR)).toBe("RESERVED"); // 23:59 Mon (UTC+2)
    expect(calculatedStatuses(car, booking("2027-03-29T22:00:00Z"), [], now).get(CAR)).toBe("AVAILABLE"); // 00:00 Tue
  });

  it("fall back (Sun 25 Oct 2026): the repeated hour stays on Sunday; Tuesday 00:00 CET is not soon", () => {
    // 02:30 CEST (00:30Z) and 02:30 CET (01:30Z) on Sunday are both Sunday.
    expect(localDay(new Date("2026-10-25T00:30:00Z"))).toBe("2026-10-25");
    expect(localDay(new Date("2026-10-25T01:30:00Z"))).toBe("2026-10-25");
    const now = new Date("2026-10-24T22:30:00Z"); // 00:30 CEST Sunday
    expect(localDay(now)).toBe("2026-10-25");
    expect(calculatedStatuses(car, booking("2026-10-26T22:59:00Z"), [], now).get(CAR)).toBe("RESERVED"); // 23:59 Mon CET
    expect(calculatedStatuses(car, booking("2026-10-26T23:00:00Z"), [], now).get(CAR)).toBe("AVAILABLE"); // 00:00 Tue CET
  });

  it("maintenance 'today' flips exactly at Tirane midnight, also on the DST day", () => {
    const blocks = [{ vehicle_id: CAR, start_date: "2027-03-28", end_date: "2027-03-28" }];
    expect(calculatedStatuses(car, [], blocks, new Date("2027-03-27T22:59:59Z")).get(CAR)).toBe("AVAILABLE");
    expect(calculatedStatuses(car, [], blocks, new Date("2027-03-27T23:00:00Z")).get(CAR)).toBe("MAINTENANCE");
    expect(calculatedStatuses(car, [], blocks, new Date("2027-03-28T21:59:59Z")).get(CAR)).toBe("MAINTENANCE"); // 23:59:59 CEST
    expect(calculatedStatuses(car, [], blocks, new Date("2027-03-28T22:00:00Z")).get(CAR)).toBe("AVAILABLE");
  });

  it("the NEXT booking decides: a far booking plus one tomorrow → RESERVED; only a far one → AVAILABLE", () => {
    const now = new Date("2027-01-15T10:00:00Z");
    const far = { vehicle_id: CAR, status: "RESERVED", pickup_at: "2027-06-01T09:00:00Z", return_at: "2027-06-05T09:00:00Z" };
    const tomorrow = { vehicle_id: CAR, status: "RESERVED", pickup_at: "2027-01-16T09:00:00Z", return_at: "2027-01-18T09:00:00Z" };
    expect(calculatedStatuses(car, [far], [], now).get(CAR)).toBe("AVAILABLE");
    expect(calculatedStatuses(car, [far, tomorrow], [], now).get(CAR)).toBe("RESERVED");
  });

  it("closed rentals never hold a car, even when picked up 'now'", () => {
    const now = new Date("2027-01-15T10:00:00Z");
    for (const status of ["COMPLETED", "CANCELLED"]) {
      const r = [{ vehicle_id: CAR, status, pickup_at: "2027-01-15T09:00:00Z", return_at: "2027-01-16T09:00:00Z", handed_over_at: "2027-01-15T09:00:00Z" }];
      expect(carsOutNow(r, now).size).toBe(0);
      expect(carsReservedSoon(r, new Set(), now).size).toBe(0);
    }
  });

  it("RESERVED + handed_over_at (inconsistent data) with a future pickup is not counted as out; it is 'soon' if tomorrow", () => {
    const now = new Date("2027-01-15T10:00:00Z");
    const r = [{ vehicle_id: CAR, status: "RESERVED", pickup_at: "2027-01-16T09:00:00Z", return_at: "2027-01-18T09:00:00Z", handed_over_at: "2027-01-15T09:00:00Z" }];
    expect(calculatedStatuses(car, r, [], now).get(CAR)).toBe("RESERVED");
  });
});
