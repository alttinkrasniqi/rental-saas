// SEC-02 phase D — money actions: payments, refunds, deposits, cancel with/without
// money, expenses, fines, invoices, revenue goal, and voiding expenses/fines
// (DAT-01 2b; rental/car deletes were removed by DAT-01 2a).
// The guard runs the REAL decision table (authz.ts decide/decideAny) for an
// owner / manager / agent ("staff") of business A, so these tests also pin the
// PDR-0008 defaults per role. In-memory tables stand in for Supabase.
import { beforeEach, describe, expect, it, vi } from "vitest";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const R = "66666666-6666-4666-8666-666666666666"; // rental of BIZ
const R_FOREIGN = "77777777-7777-4777-8777-777777777777"; // rental of OTHER
const CAR = "33333333-3333-4333-8333-333333333333";
const CAR_FOREIGN = "44444444-4444-4444-8444-444444444444";
const CLIENT = "55555555-5555-4555-8555-555555555555";
const EXP = "88888888-8888-4888-8888-888888888888";
const FINE = "99999999-9999-4999-8999-999999999999";

type Row = Record<string, any>;
const db = {
  tables: {} as Record<string, Row[]>,
  failInsert: new Set<string>(),
  failSelect: new Set<string>(),
  // Simulates another request changing paid_cents between read and write (CAS miss).
  casInterference: 0,
  audit: [] as any[],
  seq: 0,
  // PAY-02: every insert as "<client>:<table>" (session = createClient, admin = service role).
  inserts: [] as string[],
};

function query(table: string, client: "session" | "admin" = "session") {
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
    insert: (p: any) => (db.inserts.push(`${client}:${table}`), (op = "insert"), (patch = p), q),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
    not: (c: string, _o: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), q),
    lte: () => q,
    gte: () => q,
    lt: () => q,
    gt: () => q,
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

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: UID } }, error: null }) },
    from: (t: string) => query(t),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => query(t, "admin") }) }));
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

import * as rentals from "@/app/(app)/rentals/actions";
import * as expenses from "@/app/(app)/expenses/actions";
import * as fines from "@/app/(app)/fines/actions";
import * as invoices from "@/app/(app)/invoices/actions";
import * as invoice from "@/app/invoice/[id]/actions";
import * as goal from "@/app/(app)/dashboard/goal-actions";
import { AUTHZ_ERROR_KEYS } from "./action-errors";

function fd(entries: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}
const rental = () => db.tables.rentals.find((r) => r.id === R)!;
const pays = () => db.tables.payments.filter((p) => p.rental_id === R);
const deps = () => db.tables.deposit_transactions.filter((p) => p.rental_id === R);
const audits = (action: string) => db.audit.filter((a) => a.action === action);
const back = `/rentals/${R}`;

function seed(opts: { paid?: number; deposit?: number; status?: string } = {}) {
  const paid = opts.paid ?? 0;
  db.tables = {
    businesses: [{ id: BIZ, owner_id: UID, name: "A", currency: "EUR" }],
    rentals: [
      { id: R, business_id: BIZ, vehicle_id: CAR, client_id: CLIENT, status: opts.status ?? "RESERVED", paid_cents: paid, deposit_cents: opts.deposit ?? 0, invoice_no: null, total_cents: 30000 },
      { id: R_FOREIGN, business_id: OTHER, vehicle_id: CAR_FOREIGN, client_id: null, status: "RESERVED", paid_cents: 9999, deposit_cents: 5000, invoice_no: null },
    ],
    payments: paid > 0 ? [{ id: "p0", business_id: BIZ, rental_id: R, amount_cents: paid, kind: "payment" }] : [],
    deposit_transactions: [],
    vehicles: [
      // daily price: SEC-02 E2 — createRental works out the standard price from the car.
      { id: CAR, business_id: BIZ, status: "RESERVED", daily_price_cents: 3000 },
      { id: CAR_FOREIGN, business_id: OTHER, status: "RESERVED", daily_price_cents: 1 },
    ],
    clients: [{ id: CLIENT, business_id: BIZ, full_name: "C" }],
    expenses: [{ id: EXP, business_id: BIZ, amount_cents: 1500, category: "fuel", expense_date: "2026-12-01" }],
    traffic_fines: [{ id: FINE, business_id: BIZ, amount_cents: 4000, status: "new", fine_date: "2026-12-01" }],
    maintenance_blocks: [],
    promo_codes: [],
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
  db.inserts = [];
  seed();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// ---------------------------------------------------------------------------
describe("recordPayment — payments.record (owner, manager, agent)", () => {
  it.each(["owner", "manager", "staff"])("%s records a payment: ledger line + paid total + activity log", async (role) => {
    who.role = role;
    await expect(rentals.recordPayment(fd({ rental_id: R, amount: "50", method: "CASH", paid_on: "2026-12-01" }))).rejects.toThrow(
      `REDIRECT:${back}?toast=payment`
    );
    expect(pays()).toEqual([expect.objectContaining({ amount_cents: 5000, kind: "payment", business_id: BIZ })]);
    expect(rental().paid_cents).toBe(5000);
    expect(audits("payment_recorded")).toHaveLength(1);
    expect(who.calls[0]).toEqual({ caps: "payments.record", action: "recordPayment" });
  });

  it("agent with payments.record switched off → refused, nothing written", async () => {
    who.role = "staff";
    who.overrides = { "payments.record": false };
    await expect(rentals.recordPayment(fd({ rental_id: R, amount: "50" }))).rejects.toThrow(`REDIRECT:${back}?toast=forbidden`);
    expect(pays()).toHaveLength(0);
    expect(rental().paid_cents).toBe(0);
    expect(audits("permission_denied")).toHaveLength(1);
  });

  it("rental of another business → not_found, nothing written there", async () => {
    await expect(rentals.recordPayment(fd({ rental_id: R_FOREIGN, amount: "50" }))).rejects.toThrow(`REDIRECT:/rentals/${R_FOREIGN}?toast=not_found`);
    expect(db.tables.payments).toHaveLength(0);
    expect(db.tables.rentals.find((r) => r.id === R_FOREIGN)!.paid_cents).toBe(9999);
  });

  it.each(["0", "-50", "abc", "1e9", "", "2000000"])("amount %j → invalid_amount, nothing written", async (amount) => {
    await expect(rentals.recordPayment(fd({ rental_id: R, amount }))).rejects.toThrow(`REDIRECT:${back}?toast=invalid_amount`);
    expect(pays()).toHaveLength(0);
  });

  it("bad date → invalid_date (used to crash)", async () => {
    await expect(rentals.recordPayment(fd({ rental_id: R, amount: "5", paid_on: "2026-02-30" }))).rejects.toThrow(`REDIRECT:${back}?toast=invalid_date`);
    expect(pays()).toHaveLength(0);
  });

  it("ledger insert fails → failed toast, paid total untouched (no raw DB text)", async () => {
    db.failInsert.add("payments");
    await expect(rentals.recordPayment(fd({ rental_id: R, amount: "5" }))).rejects.toThrow(`REDIRECT:${back}?toast=failed`);
    expect(rental().paid_cents).toBe(0);
  });

  it("concurrent change of the paid total is retried, not overwritten (no lost update)", async () => {
    db.casInterference = 2; // two other writes land between read and write
    await expect(rentals.recordPayment(fd({ rental_id: R, amount: "10" }))).rejects.toThrow("toast=payment");
    expect(rental().paid_cents).toBe(2 + 1000);
  });
});

// ---------------------------------------------------------------------------
describe("recordRefund — payments.refund, capped at net paid", () => {
  beforeEach(() => seed({ paid: 10000 }));

  it.each(["owner", "manager"])("%s refunds within the cap", async (role) => {
    who.role = role;
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "40", kind: "refund" }))).rejects.toThrow(`REDIRECT:${back}?toast=refund`);
    expect(pays().map((p) => p.amount_cents)).toEqual([10000, -4000]);
    expect(rental().paid_cents).toBe(6000);
    expect(audits("refund_recorded")).toHaveLength(1);
  });

  it("agent (default) → refused (PRD AC2), nothing written", async () => {
    who.role = "staff";
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "40" }))).rejects.toThrow(`REDIRECT:${back}?toast=forbidden`);
    expect(pays()).toHaveLength(1);
    expect(rental().paid_cents).toBe(10000);
    expect(audits("permission_denied")[0].metadata).toMatchObject({ capability: "payments.refund", code: "FORBIDDEN" });
  });

  it("agent with payments.refund switched on by the owner → allowed", async () => {
    who.role = "staff";
    who.overrides = { "payments.refund": true };
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "40" }))).rejects.toThrow("toast=refund");
    expect(rental().paid_cents).toBe(6000);
  });

  it("manager with refunds switched off in the role defaults → refused", async () => {
    who.role = "manager";
    who.roleDefaults = [{ role: "manager", permissions: { rentals: true, "payments.refund": false } }];
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "40" }))).rejects.toThrow("toast=forbidden");
  });

  it("exactly the net paid → allowed; one cent more → refund_over, nothing written", async () => {
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "100.01" }))).rejects.toThrow(`REDIRECT:${back}?toast=refund_over`);
    expect(pays()).toHaveLength(1);
    expect(rental().paid_cents).toBe(10000);
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "100" }))).rejects.toThrow("toast=refund");
    expect(rental().paid_cents).toBe(0);
  });

  it("earlier refunds count: 60 refunded already → max 40 more", async () => {
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "60" }))).rejects.toThrow("toast=refund");
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "40.01" }))).rejects.toThrow("toast=refund_over");
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "40" }))).rejects.toThrow("toast=refund");
    expect(rental().paid_cents).toBe(0);
    expect(pays().reduce((s, p) => s + p.amount_cents, 0)).toBe(0);
  });

  it("corrections (adjustment) are capped the same way", async () => {
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "500", kind: "adjustment" }))).rejects.toThrow("toast=refund_over");
  });

  it("cached total higher than the ledger (drift) → the ledger caps it", async () => {
    rental().paid_cents = 50000;
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "200" }))).rejects.toThrow("toast=refund_over");
    expect(pays()).toHaveLength(1);
  });

  it("nothing paid → any refund refused", async () => {
    seed();
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "1" }))).rejects.toThrow("toast=refund_over");
  });

  it("refund line fails to save → reserved amount is put back, failed toast", async () => {
    db.failInsert.add("payments");
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "40" }))).rejects.toThrow("toast=failed");
    expect(rental().paid_cents).toBe(10000);
    expect(pays()).toHaveLength(1);
  });

  it("negative / zero / junk amounts refused", async () => {
    for (const amount of ["-40", "0", "x"]) {
      await expect(rentals.recordRefund(fd({ rental_id: R, amount }))).rejects.toThrow("toast=invalid_amount");
    }
    expect(pays()).toHaveLength(1);
  });

  it("foreign rental → not_found", async () => {
    await expect(rentals.recordRefund(fd({ rental_id: R_FOREIGN, amount: "1" }))).rejects.toThrow("toast=not_found");
  });
});

// ---------------------------------------------------------------------------
describe("moveDeposit — payments.refund, never more than still held", () => {
  beforeEach(() => seed({ deposit: 20000 }));

  it.each([["return", "deposit_returned"], ["deduction", "deposit_kept"]])("owner %s within the held amount", async (kind, action) => {
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "150", kind, reason: "Dëmtim" }))).rejects.toThrow(`REDIRECT:${back}?toast=deposit`);
    expect(deps()).toEqual([expect.objectContaining({ kind, amount_cents: 15000, business_id: BIZ })]);
    expect(audits(action)).toHaveLength(1);
  });

  it("agent (default) → refused for return and deduction", async () => {
    who.role = "staff";
    for (const kind of ["return", "deduction"]) {
      await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "10", kind }))).rejects.toThrow("toast=forbidden");
    }
    expect(deps()).toHaveLength(0);
  });

  it("more than held → deposit_over (used to be cut down silently)", async () => {
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "200.01", kind: "return" }))).rejects.toThrow("toast=deposit_over");
    expect(deps()).toHaveLength(0);
  });

  it("earlier movements count", async () => {
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "150", kind: "deduction" }))).rejects.toThrow("toast=deposit");
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "50.01", kind: "return" }))).rejects.toThrow("toast=deposit_over");
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "50", kind: "return" }))).rejects.toThrow("toast=deposit");
    expect(deps().reduce((s, d) => s + d.amount_cents, 0)).toBe(20000);
  });

  it("unknown kind / bad amount / foreign rental refused", async () => {
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "1", kind: "steal" }))).rejects.toThrow("toast=failed");
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "-1", kind: "return" }))).rejects.toThrow("toast=invalid_amount");
    await expect(rentals.moveDeposit(fd({ rental_id: R_FOREIGN, amount: "1", kind: "return" }))).rejects.toThrow("toast=not_found");
    expect(db.tables.deposit_transactions).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
describe("cancelRental — rentals; with money also rentals.void", () => {
  it.each(["owner", "manager", "staff"])("%s cancels a booking with no money", async (role) => {
    who.role = role;
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow(`REDIRECT:${back}?toast=saved`);
    expect(rental().status).toBe("CANCELLED");
    // VEH-00a (ADR-0005): cancelling no longer writes the car's stored status;
    // the badge is calculated from open rentals.
    expect(db.tables.vehicles.find((v) => v.id === CAR)!.status).toBe("RESERVED");
    expect(audits("rental_cancelled")[0].metadata).toMatchObject({ had_money: false, reason: "client called", previous_status: "RESERVED" });
  });

  it.each([
    ["a payment", { paid: 5000 }],
    ["a deposit", { deposit: 10000 }],
  ])("agent cannot cancel a booking with %s → cancel_paid, nothing changed", async (_n, s) => {
    seed(s);
    who.role = "staff";
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow(`REDIRECT:${back}?toast=cancel_paid`);
    expect(rental().status).toBe("RESERVED");
    expect(audits("permission_denied")[0].metadata).toMatchObject({ capability: "rentals.void" });
  });

  it("fully refunded booking still counts as having money (ledger lines exist)", async () => {
    seed();
    db.tables.payments.push({ id: "p1", business_id: BIZ, rental_id: R, amount_cents: 100 }, { id: "p2", business_id: BIZ, rental_id: R, amount_cents: -100 });
    who.role = "staff";
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=cancel_paid");
  });

  it.each(["owner", "manager"])("%s cancels a paid booking (payments stay in history)", async (role) => {
    seed({ paid: 5000 });
    who.role = role;
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=saved");
    expect(rental().status).toBe("CANCELLED");
    expect(pays()).toHaveLength(1);
    expect(audits("rental_cancelled")[0].metadata).toMatchObject({ had_money: true });
  });

  it("owner switched rentals.void off for managers → manager refused on a paid booking", async () => {
    seed({ paid: 5000 });
    who.role = "manager";
    who.roleDefaults = [{ role: "manager", permissions: { rentals: true, "rentals.void": false } }];
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=cancel_paid");
    expect(rental().status).toBe("RESERVED");
  });

  it.each(["COMPLETED", "CANCELLED"])("%s rental cannot be cancelled (crafted request)", async (status) => {
    seed({ status });
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=not_cancellable");
    expect(rental().status).toBe(status);
  });

  it("foreign rental → not_found, untouched", async () => {
    await expect(rentals.cancelRental(fd({ id: R_FOREIGN, reason: "client called" }))).rejects.toThrow("toast=not_found");
    expect(db.tables.rentals.find((r) => r.id === R_FOREIGN)!.status).toBe("RESERVED");
  });

  it("agent with no rentals section → forbidden", async () => {
    who.role = "staff";
    who.overrides = { rentals: false };
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=forbidden");
  });

  // DAT-01 2a (ADR-0006): cancelling needs a reason; nothing is deleted.
  it.each([
    ["missing", {}],
    ["empty", { reason: "" }],
    ["only spaces", { reason: "   " }],
  ])("reason %s → cancel_reason, nothing changed, nothing logged", async (_n, extra) => {
    seed({ paid: 5000 });
    const before = JSON.stringify(db.tables);
    await expect(rentals.cancelRental(fd({ id: R, ...extra }))).rejects.toThrow(`REDIRECT:${back}?toast=cancel_reason`);
    expect(JSON.stringify(db.tables)).toBe(before);
    expect(audits("rental_cancelled")).toHaveLength(0);
  });

  it("agent without rentals.void cancels a paid booking WITH a reason → still cancel_paid", async () => {
    seed({ paid: 5000 });
    who.role = "staff";
    await expect(rentals.cancelRental(fd({ id: R, reason: "client asked" }))).rejects.toThrow("toast=cancel_paid");
    expect(rental().status).toBe("RESERVED");
    expect(audits("rental_cancelled")).toHaveLength(0);
  });

  it("owner cancels a paid booking: the row, payments and the reason are kept", async () => {
    seed({ paid: 5000 });
    await expect(rentals.cancelRental(fd({ id: R, reason: "  flight cancelled  " }))).rejects.toThrow("toast=saved");
    expect(rental()).toBeDefined();
    expect(rental().status).toBe("CANCELLED");
    expect(pays()).toHaveLength(1);
    expect(audits("rental_cancelled")[0].metadata).toMatchObject({ had_money: true, reason: "flight cancelled" });
  });

  // DAT-01 2b: the reason, who and when are stored on the rental too.
  it("writes cancel_reason / cancelled_by / cancelled_at on the rental (and still logs)", async () => {
    await expect(rentals.cancelRental(fd({ id: R, reason: "  client changed plans  " }))).rejects.toThrow("toast=saved");
    expect(rental()).toMatchObject({ status: "CANCELLED", cancel_reason: "client changed plans", cancelled_by: UID });
    expect(Number.isNaN(Date.parse(rental().cancelled_at))).toBe(false);
    expect(audits("rental_cancelled")[0].metadata).toMatchObject({ reason: "client changed plans" });
  });

  it("a refused cancel writes none of the cancel columns", async () => {
    seed({ paid: 5000 });
    who.role = "staff";
    await expect(rentals.cancelRental(fd({ id: R, reason: "client asked" }))).rejects.toThrow("toast=cancel_paid");
    expect(rental().cancel_reason).toBeUndefined();
    expect(rental().cancelled_by).toBeUndefined();
    expect(rental().cancelled_at).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
describe("createRental — upfront money needs payments.record", () => {
  const form = (extra: Record<string, string> = {}) =>
    fd({ client_id: CLIENT, vehicle_id: CAR, pickup_date: "2027-01-10", return_date: "2027-01-12", daily_rate: "30", ...extra });

  it("agent with payments.record switched off → refused when money is taken, form error, no rental", async () => {
    who.role = "staff";
    who.overrides = { "payments.record": false };
    const before = db.tables.rentals.length;
    expect(await rentals.createRental({}, form({ paid: "20" }))).toEqual({ error: AUTHZ_ERROR_KEYS.FORBIDDEN });
    expect(await rentals.createRental({}, form({ deposit: "100" }))).toEqual({ error: AUTHZ_ERROR_KEYS.FORBIDDEN });
    expect(db.tables.rentals.length).toBe(before);
  });

  it("negative or junk upfront amounts refused", async () => {
    expect(await rentals.createRental({}, form({ paid: "-20" }))).toEqual({ error: "Enter a valid amount." });
    expect(await rentals.createRental({}, form({ deposit: "abc" }))).toEqual({ error: "Enter a valid amount." });
  });

  it("foreign car or client → not found, no rental", async () => {
    const before = db.tables.rentals.length;
    expect(await rentals.createRental({}, form({ vehicle_id: CAR_FOREIGN }))).toEqual({ error: AUTHZ_ERROR_KEYS.NOT_FOUND });
    expect(await rentals.createRental({}, form({ client_id: R_FOREIGN }))).toEqual({ error: AUTHZ_ERROR_KEYS.NOT_FOUND });
    expect(db.tables.rentals.length).toBe(before);
  });

  it("agent (default) creates with a payment: ledger line first, then paid total", async () => {
    seed({ status: "COMPLETED" }); // the stub ignores date ranges; keep the car free
    who.role = "staff";
    await expect(rentals.createRental({}, form({ paid: "20" }))).rejects.toThrow(/toast=created/);
    const created = db.tables.rentals[db.tables.rentals.length - 1];
    expect(created.paid_cents).toBe(2000);
    expect(db.tables.payments.filter((p) => p.rental_id === created.id)).toEqual([expect.objectContaining({ amount_cents: 2000, kind: "payment" })]);
  });

  it("payment line fails → rental kept with paid 0 and an honest toast", async () => {
    seed({ status: "COMPLETED" });
    db.failInsert.add("payments");
    await expect(rentals.createRental({}, form({ paid: "20" }))).rejects.toThrow(/toast=payment_failed/);
    const created = db.tables.rentals[db.tables.rentals.length - 1];
    expect(created.paid_cents).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// PAY-02 (202612101300): payments/deposit_transactions.created_by is filled by the
// DATABASE (default auth.uid()). That only works if every insert runs with the
// signed-in user's session client, and the app never sends created_by itself
// (so it can never name somebody else).
describe("PAY-02 — money lines are written with the user's session (created_by = auth.uid())", () => {
  const moneyInserts = () => db.inserts.filter((x) => /:(payments|deposit_transactions)$/.test(x));
  const noCreatedBy = (rows: Row[]) => rows.every((r) => !("created_by" in r));

  it.each(["owner", "manager", "staff"])("%s: recordPayment uses the session client and sends no created_by", async (role) => {
    who.role = role;
    await expect(rentals.recordPayment(fd({ rental_id: R, amount: "10" }))).rejects.toThrow("toast=payment");
    expect(moneyInserts()).toEqual(["session:payments"]);
    expect(pays()).toHaveLength(1);
    expect(noCreatedBy(pays())).toBe(true);
  });

  it("recordRefund uses the session client and sends no created_by", async () => {
    seed({ paid: 10000 });
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "10" }))).rejects.toThrow("toast=refund");
    expect(moneyInserts()).toEqual(["session:payments"]);
    expect(noCreatedBy(pays())).toBe(true);
  });

  it("moveDeposit uses the session client and sends no created_by", async () => {
    seed({ deposit: 20000 });
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "10", kind: "return" }))).rejects.toThrow("toast=deposit");
    expect(moneyInserts()).toEqual(["session:deposit_transactions"]);
    expect(deps()).toHaveLength(1);
    expect(noCreatedBy(deps())).toBe(true);
  });

  it("createRental with an upfront payment uses the session client and sends no created_by", async () => {
    seed({ status: "COMPLETED" });
    await expect(
      rentals.createRental(
        {},
        fd({ client_id: CLIENT, vehicle_id: CAR, pickup_date: "2027-01-10", return_date: "2027-01-12", daily_rate: "30", paid: "20" })
      )
    ).rejects.toThrow(/toast=created/);
    expect(moneyInserts()).toEqual(["session:payments"]);
    expect(noCreatedBy(db.tables.payments)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe("finance.write — expenses, fines (owner/manager; agent refused)", () => {
  it.each(["owner", "manager"])("%s adds an expense and a fine", async (role) => {
    who.role = role;
    await expect(expenses.addExpense(fd({ amount: "15", expense_date: "2026-12-01", category: "fuel" }))).rejects.toThrow("REDIRECT:/expenses?toast=created");
    await expect(fines.addFine(fd({ amount: "40", fine_date: "2026-12-01" }))).rejects.toThrow("REDIRECT:/fines?toast=created");
    expect(db.tables.expenses).toHaveLength(2);
    expect(db.tables.traffic_fines).toHaveLength(2);
  });

  it("agent → refused on every finance write", async () => {
    who.role = "staff";
    await expect(expenses.addExpense(fd({ amount: "15", expense_date: "2026-12-01" }))).rejects.toThrow("REDIRECT:/expenses?toast=forbidden");
    await expect(fines.addFine(fd({ amount: "40", fine_date: "2026-12-01" }))).rejects.toThrow("REDIRECT:/fines?toast=forbidden");
    await expect(fines.setFineStatus(fd({ id: FINE, status: "paid" }))).rejects.toThrow("REDIRECT:/fines?toast=forbidden");
    expect(db.tables.expenses).toHaveLength(1);
    expect(db.tables.traffic_fines[0].status).toBe("new");
  });

  it("agent with finance + finance.write switched on → allowed", async () => {
    who.role = "staff";
    who.overrides = { finance: true, "finance.write": true };
    await expect(expenses.addExpense(fd({ amount: "15", expense_date: "2026-12-01" }))).rejects.toThrow("toast=created");
  });

  it("expense: bad amount / bad date / foreign car refused", async () => {
    await expect(expenses.addExpense(fd({ amount: "-15", expense_date: "2026-12-01" }))).rejects.toThrow("toast=invalid_amount");
    await expect(expenses.addExpense(fd({ amount: "0", expense_date: "2026-12-01" }))).rejects.toThrow("toast=invalid_amount");
    await expect(expenses.addExpense(fd({ amount: "15", expense_date: "yesterday" }))).rejects.toThrow("toast=invalid_date");
    await expect(expenses.addExpense(fd({ amount: "15", expense_date: "2026-12-01", vehicle_id: CAR_FOREIGN }))).rejects.toThrow("toast=not_found");
    expect(db.tables.expenses).toHaveLength(1);
  });

  it("fine: amount may be empty (0) but not negative; foreign car refused", async () => {
    await expect(fines.addFine(fd({ fine_date: "2026-12-01" }))).rejects.toThrow("toast=created");
    await expect(fines.addFine(fd({ amount: "-1", fine_date: "2026-12-01" }))).rejects.toThrow("toast=invalid_amount");
    await expect(fines.addFine(fd({ amount: "1", fine_date: "2026-12-01", vehicle_id: CAR_FOREIGN }))).rejects.toThrow("toast=not_found");
  });

  it("fine status: whitelist and ownership", async () => {
    await expect(fines.setFineStatus(fd({ id: FINE, status: "deleted" }))).rejects.toThrow("toast=failed");
    await expect(fines.setFineStatus(fd({ id: "00000000-0000-4000-8000-000000000999", status: "paid" }))).rejects.toThrow("toast=not_found");
    await fines.setFineStatus(fd({ id: FINE, status: "paid" }));
    expect(db.tables.traffic_fines[0].status).toBe("paid");
  });

  it("insert failure → failed toast (no raw database text)", async () => {
    db.failInsert.add("expenses");
    await expect(expenses.addExpense(fd({ amount: "15", expense_date: "2026-12-01" }))).rejects.toThrow("REDIRECT:/expenses?toast=failed");
  });
});

// ---------------------------------------------------------------------------
describe("DAT-01 2b — void expenses and fines (finance.write, reason required, own business)", () => {
  const exp = () => db.tables.expenses.find((e) => e.id === EXP)!;
  const fine = () => db.tables.traffic_fines.find((f) => f.id === FINE)!;

  it.each(["owner", "manager"])("%s voids: row kept with who/when/why, logged with the reason only", async (role) => {
    who.role = role;
    await expect(expenses.voidExpense(fd({ id: EXP, reason: "  entered twice  " }))).rejects.toThrow("REDIRECT:/expenses?toast=voided");
    await expect(fines.voidFine(fd({ id: FINE, reason: "wrong car" }))).rejects.toThrow("REDIRECT:/fines?toast=voided");
    expect(db.tables.expenses).toHaveLength(1);
    expect(db.tables.traffic_fines).toHaveLength(1);
    expect(exp()).toMatchObject({ void_reason: "entered twice", voided_by: UID, amount_cents: 1500 });
    expect(fine()).toMatchObject({ void_reason: "wrong car", voided_by: UID, amount_cents: 4000, status: "new" });
    expect(Number.isNaN(Date.parse(exp().voided_at))).toBe(false);
    expect(Number.isNaN(Date.parse(fine().voided_at))).toBe(false);
    expect(audits("expense_voided")[0]).toMatchObject({ entity: "expense", entityId: EXP, metadata: { reason: "entered twice" } });
    expect(audits("fine_voided")[0]).toMatchObject({ entity: "fine", entityId: FINE, metadata: { reason: "wrong car" } });
    expect(Object.keys(audits("expense_voided")[0].metadata)).toEqual(["reason"]);
    expect(Object.keys(audits("fine_voided")[0].metadata)).toEqual(["reason"]);
  });

  it("agent (no finance.write) → forbidden, nothing changed", async () => {
    who.role = "staff";
    const before = JSON.stringify(db.tables);
    await expect(expenses.voidExpense(fd({ id: EXP, reason: "x" }))).rejects.toThrow("REDIRECT:/expenses?toast=forbidden");
    await expect(fines.voidFine(fd({ id: FINE, reason: "x" }))).rejects.toThrow("REDIRECT:/fines?toast=forbidden");
    expect(JSON.stringify(db.tables)).toBe(before);
    expect(audits("permission_denied").map((a) => a.metadata.capability)).toEqual(["finance.write", "finance.write"]);
  });

  it("agent with finance.write switched on can void", async () => {
    who.role = "staff";
    who.overrides = { finance: true, "finance.write": true };
    await expect(expenses.voidExpense(fd({ id: EXP, reason: "dup" }))).rejects.toThrow("toast=voided");
    expect(exp().void_reason).toBe("dup");
  });

  it.each([
    ["missing", {}],
    ["empty", { reason: "" }],
    ["only spaces", { reason: "   " }],
    ["over 500 characters", { reason: "a".repeat(501) }],
  ])("reason %s → void_reason, nothing changed, nothing logged", async (_n, extra) => {
    const before = JSON.stringify(db.tables);
    await expect(expenses.voidExpense(fd({ id: EXP, ...extra }))).rejects.toThrow("REDIRECT:/expenses?toast=void_reason");
    await expect(fines.voidFine(fd({ id: FINE, ...extra }))).rejects.toThrow("REDIRECT:/fines?toast=void_reason");
    expect(JSON.stringify(db.tables)).toBe(before);
    expect(audits("expense_voided")).toHaveLength(0);
    expect(audits("fine_voided")).toHaveLength(0);
  });

  it("exactly 500 characters is accepted", async () => {
    await expect(expenses.voidExpense(fd({ id: EXP, reason: "b".repeat(500) }))).rejects.toThrow("toast=voided");
    expect(exp().void_reason).toHaveLength(500);
  });

  it("foreign or unknown id → not_found, untouched, nothing logged", async () => {
    db.tables.expenses.push({ id: "e-foreign", business_id: OTHER, amount_cents: 1 });
    db.tables.traffic_fines.push({ id: "f-foreign", business_id: OTHER, amount_cents: 1, status: "new" });
    const before = JSON.stringify(db.tables);
    await expect(expenses.voidExpense(fd({ id: "e-foreign", reason: "x" }))).rejects.toThrow("REDIRECT:/expenses?toast=not_found");
    await expect(fines.voidFine(fd({ id: "f-foreign", reason: "x" }))).rejects.toThrow("REDIRECT:/fines?toast=not_found");
    await expect(expenses.voidExpense(fd({ id: "00000000-0000-4000-8000-000000000999", reason: "x" }))).rejects.toThrow("toast=not_found");
    expect(JSON.stringify(db.tables)).toBe(before);
    expect(audits("expense_voided")).toHaveLength(0);
  });

  it("voiding twice keeps the first who/when/why", async () => {
    await expect(expenses.voidExpense(fd({ id: EXP, reason: "first" }))).rejects.toThrow("toast=voided");
    const first = { ...exp() };
    await expect(expenses.voidExpense(fd({ id: EXP, reason: "second" }))).rejects.toThrow("REDIRECT:/expenses?toast=already_voided");
    expect(exp()).toEqual(first);
    expect(audits("expense_voided")).toHaveLength(1);
  });

  it("the old delete actions are gone", () => {
    expect((expenses as any).deleteExpense).toBeUndefined();
    expect((fines as any).deleteFine).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
describe("invoices — finance.write", () => {
  it("owner issues the next number once; a second call keeps it", async () => {
    db.tables.rentals.push({ id: "r-old", business_id: BIZ, invoice_no: 7 });
    expect(await invoice.issueInvoice(R)).toEqual({ ok: true });
    expect(rental().invoice_no).toBe(8);
    expect(await invoice.issueInvoice(R)).toEqual({ ok: true });
    expect(rental().invoice_no).toBe(8);
    expect(audits("invoice_issued")).toHaveLength(1);
  });

  it("agent → refused, no number", async () => {
    who.role = "staff";
    expect(await invoice.issueInvoice(R)).toEqual({ ok: false, error: AUTHZ_ERROR_KEYS.FORBIDDEN });
    expect(rental().invoice_no).toBeNull();
    await expect(invoices.issueFromRegister(fd({ rental_id: R }))).rejects.toThrow("REDIRECT:/invoices?toast=forbidden");
  });

  it("foreign rental → not found, untouched", async () => {
    expect(await invoice.issueInvoice(R_FOREIGN)).toEqual({ ok: false, error: AUTHZ_ERROR_KEYS.NOT_FOUND });
    expect(db.tables.rentals.find((r) => r.id === R_FOREIGN)!.invoice_no).toBeNull();
    await expect(invoices.issueFromRegister(fd({ rental_id: R_FOREIGN }))).rejects.toThrow("REDIRECT:/invoices?toast=failed");
  });
});

// ---------------------------------------------------------------------------
describe("setRevenueGoal — finance.write", () => {
  it("agent → refused", async () => {
    who.role = "staff";
    expect(await goal.setRevenueGoal({}, fd({ target: "8000" }))).toEqual({ error: AUTHZ_ERROR_KEYS.FORBIDDEN });
  });
  it("junk / negative target → error, not silently cleared", async () => {
    expect(await goal.setRevenueGoal({}, fd({ target: "-5" }))).toEqual({ error: "Enter a valid amount." });
    expect(await goal.setRevenueGoal({}, fd({ target: "abc" }))).toEqual({ error: "Enter a valid amount." });
  });
  it("owner sets it", async () => {
    expect(await goal.setRevenueGoal({}, fd({ target: "8000" }))).toEqual({ ok: true });
    expect(db.tables.businesses[0].monthly_revenue_target_cents).toBe(800000);
  });
});
