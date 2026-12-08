// QA (independent, PR 3.5): gap tests for SEC-04 / SEC-06 on top of the implementer's
// sec04-06-fail-closed.test.ts. Same stub harness (copied: vi.mock is per file).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
type AalMode = "none" | "pending" | "satisfied" | "error" | "throw" | "null" | "weird";

const U = "11111111-1111-4111-8111-111111111111";
const B1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SECRET = "test-device-secret-not-real";

const db: {
  user: { id: string; email?: string } | null;
  aal: AalMode;
  tables: Record<string, Row[]>;
  failTables: Set<string>;
  throwTables: Set<string>;
  queries: string[];
  signOuts: number;
  otpSent: number;
  factors: { id: string; status: string }[] | "error";
  unenrollFails: boolean;
  unenrolled: string[];
} = {
  user: null, aal: "none", tables: {}, failTables: new Set(), throwTables: new Set(), queries: [],
  signOuts: 0, otpSent: 0, factors: [], unenrollFails: false, unenrolled: [],
};

function chain(table: string) {
  db.queries.push(table);
  if (db.throwTables.has(table)) throw new Error("network down");
  const filters: [string, unknown][] = [];
  const result = () =>
    db.failTables.has(table)
      ? { data: null, error: { message: "boom" } }
      : { data: (db.tables[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v)), error: null };
  const q: any = {
    select: () => q,
    eq: (c: string, v: unknown) => (filters.push([c, v]), q),
    in: () => q,
    gte: () => q,
    order: () => q,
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

function aalResult() {
  switch (db.aal) {
    case "none": return { data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null };
    case "pending": return { data: { currentLevel: "aal1", nextLevel: "aal2" }, error: null };
    case "satisfied": return { data: { currentLevel: "aal2", nextLevel: "aal2" }, error: null };
    case "error": return { data: null, error: { message: "aal failed" } };
    case "null": return { data: null, error: null };
    case "weird": return { data: { currentLevel: null, nextLevel: "aal3" }, error: null };
    case "throw": throw new Error("aal threw");
  }
}

const client = () => ({
  auth: {
    getUser: async () => ({ data: { user: db.user }, error: null }),
    signInWithPassword: async () => ({ data: { user: db.user }, error: null }),
    signInWithOtp: async () => (db.otpSent++, { error: null }),
    signOut: async () => (db.signOuts++, { error: null }),
    mfa: {
      getAuthenticatorAssuranceLevel: async () => aalResult(),
      listFactors: async () =>
        db.factors === "error" ? { data: null, error: { message: "boom" } } : { data: { totp: db.factors }, error: null },
      unenroll: async ({ factorId }: { factorId: string }) => {
        if (db.unenrollFails) return { data: null, error: { message: "aal2 required" } };
        db.unenrolled.push(factorId);
        return { data: { id: factorId }, error: null };
      },
    },
  },
  from: (t: string) => chain(t),
});

const env = { cookie: "" as string, country: "" as string };
const audit: { action: string }[] = [];
const alerts: unknown[] = [];

vi.mock("@supabase/ssr", () => ({ createServerClient: () => client() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));
vi.mock("@/lib/audit", () => ({ logAudit: async (x: { action: string }) => void audit.push(x) }));
vi.mock("@/lib/ratelimit", () => ({
  rateLimit: async () => ({ allowed: true, retryAfter: 0 }),
  clientIp: async () => "203.0.113.1",
  retryMessage: () => "later",
}));
vi.mock("@/lib/notify", () => ({ notifySuspiciousLogin: async (x: unknown) => void alerts.push(x) }));
vi.mock("@/lib/device-trust", () => ({
  getGeo: async () => ({ ip: "203.0.113.1", country: env.country, city: "" }),
  trustCurrentDevice: async () => {},
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "mr_device" && env.cookie ? { value: env.cookie } : undefined), getAll: () => [] }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => (k: string) => k, getLocale: async () => "en" }));

import { updateSession } from "./supabase/middleware";
import { createDeviceToken } from "./device";
import { capabilityForPath, decidePath, type Tenant } from "./authz";
import { requiredPermissionForPath } from "./permissions";
import { countryStatusFrom, deviceRowTrusted, mfaStateFrom, readMfaState } from "./session-gates";
import { login } from "@/app/(auth)/actions";
import { disableTwoFactor } from "@/app/(app)/profile/security-actions";

async function go(path: string, cookie?: string): Promise<string | null> {
  const req = new NextRequest(new URL(path, "http://localhost"), cookie ? { headers: { cookie: `mr_device=${cookie}` } } : undefined);
  const res = await updateSession(req);
  const loc = res.headers.get("location");
  return loc ? new URL(loc).pathname : null; // null = request passes through
}

function member(role: string, permissions: unknown = null): Row {
  return { user_id: U, business_id: B1, role, permissions };
}

const savedSecret = process.env.DEVICE_TOKEN_SECRET;
beforeEach(() => {
  delete process.env.DEVICE_TOKEN_SECRET;
  db.user = { id: U, email: "owner@example.test" };
  db.aal = "none";
  db.tables = { businesses: [{ id: B1, owner_id: "someone-else", name: "B1", currency: "EUR" }], business_memberships: [member("owner")] };
  db.failTables = new Set();
  db.throwTables = new Set();
  db.queries = [];
  db.signOuts = 0;
  db.otpSent = 0;
  db.factors = [];
  db.unenrollFails = false;
  db.unenrolled = [];
  env.cookie = "";
  env.country = "";
  audit.length = 0;
  alerts.length = 0;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  if (savedSecret === undefined) delete process.env.DEVICE_TOKEN_SECRET;
  else process.env.DEVICE_TOKEN_SECRET = savedSecret;
  vi.restoreAllMocks();
});


// ---------------------------------------------------------------------------
describe("QA SEC-04: proxy getUser edge cases", () => {
  function withGetUser(fn: () => Promise<unknown>) {
    return async () => {
      const ssr = await import("@supabase/ssr");
      vi.spyOn(ssr, "createServerClient").mockImplementation((() => ({
        ...client(),
        auth: { ...client().auth, getUser: fn },
      })) as any);
    };
  }
  it("getUser returns an error WITH a user object → treated as signed out (/login)", async () => {
    await withGetUser(async () => ({ data: { user: { id: U } }, error: { message: "jwt expired" } }))();
    expect(await go("/cars")).toBe("/login");
    expect(await go("/activity")).toBe("/login");
  });
  it("getUser throwing never blocks public pages (booking site, login, cron, auth callback)", async () => {
    await withGetUser(async () => { throw new Error("auth down"); })();
    for (const p of ["/s/demo", "/s/demo/review", "/login", "/signup", "/forgot-password", "/auth/confirm", "/api/cron/reminders", "/"]) {
      expect([p, await go(p)]).toEqual([p, null]);
    }
  });
  it("getUser throwing on /verify-2fa and /verify-device → /login (no loop)", async () => {
    await withGetUser(async () => { throw new Error("auth down"); })();
    expect(await go("/verify-2fa")).toBe("/login");
    expect(await go("/verify-device")).toBe("/login");
  });
});

describe("QA SEC-04: no redirect loop between the two verify screens", () => {
  it("MFA unknown + device gate on + no device cookie: every screen converges on /verify-2fa, which stays", async () => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
    for (const mode of ["error", "throw", "null", "weird"] as const) {
      db.aal = mode;
      expect([mode, await go("/verify-device")]).toEqual([mode, "/verify-2fa"]);
      expect([mode, await go("/dashboard")]).toEqual([mode, "/verify-2fa"]);
      expect([mode, await go("/verify-2fa")]).toEqual([mode, null]);
    }
  });
  it("MFA none + device untrusted: /verify-2fa → /dashboard → /verify-device, which stays (terminates)", async () => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
    db.aal = "none";
    expect(await go("/verify-2fa")).toBe("/dashboard");
    expect(await go("/dashboard")).toBe("/verify-device");
    expect(await go("/verify-device")).toBeNull();
  });
  it("MFA pending with device gate on: device screen is skipped for MFA users (TOTP is the second factor)", async () => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
    db.aal = "satisfied";
    expect(await go("/dashboard")).toBeNull();
    expect(db.queries).not.toContain("trusted_devices");
  });
});

describe("QA SEC-04: login action extra paths", () => {
  function fd() {
    const f = new FormData();
    f.set("email", "owner@example.test");
    f.set("password", "correct horse battery staple");
    return f;
  }
  async function run(): Promise<string> {
    try {
      const r = await login({}, fd());
      return `RETURN:${r.error ?? ""}`;
    } catch (e) {
      return (e as Error).message;
    }
  }
  it("password accepted but no user id came back → signed out again, not let in, no 'login' logged", async () => {
    db.user = null;
    expect(await run()).toBe("RETURN:We couldn't check your sign-in security. Please sign in again.");
    expect(db.signOuts).toBe(1);
    expect(audit.map((a) => a.action)).not.toContain("login");
  });
  it("country lookup THROWING → email code, no 'suspicious login' alert", async () => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
    env.cookie = await createDeviceToken(U, SECRET, 1);
    env.country = "XK";
    const { sha256hex } = await import("./device");
    db.tables.trusted_devices = [{ id: "d1", user_id: U, token_hash: await sha256hex(env.cookie) }];
    db.throwTables.add("login_locations");
    expect(await run()).toBe("REDIRECT:/verify-device?sent=1");
    expect(alerts).toHaveLength(0);
    expect(audit.map((a) => a.action)).not.toContain("login");
  });
  it("device cookie for ANOTHER user → not trusted → email code", async () => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
    env.cookie = await createDeviceToken("22222222-2222-4222-8222-222222222222", SECRET, 1);
    const { sha256hex } = await import("./device");
    db.tables.trusted_devices = [{ id: "d1", user_id: U, token_hash: await sha256hex(env.cookie) }];
    expect(await run()).toBe("REDIRECT:/verify-device?sent=1");
  });
  it("MFA unknown wins over the device gate: signed out, no email code sent", async () => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
    db.aal = "error";
    expect(await run()).toMatch(/^RETURN:/);
    expect(db.otpSent).toBe(0);
  });
});

describe("QA SEC-04: disableTwoFactor extra paths", () => {
  it("one of two factors refused → error, the other may be gone but 'turned off' is NOT claimed", async () => {
    db.factors = [{ id: "f1", status: "verified" }, { id: "f2", status: "unverified" }];
    db.unenrollFails = true;
    const r = await disableTwoFactor();
    expect(r.ok).toBeUndefined();
    expect(r.error).toBeTruthy();
    expect(audit.map((a) => a.action)).not.toContain("mfa_disabled");
  });
  it("signed-out caller → error, nothing removed or logged", async () => {
    db.user = null;
    db.factors = [{ id: "f1", status: "verified" }];
    const r = await disableTwoFactor();
    expect(r.error).toBeTruthy();
    expect(db.unenrolled).toEqual([]);
    expect(audit.map((a) => a.action)).not.toContain("mfa_disabled");
  });
});

describe("QA SEC-06: 'manager' capability cannot be granted to staff by any setting", () => {
  it("staff with business role defaults that switch on every section (and junk 'manager'/'activity' keys) → /activity refused", async () => {
    db.tables.business_memberships = [member("staff", { manager: true, activity: true, owner: true })];
    db.tables.role_permissions = [
      { business_id: B1, role: "staff", permissions: { manager: true, activity: true, rentals: true, finance: true, settings: true, cars: true, marketing: true, clients: true } },
    ];
    // (NextURL keeps a trailing slash on clone in this test harness; in the real
    // app Next first 308s "/activity/" → "/activity". Either way: refused.)
    for (const p of ["/activity", "/activity/", "/activity/123"]) {
      expect([p, (await go(p))?.replace(/\/$/, "")]).toEqual([p, "/dashboard"]);
    }
  });
  it("manager with every section switched OFF (role defaults + overrides) still opens /activity (role-based)", async () => {
    db.tables.business_memberships = [member("manager", { rentals: false, finance: false, settings: false })];
    db.tables.role_permissions = [{ business_id: B1, role: "manager", permissions: {} }];
    expect(await go("/activity")).toBeNull();
  });
  it("membership role with odd casing/whitespace is not a manager", async () => {
    for (const role of ["Manager", " manager", "MANAGER", "admin"]) {
      db.tables.business_memberships = [member(role)];
      expect([role, await go("/activity")]).toEqual([role, "/dashboard"]);
    }
  });
  it("owner via owner_id fallback (no membership rows) opens /activity", async () => {
    db.tables.business_memberships = [];
    db.tables.businesses = [{ id: B1, owner_id: U, name: "B1", currency: "EUR" }];
    expect(await go("/activity")).toBeNull();
  });
  it("member of two businesses → refused (ambiguous), never 'first one wins'", async () => {
    db.tables.business_memberships = [member("owner"), { user_id: U, business_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", role: "manager", permissions: null }];
    expect(await go("/activity")).toBe("/dashboard");
  });
});
