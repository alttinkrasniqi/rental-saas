// SEC-02 phase A — mocked server tests for authorize() (plan §4.8): the Supabase
// client is stubbed; no database, no network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Filters = Record<string, string>;
type Handler = (table: string, filters: Filters, single: boolean) => { data: unknown; error: unknown };

const state: { user: { id: string } | null; authError: unknown; handler: Handler; calls: { table: string; filters: Filters }[] } = {
  user: null,
  authError: null,
  handler: () => ({ data: null, error: null }),
  calls: [],
};

function chain(table: string) {
  const filters: Filters = {};
  const run = (single: boolean) => {
    state.calls.push({ table, filters: { ...filters } });
    return Promise.resolve(state.handler(table, filters, single));
  };
  const q: any = {
    select: () => q,
    eq: (col: string, val: string) => {
      filters[col] = val;
      return q;
    },
    maybeSingle: () => run(true),
    then: (res: any, rej: any) => run(false).then(res, rej),
  };
  return q;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: state.authError }) },
    from: (t: string) => chain(t),
  }),
}));

const logAudit = vi.fn(async (_input: unknown) => {});
vi.mock("@/lib/audit", () => ({ logAudit: (input: unknown) => logAudit(input) }));

import { authorize, AuthzError, isAuthzError } from "./authorize";

const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BIZ = "11111111-1111-4111-8111-111111111111";
const BIZ2 = "22222222-2222-4222-8222-222222222222";
const CAR = "33333333-3333-4333-8333-333333333333";
const FOREIGN_CAR = "44444444-4444-4444-8444-444444444444";

type World = {
  memberships?: unknown[] | null;
  owned?: { id: string }[];
  business?: Record<string, unknown> | null;
  roleDefaults?: unknown[];
  vehicles?: { id: string; business_id: string }[];
  fail?: string; // table whose query errors
};

function world(w: World) {
  state.handler = (table, f) => {
    if (w.fail === table) return { data: null, error: { message: "boom" } };
    switch (table) {
      case "business_memberships":
        return { data: w.memberships === undefined ? [] : w.memberships, error: null };
      case "businesses":
        if (f.owner_id) return { data: w.owned ?? [], error: null };
        return { data: w.business === undefined ? { id: f.id, name: "Biz", owner_id: UID } : w.business, error: null };
      case "role_permissions":
        return { data: w.roleDefaults ?? [], error: null };
      case "vehicles": {
        const row = (w.vehicles ?? []).find((v) => v.id === f.id && v.business_id === f.business_id);
        return { data: row ? { id: row.id } : null, error: null };
      }
      default:
        return { data: null, error: null };
    }
  };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ALLOWED";
  } catch (e) {
    if (isAuthzError(e)) return e.code;
    throw e;
  }
}

beforeEach(() => {
  state.user = { id: UID };
  state.authError = null;
  state.calls = [];
  logAudit.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("authorize() — who is asking", () => {
  it("no user → UNAUTHENTICATED", async () => {
    state.user = null;
    world({});
    expect(await codeOf(authorize("rentals"))).toBe("UNAUTHENTICATED");
  });
  it("auth error → UNAUTHENTICATED (never allowed)", async () => {
    state.authError = { message: "jwt expired" };
    world({ memberships: [{ business_id: BIZ, role: "owner", permissions: null }] });
    expect(await codeOf(authorize("member"))).toBe("UNAUTHENTICATED");
  });
  it("throws a real AuthzError whose message is the code", async () => {
    state.user = null;
    world({});
    await expect(authorize("rentals")).rejects.toBeInstanceOf(AuthzError);
    await expect(authorize("rentals")).rejects.toThrow("UNAUTHENTICATED");
  });
});

describe("authorize() — tenant", () => {
  it("owner membership → allowed, context filled from the resolver", async () => {
    world({ memberships: [{ business_id: BIZ, role: "owner", permissions: null }] });
    const ctx = await authorize("owner", { action: "test" });
    expect(ctx).toMatchObject({ userId: UID, businessId: BIZ, role: "owner", viaOwnerFallback: false });
    expect(ctx.business.id).toBe(BIZ);
    // reads the membership for THIS user, without limit
    expect(state.calls[0]).toEqual({ table: "business_memberships", filters: { user_id: UID } });
  });
  it("owner_id fallback when no membership rows", async () => {
    world({ memberships: [], owned: [{ id: BIZ }] });
    const ctx = await authorize("finance.write");
    expect(ctx).toMatchObject({ businessId: BIZ, role: "owner", viaOwnerFallback: true });
  });
  it("two memberships → AMBIGUOUS_MEMBERSHIP, even for self", async () => {
    world({
      memberships: [
        { business_id: BIZ, role: "owner", permissions: null },
        { business_id: BIZ2, role: "staff", permissions: null },
      ],
    });
    expect(await codeOf(authorize("member"))).toBe("AMBIGUOUS_MEMBERSHIP");
    expect(await codeOf(authorize("self"))).toBe("AMBIGUOUS_MEMBERSHIP");
  });
  it("no business → NO_BUSINESS, but self is allowed", async () => {
    world({ memberships: [], owned: [] });
    expect(await codeOf(authorize("member"))).toBe("NO_BUSINESS");
    const self = await authorize("self");
    expect(self).toMatchObject({ userId: UID, businessId: null, business: null, role: null });
  });
  it("membership query error → CHECK_FAILED", async () => {
    world({ fail: "business_memberships" });
    expect(await codeOf(authorize("member"))).toBe("CHECK_FAILED");
    expect(await codeOf(authorize("self"))).toBe("CHECK_FAILED");
  });
  it("membership query returns null data → CHECK_FAILED", async () => {
    world({ memberships: null });
    expect(await codeOf(authorize("member"))).toBe("CHECK_FAILED");
  });
  it("business row missing or erroring → CHECK_FAILED", async () => {
    world({ memberships: [{ business_id: BIZ, role: "owner", permissions: null }], business: null });
    expect(await codeOf(authorize("owner"))).toBe("CHECK_FAILED");
    world({ memberships: [{ business_id: BIZ, role: "owner", permissions: null }], fail: "businesses" });
    expect(await codeOf(authorize("owner"))).toBe("CHECK_FAILED");
  });
  it("role defaults query error → CHECK_FAILED for non-owners", async () => {
    world({ memberships: [{ business_id: BIZ, role: "staff", permissions: null }], fail: "role_permissions" });
    expect(await codeOf(authorize("rentals"))).toBe("CHECK_FAILED");
  });
});

describe("authorize() — decisions and logging", () => {
  it("agent: rentals yes, refund no (FORBIDDEN, logged), owner-only no (OWNER_ONLY)", async () => {
    world({ memberships: [{ business_id: BIZ, role: "staff", permissions: null }] });
    expect(await codeOf(authorize("rentals"))).toBe("ALLOWED");
    expect(await codeOf(authorize("payments.refund", { action: "recordRefund" }))).toBe("FORBIDDEN");
    expect(logAudit).toHaveBeenCalledWith({
      action: "permission_denied",
      userId: UID,
      businessId: BIZ,
      metadata: { action: "recordRefund", capability: "payments.refund", code: "FORBIDDEN" },
    });
    expect(await codeOf(authorize("owner"))).toBe("OWNER_ONLY");
    expect(logAudit).toHaveBeenCalledTimes(2);
  });
  it("console.warn carries no email or name", async () => {
    world({ memberships: [{ business_id: BIZ, role: "staff", permissions: null }] });
    await codeOf(authorize("finance"));
    const logged = JSON.stringify((console.warn as any).mock.calls);
    expect(logged).toContain("FORBIDDEN");
    expect(logged).not.toContain(UID);
  });
  it("not logged to the activity log for non-permission refusals", async () => {
    world({ fail: "business_memberships" });
    await codeOf(authorize("rentals"));
    expect(logAudit).not.toHaveBeenCalled();
  });
  it("per-person override and stored role defaults are applied", async () => {
    world({
      memberships: [{ business_id: BIZ, role: "staff", permissions: { "payments.refund": true } }],
      roleDefaults: [{ role: "staff", permissions: { rentals: true, cars: true } }],
    });
    expect(await codeOf(authorize("payments.refund"))).toBe("ALLOWED");
    expect(await codeOf(authorize("cars"))).toBe("ALLOWED");
    expect(await codeOf(authorize("clients"))).toBe("FORBIDDEN");
  });
  it("any-of", async () => {
    world({ memberships: [{ business_id: BIZ, role: "staff", permissions: null }] });
    expect(await codeOf(authorize(["cars", "clients"]))).toBe("ALLOWED");
    expect(await codeOf(authorize(["cars", "finance"]))).toBe("FORBIDDEN");
  });
  it("ctx.can answers from the same data", async () => {
    world({ memberships: [{ business_id: BIZ, role: "staff", permissions: null }] });
    const ctx = await authorize("rentals");
    expect(ctx.can("payments.record")).toBe(true);
    expect(ctx.can("rentals.void")).toBe(false);
    expect(ctx.can("owner")).toBe(false);
  });
  it("unknown or empty capability → refused before any query", async () => {
    world({ memberships: [{ business_id: BIZ, role: "owner", permissions: null }] });
    expect(await codeOf(authorize("calendar" as any))).toBe("FORBIDDEN");
    expect(await codeOf(authorize([] as any))).toBe("FORBIDDEN");
    expect(state.calls).toHaveLength(0);
  });
  it("reads fresh data on every call (no caching)", async () => {
    world({ memberships: [{ business_id: BIZ, role: "manager", permissions: null }] });
    expect(await codeOf(authorize("finance.write"))).toBe("ALLOWED");
    world({ memberships: [{ business_id: BIZ, role: "staff", permissions: null }] });
    expect(await codeOf(authorize("finance.write"))).toBe("FORBIDDEN");
    world({ memberships: [] });
    expect(await codeOf(authorize("member"))).toBe("NO_BUSINESS");
  });
  it("an unexpected exception → CHECK_FAILED", async () => {
    state.handler = () => {
      throw new Error("network down");
    };
    expect(await codeOf(authorize("member"))).toBe("CHECK_FAILED");
  });
});

describe("ctx.assertOwns", () => {
  const setup = () =>
    world({
      memberships: [{ business_id: BIZ, role: "owner", permissions: null }],
      vehicles: [
        { id: CAR, business_id: BIZ },
        { id: FOREIGN_CAR, business_id: BIZ2 },
      ],
    });
  it("accepts an id of this business", async () => {
    setup();
    const ctx = await authorize("cars");
    await expect(ctx.assertOwns("vehicles", CAR)).resolves.toBeUndefined();
    expect(state.calls.at(-1)).toEqual({ table: "vehicles", filters: { id: CAR, business_id: BIZ } });
  });
  it("refuses another business's id → NOT_FOUND", async () => {
    setup();
    const ctx = await authorize("cars");
    expect(await codeOf(ctx.assertOwns("vehicles", FOREIGN_CAR))).toBe("NOT_FOUND");
  });
  it("refuses malformed ids without querying", async () => {
    setup();
    const ctx = await authorize("cars");
    const before = state.calls.length;
    for (const bad of ["", "1", "not-a-uuid", null, undefined, 5, { id: CAR }, `${CAR}' or '1'='1`]) {
      expect(await codeOf(ctx.assertOwns("vehicles", bad))).toBe("NOT_FOUND");
    }
    expect(state.calls.length).toBe(before);
  });
  it("refuses tables outside the whitelist → CHECK_FAILED", async () => {
    setup();
    const ctx = await authorize("cars");
    expect(await codeOf(ctx.assertOwns("business_memberships" as any, CAR))).toBe("CHECK_FAILED");
  });
  it("query error → CHECK_FAILED", async () => {
    setup();
    const ctx = await authorize("cars");
    world({ memberships: [], fail: "vehicles" });
    expect(await codeOf(ctx.assertOwns("vehicles", CAR))).toBe("CHECK_FAILED");
  });
});

// ---------------------------------------------------------------------------
// QA (independent, SEC-02 phase A review 2026-12-05): adversarial inputs.
describe("QA adversarial — authorize()", () => {
  it("prototype-ish capability names → FORBIDDEN before any query", async () => {
    world({ memberships: [{ business_id: BIZ, role: "owner", permissions: null }] });
    for (const cap of ["__proto__", "constructor", "toString", ["rentals", "__proto__"]]) {
      expect(await codeOf(authorize(cap as any))).toBe("FORBIDDEN");
    }
    expect(state.calls).toHaveLength(0);
  });

  it("assertOwns refuses non-whitelisted / prototype / injection-like table names without querying", async () => {
    world({ memberships: [{ business_id: BIZ, role: "owner", permissions: null }], vehicles: [{ id: CAR, business_id: BIZ }] });
    const ctx = await authorize("cars");
    const before = state.calls.length;
    for (const t of ["businesses", "audit_log", "business_memberships", "role_permissions", "__proto__", "constructor", "vehicles; drop table x", "Vehicles", "", null]) {
      expect(await codeOf(ctx.assertOwns(t as any, CAR))).toBe("CHECK_FAILED");
    }
    expect(state.calls.length).toBe(before);
  });

  it("a failing activity-log write cannot turn a refusal into an allow or a raw crash", async () => {
    world({ memberships: [{ business_id: BIZ, role: "staff", permissions: null }] });
    logAudit.mockImplementationOnce(async () => {
      throw new Error("audit insert failed");
    });
    let err: unknown;
    try {
      await authorize("payments.refund", { action: "recordRefund" });
    } catch (e) {
      err = e;
    }
    expect(isAuthzError(err)).toBe(true);
    // Still refused; note: the code degrades to CHECK_FAILED (see QA report D-3).
    expect(["FORBIDDEN", "CHECK_FAILED"]).toContain((err as AuthzError).code);
  });

  it("no user id, email or record id in any console.warn (deny + assertOwns paths)", async () => {
    world({
      memberships: [{ business_id: BIZ, role: "staff", permissions: { email: "agent@example.com" } }],
      vehicles: [{ id: FOREIGN_CAR, business_id: BIZ2 }],
    });
    await codeOf(authorize("finance", { action: "x" }));
    world({ memberships: [{ business_id: BIZ, role: "owner", permissions: null }], vehicles: [] });
    const ctx = await authorize("cars");
    await codeOf(ctx.assertOwns("vehicles", FOREIGN_CAR));
    const logged = JSON.stringify((console.warn as any).mock.calls);
    expect(logged).not.toContain(UID);
    expect(logged).not.toContain(FOREIGN_CAR);
    expect(logged).not.toContain("@");
  });

  it("membership row with malformed permissions → staff refused, owner unaffected", async () => {
    world({ memberships: [{ business_id: BIZ, role: "staff", permissions: "all" }] });
    expect(await codeOf(authorize("rentals"))).toBe("FORBIDDEN");
    world({ memberships: [{ business_id: BIZ, role: "owner", permissions: "all" }] });
    expect(await codeOf(authorize("finance.write"))).toBe("ALLOWED");
  });
});
