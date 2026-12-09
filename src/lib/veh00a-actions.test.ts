// VEH-00a (M1 step 3.4, ADR-0005, known issues #29 #41): no booking path writes
// `vehicles.status` any more, and every booking path refuses a car blocked for
// maintenance on Europe/Tirane local days. In-memory Supabase stub (same shape
// as sec02-e2-qa.test.ts) that RECORDS every write to the `vehicles` table.
// TZ=UTC (vitest.config.mts), like CI and Vercel.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRentalRpc, type FakeRpcOptions } from "./test-support/fake-rental-rpc";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const R = "66666666-6666-4666-8666-666666666666";
const R_ONLINE = "66666666-6666-4666-8666-666666666667";
const CAR = "33333333-3333-4333-8333-333333333333";
const CAR2 = "33333333-3333-4333-8333-333333333334";
const CLIENT = "55555555-5555-4555-8555-555555555555";

type Row = Record<string, any>;
const db = {
  tables: {} as Record<string, Row[]>,
  audit: [] as any[],
  seq: 0,
  vehicleWrites: [] as { op: string; patch: any }[],
};

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let op: "select" | "update" | "delete" | "insert" = "select";
  let patch: any = null;
  const rows = () => (db.tables[table] ??= []);
  const run = () => {
    if (table === "vehicles" && (op === "update" || op === "insert")) db.vehicleWrites.push({ op, patch });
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
// Writes the fake function makes to `vehicles` are recorded like direct writes.
const rpcOpts: FakeRpcOptions = {
  calls: [],
  failWith: {},
  onWrite: (table, patch) => {
    if (table === "vehicles") db.vehicleWrites.push({ op: "update", patch });
  },
};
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
import * as handover from "@/app/(app)/rentals/[id]/handover/actions";
import * as requests from "@/app/(app)/requests/actions";
import * as cars from "@/app/(app)/cars/actions";
import * as site from "@/app/s/[slug]/actions";
import * as blocks from "@/app/(app)/calendar/block-actions";

const MAINT = "This car is blocked for maintenance on those days. Pick different dates or another car.";
const APPROVE_MAINT = "This car is blocked for maintenance on those days. Move the maintenance or decline the request.";

function fd(entries: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}
const statusWrites = () => db.vehicleWrites.filter((w) => w.patch && Object.prototype.hasOwnProperty.call(w.patch, "status"));
const rentalRow = (id: string) => db.tables.rentals.find((r) => r.id === id)!;
const block = (start: string, end: string, vehicle = CAR, business = BIZ) =>
  db.tables.maintenance_blocks.push({ id: `b-${start}-${end}-${vehicle}`, business_id: business, vehicle_id: vehicle, start_date: start, end_date: end });

function seed() {
  db.tables = {
    businesses: [{ id: BIZ, owner_id: UID, name: "A", slug: "biz-a", currency: "EUR", phone: "+38300000100", email: null }],
    rentals: [
      // 3 days at 40.00 = 120.00, future booking.
      {
        id: R, business_id: BIZ, vehicle_id: CAR, client_id: CLIENT, status: "RESERVED", source: "manual", approved: true,
        daily_rate_cents: 4000, total_cents: 12000, discount_cents: 0, deposit_cents: 0, paid_cents: 0, extras: [],
        pickup_at: "2027-01-10T09:00:00.000Z", return_at: "2027-01-13T09:00:00.000Z", open_ended: false, notes: null,
      },
      // A pending web request on CAR2, stored instants chosen so the Tirane day
      // differs from the UTC day at both ends (UTC+1 in January):
      // pickup 2027-01-19T23:30Z = 00:30 Tirane on 20 Jan; return 2027-01-24T23:30Z = 00:30 Tirane on 25 Jan.
      {
        id: R_ONLINE, business_id: BIZ, vehicle_id: CAR2, client_id: CLIENT, status: "RESERVED", source: "online", approved: false,
        daily_rate_cents: 5000, total_cents: 20000, discount_cents: 0, deposit_cents: 0, paid_cents: 0, extras: [],
        pickup_at: "2027-01-19T23:30:00.000Z", return_at: "2027-01-24T23:30:00.000Z", open_ended: false, notes: null,
      },
    ],
    payments: [],
    deposit_transactions: [],
    vehicles: [
      // Stored values left over from before VEH-00a: must never be rewritten by a booking path.
      { id: CAR, business_id: BIZ, make: "Test", model: "One", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: 4000, weekly_price_cents: null, monthly_price_cents: null, mileage: 1000 },
      { id: CAR2, business_id: BIZ, make: "Test", model: "Two", plate: "", status: "RESERVED", archived: false, daily_price_cents: 5000, weekly_price_cents: null, monthly_price_cents: null, mileage: 2000 },
    ],
    clients: [{ id: CLIENT, business_id: BIZ, full_name: "C", deleted: false }],
    maintenance_blocks: [],
    promo_codes: [],
    price_rules: [],
    rental_extras: [],
  };
}

beforeEach(() => {
  db.audit = [];
  db.seq = 0;
  db.vehicleWrites = [];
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

// ---------------------------------------------------------------------------
describe("no booking path writes vehicles.status (ADR-0005 M1 slice 1)", () => {
  it("office create (future booking and a booking starting now)", async () => {
    await expect(rentals.createRental({}, createForm())).rejects.toThrow(/REDIRECT:\/rentals\/.+toast=created/);
    await expect(
      rentals.createRental({}, createForm({ vehicle_id: CAR2, pickup_date: "2026-01-01", return_date: "2026-01-03" })),
    ).rejects.toThrow(/toast=created/);
    expect(statusWrites()).toEqual([]);
  });

  it("edit (also moving the booking to another car)", async () => {
    await expect(edit.updateRentalAction({}, editForm({ notes: "x" }))).rejects.toThrow(`REDIRECT:/rentals/${R}?toast=saved`);
    await expect(
      edit.updateRentalAction({}, editForm({ vehicle_id: CAR2, daily_rate: "50", total: "150" })),
    ).rejects.toThrow(`REDIRECT:/rentals/${R}?toast=saved`);
    expect(rentalRow(R).vehicle_id).toBe(CAR2);
    expect(statusWrites()).toEqual([]);
  });

  it("extend", async () => {
    await expect(rentals.extendRental({}, fd({ rental_id: R, return_date: "2027-01-15", return_time: "09:00" }))).rejects.toThrow("toast=saved");
    expect(rentalRow(R).return_at).toBe(new Date("2027-01-15T09:00").toISOString());
    expect(statusWrites()).toEqual([]);
  });

  it("handover", async () => {
    await expect(handover.completeHandover(fd({ rental_id: R }))).rejects.toThrow("toast=handover");
    expect(rentalRow(R).status).toBe("ACTIVE");
    expect(statusWrites()).toEqual([]);
  });

  it("return: only the odometer goes to the rental's car", async () => {
    await expect(rentals.markReturned(fd({ rental_id: R, return_mileage: "1500" }))).rejects.toThrow("toast=returned");
    expect(rentalRow(R).status).toBe("COMPLETED");
    expect(statusWrites()).toEqual([]);
    expect(db.tables.vehicles.find((v) => v.id === CAR)!.mileage).toBe(1500);
  });

  it("return without mileage writes nothing to the car", async () => {
    await expect(rentals.markReturned(fd({ rental_id: R }))).rejects.toThrow("toast=returned");
    expect(db.vehicleWrites).toEqual([]);
  });

  it("cancel", async () => {
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=saved");
    expect(rentalRow(R).status).toBe("CANCELLED");
    expect(statusWrites()).toEqual([]);
  });

  it("public web request", async () => {
    const res = await site.createOnlineReservation({}, publicForm());
    expect(res.ok).toBe(true);
    expect(statusWrites()).toEqual([]);
  });

  it("approve", async () => {
    expect(await requests.approveRequest(R_ONLINE)).toEqual({ ok: true });
    expect(rentalRow(R_ONLINE).approved).toBe(true);
    expect(statusWrites()).toEqual([]);
  });

  it("decline (#29): the request is cancelled, the car is not touched", async () => {
    expect(await requests.declineRequest(R_ONLINE, "no")).toEqual({ ok: true });
    expect(rentalRow(R_ONLINE).status).toBe("CANCELLED");
    expect(statusWrites()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
describe("maintenance is checked on every booking path (#41, Europe/Tirane days)", () => {
  it("office create: refused on a blocked day, allowed the day after", async () => {
    block("2027-02-04", "2027-02-06");
    expect((await rentals.createRental({}, createForm())).error).toBe(MAINT);
    // back-to-back with the block: starts the day after it ends
    await expect(
      rentals.createRental({}, createForm({ pickup_date: "2027-02-07", return_date: "2027-02-09" })),
    ).rejects.toThrow(/toast=created/);
    expect(db.tables.rentals).toHaveLength(3);
  });

  it("office create: the typed day counts — 23:30 on the 3rd is the 3rd, not the 4th", async () => {
    block("2027-02-04", "2027-02-06");
    await expect(
      rentals.createRental({}, createForm({ return_date: "2027-02-03", return_time: "23:30" })),
    ).rejects.toThrow(/toast=created/);
  });

  it("office create: open-ended rental starting on a blocked day is refused", async () => {
    block("2027-02-01", "2027-02-01");
    expect((await rentals.createRental({}, createForm({ open_ended: "on" }))).error).toBe(MAINT);
  });

  it("a block of another car or another business never refuses", async () => {
    block("2027-02-01", "2027-02-10", CAR2);
    block("2027-02-01", "2027-02-10", CAR, OTHER);
    await expect(rentals.createRental({}, createForm())).rejects.toThrow(/toast=created/);
  });

  it("edit: refused when the new dates touch a block", async () => {
    block("2027-01-14", "2027-01-14");
    expect((await edit.updateRentalAction({}, editForm({ return_date: "2027-01-14" }))).error).toBe(MAINT);
  });

  it("extend: refused when the new return day is blocked", async () => {
    block("2027-01-15", "2027-01-16");
    expect((await rentals.extendRental({}, fd({ rental_id: R, return_date: "2027-01-15", return_time: "09:00" }))).error).toBe(MAINT);
    expect(rentalRow(R).return_at).toBe("2027-01-13T09:00:00.000Z");
  });

  it("extend: the stored pickup is read as a Tirane day", async () => {
    // Pickup stored 2027-01-09T23:30Z = 00:30 Tirane on 10 Jan; a block ending 9 Jan doesn't touch it.
    rentalRow(R).pickup_at = "2027-01-09T23:30:00.000Z";
    block("2027-01-09", "2027-01-09");
    await expect(rentals.extendRental({}, fd({ rental_id: R, return_date: "2027-01-15", return_time: "09:00" }))).rejects.toThrow("toast=saved");
  });

  it("public request: refused with the visitor's message, nothing saved", async () => {
    block("2027-02-02", "2027-02-02");
    const clientsBefore = db.tables.clients.length;
    const res = await site.createOnlineReservation({}, publicForm());
    expect(res.ok).not.toBe(true);
    expect(res.code).toBe("car_maintenance"); // BKG-01b: checked inside create_online_request
    expect(res.errorKey).toBe("carNotAvailableDates");
    expect(db.tables.rentals).toHaveLength(2);
    expect(db.tables.clients).toHaveLength(clientsBefore);
    expect(db.tables.booking_requests ?? []).toHaveLength(0);
  });

  it("public request: the days picked by the customer are used (block on the return day refuses)", async () => {
    block("2027-02-04", "2027-02-04");
    expect((await site.createOnlineReservation({}, publicForm())).errorKey).toBe("carNotAvailableDates");
  });

  it("approve: refused if a block was added after the request (stored times → Tirane days)", async () => {
    // Return stored 2027-01-24T23:30Z = 00:30 Tirane on 25 Jan. A UTC slice would say the 24th and miss this block.
    block("2027-01-25", "2027-01-25", CAR2);
    expect(await requests.approveRequest(R_ONLINE)).toEqual({ ok: false, error: APPROVE_MAINT });
    expect(rentalRow(R_ONLINE).approved).toBe(false);
  });

  it("approve: a block on the UTC day before a 00:30-Tirane pickup does not refuse", async () => {
    // Pickup stored 2027-01-19T23:30Z = 00:30 Tirane on the 20th, so a block on the 19th is clear
    // (a UTC slice would have said the 19th and refused).
    block("2027-01-19", "2027-01-19", CAR2);
    expect(await requests.approveRequest(R_ONLINE)).toEqual({ ok: true });
  });

  it("approve: a block on the pickup day refuses", async () => {
    block("2027-01-20", "2027-01-20", CAR2);
    expect((await requests.approveRequest(R_ONLINE)).ok).toBe(false);
  });

  it("decline is still allowed on a blocked car (it frees it)", async () => {
    block("2027-01-20", "2027-01-25", CAR2);
    expect(await requests.declineRequest(R_ONLINE, null)).toEqual({ ok: true });
  });
});

// ---------------------------------------------------------------------------
describe("manual car statuses only (ADR-0005: 'Rented' can no longer be set by hand)", () => {
  it("setVehicleStatus refuses RENTED / RESERVED and accepts the manual ones", async () => {
    await expect(cars.setVehicleStatus(CAR, "RENTED" as any)).rejects.toThrow("toast=failed");
    await expect(cars.setVehicleStatus(CAR, "RESERVED" as any)).rejects.toThrow("toast=failed");
    expect(statusWrites()).toEqual([]);
    await cars.setVehicleStatus(CAR, "MAINTENANCE" as any);
    expect(db.tables.vehicles.find((v) => v.id === CAR)!.status).toBe("MAINTENANCE");
    await cars.setVehicleStatus(CAR, "AVAILABLE" as any);
    expect(db.tables.vehicles.find((v) => v.id === CAR)!.status).toBe("AVAILABLE");
  });

  it("car form: a stale RENTED from an old tab is saved as 'no hold'; junk is refused", async () => {
    const carForm = (status: string) => fd({ id: CAR2, make: "Test", model: "Two", plate: "01-A", daily_price: "50", status });
    await expect(cars.updateVehicle({}, carForm("RENTED"))).rejects.toThrow("toast=saved");
    expect(db.tables.vehicles.find((v) => v.id === CAR2)!.status).toBe("AVAILABLE");
    expect((await cars.updateVehicle({}, carForm("BROKEN"))).error).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// BKG-03a (M1 step 3.10, ADR-0005): an open-ended rental blocks its car until it is
// returned, or until its optional expected return. Same harness as above.
describe("BKG-03a: open-ended rentals block their car in the office", () => {
  const OVERLAP = "This car is already booked for those dates{who}. Pick different dates or another car.";
  const EXTEND_OVERLAP = "The car is booked again before that date. Choose an earlier return.";
  const EXPECTED_BAD = "The expected return must be a date after the pickup.";
  const OE = "66666666-6666-4666-8666-666666666668";
  const openEnded = (over: Record<string, unknown> = {}) =>
    db.tables.rentals.push({
      id: OE, business_id: BIZ, vehicle_id: CAR, client_id: CLIENT, status: "ACTIVE", source: "manual", approved: true,
      daily_rate_cents: 4000, total_cents: 0, discount_cents: 0, deposit_cents: 0, paid_cents: 0, extras: [],
      pickup_at: "2027-03-01T09:00:00.000Z", return_at: "2027-03-01T09:00:00.000Z", open_ended: true, notes: null, ...over,
    });
  const ids = () => db.tables.rentals.map((r) => r.id);

  it("create: a flexible rental on a car that is already booked is refused (it used to skip the check)", async () => {
    const r = await rentals.createRental({}, createForm({ open_ended: "on", pickup_date: "2027-01-11" }));
    expect(r.error).toBe(OVERLAP);
    expect(db.tables.rentals).toHaveLength(2);
  });

  it("create: a flexible rental that would sit in front of a later booking is refused (no end = blocks everything after)", async () => {
    const r = await rentals.createRental({}, createForm({ open_ended: "on", pickup_date: "2027-01-05" }));
    expect(r.error).toBe(OVERLAP);
  });

  it("create: a flexible rental on a free car is saved; no expected_return_at is sent when none is typed", async () => {
    await expect(rentals.createRental({}, createForm({ open_ended: "on", pickup_date: "2027-02-01" }))).rejects.toThrow(/toast=created/);
    const row = db.tables.rentals.find((x) => !ids().slice(0, 2).includes(x.id))!;
    expect(row.open_ended).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(row, "expected_return_at")).toBe(false);
  });

  it("create: with an expected return the rental is saved with it, and the car is free again after it", async () => {
    await expect(
      rentals.createRental({}, createForm({ open_ended: "on", pickup_date: "2027-02-01", expected_return_date: "2027-02-05" })),
    ).rejects.toThrow(/toast=created/);
    const row = db.tables.rentals.find((x) => x.open_ended === true)!;
    expect(row.expected_return_at).toBe(new Date("2027-02-05T18:00").toISOString());
    // a booking from the expected return on is allowed, one before it is not
    await expect(rentals.createRental({}, createForm({ pickup_date: "2027-02-05", pickup_time: "18:00", return_date: "2027-02-07" }))).rejects.toThrow(/toast=created/);
    expect((await rentals.createRental({}, createForm({ pickup_date: "2027-02-03", return_date: "2027-02-04" }))).error).toBe(OVERLAP);
  });

  it("create: an expected return that is not after the pickup is refused", async () => {
    expect((await rentals.createRental({}, createForm({ open_ended: "on", expected_return_date: "2027-02-01", expected_return_time: "08:00" }))).error).toBe(EXPECTED_BAD);
    expect((await rentals.createRental({}, createForm({ open_ended: "on", expected_return_date: "2027-01-20" }))).error).toBe(EXPECTED_BAD);
    expect(db.tables.rentals).toHaveLength(2);
  });

  it("create: a car out on an open-ended rental (no expected return) cannot be booked again", async () => {
    openEnded();
    expect((await rentals.createRental({}, createForm({ pickup_date: "2027-06-01", return_date: "2027-06-03" }))).error).toBe(OVERLAP);
    expect((await rentals.createRental({}, createForm({ open_ended: "on", pickup_date: "2027-06-01" }))).error).toBe(OVERLAP);
    // back-to-back before its pickup is fine
    await expect(rentals.createRental({}, createForm({ pickup_date: "2027-02-27", return_date: "2027-03-01" }))).rejects.toThrow(/toast=created/);
  });

  it("create: the maintenance check covers the whole expected window; with none it checks the pickup day", async () => {
    block("2027-02-03", "2027-02-04");
    expect((await rentals.createRental({}, createForm({ open_ended: "on", pickup_date: "2027-02-01", expected_return_date: "2027-02-05" }))).error).toBe(MAINT);
    await expect(rentals.createRental({}, createForm({ open_ended: "on", pickup_date: "2027-02-01" }))).rejects.toThrow(/toast=created/);
  });

  it("edit: an open-ended rental does not clash with itself, and keeps/clears its expected return", async () => {
    openEnded({ expected_return_at: "2027-03-08T18:00:00.000Z" });
    const form = (o: Record<string, string> = {}) => editForm({ id: OE, open_ended: "on", pickup_date: "2027-03-01", pickup_time: "09:00", return_date: "", return_time: "", ...o });
    await expect(edit.updateRentalAction({}, form({ expected_return_date: "2027-03-09", expected_return_time: "12:00" }))).rejects.toThrow(`toast=saved`);
    expect(rentalRow(OE).expected_return_at).toBe(new Date("2027-03-09T12:00").toISOString());
    await expect(edit.updateRentalAction({}, form())).rejects.toThrow(`toast=saved`);
    expect(rentalRow(OE).expected_return_at).toBeNull();
    // switching to a fixed return clears it too
    rentalRow(OE).expected_return_at = "2027-03-09T12:00:00.000Z";
    await expect(
      edit.updateRentalAction({}, editForm({ id: OE, pickup_date: "2027-03-01", return_date: "2027-03-05", daily_rate: "40", total: "160" })),
    ).rejects.toThrow(`toast=saved`);
    expect(rentalRow(OE).open_ended).toBe(false);
    expect(rentalRow(OE).expected_return_at).toBeNull();
  });

  it("edit: moving a booking onto a car that is out on an open-ended rental is refused", async () => {
    openEnded({ vehicle_id: CAR2, pickup_at: "2027-01-01T09:00:00.000Z", return_at: "2027-01-01T09:00:00.000Z" });
    const r = await edit.updateRentalAction({}, editForm({ vehicle_id: CAR2 }));
    expect(r.error).toBe(OVERLAP);
    expect(rentalRow(R).vehicle_id).toBe(CAR);
  });

  it("edit: an expected return that is not after the pickup is refused", async () => {
    openEnded();
    const r = await edit.updateRentalAction({}, editForm({ id: OE, open_ended: "on", pickup_date: "2027-03-01", expected_return_date: "2027-03-01", expected_return_time: "09:00" }));
    expect(r.error).toBe(EXPECTED_BAD);
  });

  it("extend: stops at a later open-ended rental on the same car", async () => {
    openEnded({ pickup_at: "2027-01-20T09:00:00.000Z", return_at: "2027-01-20T09:00:00.000Z" });
    const r = await rentals.extendRental({}, fd({ rental_id: R, return_date: "2027-01-25", return_time: "09:00" }));
    expect(r.error).toBe(EXTEND_OVERLAP);
    expect(rentalRow(R).return_at).toBe("2027-01-13T09:00:00.000Z");
    await expect(rentals.extendRental({}, fd({ rental_id: R, return_date: "2027-01-20", return_time: "09:00" }))).rejects.toThrow("toast=saved");
  });

  it("extend: an open-ended rental that is extended becomes fixed and drops its expected return", async () => {
    openEnded({ expected_return_at: "2027-03-08T18:00:00.000Z" });
    await expect(rentals.extendRental({}, fd({ rental_id: OE, return_date: "2027-03-12", return_time: "09:00" }))).rejects.toThrow("toast=saved");
    expect(rentalRow(OE).open_ended).toBe(false);
    expect(rentalRow(OE).expected_return_at).toBeNull();
  });

  it("maintenance form: a car on an open-ended rental cannot be blocked for service", async () => {
    openEnded();
    const r = await blocks.createMaintenanceBlock(fd({ vehicle_id: CAR, start_date: "2027-06-01", end_date: "2027-06-02" }));
    expect(r.error).toBe("This car has a booking in those days. Free it first, or pick other days.");
    expect(db.tables.maintenance_blocks).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Static guard: outside the car's own manual-status actions, no file under
// src/app writes `status` to the vehicles table.
describe("static guard: no vehicles.status writes in src/app", () => {
  const appDir = fileURLToPath(new URL("../app", import.meta.url));
  const ALLOWED = new Set([["(app)", "cars", "actions.ts"].join(sep)]);
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
    });
  }
  it("every `.from(\"vehicles\")` update/insert statement is free of `status` (except cars/actions.ts)", () => {
    const offenders: string[] = [];
    for (const f of files(appDir)) {
      const rel = relative(appDir, f);
      if (ALLOWED.has(rel)) continue;
      const src = readFileSync(f, "utf8");
      const re = /\.from\(\s*["']vehicles["']\s*\)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const stmt = src.slice(m.index, src.indexOf(";", m.index) + 1);
        if (/\.(update|insert|upsert)\(/.test(stmt) && /\bstatus\b/.test(stmt)) offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });
});
