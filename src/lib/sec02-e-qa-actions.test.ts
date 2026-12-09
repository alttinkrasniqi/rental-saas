// QA (Teuta) — SEC-02 phase E adversarial tests, independent of the implementer's
// sections-actions.test.ts. Harness copied from that file, with REAL lt/gt range
// filters (the original treats them as no-ops) so overlap rules are actually exercised.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRentalRpc, type FakeRpcOptions } from "./test-support/fake-rental-rpc";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const R = "66666666-6666-4666-8666-666666666666";
const R_FOREIGN = "77777777-7777-4777-8777-777777777777";
const CAR = "33333333-3333-4333-8333-333333333333";
const CAR2 = "33333333-3333-4333-8333-333333333334";
const CAR_FOREIGN = "44444444-4444-4444-8444-444444444444";
const CLIENT = "55555555-5555-4555-8555-555555555555";
const CLIENT_FOREIGN = "55555555-5555-4555-8555-555555555556";
const PROMO = "88888888-8888-4888-8888-888888888881";
const PROMO_FOREIGN = "88888888-8888-4888-8888-888888888882";
const RULE = "88888888-8888-4888-8888-888888888883";
const RULE_FOREIGN = "88888888-8888-4888-8888-888888888884";
const EXTRA = "88888888-8888-4888-8888-888888888885";
const EXTRA_FOREIGN = "88888888-8888-4888-8888-888888888886";
const LEAD = "88888888-8888-4888-8888-888888888887";
const LEAD_FOREIGN = "88888888-8888-4888-8888-888888888888";
const REVIEW = "99999999-9999-4999-8999-999999999991";
const REVIEW_FOREIGN = "99999999-9999-4999-8999-999999999992";
const BLOCK = "99999999-9999-4999-8999-999999999993";
const BLOCK_FOREIGN = "99999999-9999-4999-8999-999999999994";
const REQ = "99999999-9999-4999-8999-999999999995";

type Row = Record<string, any>;
const db = {
  tables: {} as Record<string, Row[]>,
  failInsert: new Set<string>(),
  failSelect: new Set<string>(),
  // Simulates another request changing paid_cents between read and write (CAS miss).
  casInterference: 0,
  audit: [] as any[],
  seq: 0,
  // DAT-01 2a: every delete issued, as "table" — financial tables must never appear.
  deletes: [] as string[],
};

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let op: "select" | "update" | "delete" | "insert" = "select";
  let patch: any = null;
  let lim: number | null = null;
  const rows = () => (db.tables[table] ??= []);
  const run = () => {
    if (op === "select" && db.failSelect.has(table)) return { data: null, error: { code: "XX000", message: "boom" } };
    if (op === "insert") {
      if (db.failInsert.has(table)) return { data: null, error: { code: "23514", message: "raw db text" } };
      const list = (Array.isArray(patch) ? patch : [patch]).map((p: Row) => ({ id: `00000000-0000-4000-8000-${String(++db.seq).padStart(12, "0")}`, ...p }));
      rows().push(...list);
      return { data: list.map((r: Row) => ({ ...r })), error: null };
    }
    if (op === "update" && table === "rentals" && "paid_cents" in patch && db.casInterference > 0) {
      db.casInterference--;
      for (const r of rows()) if (filters.every((f) => f(r))) r.paid_cents += 1; // someone else wrote first
    }
    let hit = rows().filter((r) => filters.every((f) => f(r)));
    if (op === "update") for (const r of hit) Object.assign(r, patch);
    if (op === "delete") {
      db.deletes.push(table);
      db.tables[table] = rows().filter((r) => !hit.includes(r));
    }
    if (lim !== null) hit = hit.slice(0, lim);
    return { data: hit.map((r) => ({ ...r })), error: null };
  };
  const q: any = {
    select: () => q,
    update: (p: any) => ((op = "update"), (patch = p), q),
    delete: () => ((op = "delete"), q),
    insert: (p: any) => ((op = "insert"), (patch = p), q),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
    not: (c: string, _o: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), q),
    or: () => q,
    lte: () => q,
    gte: () => q,
    lt: (c: string, v: any) => (filters.push((r) => r[c] != null && String(r[c]) < String(v)), q),
    gt: (c: string, v: any) => (filters.push((r) => r[c] != null && String(r[c]) > String(v)), q),
    limit: (n: number) => ((lim = n), q),
    order: (c: string, o?: { ascending?: boolean }) => ((sortBy = { c, asc: o?.ascending !== false }), q),
    maybeSingle: async () => {
      const r = sorted(run());
      return { data: Array.isArray(r.data) ? r.data[0] ?? null : null, error: r.error };
    },
    single: async () => {
      const r = sorted(run());
      return { data: Array.isArray(r.data) ? r.data[0] ?? null : null, error: r.error };
    },
    then: (a: any, b: any) => Promise.resolve(sorted(run())).then(a, b),
  };
  let sortBy: { c: string; asc: boolean } | null = null;
  const sorted = (r: { data: any; error: any }) => {
    if (sortBy && Array.isArray(r.data)) {
      const { c, asc } = sortBy;
      r.data.sort((x: Row, y: Row) => ((x[c] ?? 0) - (y[c] ?? 0)) * (asc ? 1 : -1));
    }
    return r;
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
vi.mock("@/lib/notify", () => ({ notifyBookingConfirmed: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => (k: string) => k }));

// The guard: real decision table, stubbed data loading.
const who = { role: "owner" as string, overrides: null as unknown, roleDefaults: null as unknown, calls: [] as any[] };
vi.mock("@/lib/authorize", async () => {
  const actual = await vi.importActual<typeof import("./authorize")>("./authorize");
  const authz = await vi.importActual<typeof import("./authz")>("./authz");
  return {
    ...actual,
    authorize: async (need: any, opts?: { action?: string }) => {
      const caps = Array.isArray(need) ? need : [need];
      who.calls.push({ caps: need, action: opts?.action });
      const tenant = { kind: "one" as const, businessId: BIZ, role: who.role, overrides: who.overrides, viaOwnerFallback: false };
      const d = authz.decideAny(tenant, caps, who.roleDefaults);
      if (!d.ok) {
        db.audit.push({ action: "permission_denied", metadata: { action: opts?.action, capability: caps.join("|"), code: d.code } });
        throw new actual.AuthzError(d.code);
      }
      return {
        userId: UID,
        businessId: BIZ,
        business: (db.tables.businesses ?? []).find((b) => b.id === BIZ),
        role: who.role,
        viaOwnerFallback: false,
        can: (c: any) => authz.decide(tenant, c, who.roleDefaults).ok,
        assertOwns: async (table: string, id: unknown) => {
          const row = (db.tables[table] ?? []).find((r) => r.id === id && r.business_id === BIZ);
          if (!row) throw new actual.AuthzError("NOT_FOUND");
        },
      };
    },
  };
});

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], delete: () => {}, set: () => {} }) }));

import * as rentals from "@/app/(app)/rentals/actions";
import * as edit from "@/app/(app)/rentals/[id]/edit/actions";
import * as handover from "@/app/(app)/rentals/[id]/handover/actions";
import * as cars from "@/app/(app)/cars/actions";
import * as blocks from "@/app/(app)/calendar/block-actions";
import * as clients from "@/app/(app)/clients/actions";
import * as promo from "@/app/(app)/marketing/promo-actions";
import * as feature from "@/app/(app)/marketing/marketing-actions";
import * as loyalty from "@/app/(app)/loyalty/actions";
import * as pricing from "@/app/(app)/pricing/actions";
import * as extras from "@/app/(app)/settings/extras-actions";
import * as reviewLink from "@/app/(app)/settings/review-actions";
import * as reviews from "@/app/(app)/reviews/actions";
import * as waitlist from "@/app/(app)/waitlist/actions";
import * as requests from "@/app/(app)/requests/actions";
import * as search from "@/app/(app)/search-actions";
import * as settings from "@/app/(app)/settings/actions";
import * as exportRoute from "@/app/(app)/export/route";
import { AUTHZ_ERROR_KEYS } from "./action-errors";

const FORBIDDEN = AUTHZ_ERROR_KEYS.FORBIDDEN;
const NOT_FOUND = AUTHZ_ERROR_KEYS.NOT_FOUND;

function fd(entries: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}
const rental = () => db.tables.rentals.find((r) => r.id === R)!;
const audits = (action: string) => db.audit.filter((a) => a.action === action);
const snapshot = () => JSON.stringify(db.tables);

function seed() {
  db.tables = {
    businesses: [{ id: BIZ, owner_id: UID, name: "A", currency: "EUR" }],
    rentals: [
      {
        id: R, business_id: BIZ, vehicle_id: CAR, client_id: CLIENT, status: "RESERVED", source: "manual",
        daily_rate_cents: 4000, total_cents: 12000, deposit_cents: 20000, paid_cents: 0, extras: [],
        pickup_at: "2026-12-10T09:00:00.000Z", return_at: "2026-12-13T09:00:00.000Z", open_ended: false, notes: null,
      },
      { id: R_FOREIGN, business_id: OTHER, vehicle_id: CAR_FOREIGN, client_id: null, status: "RESERVED", source: "online", deposit_cents: 5000, total_cents: 1 },
      { id: REQ, business_id: BIZ, vehicle_id: CAR2, client_id: CLIENT, status: "RESERVED", source: "online", approved: false, paid_cents: 0, deposit_cents: 0, total_cents: 0 },
    ],
    payments: [],
    deposit_transactions: [],
    vehicles: [
      { id: CAR, business_id: BIZ, status: "RESERVED", make: "VW", model: "Golf", plate: "01-A", archived: false },
      { id: CAR2, business_id: BIZ, status: "AVAILABLE", make: "Audi", model: "A3", plate: "02-B", archived: false },
      { id: CAR_FOREIGN, business_id: OTHER, status: "RESERVED", make: "X", model: "Y", plate: "99-Z", archived: false },
    ],
    clients: [
      { id: CLIENT, business_id: BIZ, full_name: "C", deleted: false },
      { id: CLIENT_FOREIGN, business_id: OTHER, full_name: "F", deleted: false },
    ],
    maintenance_blocks: [
      { id: BLOCK, business_id: BIZ, vehicle_id: CAR2, start_date: "2026-12-20", end_date: "2026-12-21" },
      { id: BLOCK_FOREIGN, business_id: OTHER, vehicle_id: CAR_FOREIGN, start_date: "2026-12-20", end_date: "2026-12-21" },
    ],
    promo_codes: [
      { id: PROMO, business_id: BIZ, code: "TEN", discount_type: "percent", discount_value: 10, active: true },
      { id: PROMO_FOREIGN, business_id: OTHER, code: "TEN", discount_type: "percent", discount_value: 90, active: true },
    ],
    price_rules: [
      { id: RULE, business_id: BIZ },
      { id: RULE_FOREIGN, business_id: OTHER },
    ],
    rental_extras: [
      { id: EXTRA, business_id: BIZ, name: "GPS", kind: "per_day", unit_cents: 300 },
      { id: EXTRA_FOREIGN, business_id: OTHER, name: "GPS", kind: "per_day", unit_cents: 300 },
    ],
    leads: [
      { id: LEAD, business_id: BIZ, name: "L", status: "new" },
      { id: LEAD_FOREIGN, business_id: OTHER, name: "L2", status: "new" },
    ],
    reviews: [
      { id: REVIEW, business_id: BIZ },
      { id: REVIEW_FOREIGN, business_id: OTHER },
    ],
    trusted_devices: [{ id: "d1", user_id: UID, label: "x", created_at: "2026-12-01", expires_at: null, token_hash: "h" }],
  };
}

beforeEach(() => {
  who.role = "owner";
  who.overrides = null;
  who.roleDefaults = null;
  who.calls = [];
  db.failInsert = new Set();
  db.failSelect = new Set();
  db.casInterference = 0;
  db.audit = [];
  db.seq = 0;
  db.deletes = [];
  seed();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// ---------------------------------------------------------------------------
const editForm = (over: Record<string, string> = {}) =>
  fd({
    id: R, client_id: CLIENT, vehicle_id: CAR,
    pickup_date: "2026-12-10", pickup_time: "09:00", return_date: "2026-12-13", return_time: "09:00",
    daily_rate: "40", total: "120", deposit: "200", payment_method: "CASH", notes: "", ...over,
  });
const SAVED = `REDIRECT:/rentals/${R}?toast=saved`;
const local = (d: string, t: string) => new Date(`${d}T${t}`).toISOString();
const addRental = (row: Row) =>
  db.tables.rentals.push({ business_id: BIZ, client_id: CLIENT, source: "manual", deposit_cents: 0, total_cents: 0, paid_cents: 0, extras: [], open_ended: false, ...row });

describe("QA E-1 deposit field: omitted vs empty vs 0", () => {
  it("deposit 200 → agent omits field: unchanged; '' and '0' and '0.00': refused (payments.refund)", async () => {
    who.role = "staff";
    const f = editForm(); f.delete("deposit");
    await expect(edit.updateRentalAction({}, f)).rejects.toThrow(SAVED);
    expect(rental().deposit_cents).toBe(20000);
    for (const v of ["", "0", "0.00", " 0 "]) {
      const r = await edit.updateRentalAction({}, editForm({ deposit: v }));
      expect(r.error, `deposit=${JSON.stringify(v)}`).toMatch(/lower the deposit/);
      expect(rental().deposit_cents).toBe(20000);
    }
  });
  it("deposit 0 before → agent submits '' / '0' / omitted: saved, no money audit", async () => {
    who.role = "staff";
    rental().deposit_cents = 0;
    for (const v of ["", "0", null]) {
      const f = editForm({ deposit: v ?? "" }); if (v === null) f.delete("deposit");
      await expect(edit.updateRentalAction({}, f)).rejects.toThrow(SAVED);
      expect(rental().deposit_cents).toBe(0);
    }
    expect(audits("rental_money_edited")).toHaveLength(0);
  });
  it("agent zeroes deposit (refused) then cancels → cancel still needs rentals.void", async () => {
    who.role = "staff";
    await edit.updateRentalAction({}, editForm({ deposit: "" }));
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=cancel_paid");
    expect(rental().status).toBe("RESERVED");
  });
});

describe("QA E-2 price changes by an agent", () => {
  it.each([
    [{ daily_rate: "30" }],
    [{ total: "90" }],
    [{ daily_rate: "30", total: "90" }],
    [{ daily_rate: "30", total: "" }],
    [{ daily_rate: "40.01" }],
    [{ total: "119.99" }],
  ])("agent %o → typed price ignored (SEC-02 E2 plan D-8): saved with the price unchanged, tamper signal logged", async (over) => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ ...over, notes: "n" }))).rejects.toThrow(SAVED);
    expect(rental().daily_rate_cents).toBe(4000);
    expect(rental().total_cents).toBe(12000);
    expect(rental().notes).toBe("n");
    expect(audits("price_override_blocked")).toHaveLength(1);
    expect(audits("rental_money_edited")).toHaveLength(0);
  });
  it("same amounts typed differently ('40.00', '120.0') → no price switch", async () => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ daily_rate: "40.00", total: "120.0" }))).rejects.toThrow(SAVED);
    expect(who.calls.map((c) => c.caps)).toEqual(["rentals"]);
  });
  it("QA-E-1 (fixed in E2) agent ticks open-ended on a fixed rental → refused with the price message, total stays 120.00", async () => {
    who.role = "staff";
    const r = await edit.updateRentalAction({}, editForm({ open_ended: "on" })).catch((e) => ({ thrown: String(e.message) }));
    expect((r as any).error, `result=${JSON.stringify(r)}`).toMatch(/change the price/);
    expect(rental().total_cents).toBe(12000);
    expect(rental().open_ended).toBe(false);
  });
  it("QA-E-2 (fixed in E2) agent clears the total of an owner-negotiated price → total must not change without pricing.override", async () => {
    rental().total_cents = 20000; // owner typed 200.00 for 3 days at 40.00 (e.g. delivery included)
    who.role = "staff";
    const r = await edit.updateRentalAction({}, editForm({ total: "" })).catch((e) => ({ thrown: String(e.message) }));
    expect(rental().total_cents, `result=${JSON.stringify(r)}`).toBe(20000);
  });
});

describe("QA E-3 deposit floor (moved = returned + kept)", () => {
  beforeEach(() => {
    db.tables.deposit_transactions.push(
      { id: "m1", business_id: BIZ, rental_id: R, kind: "return", amount_cents: 10000 },
      { id: "m2", business_id: BIZ, rental_id: R, kind: "keep", amount_cents: 5000 },
      { id: "m3", business_id: OTHER, rental_id: R, kind: "return", amount_cents: 99999 }, // other tenant row ignored
    );
  });
  it("owner lowers to exactly the moved amount (150.00) → allowed", async () => {
    await expect(edit.updateRentalAction({}, editForm({ deposit: "150" }))).rejects.toThrow(SAVED);
    expect(rental().deposit_cents).toBe(15000);
  });
  it("owner lowers to 149.99 → refused for everyone, nothing written", async () => {
    const before = snapshot();
    const r = await edit.updateRentalAction({}, editForm({ deposit: "149.99" }));
    expect(r.error).toMatch(/already returned or kept/);
    expect(snapshot()).toBe(before);
  });
});

describe("QA E-4 availability on edit (one rule: pickup < newReturn AND return > newPickup)", () => {
  const R2 = "66666666-6666-4666-8666-666666666667";
  beforeEach(() => {
    addRental({ id: R2, vehicle_id: CAR, status: "RESERVED", pickup_at: local("2026-12-20", "09:00"), return_at: local("2026-12-23", "09:00") });
  });
  it("move dates into another open booking → refused, nothing written", async () => {
    const before = snapshot();
    const r = await edit.updateRentalAction({}, editForm({ pickup_date: "2026-12-18", return_date: "2026-12-21", total: "" }));
    expect(r.error).toMatch(/already booked/);
    expect(snapshot()).toBe(before);
  });
  it("back-to-back (my return = their pickup) → allowed", async () => {
    await expect(edit.updateRentalAction({}, editForm({ pickup_date: "2026-12-18", return_date: "2026-12-20", total: "" }))).rejects.toThrow(SAVED);
  });
  it.each(["CANCELLED", "COMPLETED"])("overlap with a %s booking does not block", async (status) => {
    db.tables.rentals.find((r) => r.id === R2)!.status = status;
    await expect(edit.updateRentalAction({}, editForm({ pickup_date: "2026-12-18", return_date: "2026-12-21", total: "" }))).rejects.toThrow(SAVED);
  });
  it("switch the car to one that is booked on those dates → refused", async () => {
    addRental({ id: "r-car2", vehicle_id: CAR2, status: "ACTIVE", pickup_at: local("2026-12-09", "09:00"), return_at: local("2026-12-12", "09:00") });
    const r = await edit.updateRentalAction({}, editForm({ vehicle_id: CAR2 }));
    expect(r.error).toMatch(/already booked/);
    expect(rental().vehicle_id).toBe(CAR);
  });
  it("an overlapping booking of ANOTHER business on the same car id does not leak / block", async () => {
    db.tables.rentals.find((r) => r.id === R2)!.business_id = OTHER;
    await expect(edit.updateRentalAction({}, editForm({ pickup_date: "2026-12-18", return_date: "2026-12-21", total: "" }))).rejects.toThrow(SAVED);
  });
  it("QA-E-3 (fixed in E2) move dates onto a maintenance block (create refuses this) → refused", async () => {
    // seed: BLOCK on CAR2 2026-12-20..21
    const r = await edit.updateRentalAction({}, editForm({ vehicle_id: CAR2, pickup_date: "2026-12-19", return_date: "2026-12-22", total: "" })).catch((e) => ({ thrown: String(e.message) }));
    expect((r as any).error, `result=${JSON.stringify(r)}`).toMatch(/blocked for maintenance/);
    expect(rental().vehicle_id).toBe(CAR);
  });
});

describe("QA E-5 tampering and other business", () => {
  it("extra form fields paid_cents / status / business_id are never written", async () => {
    rental().paid_cents = 5000;
    await expect(edit.updateRentalAction({}, editForm({ paid_cents: "999999", paid: "9999", status: "COMPLETED", business_id: OTHER, source: "online" }))).rejects.toThrow(SAVED);
    expect(rental().paid_cents).toBe(5000);
    expect(rental().status).toBe("RESERVED");
    expect(rental().business_id).toBe(BIZ);
    expect(rental().source).toBe("manual");
  });
  it("own rental but foreign car + own client → NOT_FOUND, nothing written (manager)", async () => {
    who.role = "manager";
    const before = snapshot();
    const r = await edit.updateRentalAction({}, editForm({ vehicle_id: CAR_FOREIGN }));
    expect(r.error).toBe(NOT_FOUND);
    expect(snapshot()).toBe(before);
  });
  it("foreign rental id with own car/client → NOT_FOUND; foreign rental untouched", async () => {
    const before = JSON.stringify(db.tables.rentals.find((r) => r.id === R_FOREIGN));
    const r = await edit.updateRentalAction({}, editForm({ id: R_FOREIGN, deposit: "0", total: "1" }));
    expect(r.error).toBe(NOT_FOUND);
    expect(JSON.stringify(db.tables.rentals.find((r) => r.id === R_FOREIGN))).toBe(before);
  });
  it("empty client / car id → validation error, nothing written", async () => {
    const before = snapshot();
    expect((await edit.updateRentalAction({}, editForm({ client_id: "" }))).error).toBe("Please choose a client.");
    expect((await edit.updateRentalAction({}, editForm({ vehicle_id: "" }))).error).toBe("Please choose a car.");
    expect(snapshot()).toBe(before);
  });
});

describe("QA E-6 open-ended rental edit", () => {
  beforeEach(() => {
    Object.assign(rental(), { open_ended: true, total_cents: 0, return_at: rental().pickup_at });
  });
  it("agent edits notes of an open-ended rental → total stays 0, no price switch", async () => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ open_ended: "on", total: "", notes: "x" }))).rejects.toThrow(SAVED);
    expect(rental().total_cents).toBe(0);
    expect(who.calls.map((c) => c.caps)).toEqual(["rentals"]);
  });
  it("typed total on an open-ended rental is ignored (stays 0)", async () => {
    await expect(edit.updateRentalAction({}, editForm({ open_ended: "on", total: "999" }))).rejects.toThrow(SAVED);
    expect(rental().total_cents).toBe(0);
  });
  it("agent closes an open-ended rental with a typed total → typed total ignored (E2): days × the rental's day price", async () => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ total: "500" }))).rejects.toThrow(SAVED);
    expect(rental().open_ended).toBe(false);
    expect(rental().total_cents).toBe(3 * 4000);
    expect(audits("price_override_blocked")).toHaveLength(1);
  });
});

describe("QA E-7 agent keeps day-to-day abilities", () => {
  it("agent: edit without money change, raise deposit, extend, return", async () => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ notes: "n" }))).rejects.toThrow(SAVED);
    await expect(edit.updateRentalAction({}, editForm({ deposit: "300" }))).rejects.toThrow(SAVED);
    expect(rental().deposit_cents).toBe(30000);
    const ext = await rentals.extendRental({}, fd({ rental_id: R, return_date: "2026-12-15", return_time: "09:00" })).catch((e) => ({ thrown: String(e.message) }));
    expect(String((ext as any).thrown ?? (ext as any).error ?? "")).not.toMatch(/not allowed|FORBIDDEN/i);
    await expect(rentals.markReturned(fd({ rental_id: R }))).rejects.toThrow("toast=returned");
    expect(rental().status).toBe("COMPLETED");
  });
});

describe("QA E-8 requests decide", () => {
  const req = () => db.tables.rentals.find((r) => r.id === REQ)!;
  it("DAT-01 2a: agent declines a pending online request → CANCELLED and kept, never deleted, logged", async () => {
    who.role = "staff";
    expect(await requests.declineRequest(REQ)).toEqual({ ok: true });
    expect(req()).toBeDefined();
    expect(req().status).toBe("CANCELLED");
    expect(req().approved).toBe(false);
    expect(db.deletes).toEqual([]);
    expect(audits("request_declined")).toHaveLength(1);
    expect(audits("request_declined")[0]).toMatchObject({ entity: "rental", entityId: REQ, metadata: { reason: null } });
  });
  it("DAT-01 2a: the optional reason is trimmed and kept in the activity log", async () => {
    who.role = "staff";
    expect(await requests.declineRequest(REQ, "  car in the garage  ")).toEqual({ ok: true });
    expect(audits("request_declined")[0].metadata).toEqual({ reason: "car in the garage" });
  });
  it("agent declines a foreign request → not found, untouched", async () => {
    who.role = "staff";
    const before = snapshot();
    const r = await requests.declineRequest(R_FOREIGN);
    expect(r.ok).toBe(false);
    expect(snapshot()).toBe(before);
    expect(audits("request_declined")).toHaveLength(0);
  });
  it("agent with requests.decide off → refused", async () => {
    who.role = "staff";
    who.overrides = { "requests.decide": false };
    expect((await requests.declineRequest(REQ)).ok).toBe(false);
    expect(req().status).toBe("RESERVED");
  });
  it("DAT-01 2a: decline of an APPROVED online booking → refused, unchanged", async () => {
    who.role = "owner";
    Object.assign(req(), { approved: true });
    const before = snapshot();
    const r = await requests.declineRequest(REQ);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/already approved/);
    expect(snapshot()).toBe(before);
    expect(db.deletes).toEqual([]);
  });
  it("DAT-01 2a: decline of a PAID (still unapproved) online request → refused, unchanged", async () => {
    who.role = "owner";
    Object.assign(req(), { paid_cents: 5000 });
    const before = snapshot();
    expect((await requests.declineRequest(REQ)).ok).toBe(false);
    expect(snapshot()).toBe(before);
  });
  it("DAT-01 2a: decline of an already-cancelled request → refused (no second log)", async () => {
    who.role = "owner";
    Object.assign(req(), { status: "CANCELLED" });
    expect((await requests.declineRequest(REQ)).ok).toBe(false);
    expect(audits("request_declined")).toHaveLength(0);
  });
  it("decline of a manual rental (crafted id) → refused, unchanged", async () => {
    who.role = "owner";
    const before = snapshot();
    expect((await requests.declineRequest(R)).ok).toBe(false);
    expect(snapshot()).toBe(before);
  });
  it("QA-E-4: approved online booking with money → refused, nothing deleted", async () => {
    who.role = "staff";
    Object.assign(req(), { approved: true, paid_cents: 5000, deposit_cents: 10000, status: "ACTIVE" });
    expect((await requests.declineRequest(REQ)).ok).toBe(false);
    expect(req()).toBeDefined();
    expect(req().status).toBe("ACTIVE");
    expect(db.deletes).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// QA (Teuta) — DAT-01 2a adversarial additions (2026-12-06).
describe("QA DAT-01 2a cancel with a reason", () => {
  const back = `/rentals/${R}`;
  it("agent: deposit held (seed 200.00), no payments → cancel_paid, nothing changed", async () => {
    who.role = "staff";
    const before = snapshot();
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow(`REDIRECT:${back}?toast=cancel_paid`);
    expect(snapshot()).toBe(before);
    expect(audits("rental_cancelled")).toHaveLength(0);
  });
  it("agent: only a deposit movement row (deposit 0, paid 0) → still cancel_paid", async () => {
    who.role = "staff";
    rental().deposit_cents = 0;
    db.tables.deposit_transactions.push({ id: "dm1", business_id: BIZ, rental_id: R, kind: "return", amount_cents: 100 });
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=cancel_paid");
    expect(rental().status).toBe("RESERVED");
  });
  it("agent: no money at all → cancelled, never deleted", async () => {
    who.role = "staff";
    rental().deposit_cents = 0;
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=saved");
    expect(rental().status).toBe("CANCELLED");
    expect(db.deletes).toEqual([]);
  });
  it.each([
    ["tabs/newlines only", "\t\n  \r\n"],
    ["missing field", null],
  ])("reason %s → cancel_reason before any read or write", async (_n, reason) => {
    const before = snapshot();
    const f = fd({ id: R });
    if (reason !== null) f.set("reason", reason);
    await expect(rentals.cancelRental(f)).rejects.toThrow(`REDIRECT:${back}?toast=cancel_reason`);
    expect(snapshot()).toBe(before);
  });
  it("reason given as a file (crafted multipart) → refused", async () => {
    const f = fd({ id: R });
    f.set("reason", new Blob(["x"]), "x.txt");
    await expect(rentals.cancelRental(f)).rejects.toThrow("toast=cancel_reason");
  });
  it("activity metadata has exactly previous_status, had_money, reason (trimmed, max 500) — no client data", async () => {
    await expect(rentals.cancelRental(fd({ id: R, reason: `  ${"a".repeat(600)}  ` }))).rejects.toThrow("toast=saved");
    const a = audits("rental_cancelled");
    expect(a).toHaveLength(1);
    expect(Object.keys(a[0].metadata).sort()).toEqual(["had_money", "previous_status", "reason"]);
    expect(a[0].metadata.reason).toHaveLength(500);
    expect(a[0]).toMatchObject({ entity: "rental", entityId: R });
  });
  it("after cancelling, the booking no longer blocks the same car and dates", async () => {
    const R2 = "66666666-6666-4666-8666-666666666667";
    addRental({ id: R2, vehicle_id: CAR, status: "RESERVED", pickup_at: local("2026-12-20", "09:00"), return_at: local("2026-12-23", "09:00") });
    const blocked = await edit.updateRentalAction({}, editForm({ pickup_date: "2026-12-18", return_date: "2026-12-21", total: "" }));
    expect(blocked.error).toMatch(/already booked/);
    rental().deposit_cents = 0; // so the agent-free path is not in the way
    // cancel R2 (owner) with a reason
    await expect(rentals.cancelRental(fd({ id: R2, reason: "client changed plans" }))).rejects.toThrow("toast=saved");
    expect(db.tables.rentals.find((r) => r.id === R2)!.status).toBe("CANCELLED");
    await expect(edit.updateRentalAction({}, editForm({ pickup_date: "2026-12-18", return_date: "2026-12-21", total: "" }))).rejects.toThrow(SAVED);
  });
});

describe("QA DAT-01 2a decline", () => {
  const REQ_FOREIGN = "99999999-9999-4999-8999-999999999996";
  const req = () => db.tables.rentals.find((r) => r.id === REQ)!;
  it("a fully PENDING request of another business → refused, untouched (tenant, not state, is what stops it)", async () => {
    db.tables.rentals.push({ id: REQ_FOREIGN, business_id: OTHER, vehicle_id: CAR_FOREIGN, client_id: null, status: "RESERVED", source: "online", approved: false, paid_cents: 0, deposit_cents: 0, total_cents: 0 });
    for (const role of ["owner", "manager", "staff"]) {
      who.role = role;
      const before = snapshot();
      expect((await requests.declineRequest(REQ_FOREIGN)).ok).toBe(false);
      expect(snapshot()).toBe(before);
    }
    expect(audits("request_declined")).toHaveLength(0);
  });
  it("unapproved but ACTIVE (crafted state) → refused", async () => {
    Object.assign(req(), { status: "ACTIVE" });
    const before = snapshot();
    expect((await requests.declineRequest(REQ)).ok).toBe(false);
    expect(snapshot()).toBe(before);
  });
  it("unapproved COMPLETED → refused", async () => {
    Object.assign(req(), { status: "COMPLETED" });
    expect((await requests.declineRequest(REQ)).ok).toBe(false);
    expect(req().status).toBe("COMPLETED");
  });
  it("crafted non-string reason → treated as no reason; long reason cut at 500", async () => {
    expect(await requests.declineRequest(REQ, { evil: 1 } as any)).toEqual({ ok: true });
    expect(audits("request_declined")[0].metadata).toEqual({ reason: null });
    Object.assign(req(), { status: "RESERVED" });
    expect(await requests.declineRequest(REQ, "b".repeat(900))).toEqual({ ok: true });
    expect(audits("request_declined")[1].metadata.reason).toHaveLength(500);
  });
  it("decline writes status/updated_at + the 2b cancel columns only (no other column touched, no delete)", async () => {
    const before = { ...req() };
    expect((await requests.declineRequest(REQ)).ok).toBe(true);
    const after = req();
    const changed = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify((before as any)[k])).sort();
    expect(changed).toEqual(["cancel_reason", "cancelled_at", "cancelled_by", "status", "updated_at"]);
    expect(db.deletes).toEqual([]);
  });
  it("a declined request no longer blocks its car", async () => {
    Object.assign(req(), { pickup_at: local("2026-12-10", "09:00"), return_at: local("2026-12-13", "09:00") });
    db.tables.vehicles.find((v) => v.id === CAR2)!.daily_price_cents = 4000;
    db.tables.maintenance_blocks = []; // harness date filters for blocks are loose; not under test here
    rental().deposit_cents = 0;
    const blocked = await edit.updateRentalAction({}, editForm({ vehicle_id: CAR2, pickup_date: "2026-12-10", return_date: "2026-12-12", total: "" }));
    expect(blocked.error).toMatch(/already booked/);
    expect((await requests.declineRequest(REQ)).ok).toBe(true);
    await expect(edit.updateRentalAction({}, editForm({ vehicle_id: CAR2, pickup_date: "2026-12-10", return_date: "2026-12-12", total: "" }))).rejects.toThrow(SAVED);
  });
});

describe("QA DAT-01 2a — #82 fixed", () => {
  it("#82: a request with a deposit recorded cannot be declined (unchanged, nothing deleted)", async () => {
    who.role = "staff";
    const row = db.tables.rentals.find((r) => r.id === REQ)!;
    row.deposit_cents = 10000;
    expect((await requests.declineRequest(REQ)).ok).toBe(false);
    expect(row.status).not.toBe("CANCELLED");
    expect(db.deletes).toEqual([]);
  });
});
