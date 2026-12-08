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

// ---------------------------------------------------------------------------
// QA (Teuta, 2026-12-06): adversarial proxy cases for SEC-02 phase F.
// Harness above is copied from proxy-access.test.ts (same stubs, same go()).

const ALL_OFF = {
  rentals: false, clients: false, cars: false, marketing: false,
  finance: false, website: false, settings: false, calendar: false,
};
const ALL_GATED_PAGES = [
  "/calendar", "/cars", "/cars/new", "/cars/x", "/cars/x/edit",
  "/clients", "/clients/new", "/clients/x", "/clients/x/edit",
  "/expenses", "/fines", "/invoices", "/loyalty", "/marketing", "/pricing",
  "/rentals", "/rentals/new", "/rentals/x", "/rentals/x/edit", "/rentals/x/handover",
  "/reports", "/reports/bookings", "/reports/cars", "/reports/clients", "/reports/maintenance",
  "/reports/payments", "/reports/pnl", "/reports/revenue",
  "/requests", "/reviews", "/settings", "/studio", "/team", "/website",
];

describe("QA: agent with every section off", () => {
  it("every gated page (incl. nested) → /dashboard", async () => {
    db.tables.business_memberships = [member("staff", ALL_OFF)];
    for (const p of ALL_GATED_PAGES) expect([p, await go(p)]).toEqual([p, "/dashboard"]);
  });
  it("trailing slash and query strings are still gated", async () => {
    db.tables.business_memberships = [member("staff", ALL_OFF)];
    for (const p of ["/cars/", "/cars/x/edit/", "/rentals?status=ACTIVE", "/reports/pnl?m=2026-01", "/team/"]) {
      // NextURL keeps the trailing-slash flag, so "/cars/" redirects to "/dashboard/"
      // ("/dashboard/" has no capability → allowed → no loop).
      expect([p, (await go(p))?.replace(/\/$/, "")]).toEqual([p, "/dashboard"]);
    }
  });
  it("redirect drops the query string (no data carried into /dashboard)", async () => {
    db.tables.business_memberships = [member("staff", ALL_OFF)];
    const res = await updateSession(new NextRequest(new URL("/clients?q=secret", "http://localhost")));
    expect(new URL(res.headers.get("location")!).search).toBe("");
  });
  it("RECORD: case variants and encoded paths are NOT matched by the proxy", async () => {
    db.tables.business_memberships = [member("staff", ALL_OFF)];
    const out: Record<string, string | null> = {};
    for (const p of ["/Cars", "/CARS/x", "/%63ars", "/cars%2Fx", "/%2Fcars"]) out[p] = await go(p);
    // Recorded behaviour; whether Next serves a page for these needs running-app verification.
    expect(out).toMatchSnapshot();
  });
  it("prefix over-match fails closed (/carsXYZ is treated as /cars)", async () => {
    db.tables.business_memberships = [member("staff", ALL_OFF)];
    expect(await go("/carsXYZ")).toBe("/dashboard");
  });
});

describe("QA: tenant edge cases", () => {
  it("owner + staff memberships in two businesses → refused on every gated page", async () => {
    db.tables.business_memberships = [member("owner"), member("staff", null, B2)];
    for (const p of ["/team", "/settings", "/rentals"]) expect(await go(p)).toBe("/dashboard");
  });
  it("membership in one business AND owner_id of another → membership wins, owner_id ignored", async () => {
    db.tables.business_memberships = [member("staff", ALL_OFF)];
    db.tables.businesses = [{ id: B2, owner_id: U }];
    expect(await go("/team")).toBe("/dashboard");
    expect(await go("/cars")).toBe("/dashboard");
  });
  it("unknown / empty / null role → refused", async () => {
    for (const role of ["admin", "", "Owner", "OWNER"]) {
      db.tables.business_memberships = [member(role)];
      expect([role, await go("/rentals")]).toEqual([role, "/dashboard"]);
    }
    db.tables.business_memberships = [{ user_id: U, business_id: B1, role: null, permissions: null }];
    expect(await go("/rentals")).toBe("/dashboard");
  });
  it("owner via owner_id only: /team and /settings open", async () => {
    db.tables.businesses = [{ id: B1, owner_id: U }];
    for (const p of ["/team", "/settings", "/reports/pnl", "/cars/x/edit"]) expect(await go(p)).toBeNull();
  });
  it("owner_id lookup error → /dashboard (not /onboarding)", async () => {
    db.failTables.add("businesses");
    expect(await go("/cars")).toBe("/dashboard");
  });
  it("no-business and unreadable users can reach both redirect targets (no loop)", async () => {
    db.tables.businesses = [];
    expect(await go("/cars")).toBe("/onboarding");
    expect(await go("/onboarding")).toBeNull();
    expect(await go("/dashboard")).toBeNull();
    expect(await go("/dashboard/")).toBeNull();
    db.failTables.add("business_memberships");
    expect(await go("/cars")).toBe("/dashboard");
    expect(await go("/dashboard")).toBeNull();
    expect(await go("/onboarding")).toBeNull();
  });
  it("public paths and cron untouched even when membership is unreadable", async () => {
    db.failTables.add("business_memberships");
    for (const p of ["/", "/s", "/s/demo", "/s/demo/review", "/api/cron/reminders", "/auth/confirm"]) {
      db.queries = [];
      expect([p, await go(p)]).toEqual([p, null]);
      expect(db.queries).toEqual([]);
    }
  });
  it("contract/authorization follow Rentals, invoice follows Finance, waitlist follows Clients (QA-F D-4, #30)", async () => {
    db.tables.business_memberships = [member("staff", ALL_OFF)];
    for (const p of ["/invoice/x", "/contract/x", "/authorization/x", "/waitlist"]) {
      expect([p, await go(p)]).toEqual([p, "/dashboard"]);
    }
    db.tables.business_memberships = [member("staff", { ...ALL_OFF, rentals: true })];
    for (const p of ["/contract/x", "/authorization/x"]) {
      expect([p, await go(p)]).toEqual([p, null]);
    }
    expect(await go("/invoice/x")).toBe("/dashboard");
    expect(await go("/waitlist")).toBe("/dashboard");
    db.tables.business_memberships = [member("staff", { ...ALL_OFF, finance: true })];
    expect(await go("/invoice/x")).toBeNull();
    expect(await go("/contract/x")).toBe("/dashboard");
    db.tables.business_memberships = [member("staff", { ...ALL_OFF, clients: true })];
    expect(await go("/waitlist")).toBeNull();
    expect(await go("/contract/x")).toBe("/dashboard");
    db.tables.business_memberships = [member("owner")];
    for (const p of ["/invoice/x", "/contract/x", "/authorization/x", "/waitlist"]) {
      expect([p, await go(p)]).toEqual([p, null]);
    }
  });
  it("look-alike paths are not caught by the new rules; personal pages stay ungated", async () => {
    db.tables.business_memberships = [member("staff", ALL_OFF)];
    for (const p of ["/invoicex", "/contracts", "/authorizations", "/waitlists", "/activityx", "/profile"]) {
      db.queries = [];
      expect([p, await go(p)]).toEqual([p, null]);
    }
  });
  // QA F2 (2026-12-06): gaps found in independent verification.
  it("QA F2: capability table for the newly gated paths (bare and nested)", () => {
    expect(capabilityForPath("/invoice")).toBe("finance");
    expect(capabilityForPath("/invoice/abc")).toBe("finance");
    expect(capabilityForPath("/invoices")).toBe("finance");
    expect(capabilityForPath("/contract")).toBe("rentals");
    expect(capabilityForPath("/authorization/abc")).toBe("rentals");
    expect(capabilityForPath("/waitlist")).toBe("clients");
    for (const p of ["/invoice-x", "/contractor", "/authorizationx", "/waitlistx", "/s/demo/contract/x"]) {
      expect([p, capabilityForPath(p)]).toEqual([p, null]);
    }
  });
  it("QA F2: built-in role defaults (no per-member overrides) — staff opens contract/auth/waitlist, not invoice; manager opens all", async () => {
    db.tables.business_memberships = [member("staff")];
    for (const p of ["/contract/x", "/authorization/x", "/waitlist"]) {
      expect([p, await go(p)]).toEqual([p, null]);
    }
    expect(await go("/invoice/x")).toBe("/dashboard");
    db.tables.business_memberships = [member("manager")];
    for (const p of ["/invoice/x", "/contract/x", "/authorization/x", "/waitlist"]) {
      expect([p, await go(p)]).toEqual([p, null]);
    }
  });
  it("QA F2: check failure on a newly gated path fails closed to /dashboard, and /dashboard itself is never gated (no loop)", async () => {
    db.tables.business_memberships = [member("staff")];
    db.failTables.add("role_permissions");
    for (const p of ["/invoice/x", "/contract/x", "/authorization/x", "/waitlist"]) {
      expect([p, await go(p)]).toEqual([p, "/dashboard"]);
    }
    db.queries = [];
    expect(await go("/dashboard")).toBeNull();
    expect(db.queries).toEqual([]);
  });
});
