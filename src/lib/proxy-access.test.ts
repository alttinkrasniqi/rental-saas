// SEC-02 phase F (M1-step2-plan §4.4 row F, ADR-0003 §5): the session proxy's
// section check uses the same tenant rule and decision as authorize().
// Runs the REAL updateSession() against a stubbed Supabase client, plus the
// pure decidePath() / capabilityForPath() table, and cross-checks the proxy's
// verdict against authorize() on the same data (navigation agrees with actions).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
const db: {
  user: { id: string } | null;
  tables: Record<string, Row[]>;
  failTables: Set<string>;
  queries: string[];
} = { user: null, tables: {}, failTables: new Set(), queries: [] };

function chain(table: string) {
  db.queries.push(table);
  const filters: [string, unknown][] = [];
  const result = () =>
    db.failTables.has(table)
      ? { data: null, error: { message: "boom" } }
      : { data: (db.tables[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v)), error: null };
  const q: any = {
    select: () => q,
    eq: (c: string, v: unknown) => (filters.push([c, v]), q),
    limit: () => q,
    maybeSingle: async () => {
      const r = result();
      if (r.error) return r;
      return { data: (r.data as Row[])[0] ?? null, error: null };
    },
    then: (res: any, rej: any) => Promise.resolve(result()).then(res, rej),
  };
  return q;
}
const client = () => ({
  auth: {
    getUser: async () => ({ data: { user: db.user }, error: null }),
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null }) },
  },
  from: (t: string) => chain(t),
});
vi.mock("@supabase/ssr", () => ({ createServerClient: () => client() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));

import { updateSession } from "./supabase/middleware";
import { capabilityForPath, decidePath, type Tenant } from "./authz";
import { authorize } from "./authorize";

const U = "11111111-1111-4111-8111-111111111111";
const B1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

async function go(path: string): Promise<string | null> {
  const res = await updateSession(new NextRequest(new URL(path, "http://localhost")));
  const loc = res.headers.get("location");
  return loc ? new URL(loc).pathname : null; // null = request passes through
}

function member(role: string, permissions: unknown = null, business_id = B1): Row {
  return { user_id: U, business_id, role, permissions };
}

const savedSecret = process.env.DEVICE_TOKEN_SECRET;
beforeEach(() => {
  delete process.env.DEVICE_TOKEN_SECRET;
  db.user = { id: U };
  db.tables = { businesses: [{ id: B1, owner_id: "someone-else", name: "B1" }] };
  db.failTables = new Set();
  db.queries = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  if (savedSecret === undefined) delete process.env.DEVICE_TOKEN_SECRET;
  else process.env.DEVICE_TOKEN_SECRET = savedSecret;
  vi.restoreAllMocks();
});

const GATED = ["/cars", "/clients/x", "/rentals/new", "/calendar", "/reports", "/marketing", "/website", "/settings", "/team"];

describe("proxy: owner", () => {
  it("owner by membership opens every section with ONE membership query", async () => {
    db.tables.business_memberships = [member("owner")];
    for (const p of GATED) {
      db.queries = [];
      expect(await go(p)).toBeNull();
      expect(db.queries).toEqual(["business_memberships"]);
    }
  });
  it("owner by owner_id fallback (no membership row) opens every section, including /team", async () => {
    db.tables.businesses = [{ id: B1, owner_id: U }];
    for (const p of GATED) expect(await go(p)).toBeNull();
    db.queries = [];
    await go("/team");
    expect(db.queries).toEqual(["business_memberships", "businesses"]);
  });
});

describe("proxy: manager", () => {
  it("built-in manager defaults: every section, but /team is owner-only", async () => {
    db.tables.business_memberships = [member("manager")];
    for (const p of GATED.filter((p) => p !== "/team")) expect(await go(p)).toBeNull();
    expect(await go("/team")).toBe("/dashboard");
  });
  it("a manager override cannot grant the owner-only /team", async () => {
    db.tables.business_memberships = [member("manager", { owner: true, team: true })];
    expect(await go("/team")).toBe("/dashboard");
  });
  it("non-owner costs membership + role_permissions (2 queries)", async () => {
    db.tables.business_memberships = [member("manager")];
    await go("/cars");
    expect(db.queries).toEqual(["business_memberships", "role_permissions"]);
  });
});

describe("proxy: agent (staff)", () => {
  it("built-in defaults: rentals + clients + calendar open; cars/finance/marketing/website/settings closed", async () => {
    db.tables.business_memberships = [member("staff")];
    for (const p of ["/rentals", "/requests", "/clients", "/calendar"]) expect(await go(p)).toBeNull();
    for (const p of ["/cars", "/reports", "/expenses", "/marketing", "/pricing", "/website", "/settings", "/team"]) {
      expect(await go(p)).toBe("/dashboard");
    }
  });
  it("override ON grants a section the role lacks", async () => {
    db.tables.business_memberships = [member("staff", { cars: true })];
    expect(await go("/cars")).toBeNull();
  });
  it("override OFF removes a section the role has", async () => {
    db.tables.business_memberships = [member("staff", { clients: false })];
    expect(await go("/clients")).toBe("/dashboard");
  });
  it("business role defaults apply (customised row is a complete list)", async () => {
    db.tables.business_memberships = [member("staff")];
    db.tables.role_permissions = [{ business_id: B1, role: "staff", permissions: { rentals: true, cars: true } }];
    expect(await go("/cars")).toBeNull();
    expect(await go("/clients")).toBe("/dashboard");
  });
  it("Calendar = Rentals: calendar follows the rentals section, not the legacy calendar key", async () => {
    db.tables.business_memberships = [member("staff", { rentals: false, calendar: true })];
    expect(await go("/calendar")).toBe("/dashboard");
    db.tables.business_memberships = [member("staff", { calendar: false })];
    expect(await go("/calendar")).toBeNull();
  });
  it("malformed overrides → refused", async () => {
    db.tables.business_memberships = [member("staff", { clients: "yes" })];
    expect(await go("/clients")).toBe("/dashboard");
  });
  it("unknown role → refused (no longer treated as staff)", async () => {
    db.tables.business_memberships = [member("viewer")];
    expect(await go("/rentals")).toBe("/dashboard");
  });
});

describe("proxy: tenant problems fail closed without loops", () => {
  it("member of two businesses → /dashboard (layout shows the 'more than one business' message)", async () => {
    db.tables.business_memberships = [member("owner"), member("staff", null, B2)];
    expect(await go("/cars")).toBe("/dashboard");
  });
  it("owner_id of two businesses and no membership → /dashboard", async () => {
    db.tables.businesses = [{ id: B1, owner_id: U }, { id: B2, owner_id: U }];
    expect(await go("/rentals")).toBe("/dashboard");
  });
  it("no business at all → /onboarding (not 'owner')", async () => {
    db.tables.businesses = [];
    expect(await go("/cars")).toBe("/onboarding");
    expect(await go("/team")).toBe("/onboarding");
  });
  it("membership unreadable → /dashboard (was: allowed)", async () => {
    db.failTables.add("business_memberships");
    expect(await go("/cars")).toBe("/dashboard");
  });
  it("role defaults unreadable → /dashboard", async () => {
    db.tables.business_memberships = [member("staff")];
    db.failTables.add("role_permissions");
    expect(await go("/rentals")).toBe("/dashboard");
  });
  it("redirect targets and verify screens are never gated (no loop), even when everything is unreadable", async () => {
    db.failTables.add("business_memberships");
    for (const p of ["/dashboard", "/onboarding", "/verify-device"]) {
      db.queries = [];
      expect(await go(p)).toBeNull();
      expect(db.queries).toEqual([]);
    }
    // /verify-2fa without MFA enrolled → /dashboard (unchanged MFA rule), no section query.
    db.queries = [];
    expect(await go("/verify-2fa")).toBe("/dashboard");
    expect(db.queries).toEqual([]);
  });
  it("ungated back-office pages make no membership query", async () => {
    db.tables.business_memberships = [member("staff")];
    for (const p of ["/profile", "/activity", "/waitlist", "/export"]) {
      db.queries = [];
      expect(await go(p)).toBeNull();
      expect(db.queries).toEqual([]);
    }
  });
});

describe("proxy: public paths and cron unchanged", () => {
  it("signed out: public paths pass, back office → /login", async () => {
    db.user = null;
    for (const p of ["/", "/s/demo", "/login", "/signup", "/forgot-password", "/auth/confirm", "/api/cron/reminders"]) {
      expect(await go(p)).toBeNull();
    }
    expect(await go("/cars")).toBe("/login");
    expect(await go("/api/other")).toBe("/login");
    expect(db.queries).toEqual([]);
  });
  it("signed in agent on public paths / cron: no section check, no query", async () => {
    db.tables.business_memberships = [member("staff")];
    for (const p of ["/s/demo", "/api/cron/reminders", "/auth/confirm"]) {
      db.queries = [];
      expect(await go(p)).toBeNull();
      expect(db.queries).toEqual([]);
    }
  });
});

describe("decidePath / capabilityForPath (pure)", () => {
  it("path table", () => {
    expect(capabilityForPath("/team")).toBe("owner");
    expect(capabilityForPath("/calendar")).toBe("rentals");
    expect(capabilityForPath("/invoices/1")).toBe("finance");
    expect(capabilityForPath("/loyalty")).toBe("marketing");
    expect(capabilityForPath("/dashboard")).toBeNull();
  });
  it("tenant kinds", () => {
    const inv: Tenant = { kind: "invalid" };
    expect(decidePath("/cars", inv, null)).toEqual({ allow: false, code: "CHECK_FAILED", to: "/dashboard" });
    expect(decidePath("/cars", { kind: "ambiguous", count: 2 }, null)).toEqual({ allow: false, code: "AMBIGUOUS_MEMBERSHIP", to: "/dashboard" });
    expect(decidePath("/cars", { kind: "none" }, null)).toEqual({ allow: false, code: "NO_BUSINESS", to: "/onboarding" });
    expect(decidePath("/profile", inv, null)).toEqual({ allow: true });
  });
});

describe("navigation agrees with actions (same data → same verdict as authorize)", () => {
  const cases: [string, Row[], Row[]][] = [
    ["owner", [member("owner")], []],
    ["manager", [member("manager")], []],
    ["staff", [member("staff")], []],
    ["staff +cars", [member("staff", { cars: true })], []],
    ["staff -clients", [member("staff", { clients: false })], []],
    ["staff custom role row", [member("staff")], [{ business_id: B1, role: "staff", permissions: { rentals: true, website: true } }]],
    ["two businesses", [member("owner"), member("staff", null, B2)], []],
  ];
  for (const [name, mems, rds] of cases) {
    it(name, async () => {
      db.tables.business_memberships = mems;
      db.tables.role_permissions = rds;
      for (const p of GATED) {
        const proxyAllows = (await go(p)) === null;
        const cap = capabilityForPath(p)!;
        let actionAllows = true;
        try {
          await authorize(cap as any, { action: "test" });
        } catch {
          actionAllows = false;
        }
        expect({ p, proxyAllows }).toEqual({ p, proxyAllows: actionAllows });
      }
    });
  }
});
