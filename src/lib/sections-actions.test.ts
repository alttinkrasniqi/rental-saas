// SEC-02 phase E — the remaining sections: cars, calendar blocks, clients,
// marketing (promo codes, price rules, extras, loyalty, feature toggles, review
// link, reviews), waitlist, rentals (edit, return, extend, handover), requests,
// search, own-account settings and the export route. Same harness as
// money-actions.test.ts: the REAL decision table (authz.ts) for owner / manager /
// agent ("staff") of business A, in-memory tables for Supabase.
//
// Per section: the agent is refused where PDR-0008 says so (and nothing is
// written), ids of another business are refused (NOT_FOUND), and the allowed
// path still works. QA-D-3: the rental edit can no longer lower the deposit or
// change the price without the matching switch.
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
    if (op === "delete") db.tables[table] = rows().filter((r) => !hit.includes(r));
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
    lt: () => q,
    gt: () => q,
    limit: (n: number) => ((lim = n), q),
    range: (f: number, t: number) => ((rng = [f, t]), q), // SEC-03 paged export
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
  let rng: [number, number] | null = null;
  const sorted = (r: { data: any; error: any }) => {
    if (sortBy && Array.isArray(r.data)) {
      const { c, asc } = sortBy;
      r.data.sort((x: Row, y: Row) => ((x[c] ?? 0) - (y[c] ?? 0)) * (asc ? 1 : -1));
    }
    if (rng && Array.isArray(r.data)) r.data = r.data.slice(rng[0], rng[1] + 1);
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
import * as security from "@/app/(app)/profile/security-actions";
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
      { id: REQ, business_id: BIZ, vehicle_id: CAR2, client_id: CLIENT, status: "RESERVED", source: "online", approved: false, deposit_cents: 0, total_cents: 0 },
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
  seed();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// ---------------------------------------------------------------------------
// QA-D-3 — rental edit
const editForm = (over: Record<string, string> = {}) =>
  fd({
    id: R, client_id: CLIENT, vehicle_id: CAR,
    pickup_date: "2026-12-10", pickup_time: "09:00", return_date: "2026-12-13", return_time: "09:00",
    daily_rate: "40", total: "120", deposit: "200", payment_method: "CASH", notes: "", ...over,
  });

describe("updateRentalAction — rentals + money switches (QA-D-3)", () => {
  it.each(["owner", "manager", "staff"])("%s edits notes / adds a day (form shows the calculated total) → saved, extra day at the rental's day price", async (role) => {
    who.role = role;
    await expect(edit.updateRentalAction({}, editForm({ notes: "late flight", return_date: "2026-12-14", total: "160" }))).rejects.toThrow(`REDIRECT:/rentals/${R}?toast=saved`);
    expect(rental().notes).toBe("late flight");
    expect(rental().total_cents).toBe(16000);
    expect(rental().deposit_cents).toBe(20000);
    expect(who.calls.map((c) => c.caps)).toEqual(["rentals"]);
  });

  it("agent sets the deposit to 0 → refused, deposit unchanged, refusal logged", async () => {
    who.role = "staff";
    const before = snapshot();
    const r = await edit.updateRentalAction({}, editForm({ deposit: "0" }));
    expect(r.error).toMatch(/not allowed to lower the deposit/);
    expect(snapshot()).toBe(before);
    expect(audits("permission_denied")).toEqual([expect.objectContaining({ metadata: expect.objectContaining({ capability: "payments.refund" }) })]);
  });

  it("agent empties the deposit field → same refusal (empty = 0)", async () => {
    who.role = "staff";
    const r = await edit.updateRentalAction({}, editForm({ deposit: "" }));
    expect(r.error).toMatch(/lower the deposit/);
    expect(rental().deposit_cents).toBe(20000);
  });

  it("QA-D-3 chain: after the refused edit the agent still can't cancel the booking (deposit → rentals.void)", async () => {
    who.role = "staff";
    await edit.updateRentalAction({}, editForm({ deposit: "0" }));
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow(`REDIRECT:/rentals/${R}?toast=cancel_paid`);
    expect(rental().status).toBe("RESERVED");
  });

  it("agent raises the deposit → allowed (payments.record is on for agents)", async () => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ deposit: "250" }))).rejects.toThrow("toast=saved");
    expect(rental().deposit_cents).toBe(25000);
    expect(audits("rental_money_edited")).toHaveLength(1);
  });

  it("agent with payments.record off can't raise it", async () => {
    who.role = "staff";
    who.overrides = { "payments.record": false };
    const r = await edit.updateRentalAction({}, editForm({ deposit: "250" }));
    expect(r.error).toMatch(/not allowed to take a deposit/);
    expect(rental().deposit_cents).toBe(20000);
  });

  it.each([["total", "60"], ["daily_rate", "30"]])("agent changes %s → ignored (E2): price unchanged, tamper signal logged", async (field, value) => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ [field]: value }))).rejects.toThrow("toast=saved");
    expect(rental().total_cents).toBe(12000);
    expect(rental().daily_rate_cents).toBe(4000);
    expect(audits("price_override_blocked")).toHaveLength(1);
  });

  it("agent clears the total → server recomputes from the stored rate (no price switch needed)", async () => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ total: "", return_date: "2026-12-14" }))).rejects.toThrow("toast=saved");
    expect(rental().total_cents).toBe(4 * 4000);
  });

  it("agent given pricing.override by the owner may change the price — with a reason (PRD AC12)", async () => {
    who.role = "staff";
    who.overrides = { "pricing.override": true };
    expect((await edit.updateRentalAction({}, editForm({ total: "100" }))).error).toMatch(/reason for the price change/);
    expect(rental().total_cents).toBe(12000);
    await expect(edit.updateRentalAction({}, editForm({ total: "100", price_reason: "regular client" }))).rejects.toThrow("toast=saved");
    expect(rental().total_cents).toBe(10000);
    expect(audits("price_overridden")).toEqual([expect.objectContaining({ metadata: expect.objectContaining({ reason: "regular client", calculated_total_cents: 12000, typed_total_cents: 10000 }) })]);
  });

  it.each(["owner", "manager"])("%s lowers the deposit and changes the price → saved and logged", async (role) => {
    who.role = role;
    await expect(edit.updateRentalAction({}, editForm({ deposit: "0", total: "100", price_reason: "damage discount" }))).rejects.toThrow("toast=saved");
    expect(rental().deposit_cents).toBe(0);
    expect(rental().total_cents).toBe(10000);
    expect(audits("rental_money_edited")).toHaveLength(1);
  });

  it("manager with payments.refund switched off by the owner can't lower the deposit", async () => {
    who.role = "manager";
    who.overrides = { "payments.refund": false };
    const r = await edit.updateRentalAction({}, editForm({ deposit: "0" }));
    expect(r.error).toMatch(/lower the deposit/);
  });

  it("even the owner can't set the deposit below what was already returned / kept", async () => {
    db.tables.deposit_transactions.push({ id: "m1", business_id: BIZ, rental_id: R, kind: "return", amount_cents: 15000 });
    const r = await edit.updateRentalAction({}, editForm({ deposit: "100" }));
    expect(r.error).toMatch(/can't be lower than what was already returned/);
    expect(rental().deposit_cents).toBe(20000);
  });

  it("deposit field not on the form (deposits off) → deposit kept, not zeroed", async () => {
    who.role = "staff";
    const f = editForm();
    f.delete("deposit");
    await expect(edit.updateRentalAction({}, f)).rejects.toThrow("toast=saved");
    expect(rental().deposit_cents).toBe(20000);
  });

  it("invalid amounts are refused, never read as 0", async () => {
    for (const bad of ["-5", "abc", "1e400"]) {
      const r = await edit.updateRentalAction({}, editForm({ deposit: bad }));
      expect(r.error).toBe("Enter a valid amount.");
    }
    expect(rental().deposit_cents).toBe(20000);
  });

  it.each([
    ["rental", { id: R_FOREIGN }],
    ["car", { vehicle_id: CAR_FOREIGN }],
    ["client", { client_id: CLIENT_FOREIGN }],
  ])("%s of another business → not found, nothing written", async (_n, over) => {
    const before = snapshot();
    const r = await edit.updateRentalAction({}, editForm(over as Record<string, string>));
    expect(r.error).toBe(NOT_FOUND);
    expect(snapshot()).toBe(before);
  });

  it("agent without the Rentals section → refused", async () => {
    who.role = "staff";
    who.overrides = { rentals: false };
    const r = await edit.updateRentalAction({}, editForm({ notes: "x" }));
    expect(r.error).toBe(FORBIDDEN);
  });
});

// ---------------------------------------------------------------------------
describe("rentals — return, extend, handover", () => {
  it("agent marks a rental returned; the mileage goes to the rental's car, not one from the form", async () => {
    who.role = "staff";
    await expect(rentals.markReturned(fd({ rental_id: R, vehicle_id: CAR_FOREIGN, return_mileage: "12345" }))).rejects.toThrow(`REDIRECT:/rentals/${R}?toast=returned`);
    expect(rental().status).toBe("COMPLETED");
    // VEH-00a (ADR-0005): the stored car status is no longer written on return.
    expect(db.tables.vehicles.find((v) => v.id === CAR)!.status).toBe("RESERVED");
    expect(db.tables.vehicles.find((v) => v.id === CAR)!.mileage).toBe(12345);
    expect(db.tables.vehicles.find((v) => v.id === CAR_FOREIGN)!.status).toBe("RESERVED");
    expect(db.tables.vehicles.find((v) => v.id === CAR_FOREIGN)!.mileage).not.toBe(12345);
  });

  it("markReturned on another business's rental → not_found", async () => {
    await expect(rentals.markReturned(fd({ rental_id: R_FOREIGN }))).rejects.toThrow(`REDIRECT:/rentals/${R_FOREIGN}?toast=not_found`);
    expect(db.tables.rentals.find((r) => r.id === R_FOREIGN)!.status).toBe("RESERVED");
  });

  it("agent without Rentals → forbidden toast", async () => {
    who.role = "staff";
    who.overrides = { rentals: false };
    await expect(rentals.markReturned(fd({ rental_id: R }))).rejects.toThrow(`REDIRECT:/rentals/${R}?toast=forbidden`);
    expect(rental().status).toBe("RESERVED");
  });

  it("extendRental: foreign rental → not found; own rental → total from stored rate", async () => {
    expect((await rentals.extendRental({}, fd({ rental_id: R_FOREIGN, return_date: "2026-12-20" }))).error).toBe(NOT_FOUND);
    who.role = "staff";
    await expect(rentals.extendRental({}, fd({ rental_id: R, return_date: "2026-12-14", return_time: "09:00" }))).rejects.toThrow("toast=saved");
    expect(rental().total_cents).toBe(4 * 4000);
  });

  it("handover: foreign rental / client refused; agent completes own", async () => {
    await expect(handover.completeHandover(fd({ rental_id: R_FOREIGN }))).rejects.toThrow("toast=not_found");
    expect((await handover.updateClientDocs({}, fd({ client_id: CLIENT_FOREIGN, id_number: "X" }))).error).toBe(NOT_FOUND);
    expect((await handover.saveSignature(R_FOREIGN, "data:image/png;base64,AA", "n")).error).toBe(NOT_FOUND);
    who.role = "staff";
    await expect(handover.completeHandover(fd({ rental_id: R }))).rejects.toThrow(`REDIRECT:/rentals/${R}?toast=handover`);
    expect(rental().status).toBe("ACTIVE");
    expect((await handover.saveSignature(R, "data:image/png;base64,AA", "n")).ok).toBe(true);
  });

  it("handover refused without Rentals", async () => {
    who.role = "staff";
    who.overrides = { rentals: false };
    expect((await handover.saveSignature(R, "data:image/png;base64,AA", "n")).error).toBe(FORBIDDEN);
    expect((await handover.updateClientDocs({}, fd({ client_id: CLIENT }))).error).toBe(FORBIDDEN);
  });
});

// ---------------------------------------------------------------------------
describe("requests — requests.decide", () => {
  it("agent approves an online request of the business", async () => {
    who.role = "staff";
    expect(await requests.approveRequest(REQ)).toEqual({ ok: true });
    expect(db.tables.rentals.find((r) => r.id === REQ)!.approved).toBe(true);
    expect(who.calls[0]).toEqual({ caps: "requests.decide", action: "approveRequest" });
  });

  it("agent with requests.decide off → refused, nothing changed", async () => {
    who.role = "staff";
    who.overrides = { "requests.decide": false };
    expect(await requests.approveRequest(REQ)).toEqual({ ok: false, error: FORBIDDEN });
    expect(await requests.declineRequest(REQ)).toEqual({ ok: false, error: FORBIDDEN });
    expect(db.tables.rentals.find((r) => r.id === REQ)).toBeTruthy();
  });

  it("another business's request → not found", async () => {
    expect(await requests.declineRequest(R_FOREIGN)).toEqual({ ok: false, error: NOT_FOUND });
    expect(db.tables.rentals.find((r) => r.id === R_FOREIGN)).toBeTruthy();
  });

  it("a manual rental is never declined (0 rows → honest failure)", async () => {
    const r = await requests.declineRequest(R);
    expect(r.ok).toBe(false);
    expect(rental()).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
describe("cars — section cars (agents: none by default)", () => {
  const carForm = (over: Record<string, string> = {}) => fd({ make: "VW", model: "Polo", plate: "03-c", daily_price: "30", ...over });

  it("agent can't add, edit, change status or archive a car", async () => {
    who.role = "staff";
    const before = snapshot();
    expect((await cars.createVehicle({}, carForm())).error).toBe(FORBIDDEN);
    expect((await cars.updateVehicle({}, carForm({ id: CAR }))).error).toBe(FORBIDDEN);
    await expect(cars.setVehicleStatus(CAR, "MAINTENANCE")).rejects.toThrow(`REDIRECT:/cars/${CAR}?toast=forbidden`);
    await expect(cars.archiveVehicle(fd({ id: CAR }))).rejects.toThrow(`REDIRECT:/cars/${CAR}?toast=forbidden`);
    expect(snapshot()).toBe(before);
  });

  it("manager adds a car; owner can't touch another business's car", async () => {
    who.role = "manager";
    await expect(cars.createVehicle({}, carForm())).rejects.toThrow("REDIRECT:/cars?toast=created");
    expect(db.tables.vehicles.find((v) => v.plate === "03-C")).toMatchObject({ business_id: BIZ });
    who.role = "owner";
    expect((await cars.updateVehicle({}, carForm({ id: CAR_FOREIGN }))).error).toBe(NOT_FOUND);
    await expect(cars.archiveVehicle(fd({ id: CAR_FOREIGN }))).rejects.toThrow("toast=not_found");
    await expect(cars.setVehicleStatus(CAR, "BROKEN" as any)).rejects.toThrow("toast=failed");
    expect(db.tables.vehicles.find((v) => v.id === CAR_FOREIGN)!.archived).toBe(false);
  });

  it("agent given Cars by the owner may archive", async () => {
    who.role = "staff";
    who.overrides = { cars: true };
    await expect(cars.archiveVehicle(fd({ id: CAR2 }))).rejects.toThrow("REDIRECT:/cars?toast=archived");
  });
});

describe("calendar maintenance blocks — section cars (PDR-0008 D8)", () => {
  it("agent can view the calendar but not block or unblock a car", async () => {
    who.role = "staff";
    expect((await blocks.createMaintenanceBlock(fd({ vehicle_id: CAR2, start_date: "2026-12-24" }))).error).toBe(FORBIDDEN);
    expect((await blocks.deleteMaintenanceBlock(fd({ id: BLOCK }))).error).toBe(FORBIDDEN);
    expect(db.tables.maintenance_blocks).toHaveLength(2);
  });

  it("owner: foreign car / block → not found; own → works", async () => {
    expect((await blocks.createMaintenanceBlock(fd({ vehicle_id: CAR_FOREIGN, start_date: "2026-12-24" }))).error).toBe(NOT_FOUND);
    expect((await blocks.deleteMaintenanceBlock(fd({ id: BLOCK_FOREIGN }))).error).toBe(NOT_FOUND);
    expect((await blocks.createMaintenanceBlock(fd({ vehicle_id: CAR2, start_date: "2026-12-24", end_date: "2026-12-23" }))).error).toMatch(/end date/);
    expect((await blocks.createMaintenanceBlock(fd({ vehicle_id: CAR2, start_date: "2026-02-31" }))).error).toBe("Enter a valid date.");
    expect(await blocks.deleteMaintenanceBlock(fd({ id: BLOCK }))).toEqual({});
    expect(db.tables.maintenance_blocks.map((b) => b.id)).toEqual([BLOCK_FOREIGN]);
  });
});

// ---------------------------------------------------------------------------
describe("clients — create from Rentals or Clients; edit needs Clients", () => {
  it("agent adds a client (default rentals + clients)", async () => {
    who.role = "staff";
    await expect(clients.createClientRecord({}, fd({ full_name: "New" }))).rejects.toThrow("REDIRECT:/clients?toast=created");
  });

  it("agent with only Rentals can still add (booking flow) but not edit", async () => {
    who.role = "staff";
    who.overrides = { clients: false };
    await expect(clients.createClientRecord({}, fd({ full_name: "New" }))).rejects.toThrow("toast=created");
    expect((await clients.updateClientRecord({}, fd({ id: CLIENT, full_name: "Renamed" }))).error).toBe(FORBIDDEN);
    expect(db.tables.clients.find((c) => c.id === CLIENT)!.full_name).toBe("C");
  });

  it("agent with neither → refused; foreign client → not found", async () => {
    who.role = "staff";
    who.overrides = { clients: false, rentals: false };
    expect((await clients.createClientRecord({}, fd({ full_name: "New" }))).error).toBe(FORBIDDEN);
    who.overrides = null;
    expect((await clients.updateClientRecord({}, fd({ id: CLIENT_FOREIGN, full_name: "X" }))).error).toBe(NOT_FOUND);
    expect(db.tables.clients.find((c) => c.id === CLIENT_FOREIGN)!.full_name).toBe("F");
  });
});

describe("waitlist — section clients", () => {
  it("agent manages own leads; foreign lead → not found; without Clients → forbidden", async () => {
    who.role = "staff";
    await waitlist.setLeadStatus(fd({ id: LEAD, status: "contacted" }));
    expect(db.tables.leads.find((l) => l.id === LEAD)!.status).toBe("contacted");
    await expect(waitlist.deleteLead(fd({ id: LEAD_FOREIGN }))).rejects.toThrow("REDIRECT:/waitlist?toast=not_found");
    who.overrides = { clients: false };
    await expect(waitlist.addManualLead(fd({ name: "Z" }))).rejects.toThrow("REDIRECT:/waitlist?toast=forbidden");
    await expect(waitlist.deleteLead(fd({ id: LEAD }))).rejects.toThrow("toast=forbidden");
    expect(db.tables.leads).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
describe("marketing — promo codes, price rules, extras, loyalty, toggles, review link, reviews", () => {
  it("agent (no Marketing) is refused everywhere and nothing changes", async () => {
    who.role = "staff";
    const before = snapshot();
    expect((await promo.createPromoCode({}, fd({ code: "NEW", discount_type: "percent", percent: "10" }))).error).toBe(FORBIDDEN);
    await expect(promo.deletePromoCode(fd({ id: PROMO }))).rejects.toThrow("REDIRECT:/marketing?toast=forbidden");
    await expect(promo.togglePromoCode(fd({ id: PROMO, active: "true" }))).rejects.toThrow("toast=forbidden");
    expect((await pricing.createPriceRule({}, fd({ start_date: "2026-12-01", adjust_type: "percent", percent: "10" }))).error).toBe(FORBIDDEN);
    await expect(pricing.deletePriceRule(fd({ id: RULE }))).rejects.toThrow("REDIRECT:/pricing?toast=forbidden");
    await expect(extras.addExtra(fd({ name: "Seat", price: "3" }))).rejects.toThrow("REDIRECT:/settings?toast=forbidden");
    await expect(extras.updateExtra(fd({ id: EXTRA, name: "GPS", price: "1" }))).rejects.toThrow("toast=forbidden");
    await expect(extras.deleteExtra(fd({ id: EXTRA }))).rejects.toThrow("toast=forbidden");
    await expect(extras.addCommonExtras()).rejects.toThrow("toast=forbidden");
    await expect(loyalty.saveLoyaltySettings(fd({ min_rentals: "2" }))).rejects.toThrow("REDIRECT:/marketing?toast=forbidden");
    await expect(feature.setMarketingFeature(fd({ feature: "pricing", on: "1" }))).rejects.toThrow("toast=forbidden");
    await expect(reviewLink.saveGoogleReview(fd({ google_review_url: "x.com" }))).rejects.toThrow("REDIRECT:/settings?toast=forbidden");
    await expect(reviews.deleteReview(fd({ id: REVIEW }))).rejects.toThrow("REDIRECT:/reviews?toast=forbidden");
    expect(snapshot()).toBe(before);
  });

  it("manager: ids of another business → not found, never touched", async () => {
    who.role = "manager";
    const before = snapshot();
    await expect(promo.deletePromoCode(fd({ id: PROMO_FOREIGN }))).rejects.toThrow("toast=not_found");
    await expect(promo.togglePromoCode(fd({ id: PROMO_FOREIGN, active: "true" }))).rejects.toThrow("toast=not_found");
    await expect(pricing.deletePriceRule(fd({ id: RULE_FOREIGN }))).rejects.toThrow("toast=not_found");
    expect((await pricing.createPriceRule({}, fd({ vehicle_id: CAR_FOREIGN, start_date: "2026-12-01", adjust_type: "percent", percent: "10" }))).error).toBe(NOT_FOUND);
    await expect(extras.updateExtra(fd({ id: EXTRA_FOREIGN, name: "Hack", price: "0.01" }))).rejects.toThrow("toast=not_found");
    await expect(extras.deleteExtra(fd({ id: EXTRA_FOREIGN }))).rejects.toThrow("toast=not_found");
    await expect(reviews.deleteReview(fd({ id: REVIEW_FOREIGN }))).rejects.toThrow("toast=not_found");
    expect(snapshot()).toBe(before);
  });

  it("manager manages own promo codes, rules and extras", async () => {
    who.role = "manager";
    expect(await promo.createPromoCode({}, fd({ code: "new5", discount_type: "percent", percent: "5" }))).toEqual({});
    await promo.togglePromoCode(fd({ id: PROMO, active: "true" }));
    expect(db.tables.promo_codes.find((p) => p.id === PROMO)!.active).toBe(false);
    await pricing.deletePriceRule(fd({ id: RULE }));
    expect(db.tables.price_rules.map((r) => r.id)).toEqual([RULE_FOREIGN]);
    await extras.deleteExtra(fd({ id: EXTRA }));
    expect(db.tables.rental_extras.map((r) => r.id)).toEqual([EXTRA_FOREIGN]);
  });

  it("checkPromoCode: agent (Rentals) previews only this business's code; nobody without Rentals/Marketing", async () => {
    who.role = "staff";
    const r = await promo.checkPromoCode("ten", 10000);
    expect(r).toMatchObject({ ok: true, discountCents: 1000 });
    who.overrides = { rentals: false };
    expect(await promo.checkPromoCode("ten", 10000)).toEqual({ ok: false, error: FORBIDDEN });
  });
});

// ---------------------------------------------------------------------------
describe("search, own account, export", () => {
  it("globalSearch: agent sees clients and cars; with Clients only → clients only; with nothing → []", async () => {
    who.role = "staff";
    const all = await search.globalSearch("ab");
    expect(new Set(all.map((h) => h.type))).toEqual(new Set(["client", "car"]));
    expect(all.every((h) => ![CLIENT_FOREIGN, CAR_FOREIGN].includes(h.id))).toBe(true);
    who.overrides = { rentals: false };
    expect(new Set((await search.globalSearch("ab")).map((h) => h.type))).toEqual(new Set(["client"]));
    who.overrides = { rentals: false, clients: false };
    expect(await search.globalSearch("ab")).toEqual([]);
  });

  // SEC-07: the own-account actions live in profile/security-actions.ts.
  it("own-account security works for any role (self), even with Settings off, and stays pinned to the user", async () => {
    who.role = "staff";
    who.overrides = { settings: false };
    expect(await security.getTrustedDevices()).toHaveLength(1);
    expect(await security.revokeDevice("d1")).toEqual({ ok: true });
    expect(db.tables.trusted_devices).toHaveLength(0);
    expect(who.calls.map((c) => c.caps)).toEqual(["self", "self"]);
  });

  it("SEC-07: another person's device is never listed or removed", async () => {
    const OTHER_USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    db.tables.trusted_devices.push({ id: "d2", user_id: OTHER_USER, label: "y", created_at: "2026-12-02", expires_at: null, token_hash: "h2" });
    who.role = "staff";
    expect((await security.getTrustedDevices()).map((d) => d.id)).toEqual(["d1"]);
    expect(await security.revokeDevice("d2")).toEqual({ ok: true }); // no-op: pinned to user_id = me
    expect(db.tables.trusted_devices.map((d) => d.id).sort()).toEqual(["d1", "d2"]);
    await expect(security.revokeAllDevices()).rejects.toThrow("REDIRECT:/");
    expect(db.tables.trusted_devices.map((d) => d.id)).toEqual(["d2"]);
  });

  it("SEC-07: Settings actions no longer expose the personal security actions", () => {
    expect(Object.keys(settings).filter((k) => typeof (settings as any)[k] === "function")).toEqual(["updateBusiness"]);
  });

  it("export: owner only — manager and agent are sent back with the owner-only toast", async () => {
    const req = (u: string) => ({ url: u, nextUrl: new URL(u) }) as any;
    for (const role of ["manager", "staff"]) {
      who.role = role;
      const res = await exportRoute.GET(req("http://localhost/export"));
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe("http://localhost/settings?toast=owner_only");
    }
    expect(audits("data_exported")).toHaveLength(0);
    who.role = "owner";
    const ok = await exportRoute.GET(req("http://localhost/export?format=csv&table=clients"));
    expect(ok.status).toBe(200);
    expect(audits("data_exported")).toHaveLength(1);
  });
});
