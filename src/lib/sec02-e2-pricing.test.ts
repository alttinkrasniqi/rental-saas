// SEC-02 phase E2 (M1-step2-plan §4.3 D-8, PDR-0008 D2b, PRD M1-01 AC12, QA-E-1/2/3/5,
// known issue #52): the server works out the price of create / edit / extend; a typed
// price is saved only with `pricing.override` AND a reason; updatePassword trusts the
// device only after a real reset link. In-memory Supabase stub with REAL range filters
// and the REAL decision table (authz.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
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

const session = { userId: UID as string | null, passwordUpdates: 0 };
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
  rateLimit: async (key: string) => ({ allowed: ![...limited].some((p) => key.startsWith(p)), retryAfter: 60 }),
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
const CREATED = /REDIRECT:\/rentals\/.+\?toast=created/;

describe("createRental — the server works out the standard price (plan §4.3)", () => {
  it("agent, honest form → standard price, nothing logged", async () => {
    who.role = "staff";
    await expect(rentals.createRental({}, createForm())).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ daily_rate_cents: 4500, total_cents: 13500 });
    expect(audits("price_override_blocked")).toHaveLength(0);
  });

  it.each<Record<string, string>>([{ daily_rate: "10", total: "30" }, { total: "1" }, { daily_rate: "1", total: "" }, { daily_rate: "99" }])(
    "agent without the switch types %o → ignored, standard price saved, tamper signal logged",
    async (over) => {
      who.role = "staff";
      await expect(rentals.createRental({}, createForm(over))).rejects.toThrow(CREATED);
      expect(created()).toMatchObject({ daily_rate_cents: 4500, total_cents: 13500 });
      expect(audits("price_override_blocked")).toEqual([
        expect.objectContaining({ entity: "rental", metadata: expect.objectContaining({ at: "create", calculated_total_cents: 13500 }) }),
      ]);
    },
  );

  it("week price and the price rule on the pickup day are applied by the server", async () => {
    who.role = "staff";
    await expect(rentals.createRental({}, createForm({ return_date: "2027-01-16", total: "" }))).rejects.toThrow(CREATED);
    expect(created().total_cents).toBe(25000); // 6 days → 1 week
    db.tables.rentals = db.tables.rentals.filter((r) => r.id === R);
    await expect(rentals.createRental({}, createForm({ pickup_date: "2027-07-10", return_date: "2027-07-12" }))).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ daily_rate_cents: 5400, total_cents: 10800 }); // summer +20%; another business's −90% ignored
  });

  it("owner types a different price → reason required (PRD AC12), nothing created", async () => {
    const r = await rentals.createRental({}, createForm({ total: "120" }));
    expect(r.error).toBe("Write a reason for the price change.");
    expect(db.tables.rentals).toHaveLength(1);
  });

  it("owner with a reason → saved as typed, logged with calculated/typed/reason", async () => {
    await expect(rentals.createRental({}, createForm({ total: "120", price_reason: "  Regular client  " }))).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ daily_rate_cents: 4500, total_cents: 12000 });
    expect(audits("price_overridden")).toEqual([
      expect.objectContaining({
        entity: "rental",
        entityId: created().id,
        metadata: expect.objectContaining({ at: "create", calculated_total_cents: 13500, typed_total_cents: 12000, reason: "Regular client" }),
      }),
    ]);
  });

  it("agent given pricing.override → same as owner (reason required, then saved)", async () => {
    who.role = "staff";
    who.overrides = { "pricing.override": true };
    expect((await rentals.createRental({}, createForm({ daily_rate: "40", total: "" }))).error).toBe("Write a reason for the price change.");
    await expect(rentals.createRental({}, createForm({ daily_rate: "40", total: "", price_reason: "long-time client" }))).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ daily_rate_cents: 4000, total_cents: 12000 });
  });

  it("discount code applies on the standard price (agent)", async () => {
    who.role = "staff";
    await expect(rentals.createRental({}, createForm({ promo_code: "TEN" }))).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ total_cents: 13500 - 1350, discount_cents: 1350 });
  });

  it("open-ended: total 0; agent's typed day price ignored", async () => {
    who.role = "staff";
    await expect(rentals.createRental({}, createForm({ open_ended: "on", daily_rate: "1", total: "" }))).rejects.toThrow(CREATED);
    expect(created()).toMatchObject({ open_ended: true, daily_rate_cents: 4500, total_cents: 0 });
    expect(audits("price_override_blocked")).toHaveLength(1);
  });

  it("#52: extras are priced from the catalog — a tampered price or name is ignored", async () => {
    who.role = "staff";
    const extras = JSON.stringify([{ id: EXTRA, name: "FREE", kind: "flat", unit_cents: 1, qty: 3, amount_cents: 1 }]);
    await expect(rentals.createRental({}, createForm({ extras_json: extras }))).rejects.toThrow(CREATED);
    expect(created().extras).toEqual([{ name: "GPS", kind: "per_day", unit_cents: 300, qty: 3, amount_cents: 900 }]);
    expect(created().total_cents).toBe(13500 + 900);
  });

  it("#52: an extra of another business / unknown / without id → refused, nothing created", async () => {
    for (const x of [[{ id: EXTRA_FOREIGN, qty: 1 }], [{ name: "GPS", unit_cents: 300, qty: 1 }], "nope"]) {
      const r = await rentals.createRental({}, createForm({ extras_json: typeof x === "string" ? x : JSON.stringify(x) }));
      expect(r.error).toBe("The extras have changed. Reload the page and try again.");
    }
    expect(db.tables.rentals).toHaveLength(1);
  });

  it("car prices unreadable → refused (fails closed, never a price of 0)", async () => {
    db.failSelect.add("price_rules");
    expect((await rentals.createRental({}, createForm())).error).toBe("Could not calculate the price. Please try again.");
    db.failSelect.clear();
    db.tables.vehicles.find((v) => v.id === CAR)!.daily_price_cents = null;
    expect((await rentals.createRental({}, createForm())).error).toBe("Could not calculate the price. Please try again.");
    expect(db.tables.rentals).toHaveLength(1);
  });

  it("maintenance block on the dates → refused (create)", async () => {
    const r = await rentals.createRental({}, createForm({ vehicle_id: CAR_BLOCKED, pickup_date: "2027-02-09", return_date: "2027-02-12" }));
    expect(r.error).toBe("This car is blocked for maintenance on those days. Pick different dates or another car.");
  });
});

// ---------------------------------------------------------------------------
const editForm = (over: Record<string, string> = {}) =>
  fd({
    id: R, client_id: CLIENT, vehicle_id: CAR,
    pickup_date: "2026-12-10", pickup_time: "09:00", return_date: "2026-12-13", return_time: "09:00",
    daily_rate: "40", total: "200", payment_method: "CASH", notes: "", ...over,
  });
const SAVED = `REDIRECT:/rentals/${R}?toast=saved`;

describe("updateRentalAction — calculated price for an edit (QA-E-1/2/3)", () => {
  it("agent moves the pickup day (same length) → the owner's agreed 200.00 is kept, no price log", async () => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ pickup_date: "2026-12-11", return_date: "2026-12-14" }))).rejects.toThrow(SAVED);
    expect(rental().total_cents).toBe(20000);
    expect(audits("rental_money_edited")).toHaveLength(0);
  });

  it("agent adds a day → 200.00 + 40.00 (the rental's own day price), logged before → after", async () => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ return_date: "2026-12-14", total: "240" }))).rejects.toThrow(SAVED);
    expect(rental().total_cents).toBe(24000);
    expect(audits("rental_money_edited")[0].metadata.total_cents).toEqual([20000, 24000]);
  });

  it("agent switches to another car → that car's standard price (3 × 60.00); typed total ignored", async () => {
    who.role = "staff";
    await expect(edit.updateRentalAction({}, editForm({ vehicle_id: CAR2, total: "1" }))).rejects.toThrow(SAVED);
    expect(rental()).toMatchObject({ vehicle_id: CAR2, daily_rate_cents: 6000, total_cents: 18000 });
    expect(audits("price_override_blocked")).toHaveLength(1);
  });

  it("owner ticks open-ended on a fixed rental → reason required; with reason → allowed and logged", async () => {
    expect((await edit.updateRentalAction({}, editForm({ open_ended: "on" }))).error).toBe("Write a reason for the price change.");
    expect(rental().open_ended).toBe(false);
    await expect(edit.updateRentalAction({}, editForm({ open_ended: "on", price_reason: "client unsure" }))).rejects.toThrow(SAVED);
    expect(rental()).toMatchObject({ open_ended: true, total_cents: 0 });
    expect(audits("price_overridden")).toHaveLength(1);
  });

  it("agent ticks open-ended → refused, refusal logged for the owner", async () => {
    who.role = "staff";
    const r = await edit.updateRentalAction({}, editForm({ open_ended: "on" }));
    expect(r.error).toMatch(/not allowed to change the price/);
    expect(audits("permission_denied")).toEqual([expect.objectContaining({ metadata: expect.objectContaining({ capability: "pricing.override" }) })]);
  });

  it("QA-E-3: edit onto a maintenance block → refused, nothing written", async () => {
    const before = JSON.stringify(rental());
    const r = await edit.updateRentalAction({}, editForm({ pickup_date: "2026-12-19", return_date: "2026-12-22", total: "" }));
    expect(r.error).toBe("This car is blocked for maintenance on those days. Pick different dates or another car.");
    expect(JSON.stringify(rental())).toBe(before);
  });

  it("another business's maintenance block on the same car id does not block", async () => {
    await expect(edit.updateRentalAction({}, editForm({ vehicle_id: CAR2, pickup_date: "2027-03-01", return_date: "2027-03-04", daily_rate: "60", total: "180" }))).rejects.toThrow(SAVED);
  });
});

// ---------------------------------------------------------------------------
describe("extendRental (QA-E-2: never replaces the agreed price, never shortens)", () => {
  const ext = (d: string, t = "09:00") => rentals.extendRental({}, fd({ rental_id: R, return_date: d, return_time: t }));

  it("agent extends by 2 days → 200.00 + 2 × 40.00 (agreed total kept)", async () => {
    who.role = "staff";
    await expect(ext("2026-12-15")).rejects.toThrow(SAVED);
    expect(rental().total_cents).toBe(28000);
    expect(audits("rental_money_edited")[0].metadata).toMatchObject({ at: "extend", total_cents: [20000, 28000] });
  });

  it.each(["2026-12-12", "2026-12-13"])("a return on or before the current one (%s) → refused for everyone, unchanged", async (d) => {
    const r = await ext(d);
    expect(r.error).toBe("The new return date must be after the current one. To shorten the rental, edit it.");
    expect(rental()).toMatchObject({ total_cents: 20000, return_at: local("2026-12-13", "09:00") });
  });

  it("extend onto a maintenance block → refused", async () => {
    const r = await ext("2026-12-22");
    expect(r.error).toBe("This car is blocked for maintenance on those days. Pick different dates or another car.");
    expect(rental().total_cents).toBe(20000);
  });

  it("open-ended rental → fixed return: days × day price + extras", async () => {
    Object.assign(rental(), { open_ended: true, total_cents: 0, return_at: rental().pickup_at, extras: [{ name: "GPS", kind: "flat", unit_cents: 500, qty: 1, amount_cents: 500 }] });
    await expect(ext("2026-12-14")).rejects.toThrow(SAVED);
    expect(rental()).toMatchObject({ open_ended: false, total_cents: 4 * 4000 + 500 });
  });
});

// ---------------------------------------------------------------------------
describe("updatePassword (QA-E-5)", () => {
  const pw = (over: Record<string, string> = {}) => fd({ password: "Kujdes-2026x", password2: "Kujdes-2026x", ...over });

  it("signed-in session WITHOUT the reset-link proof → password changed, device NOT trusted", async () => {
    await expect(auth.updatePassword({}, pw())).rejects.toThrow("REDIRECT:/dashboard");
    expect(session.passwordUpdates).toBe(1);
    expect(trusted).toEqual([]);
    expect(audits("password_changed")[0].metadata).toEqual({ via: "session" });
  });

  it("with a valid proof from /auth/confirm → device trusted once, proof removed", async () => {
    jar.set(RECOVERY_COOKIE, await createRecoveryToken(UID, "test-secret"));
    await expect(auth.updatePassword({}, pw())).rejects.toThrow("REDIRECT:/dashboard");
    expect(trusted).toEqual([UID]);
    expect(jar.has(RECOVERY_COOKIE)).toBe(false);
    expect(audits("password_changed")[0].metadata).toEqual({ via: "reset_link" });
  });

  it("proof of another user, a device token used as proof, or a forged proof → not trusted", async () => {
    for (const token of [
      await createRecoveryToken(UID2, "test-secret"),
      await createDeviceToken(UID, "test-secret", 30),
      await createRecoveryToken(UID, "other-secret"),
    ]) {
      jar.set(RECOVERY_COOKIE, token);
      await expect(auth.updatePassword({}, pw())).rejects.toThrow("REDIRECT:/dashboard");
    }
    expect(trusted).toEqual([]);
    expect(jar.has(DEVICE_COOKIE)).toBe(false);
  });

  it("rate-limited per IP and per user → refused before the password changes", async () => {
    limited.add("pwupdate:ip:");
    expect((await auth.updatePassword({}, pw())).error).toBe("RATE_LIMITED");
    limited.clear();
    limited.add("pwupdate:user:");
    expect((await auth.updatePassword({}, pw())).error).toBe("RATE_LIMITED");
    expect(session.passwordUpdates).toBe(0);
  });

  it("no session → the existing 'link expired' message (reset flow unchanged)", async () => {
    session.userId = null;
    expect((await auth.updatePassword({}, pw())).error).toMatch(/Linku ka skaduar/);
  });
});
