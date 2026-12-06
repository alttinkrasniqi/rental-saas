// QA (Teuta) — SEC-02 phase D adversarial tests. Harness copied from money-actions.test.ts.
// money, expenses, fines, invoices, revenue goal, and the owner-only hard deletes.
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
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => query(t) }) }));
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
      { id: CAR, business_id: BIZ, status: "RESERVED" },
      { id: CAR_FOREIGN, business_id: OTHER, status: "RESERVED" },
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
  seed();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

import { parseAmountCents, parseOptionalAmountCents } from "./money-rules";

const EXP_FOREIGN = "88888888-8888-4888-8888-000000000000";
const FINE_FOREIGN = "99999999-9999-4999-8999-000000000000";
const RAW = /raw db text|boom|23514|XX000/;
const total = () => pays().reduce((s, p) => s + p.amount_cents, 0);

describe("QA-D parser — adversarial strings", () => {
  it.each([
    ["10.005", 1001], // half a cent: documents rounding (browser step=0.01 blocks it anyway)
    [" 10 ", 1000],
    ["10,50", 1050],
    ["10.50", 1050],
    ["1000000", 100_000_000],
  ])("%j → %i cents", (v, c) => expect(parseAmountCents(v)).toEqual({ ok: true, cents: c }));

  it.each(["-0", "Infinity", "-Infinity", "1e400", "99999999999999999999", "1000000.01", "１０"])("%j → refused", (v) => {
    expect(parseAmountCents(v).ok).toBe(false);
  });

  it("number inputs (type=number step=0.01) can also send these valid floating-point strings", () => {
    // HTML 'valid floating-point number': '.5', '1e3', '1E3', '1.5e2' are all sendable by a browser.
    const sendable = [".5", "1e3", "1E3", "1.5e2"];
    const refused = sendable.filter((v) => !parseAmountCents(v).ok);
    expect(refused).toEqual([]); // QA-D-2 fixed: all accepted
    expect(parseAmountCents("1.5e2")).toEqual({ ok: true, cents: 15000 });
    expect(parseAmountCents(".5")).toEqual({ ok: true, cents: 50 });
  });

  it("optional parser: '-0' / 'Infinity' refused, whitespace-only = 0", () => {
    expect(parseOptionalAmountCents("-0").ok).toBe(false);
    expect(parseOptionalAmountCents("Infinity").ok).toBe(false);
    expect(parseOptionalAmountCents("   ")).toEqual({ ok: true, cents: 0 });
  });
});

describe("QA-D refunds — races, drift, rollback", () => {
  beforeEach(() => seed({ paid: 10000 }));

  it("two refunds of 60 racing on 100 paid → exactly one succeeds", async () => {
    const res = await Promise.allSettled([
      rentals.recordRefund(fd({ rental_id: R, amount: "60" })),
      rentals.recordRefund(fd({ rental_id: R, amount: "60" })),
    ]);
    const msgs = res.map((r) => String((r as PromiseRejectedResult).reason?.message));
    expect(msgs.filter((m) => m.endsWith("toast=refund"))).toHaveLength(1);
    expect(msgs.filter((m) => m.endsWith("toast=refund_over"))).toHaveLength(1);
    expect(total()).toBe(4000);
    expect(rental().paid_cents).toBe(4000);
  });

  it("three refunds of 40 racing on 100 paid → never more than 100 refunded", async () => {
    await Promise.allSettled([1, 2, 3].map(() => rentals.recordRefund(fd({ rental_id: R, amount: "40" }))));
    expect(total()).toBeGreaterThanOrEqual(0);
    expect(rental().paid_cents).toBe(total());
  });

  // Drifted cache (paid_cents 200 vs ledger 100) AND two refunds at the same instant:
  // both read the ledger before either line is written. QA-D-1 (P3).
  it.fails("drift + race: two refunds of 60 must not exceed net paid of 100 (QA-D-1, known gap)", async () => {
    rental().paid_cents = 20000;
    await Promise.allSettled([
      rentals.recordRefund(fd({ rental_id: R, amount: "60" })),
      rentals.recordRefund(fd({ rental_id: R, amount: "60" })),
    ]);
    expect(total()).toBeGreaterThanOrEqual(0);
  });

  it("cache LOWER than ledger (50 vs 100) → cap is 50", async () => {
    rental().paid_cents = 5000;
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "50.01" }))).rejects.toThrow("toast=refund_over");
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "50" }))).rejects.toThrow("toast=refund");
  });

  it("refund line insert fails → paid total restored, no line, no audit, no raw text", async () => {
    db.failInsert.add("payments");
    const err = await rentals.recordRefund(fd({ rental_id: R, amount: "30" })).catch((e) => e);
    expect(String(err.message)).toBe(`REDIRECT:${back}?toast=failed`);
    expect(rental().paid_cents).toBe(10000);
    expect(pays()).toHaveLength(1);
    expect(audits("refund_recorded")).toHaveLength(0);
  });

  it("ledger read fails → failed toast, nothing reserved", async () => {
    db.failSelect.add("payments");
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "30" }))).rejects.toThrow(`REDIRECT:${back}?toast=failed`);
    expect(rental().paid_cents).toBe(10000);
  });

  it.each(["2026-02-30", "garbage", "2026-12-05T00:00", "05/12/2026", "'; drop table payments;--"])(
    "payment/refund date %j → invalid_date, nothing written",
    async (paid_on) => {
      await expect(rentals.recordPayment(fd({ rental_id: R, amount: "5", paid_on }))).rejects.toThrow("toast=invalid_date");
      await expect(rentals.recordRefund(fd({ rental_id: R, amount: "5", paid_on }))).rejects.toThrow("toast=invalid_date");
      expect(pays()).toHaveLength(1);
      expect(rental().paid_cents).toBe(10000);
    }
  );

  it("refund with forged kind is normalised to 'refund' and still capped", async () => {
    await expect(rentals.recordRefund(fd({ rental_id: R, amount: "10", kind: "payment" }))).rejects.toThrow("toast=refund");
    expect(pays().at(-1)).toMatchObject({ kind: "refund", amount_cents: -1000 });
  });
});

describe("QA-D deposits and cancel", () => {
  it("return exactly the held deposit → ok; then 0.01 more → deposit_over", async () => {
    seed({ deposit: 20000 });
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "200", kind: "return" }))).rejects.toThrow("toast=deposit");
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "0.01", kind: "deduction" }))).rejects.toThrow("toast=deposit_over");
    expect(deps()).toHaveLength(1);
  });

  it("no deposit held → any return refused", async () => {
    seed();
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "1", kind: "return" }))).rejects.toThrow("toast=deposit_over");
  });

  it("deposit insert fails → failed toast, no row, no audit", async () => {
    seed({ deposit: 20000 });
    db.failInsert.add("deposit_transactions");
    await expect(rentals.moveDeposit(fd({ rental_id: R, amount: "10", kind: "return" }))).rejects.toThrow("toast=failed");
    expect(deps()).toHaveLength(0);
    expect(audits("deposit_returned")).toHaveLength(0);
  });

  it("agent: cancel booking with deposit but no payments → cancel_paid", async () => {
    seed({ deposit: 5000 });
    who.role = "staff";
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=cancel_paid");
    expect(rental().status).toBe("RESERVED");
  });

  it("agent with rentals.void switched on → can cancel a paid booking", async () => {
    seed({ paid: 5000 });
    who.role = "staff";
    who.overrides = { "rentals.void": true };
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=saved");
    expect(rental().status).toBe("CANCELLED");
  });

  it.each(["COMPLETED", "CANCELLED"])("owner cannot cancel %s (vehicle status untouched)", async (status) => {
    seed({ status });
    await expect(rentals.cancelRental(fd({ id: R, reason: "client called" }))).rejects.toThrow("toast=not_cancellable");
    expect(db.tables.vehicles[0].status).toBe("RESERVED");
  });
});

describe("QA-D tenant isolation — ids from business B on every money action", () => {
  beforeEach(() => {
    seed({ paid: 10000, deposit: 5000 });
    db.tables.expenses.push({ id: EXP_FOREIGN, business_id: OTHER, amount_cents: 100 });
    db.tables.traffic_fines.push({ id: FINE_FOREIGN, business_id: OTHER, amount_cents: 100, status: "new" });
  });

  it("every action refuses a foreign id and writes nothing", async () => {
    const snapshot = JSON.stringify(db.tables);
    await expect(rentals.recordPayment(fd({ rental_id: R_FOREIGN, amount: "5" }))).rejects.toThrow("toast=not_found");
    await expect(rentals.recordRefund(fd({ rental_id: R_FOREIGN, amount: "5" }))).rejects.toThrow("toast=not_found");
    await expect(rentals.moveDeposit(fd({ rental_id: R_FOREIGN, amount: "5", kind: "return" }))).rejects.toThrow("toast=not_found");
    await expect(rentals.cancelRental(fd({ id: R_FOREIGN, reason: "client called" }))).rejects.toThrow("toast=not_found");
    await expect(expenses.addExpense(fd({ amount: "5", expense_date: "2026-12-01", vehicle_id: CAR_FOREIGN }))).rejects.toThrow("toast=not_found");
    await expect(expenses.voidExpense(fd({ id: EXP_FOREIGN, reason: "x" }))).rejects.toThrow("toast=not_found");
    await expect(fines.addFine(fd({ amount: "5", fine_date: "2026-12-01", vehicle_id: CAR_FOREIGN }))).rejects.toThrow("toast=not_found");
    await expect(fines.setFineStatus(fd({ id: FINE_FOREIGN, status: "paid" }))).rejects.toThrow("toast=not_found");
    await expect(fines.voidFine(fd({ id: FINE_FOREIGN, reason: "x" }))).rejects.toThrow("toast=not_found");
    expect(await invoice.issueInvoice(R_FOREIGN)).toMatchObject({ ok: false });
    expect(JSON.stringify(db.tables)).toBe(snapshot);
  });

  it("a non-uuid rental id never lands in the redirect path", async () => {
    await expect(rentals.recordPayment(fd({ rental_id: "../../evil?x=", amount: "5" }))).rejects.toThrow("REDIRECT:/rentals?toast=not_found");
  });
});

describe("QA-D role matrix — owner regression, manager defaults, agent defaults + switch-on", () => {
  const actions: [string, string, () => Promise<unknown>][] = [
    ["payments.record", "toast=payment", () => rentals.recordPayment(fd({ rental_id: R, amount: "5" }))],
    ["payments.refund", "toast=refund", () => rentals.recordRefund(fd({ rental_id: R, amount: "5" }))],
    ["payments.refund", "toast=deposit", () => rentals.moveDeposit(fd({ rental_id: R, amount: "5", kind: "return" }))],
    ["finance.write", "toast=created", () => expenses.addExpense(fd({ amount: "5", expense_date: "2026-12-01" }))],
    ["finance.write", "toast=created", () => fines.addFine(fd({ amount: "5", fine_date: "2026-12-01" }))],
  ];
  beforeEach(() => seed({ paid: 10000, deposit: 5000 }));

  it.each(["owner", "manager"])("%s can do every money action by default", async (role) => {
    who.role = role;
    for (const [, ok, run] of actions) await expect(run()).rejects.toThrow(ok);
    expect(await goal.setRevenueGoal({}, fd({ target: "100" }))).toEqual({ ok: true });
    expect(await invoice.issueInvoice(R)).toEqual({ ok: true });
  });

  it("agent defaults: record payment yes; refund, deposit, finance writes no", async () => {
    who.role = "staff";
    const got = [];
    for (const [, , run] of actions) got.push(String(((await run().catch((e) => e)) as Error).message).split("toast=")[1]);
    expect(got).toEqual(["payment", "forbidden", "forbidden", "forbidden", "forbidden"]);
  });

  it.each([
    [1, { "payments.refund": true }],
    [2, { "payments.refund": true }],
    [3, { finance: true, "finance.write": true }],
    [4, { finance: true, "finance.write": true }],
  ])("agent: per-person switch-on restores action #%i", async (i, ov) => {
    who.role = "staff";
    who.overrides = ov;
    const [, ok, run] = actions[i as number];
    await expect(run()).rejects.toThrow(ok);
  });

  it("owner: voiding keeps the row (DAT-01 2b replaced the hard delete)", async () => {
    await expect(expenses.voidExpense(fd({ id: EXP, reason: "dup" }))).rejects.toThrow("toast=voided");
    expect(db.tables.expenses.find((e) => e.id === EXP)).toMatchObject({ void_reason: "dup" });
    expect(audits("expense_voided")).toHaveLength(1);
    expect(audits("expense_deleted")).toHaveLength(0);
  });
});

describe("QA-D no raw DB text reaches the user", () => {
  it("insert failures on every money write produce only toast keys", async () => {
    seed({ paid: 10000, deposit: 5000 });
    for (const t of ["payments", "deposit_transactions", "expenses", "traffic_fines"]) db.failInsert.add(t);
    const outs = await Promise.all([
      rentals.recordPayment(fd({ rental_id: R, amount: "5" })).catch((e) => e.message),
      rentals.recordRefund(fd({ rental_id: R, amount: "5" })).catch((e) => e.message),
      rentals.moveDeposit(fd({ rental_id: R, amount: "5", kind: "return" })).catch((e) => e.message),
      expenses.addExpense(fd({ amount: "5", expense_date: "2026-12-01" })).catch((e) => e.message),
      fines.addFine(fd({ amount: "5", fine_date: "2026-12-01" })).catch((e) => e.message),
    ]);
    for (const o of outs) {
      expect(String(o)).toMatch(/toast=failed$/);
      expect(String(o)).not.toMatch(RAW);
    }
  });

  it("audit metadata of money actions carries no client name / phone / email", async () => {
    seed({ paid: 10000, deposit: 5000 });
    await rentals.recordPayment(fd({ rental_id: R, amount: "5", method: "CASH" })).catch(() => {});
    await rentals.recordRefund(fd({ rental_id: R, amount: "5" })).catch(() => {});
    await rentals.moveDeposit(fd({ rental_id: R, amount: "5", kind: "return", reason: "Dëmtim" })).catch(() => {});
    const keys = new Set(db.audit.flatMap((a) => Object.keys(a.metadata ?? {})));
    for (const k of keys) expect(k).not.toMatch(/name|phone|email|client/i);
  });
});
