// PR 3.5 — SEC-04 rest (known issue #4: sign-in security checks fail closed)
// and SEC-06 rest (known issue #30: /activity → owner + manager).
//
// Runs the REAL session proxy (updateSession), the REAL login Server Action,
// the REAL disableTwoFactor action and the REAL /activity page against stubbed
// Supabase clients. Every "check failed / unexpected answer" case must end in
// a refusal (verify step, sign in again, /dashboard), never in "allowed".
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
describe("SEC-04 pure gates (session-gates.ts)", () => {
  it("MFA state: only well-formed answers are trusted; everything else is 'unknown'", () => {
    expect(mfaStateFrom({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null })).toBe("none");
    expect(mfaStateFrom({ data: { currentLevel: "aal1", nextLevel: "aal2" }, error: null })).toBe("pending");
    expect(mfaStateFrom({ data: { currentLevel: "aal2", nextLevel: "aal2" }, error: null })).toBe("satisfied");
    for (const bad of [
      null, undefined, "x", {},
      { data: null, error: null },
      { data: { currentLevel: "aal1", nextLevel: "aal1" }, error: { message: "e" } },
      { data: { currentLevel: null, nextLevel: "aal2" }, error: null },
      { data: { currentLevel: "aal1", nextLevel: null }, error: null },
      { data: { currentLevel: "aal1", nextLevel: "aal3" }, error: null },
      { data: "aal1", error: null },
    ]) {
      expect([bad, mfaStateFrom(bad)]).toEqual([bad, "unknown"]);
    }
  });
  it("readMfaState: an exception is 'unknown', never 'none'", async () => {
    const throwing = { auth: { mfa: { getAuthenticatorAssuranceLevel: async () => { throw new Error("x"); } } } };
    expect(await readMfaState(throwing)).toBe("unknown");
  });
  it("trusted-device row: error / no row / junk → NOT trusted", () => {
    expect(deviceRowTrusted({ data: { id: "d1" }, error: null })).toBe(true);
    for (const bad of [null, undefined, {}, { data: null, error: null }, { data: { id: "d1" }, error: { message: "e" } }, { data: "yes", error: null }]) {
      expect([bad, deviceRowTrusted(bad)]).toEqual([bad, false]);
    }
  });
  it("known country: error is its own answer, never 'known'", () => {
    expect(countryStatusFrom({ data: { country: "XK" }, error: null })).toBe("known");
    expect(countryStatusFrom({ data: null, error: null })).toBe("unknown");
    expect(countryStatusFrom({ data: { country: "XK" }, error: { message: "e" } })).toBe("error");
    expect(countryStatusFrom(null)).toBe("error");
  });
});

// ---------------------------------------------------------------------------
describe("SEC-04 proxy: 2-step login check fails closed", () => {
  it("unchanged: no MFA → app opens; MFA pending → /verify-2fa; MFA done → app opens", async () => {
    db.aal = "none";
    expect(await go("/dashboard")).toBeNull();
    db.aal = "pending";
    expect(await go("/dashboard")).toBe("/verify-2fa");
    db.aal = "satisfied";
    expect(await go("/dashboard")).toBeNull();
  });
  for (const mode of ["error", "throw", "null", "weird"] as const) {
    it(`MFA check '${mode}' → /verify-2fa on every back-office page (was: treated as 'no MFA')`, async () => {
      db.aal = mode;
      for (const p of ["/dashboard", "/cars", "/activity", "/onboarding", "/verify-device", "/api/other"]) {
        expect([p, await go(p)]).toEqual([p, "/verify-2fa"]);
      }
    });
    it(`MFA check '${mode}' on /verify-2fa → stays there (no loop, not sent into the app)`, async () => {
      db.aal = mode;
      expect(await go("/verify-2fa")).toBeNull();
    });
  }
  it("MFA unknown does not block public pages (booking site, login, cron)", async () => {
    db.aal = "error";
    for (const p of ["/s/demo", "/", "/auth/confirm", "/api/cron/reminders"]) expect([p, await go(p)]).toEqual([p, null]);
  });
  it("the check recovers: once it answers 'no MFA', /verify-2fa sends the user on to the app", async () => {
    db.aal = "none";
    expect(await go("/verify-2fa")).toBe("/dashboard");
  });
  it("getUser throwing → treated as signed out (/login), not a crash that skips the checks", async () => {
    const ssr = await import("@supabase/ssr");
    vi.spyOn(ssr, "createServerClient").mockImplementation((() => ({
      ...client(),
      auth: { ...client().auth, getUser: async () => { throw new Error("auth down"); } },
    })) as any);
    expect(await go("/cars")).toBe("/login");
  });
});

describe("SEC-04 proxy: trusted-device check fails closed", () => {
  async function validCookie() {
    return createDeviceToken(U, SECRET, 1);
  }
  beforeEach(() => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
  });
  it("unchanged: valid cookie + device row → app opens; no cookie → /verify-device", async () => {
    const token = await validCookie();
    const { sha256hex } = await import("./device");
    db.tables.trusted_devices = [{ id: "d1", user_id: U, token_hash: await sha256hex(token) }];
    expect(await go("/dashboard", token)).toBeNull();
    expect(await go("/dashboard")).toBe("/verify-device");
  });
  it("device lookup error → /verify-device (was: trusted on error)", async () => {
    const token = await validCookie();
    db.failTables.add("trusted_devices");
    expect(await go("/dashboard", token)).toBe("/verify-device");
    expect(await go("/cars", token)).toBe("/verify-device");
  });
  it("device lookup throwing → /verify-device (was: trusted on exception)", async () => {
    const token = await validCookie();
    db.throwTables.add("trusted_devices");
    expect(await go("/dashboard", token)).toBe("/verify-device");
  });
  it("device lookup error while ON /verify-device → stays there (no loop, not sent into the app)", async () => {
    const token = await validCookie();
    db.failTables.add("trusted_devices");
    expect(await go("/verify-device", token)).toBeNull();
  });
  it("device removed in Settings (no row) → /verify-device", async () => {
    const token = await validCookie();
    db.tables.trusted_devices = [];
    expect(await go("/dashboard", token)).toBe("/verify-device");
  });
});

// ---------------------------------------------------------------------------
describe("SEC-04 login action: checks fail closed", () => {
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

  it("no MFA, device gate off → /dashboard (unchanged)", async () => {
    expect(await run()).toBe("REDIRECT:/dashboard");
    expect(audit.map((a) => a.action)).toContain("login");
  });
  it("MFA pending → /verify-2fa (unchanged)", async () => {
    db.aal = "pending";
    expect(await run()).toBe("REDIRECT:/verify-2fa");
  });
  for (const mode of ["error", "throw", "null", "weird"] as const) {
    it(`MFA check '${mode}' → signed out again + 'couldn't check' message (was: let in)`, async () => {
      db.aal = mode;
      expect(await run()).toBe("RETURN:We couldn't check your sign-in security. Please sign in again.");
      expect(db.signOuts).toBe(1);
      expect(audit.map((a) => a.action)).not.toContain("login");
    });
  }
  it("device lookup error → email code (/verify-device), not trusted", async () => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
    env.cookie = await createDeviceToken(U, SECRET, 1);
    db.failTables.add("trusted_devices");
    expect(await run()).toBe("REDIRECT:/verify-device?sent=1");
    expect(db.otpSent).toBe(1);
  });
  it("device lookup throwing → email code (/verify-device)", async () => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
    env.cookie = await createDeviceToken(U, SECRET, 1);
    db.throwTables.add("trusted_devices");
    expect(await run()).toBe("REDIRECT:/verify-device?sent=1");
  });
  it("trusted device + known country → /dashboard (unchanged)", async () => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
    env.cookie = await createDeviceToken(U, SECRET, 1);
    env.country = "XK";
    const { sha256hex } = await import("./device");
    db.tables.trusted_devices = [{ id: "d1", user_id: U, token_hash: await sha256hex(env.cookie) }];
    db.tables.login_locations = [{ user_id: U, country: "XK" }];
    expect(await run()).toBe("REDIRECT:/dashboard");
  });
  it("country lookup error → email code, but NO 'suspicious login' alert (was: treated as known)", async () => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
    env.cookie = await createDeviceToken(U, SECRET, 1);
    env.country = "XK";
    const { sha256hex } = await import("./device");
    db.tables.trusted_devices = [{ id: "d1", user_id: U, token_hash: await sha256hex(env.cookie) }];
    db.failTables.add("login_locations");
    expect(await run()).toBe("REDIRECT:/verify-device?sent=1");
    expect(alerts).toHaveLength(0);
    expect(audit.map((a) => a.action)).not.toContain("suspicious_login");
  });
  it("really new country → email code + alert (unchanged)", async () => {
    process.env.DEVICE_TOKEN_SECRET = SECRET;
    env.cookie = await createDeviceToken(U, SECRET, 1);
    env.country = "DE";
    const { sha256hex } = await import("./device");
    db.tables.trusted_devices = [{ id: "d1", user_id: U, token_hash: await sha256hex(env.cookie) }];
    db.tables.login_locations = [{ user_id: U, country: "XK" }];
    expect(await run()).toBe("REDIRECT:/verify-device?sent=1");
    expect(alerts).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
describe("SEC-04 disableTwoFactor: says 'turned off' only when it really is", () => {
  it("all factors removed → ok + logged", async () => {
    db.factors = [{ id: "f1", status: "verified" }];
    expect(await disableTwoFactor()).toEqual({ ok: true });
    expect(db.unenrolled).toEqual(["f1"]);
    expect(audit.map((a) => a.action)).toContain("mfa_disabled");
  });
  it("factor list unreadable → error, nothing logged (was: 'ok')", async () => {
    db.factors = "error";
    const r = await disableTwoFactor();
    expect(r.error).toBeTruthy();
    expect(audit.map((a) => a.action)).not.toContain("mfa_disabled");
  });
  it("removal refused → error, nothing logged (was: 'ok')", async () => {
    db.factors = [{ id: "f1", status: "verified" }];
    db.unenrollFails = true;
    const r = await disableTwoFactor();
    expect(r.error).toBeTruthy();
    expect(audit.map((a) => a.action)).not.toContain("mfa_disabled");
  });
});

// ---------------------------------------------------------------------------
describe("SEC-06 /activity → owner + manager only", () => {
  const one = (role: string, overrides: unknown = null): Tenant => ({ kind: "one", businessId: B1, role, overrides, viaOwnerFallback: false });

  it("path table: /activity and nested need 'manager'; look-alikes are not caught", () => {
    expect(requiredPermissionForPath("/activity")).toBe("manager");
    expect(capabilityForPath("/activity")).toBe("manager");
    expect(capabilityForPath("/activity/")).toBe("manager");
    expect(capabilityForPath("/activity/x")).toBe("manager");
    for (const p of ["/activityx", "/activities", "/s/demo/activity"]) expect([p, capabilityForPath(p)]).toEqual([p, null]);
  });
  it("pure decision: owner, owner-fallback and manager allowed; staff, unknown role refused — overrides can't grant it", () => {
    expect(decidePath("/activity", one("owner"), null)).toEqual({ allow: true });
    expect(decidePath("/activity", { kind: "one", businessId: B1, role: "owner", overrides: null, viaOwnerFallback: true }, null)).toEqual({ allow: true });
    expect(decidePath("/activity", one("manager"), [])).toEqual({ allow: true });
    expect(decidePath("/activity", one("staff"), [])).toMatchObject({ allow: false, to: "/dashboard" });
    expect(decidePath("/activity", one("staff", { manager: true, activity: true, settings: true, finance: true }), [])).toMatchObject({ allow: false, to: "/dashboard" });
    expect(decidePath("/activity", one("viewer"), [])).toMatchObject({ allow: false, to: "/dashboard" });
    expect(decidePath("/activity", { kind: "none" }, null)).toMatchObject({ allow: false, to: "/onboarding" });
    expect(decidePath("/activity", { kind: "ambiguous", count: 2 }, null)).toMatchObject({ allow: false, to: "/dashboard" });
    expect(decidePath("/activity", { kind: "invalid" }, null)).toMatchObject({ allow: false, code: "CHECK_FAILED", to: "/dashboard" });
  });
  it("proxy: owner and manager open it; staff → /dashboard", async () => {
    db.tables.business_memberships = [member("owner")];
    expect(await go("/activity")).toBeNull();
    db.tables.business_memberships = [member("manager")];
    expect(await go("/activity")).toBeNull();
    db.tables.business_memberships = [member("staff")];
    expect(await go("/activity")).toBe("/dashboard");
    db.tables.business_memberships = [member("staff", { manager: true })];
    expect(await go("/activity")).toBe("/dashboard");
  });
  it("proxy: membership or role defaults unreadable → /dashboard", async () => {
    db.failTables.add("business_memberships");
    expect(await go("/activity")).toBe("/dashboard");
    db.failTables = new Set(["role_permissions"]);
    db.tables.business_memberships = [member("manager")];
    expect(await go("/activity")).toBe("/dashboard");
  });

  // The page's own server check (defence in depth, in case the proxy is bypassed).
  async function openPage(): Promise<string> {
    const { default: ActivityPage } = await import("@/app/(app)/activity/page");
    try {
      await ActivityPage();
      return "RENDERED";
    } catch (e) {
      return (e as Error).message;
    }
  }
  it("page: owner and manager get the page, and only then is audit_log read", async () => {
    db.tables.business_memberships = [member("owner")];
    db.queries = [];
    expect(await openPage()).toBe("RENDERED");
    expect(db.queries).toContain("audit_log");
    db.tables.business_memberships = [member("manager")];
    expect(await openPage()).toBe("RENDERED");
  });
  it("page: staff → /dashboard with the 'not allowed' toast; audit_log never read; attempt logged", async () => {
    db.tables.business_memberships = [member("staff", { settings: true, finance: true })];
    db.queries = [];
    expect(await openPage()).toBe("REDIRECT:/dashboard?toast=forbidden");
    expect(db.queries).not.toContain("audit_log");
    expect(audit.map((a) => a.action)).toContain("permission_denied");
  });
  it("page: membership unreadable → refused (fails closed); signed out → /login", async () => {
    db.failTables.add("business_memberships");
    db.queries = [];
    expect(await openPage()).toBe("REDIRECT:/dashboard?toast=forbidden");
    expect(db.queries).not.toContain("audit_log");
    db.failTables = new Set();
    db.user = null;
    expect(await openPage()).toBe("REDIRECT:/login");
  });
});

// ---------------------------------------------------------------------------
// PR 3.6 — SEC-07 (known issue #36): personal 2-step login + trusted devices
// live on /profile (always open to members), not in the Settings section.
describe("SEC-07 personal login security moved to Profile", () => {
  it("proxy: staff without Settings opens /profile; /settings stays closed", async () => {
    db.tables.business_memberships = [member("staff", { settings: false })];
    expect(await go("/profile")).toBeNull();
    expect(await go("/settings")).toBe("/dashboard");
    db.tables.business_memberships = [member("manager", { settings: false })];
    expect(await go("/profile")).toBeNull();
    expect(await go("/settings")).toBe("/dashboard");
  });
  it("disableTwoFactor works for staff without Settings and keeps the SEC-04 rule", async () => {
    db.tables.business_memberships = [member("staff", { settings: false })];
    db.factors = [{ id: "f1", status: "verified" }];
    expect(await disableTwoFactor()).toEqual({ ok: true });
    expect(db.unenrolled).toEqual(["f1"]);
    db.factors = [{ id: "f2", status: "verified" }];
    db.unenrollFails = true;
    const r = await disableTwoFactor();
    expect(r.error).toBeTruthy();
    expect(audit.filter((a) => a.action === "mfa_disabled")).toHaveLength(1);
  });
  it("Settings page no longer renders them; Profile does", async () => {
    const { readFileSync } = await import("node:fs");
    const settingsPage = readFileSync("src/app/(app)/settings/page.tsx", "utf8");
    for (const s of ["TwoFactorSection", "DevicesSection", "getTrustedDevices", "getMfaStatus", "revokeAllDevices"]) {
      expect([s, settingsPage.includes(s)]).toEqual([s, false]);
    }
    expect(settingsPage).toContain('href="/profile#security"');
    const profilePage = readFileSync("src/app/(app)/profile/page.tsx", "utf8");
    for (const s of ["<TwoFactorSection", "<TrustedDevicesSection", 'from "./security-actions"']) {
      expect([s, profilePage.includes(s)]).toEqual([s, true]);
    }
  });
});
