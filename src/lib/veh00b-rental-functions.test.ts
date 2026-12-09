// VEH-00b (PR 3.8, ADR-0005 M1 slice 4, known issues #39 #20): handover, return
// and the discount-code counter go through the permission-checked database
// functions (supabase/migrations/202612091200_veh00b_rental_functions.sql) via
// supabase.rpc — never direct writes to `vehicles` / `promo_codes` — with the
// same user-facing results as before. The SQL itself is tested by pgTAP
// (supabase/tests/database/050_rental_functions.test.sql); this file checks the
// app wiring: arguments (business from the server, never the form), error →
// message mapping, fail-closed on errors (no fallback write), and the promo
// "used up meanwhile" path. TZ=UTC (vitest.config.mts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRentalRpc, type FakeRpcOptions } from "./test-support/fake-rental-rpc";
import { claimPromoUse, outcomeFor, recordHandover, recordReturn, toastFor } from "./rental-functions";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const R = "66666666-6666-4666-8666-666666666666";
const R_OPEN = "66666666-6666-4666-8666-666666666668";
const R_FOREIGN = "66666666-6666-4666-8666-666666666669";
const CAR = "33333333-3333-4333-8333-333333333333";
const CAR2 = "33333333-3333-4333-8333-333333333334";
const CAR_FOREIGN = "33333333-3333-4333-8333-333333333335";
const CLIENT = "55555555-5555-4555-8555-555555555555";
const PROMO = "77777777-7777-4777-8777-777777777777";

type Row = Record<string, any>;
const db = {
  tables: {} as Record<string, Row[]>,
  seq: 0,
  directWrites: [] as { table: string; op: string; patch: any }[],
};

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let op: "select" | "update" | "delete" | "insert" = "select";
  let patch: any = null;
  const rows = () => (db.tables[table] ??= []);
  const run = () => {
    if (op !== "select") db.directWrites.push({ table, op, patch });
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
    upsert: (p: any) => ((op = "insert"), (patch = p), q),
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
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (t: string) => query(t), rpc: (fn: string, args: any) => rentalRpc(fn, args) }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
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
// The signed-in person is an agent (role staff, built-in defaults: Rentals on).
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
import * as handover from "@/app/(app)/rentals/[id]/handover/actions";
import * as site from "@/app/s/[slug]/actions";

function fd(entries: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}
const rental = (id: string) => db.tables.rentals.find((r) => r.id === id)!;
const car = (id: string) => db.tables.vehicles.find((v) => v.id === id)!;
const promo = () => db.tables.promo_codes.find((p) => p.id === PROMO)!;
const writesTo = (table: string) => db.directWrites.filter((w) => w.table === table && w.op !== "select");

function seed() {
  db.tables = {
    businesses: [{ id: BIZ, owner_id: "owner", name: "A", slug: "biz-a", currency: "EUR", phone: "+38300000100", email: null }],
    rentals: [
      {
        id: R, business_id: BIZ, vehicle_id: CAR, client_id: CLIENT, status: "RESERVED", source: "manual", approved: true,
        daily_rate_cents: 4000, total_cents: 12000, discount_cents: 0, deposit_cents: 0, paid_cents: 0, extras: [],
        pickup_at: "2027-01-10T09:00:00.000Z", return_at: "2027-01-13T09:00:00.000Z", open_ended: false, notes: null,
      },
      {
        id: R_OPEN, business_id: BIZ, vehicle_id: CAR2, client_id: CLIENT, status: "ACTIVE", source: "manual", approved: true,
        daily_rate_cents: 3000, total_cents: 0, discount_cents: 0, deposit_cents: 0, paid_cents: 0,
        extras: [{ name: "GPS", kind: "flat", unit_cents: 500, qty: 1, amount_cents: 500 }],
        pickup_at: new Date(Date.now() - 3 * 86_400_000).toISOString(), return_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
        open_ended: true, notes: null,
      },
      {
        id: R_FOREIGN, business_id: OTHER, vehicle_id: CAR_FOREIGN, client_id: CLIENT, status: "ACTIVE", source: "manual", approved: true,
        daily_rate_cents: 1000, total_cents: 1000, discount_cents: 0, deposit_cents: 0, paid_cents: 0, extras: [],
        pickup_at: "2027-01-10T09:00:00.000Z", return_at: "2027-01-11T09:00:00.000Z", open_ended: false, notes: null,
      },
    ],
    payments: [],
    deposit_transactions: [],
    vehicles: [
      { id: CAR, business_id: BIZ, make: "Test", model: "One", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: 4000, weekly_price_cents: null, monthly_price_cents: null, mileage: 1000 },
      { id: CAR2, business_id: BIZ, make: "Test", model: "Two", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: 3000, weekly_price_cents: null, monthly_price_cents: null, mileage: 2000 },
      { id: CAR_FOREIGN, business_id: OTHER, make: "Other", model: "Car", plate: "", status: "AVAILABLE", archived: false, daily_price_cents: 1000, weekly_price_cents: null, monthly_price_cents: null, mileage: 5 },
    ],
    clients: [{ id: CLIENT, business_id: BIZ, full_name: "C", deleted: false }],
    maintenance_blocks: [],
    promo_codes: [
      { id: PROMO, business_id: BIZ, code: "TEN", discount_type: "percent", discount_value: 10, active: true, used_count: 0, max_uses: 5, min_total_cents: null, valid_from: null, valid_to: null },
    ],
    price_rules: [],
    rental_extras: [],
  };
}

beforeEach(() => {
  db.seq = 0;
  db.directWrites = [];
  rpcOpts.calls = [];
  rpcOpts.failWith = {};
  rpcOpts.beforeCall = undefined;
  seed();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// ---------------------------------------------------------------------------
describe("rental-functions.ts: database answer → outcome", () => {
  it("maps each SQLSTATE the functions raise", () => {
    expect(outcomeFor(null)).toBe("ok");
    expect(outcomeFor({ code: "42501" })).toBe("forbidden");
    expect(outcomeFor({ code: "P0002" })).toBe("not_found");
    expect(outcomeFor({ code: "55000" })).toBe("not_open");
    expect(outcomeFor({ code: "23P01" })).toBe("overlap");
    for (const code of ["22023", "22003", "22P02", "42883", "PGRST202", undefined]) expect(outcomeFor({ code })).toBe("failed");
  });

  it("toast keys are the existing ones (same messages as before)", () => {
    expect(toastFor("forbidden")).toBe("forbidden");
    expect(toastFor("not_found")).toBe("not_found");
    for (const o of ["not_open", "overlap", "failed"] as const) expect(toastFor(o)).toBe("failed");
  });

  it("wrappers send exactly the function's arguments and check the answer", async () => {
    const calls: any[] = [];
    const client = (data: unknown, error: any = null) => ({
      rpc: async (fn: string, args: Record<string, unknown>) => (calls.push({ fn, args }), { data, error }),
    });
    expect(await recordHandover(client(R), BIZ, R)).toBe("ok");
    expect(await recordHandover(client("something-else"), BIZ, R)).toBe("failed");
    expect(await recordHandover(client(null, { code: "42501" }), BIZ, R)).toBe("forbidden");
    expect(await recordReturn(client(R), BIZ, R, 1234)).toBe("ok");
    expect(await recordReturn(client(R), BIZ, R, null)).toBe("ok");
    expect(await recordReturn(client(R), BIZ, R, -1)).toBe("failed");
    expect(await recordReturn(client(R), BIZ, R, 1.5)).toBe("failed");
    expect(await claimPromoUse(client(true), BIZ, PROMO)).toBe("counted");
    expect(await claimPromoUse(client(false), BIZ, PROMO)).toBe("used_up");
    expect(await claimPromoUse(client(null), BIZ, PROMO)).toBe("error");
    expect(await claimPromoUse(client(null, { code: "PGRST202" }), BIZ, PROMO)).toBe("error");
    expect(calls).toEqual([
      { fn: "record_handover", args: { p_business: BIZ, p_rental: R } },
      { fn: "record_handover", args: { p_business: BIZ, p_rental: R } },
      { fn: "record_handover", args: { p_business: BIZ, p_rental: R } },
      { fn: "record_return", args: { p_business: BIZ, p_rental: R, p_return_mileage: 1234 } },
      { fn: "record_return", args: { p_business: BIZ, p_rental: R, p_return_mileage: null } },
      // -1 and 1.5 are refused before the database is asked
      { fn: "use_promo_code", args: { p_business: BIZ, p_promo: PROMO } },
      { fn: "use_promo_code", args: { p_business: BIZ, p_promo: PROMO } },
      { fn: "use_promo_code", args: { p_business: BIZ, p_promo: PROMO } },
      { fn: "use_promo_code", args: { p_business: BIZ, p_promo: PROMO } },
    ]);
  });
});

// ---------------------------------------------------------------------------
describe("completeHandover → record_handover", () => {
  it("agent hands over: one rpc with the server's business id, no direct table write", async () => {
    await expect(handover.completeHandover(fd({ rental_id: R }))).rejects.toThrow(`REDIRECT:/rentals/${R}?toast=handover`);
    expect(rpcOpts.calls).toEqual([{ fn: "record_handover", args: { p_business: BIZ, p_rental: R } }]);
    expect(rental(R).status).toBe("ACTIVE");
    expect(rental(R).handed_over_at).toBeTruthy();
    expect(db.directWrites).toEqual([]);
  });

  it("another business's rental: refused by the app before the database is asked", async () => {
    await expect(handover.completeHandover(fd({ rental_id: R_FOREIGN }))).rejects.toThrow("toast=not_found");
    expect(rpcOpts.calls).toEqual([]);
    expect(rental(R_FOREIGN).handed_over_at).toBeUndefined();
  });

  it.each([
    ["42501", "forbidden"],
    ["P0002", "not_found"],
    ["55000", "failed"],
    ["PGRST202", "failed"], // migration not applied: fails closed, no fallback write
  ])("database error %s → ?toast=%s, nothing written", async (code, toast) => {
    rpcOpts.failWith = { record_handover: code };
    await expect(handover.completeHandover(fd({ rental_id: R }))).rejects.toThrow(`REDIRECT:/rentals/${R}?toast=${toast}`);
    expect(rental(R).status).toBe("RESERVED");
    expect(db.directWrites).toEqual([]);
  });

  it("a completed rental cannot be handed over (database says not open)", async () => {
    rental(R).status = "COMPLETED";
    await expect(handover.completeHandover(fd({ rental_id: R }))).rejects.toThrow("toast=failed");
    expect(rental(R).handed_over_at).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
describe("markReturned → record_return", () => {
  it("agent returns with km: one rpc, km to the rental's own car, no direct write", async () => {
    await expect(
      rentals.markReturned(fd({ rental_id: R, vehicle_id: CAR_FOREIGN, return_mileage: "1500" })),
    ).rejects.toThrow(`REDIRECT:/rentals/${R}?toast=returned`);
    expect(rpcOpts.calls).toEqual([{ fn: "record_return", args: { p_business: BIZ, p_rental: R, p_return_mileage: 1500 } }]);
    expect(rental(R)).toMatchObject({ status: "COMPLETED", return_mileage: 1500 });
    expect(car(CAR).mileage).toBe(1500);
    expect(car(CAR_FOREIGN).mileage).toBe(5); // the form's vehicle_id is ignored
    expect(db.directWrites).toEqual([]);
  });

  it("without km: null is sent and the car is untouched", async () => {
    await expect(rentals.markReturned(fd({ rental_id: R }))).rejects.toThrow("toast=returned");
    expect(rpcOpts.calls![0].args).toEqual({ p_business: BIZ, p_rental: R, p_return_mileage: null });
    expect(car(CAR).mileage).toBe(1000);
  });

  it("a lower km than the car shows is kept on the rental, the car keeps its higher km", async () => {
    await expect(rentals.markReturned(fd({ rental_id: R, return_mileage: "900" }))).rejects.toThrow("toast=returned");
    expect(rental(R).return_mileage).toBe(900);
    expect(car(CAR).mileage).toBe(1000);
  });

  it("open-ended: total = days × day price + extras, worked out on the database side (same as before)", async () => {
    await expect(rentals.markReturned(fd({ rental_id: R_OPEN }))).rejects.toThrow("toast=returned");
    expect(rental(R_OPEN)).toMatchObject({ status: "COMPLETED", total_cents: 3 * 3000 + 500 });
  });

  it("out-of-range km never reaches the database", async () => {
    await expect(rentals.markReturned(fd({ rental_id: R, return_mileage: "-5" }))).rejects.toThrow("toast=failed");
    await expect(rentals.markReturned(fd({ rental_id: R, return_mileage: "10000001" }))).rejects.toThrow("toast=failed");
    expect(rpcOpts.calls).toEqual([]);
  });

  it.each([
    ["42501", "forbidden"],
    ["P0002", "not_found"],
    ["55000", "failed"],
    ["23P01", "failed"],
    ["PGRST202", "failed"],
  ])("database error %s → ?toast=%s, nothing written", async (code, toast) => {
    rpcOpts.failWith = { record_return: code };
    await expect(rentals.markReturned(fd({ rental_id: R, return_mileage: "1500" }))).rejects.toThrow(`REDIRECT:/rentals/${R}?toast=${toast}`);
    expect(rental(R).status).toBe("RESERVED");
    expect(car(CAR).mileage).toBe(1000);
    expect(db.directWrites).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
const createForm = (over: Record<string, string> = {}) =>
  fd({ client_id: CLIENT, vehicle_id: CAR, pickup_date: "2027-02-01", pickup_time: "09:00", return_date: "2027-02-04", return_time: "09:00", promo_code: "TEN", extras_json: "[]", ...over });
const publicForm = (over: Record<string, string> = {}) =>
  fd({ slug: "biz-a", vehicle_id: CAR, pickup_date: "2027-02-01", return_date: "2027-02-04", name: "Test Customer", phone: "+38300000101", extras_json: "[]", promo_code: "TEN", ...over });
const newRental = () => db.tables.rentals.find((r) => ![R, R_OPEN, R_FOREIGN].includes(r.id));

describe("createRental → use_promo_code (#20)", () => {
  it("code counted once through the function, before the rental is saved; discount applied", async () => {
    await expect(rentals.createRental({}, createForm())).rejects.toThrow(/toast=created/);
    expect(rpcOpts.calls).toEqual([{ fn: "use_promo_code", args: { p_business: BIZ, p_promo: PROMO } }]);
    expect(promo().used_count).toBe(1);
    expect(writesTo("promo_codes")).toEqual([]);
    // 3 days × 40.00 = 120.00, minus 10% = 108.00
    expect(newRental()).toMatchObject({ total_cents: 10800, discount_cents: 1200, promo_code: "TEN" });
  });

  it("used up between the check and the save: saved WITHOUT the discount, counter stays at the limit", async () => {
    // The app's check sees 4 of 5; another booking takes the 5th just before ours is counted.
    promo().used_count = 4;
    rpcOpts.beforeCall = (fn, tables) => {
      if (fn === "use_promo_code") tables.promo_codes.find((p) => p.id === PROMO)!.used_count = 5;
    };
    await expect(rentals.createRental({}, createForm())).rejects.toThrow(/toast=created/);
    expect(rpcOpts.calls!.map((c) => c.fn)).toEqual(["use_promo_code"]);
    expect(promo().used_count).toBe(5); // never 6
    expect(newRental()).toMatchObject({ total_cents: 12000, discount_cents: 0, promo_code: null });
  });

  it("the function fails (e.g. not yet applied): no rental, no client, a plain message", async () => {
    rpcOpts.failWith = { use_promo_code: "PGRST202" };
    const res = await rentals.createRental({}, createForm());
    expect(res).toEqual({ error: "Could not create the rental." });
    expect(newRental()).toBeUndefined();
    expect(promo().used_count).toBe(0);
  });

  it("QA D-1: a form error (new client without a name) does not use up the code", async () => {
    const res = await rentals.createRental({}, createForm({ client_id: "__new__", new_client_name: "" }));
    expect(res).toEqual({ error: "Enter the new client's name." });
    expect(rpcOpts.calls).toEqual([]);
    expect(promo().used_count).toBe(0);
    expect(newRental()).toBeUndefined();
  });

  it("no code: the function is not called", async () => {
    await expect(rentals.createRental({}, createForm({ promo_code: "" }))).rejects.toThrow(/toast=created/);
    expect(rpcOpts.calls).toEqual([]);
  });
});

// BKG-01b (#87 closed for this path): the public site no longer counts the code.
// It only PRICES it into the quote; approve_online_request counts it atomically
// when the owner approves (pgTAP 060 S9 / 061 Q5).
describe("public request → the code is priced, NOT counted (#87: counted on approval)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T10:00:00Z"));
    vi.stubEnv("REQUEST_IP_HASH_SECRET", "test-only-not-a-secret-".padEnd(40, "x"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("discount on the request's quote; use_promo_code never called; counter unchanged; no rental", async () => {
    const res = await site.createOnlineReservation({}, publicForm());
    expect(res.ok).toBe(true);
    expect(rpcOpts.calls!.map((c) => c.fn)).toEqual(["create_online_request"]);
    expect(promo().used_count).toBe(0);
    expect(writesTo("promo_codes")).toEqual([]);
    expect(newRental()).toBeUndefined();
    const q = db.tables.booking_requests.at(-1)!;
    expect(q).toMatchObject({ quoted_total_cents: 10800 });
    expect(q.quote).toMatchObject({ discount_cents: 1200, promo_code: "TEN" });
  });

  it("code used up (max reached) when the request is priced: no discount, counter untouched", async () => {
    promo().max_uses = 1;
    promo().used_count = 1;
    const res = await site.createOnlineReservation({}, publicForm());
    expect(res.ok).toBe(true);
    expect(promo().used_count).toBe(1);
    expect(db.tables.booking_requests.at(-1)!.quote).toMatchObject({ discount_cents: 0, promo_code: null });
  });

  it("create_online_request fails (e.g. not applied, PGRST202): nothing saved, plain message, fails closed", async () => {
    rpcOpts.failWith = { create_online_request: "PGRST202" };
    const clients = db.tables.clients.length;
    const res = await site.createOnlineReservation({}, publicForm());
    expect(res).toMatchObject({ ok: false, code: "failed", error: "Kërkesa nuk u dërgua. Provoni përsëri ose na kontaktoni." });
    expect(newRental()).toBeUndefined();
    expect(db.tables.booking_requests ?? []).toHaveLength(0);
    expect(db.tables.clients.length).toBe(clients);
  });
});

// ---------------------------------------------------------------------------
const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("no direct writes left (#39) and the migration's shape", () => {
  it("the three actions no longer write vehicles mileage or the promo counter directly", () => {
    const files = ["src/app/(app)/rentals/actions.ts", "src/app/(app)/rentals/[id]/handover/actions.ts", "src/app/s/[slug]/actions.ts"];
    for (const f of files) {
      const s = src(f);
      expect(s, f).not.toMatch(/used_count\s*:/);
      expect(s, f).not.toMatch(/from\("vehicles"\)\s*\.update/);
      expect(s, f).not.toMatch(/handed_over_at\s*:/);
      expect(s, f).not.toMatch(/returned_at\s*:/);
    }
  });

  it("migration: definer, empty search_path, has_perm('rentals'), privileges as designed", () => {
    const sql = src("supabase/migrations/202612091200_veh00b_rental_functions.sql");
    for (const fn of ["record_handover", "record_return", "use_promo_code"]) {
      const body = sql.slice(sql.indexOf(`create or replace function public.${fn}(`));
      const head = body.slice(0, body.indexOf("$fn$"));
      expect(head, fn).toMatch(/security definer/);
      expect(head, fn).toMatch(/set search_path = ''/);
      expect(body.slice(0, body.indexOf("$fn$;", body.indexOf("$fn$") + 4)), fn).toMatch(/public\.has_perm\(p_business, 'rentals'\)/);
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from anon;`));
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public;`));
    }
    expect(sql).toMatch(/revoke all on function public\.record_handover\(uuid, uuid\) from service_role;/);
    expect(sql).toMatch(/revoke all on function public\.record_return\(uuid, uuid, integer\) from service_role;/);
    expect(sql).toMatch(/grant execute on function public\.use_promo_code\(uuid, uuid\) to authenticated, service_role;/);
    expect(sql).toMatch(/p\.max_uses is null or p\.used_count < p\.max_uses/);
    // No policy or existing object touched.
    expect(sql).not.toMatch(/\b(create|drop|alter)\s+policy\b/i);
    expect(sql).not.toMatch(/\bdrop\s+(function|table|index)\b/i);
    expect(sql).not.toMatch(/\balter\s+table\b/i);
  });

  it("every SQLSTATE the migration raises is mapped by rental-functions.ts", () => {
    const sql = src("supabase/migrations/202612091200_veh00b_rental_functions.sql");
    const codes = new Set([...sql.matchAll(/errcode = '([0-9A-Z]{5})'/g)].map((m) => m[1]));
    expect([...codes].sort()).toEqual(["22003", "22023", "42501", "55000", "P0002"]);
    expect(outcomeFor({ code: "42501" })).toBe("forbidden");
    expect(outcomeFor({ code: "P0002" })).toBe("not_found");
    expect(outcomeFor({ code: "55000" })).toBe("not_open");
  });
});
