// QA PR 3.6 — SEC-07 (known issue #36): the personal login-security actions on
// /profile (profile/security-actions.ts), run through the REAL guard
// (authorize.ts → tenant.ts → authz.ts) with only Supabase stubbed in memory.
//
// The implementer's tests (sections-actions.test.ts) stub authorize() itself, so
// they cannot show what "self" does for a signed-out visitor, a user with no
// business, or a user linked to two businesses. These tests do.
//
//  1. Signed out → every action refuses and changes nothing (no factor removed,
//     no device deleted, no audit row); "log out everywhere" still signs out.
//  2. Signed in without a business → own-account actions still work ("self"
//     does not need a business — same as before SEC-07; not weaker).
//  3. Ambiguous membership / failed membership read → refused, nothing changed.
//  4. Every device query is pinned to the session user, never to a value sent
//     by the browser; another user's device id is never deleted.
//  5. QA-D-1 (P3, pinned with it.fails): revokeDevice on an id that is not the
//     user's own deletes nothing but still writes a `device_removed` activity row.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const BIZ = "11111111-1111-4111-8111-111111111111";
const BIZ2 = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, any>;
const db = {
  user: ME as string | null,
  tables: {} as Record<string, Row[]>,
  failSelect: new Set<string>(),
  factors: [] as { id: string; status: string }[],
  unenrolled: [] as string[],
  verified: [] as string[],
  enrolled: 0,
  signedOut: [] as string[],
  deleteFilters: [] as { table: string; filters: [string, unknown][] }[],
  audit: [] as any[],
};

function query(table: string) {
  const filters: [string, unknown][] = [];
  let op: "select" | "delete" = "select";
  const rows = () => (db.tables[table] ??= []);
  const run = () => {
    if (op === "select" && db.failSelect.has(table)) return { data: null, error: { code: "XX000", message: "boom" } };
    const hit = rows().filter((r) => filters.every(([c, v]) => r[c] === v));
    if (op === "delete") {
      db.deleteFilters.push({ table, filters: [...filters] });
      db.tables[table] = rows().filter((r) => !hit.includes(r));
    }
    return { data: hit.map((r) => ({ ...r })), error: null };
  };
  const q: any = {
    select: () => q,
    delete: () => ((op = "delete"), q),
    eq: (c: string, v: unknown) => (filters.push([c, v]), q),
    order: () => q,
    limit: () => q,
    maybeSingle: async () => {
      const r = run();
      return { data: Array.isArray(r.data) ? r.data[0] ?? null : null, error: r.error };
    },
    then: (a: any, b: any) => Promise.resolve(run()).then(a, b),
  };
  return q;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () =>
        db.user ? { data: { user: { id: db.user } }, error: null } : { data: { user: null }, error: { message: "no session" } },
      signOut: async ({ scope }: { scope: string }) => void db.signedOut.push(scope),
      mfa: {
        listFactors: async () => ({ data: { totp: db.factors }, error: null }),
        unenroll: async ({ factorId }: { factorId: string }) => {
          db.unenrolled.push(factorId);
          return { error: null };
        },
        enroll: async () => {
          db.enrolled++;
          return { data: { id: "new", totp: { qr_code: "data:x", secret: "S" } }, error: null };
        },
        challengeAndVerify: async ({ factorId }: { factorId: string }) => {
          db.verified.push(factorId);
          return { error: null };
        },
      },
    },
    from: (t: string) => query(t),
  }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: async (x: any) => void db.audit.push(x) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => (k: string) => k }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], delete: () => {}, set: () => {} }) }));

import * as sec from "@/app/(app)/profile/security-actions";

function seedMember(role: string, businessId = BIZ) {
  (db.tables.business_memberships ??= []).push({ user_id: ME, business_id: businessId, role, permissions: { settings: false } });
  (db.tables.businesses ??= []).push({ id: businessId, owner_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", name: "B" });
}

beforeEach(() => {
  db.user = ME;
  db.tables = {
    trusted_devices: [
      { id: "mine", user_id: ME, label: "Chrome", created_at: "2026-12-01", expires_at: null, token_hash: "h1" },
      { id: "theirs", user_id: OTHER_USER, label: "Firefox", created_at: "2026-12-02", expires_at: null, token_hash: "h2" },
    ],
    business_memberships: [],
    businesses: [],
    role_permissions: [],
  };
  db.failSelect.clear();
  db.factors = [{ id: "f1", status: "verified" }];
  db.unenrolled = [];
  db.verified = [];
  db.enrolled = 0;
  db.signedOut = [];
  db.deleteFilters = [];
  db.audit = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const deviceIds = () => db.tables.trusted_devices.map((d) => d.id).sort();

describe("QA SEC-07: signed-out visitor", () => {
  beforeEach(() => {
    db.user = null;
  });
  it("reads return nothing", async () => {
    expect(await sec.getTrustedDevices()).toEqual([]);
    expect(await sec.getMfaStatus()).toEqual({ enabled: false });
  });
  it("writes refuse and change nothing", async () => {
    expect((await sec.revokeDevice("mine")).error).toBeTruthy();
    expect((await sec.enrollTwoFactor()).error).toBeTruthy();
    expect((await sec.verifyEnroll("f1", "123456")).error).toBeTruthy();
    expect((await sec.disableTwoFactor()).error).toBeTruthy();
    expect(deviceIds()).toEqual(["mine", "theirs"]);
    expect(db.unenrolled).toEqual([]);
    expect(db.verified).toEqual([]);
    expect(db.enrolled).toBe(0);
    expect(db.audit.filter((a) => a.action !== "permission_denied")).toEqual([]);
  });
  it("log out everywhere still signs out but touches no device rows", async () => {
    await expect(sec.revokeAllDevices()).rejects.toThrow("REDIRECT:/");
    expect(db.signedOut).toEqual(["global"]);
    expect(deviceIds()).toEqual(["mine", "theirs"]);
  });
});

describe("QA SEC-07: self works for every member, Settings off or no business", () => {
  for (const role of ["owner", "manager", "staff"]) {
    it(`${role} with Settings off: list, remove own device, turn 2-step off`, async () => {
      seedMember(role);
      expect((await sec.getTrustedDevices()).map((d) => d.id)).toEqual(["mine"]);
      expect(await sec.revokeDevice("mine")).toEqual({ ok: true });
      expect(await sec.disableTwoFactor()).toEqual({ ok: true });
      expect(deviceIds()).toEqual(["theirs"]);
      expect(db.unenrolled).toEqual(["f1"]);
    });
  }
  it("signed in with no business yet: still allowed (unchanged from before SEC-07)", async () => {
    expect((await sec.getTrustedDevices()).map((d) => d.id)).toEqual(["mine"]);
    expect(await sec.getMfaStatus()).toEqual({ enabled: true });
  });
});

describe("QA SEC-07: tenant problems fail closed", () => {
  it("linked to two businesses → refused, nothing changed", async () => {
    seedMember("staff", BIZ);
    seedMember("staff", BIZ2);
    expect(await sec.getTrustedDevices()).toEqual([]);
    expect((await sec.revokeDevice("mine")).error).toBeTruthy();
    expect((await sec.disableTwoFactor()).error).toBeTruthy();
    expect(deviceIds()).toEqual(["mine", "theirs"]);
    expect(db.unenrolled).toEqual([]);
  });
  it("membership read fails → refused, nothing changed", async () => {
    db.failSelect.add("business_memberships");
    expect((await sec.revokeDevice("mine")).error).toBeTruthy();
    expect((await sec.disableTwoFactor()).error).toBeTruthy();
    expect(deviceIds()).toEqual(["mine", "theirs"]);
    expect(db.unenrolled).toEqual([]);
  });
});

describe("QA SEC-07: every device query is pinned to the session user", () => {
  it("no action takes a user id from the browser", () => {
    // Arity = parameters the browser can send. None of them is a user id.
    expect(sec.getTrustedDevices.length).toBe(0);
    expect(sec.revokeDevice.length).toBe(1); // device id only
    expect(sec.getMfaStatus.length).toBe(0);
    expect(sec.enrollTwoFactor.length).toBe(0);
    expect(sec.verifyEnroll.length).toBe(2); // factor id + code (Supabase acts on the session user)
    expect(sec.disableTwoFactor.length).toBe(0);
    expect(sec.revokeAllDevices.length).toBe(0);
  });
  it("another user's device is never listed or deleted; every delete filters user_id = session user", async () => {
    seedMember("staff");
    expect((await sec.getTrustedDevices()).map((d) => d.id)).toEqual(["mine"]);
    await sec.revokeDevice("theirs");
    expect(deviceIds()).toEqual(["mine", "theirs"]);
    await expect(sec.revokeAllDevices()).rejects.toThrow("REDIRECT:/");
    expect(deviceIds()).toEqual(["theirs"]);
    expect(db.deleteFilters.length).toBe(2);
    for (const d of db.deleteFilters) expect(d.filters).toContainEqual(["user_id", ME]);
  });
  it("odd ids (non-string, empty) are refused without a query", async () => {
    seedMember("staff");
    expect((await sec.revokeDevice("" as any)).error).toBeTruthy();
    expect((await sec.revokeDevice({ id: "mine" } as any)).error).toBeTruthy();
    expect(db.deleteFilters).toEqual([]);
  });
  // QA-D-1 (P3): the action reports ok and logs device_removed for a device it
  // did not delete (wrong id, already removed, or someone else's). No security
  // impact — nothing is deleted — but the activity log claims a removal that
  // did not happen. Flip to `it` when the delete checks that a row was removed.
  it.fails("QA-D-1: no device_removed activity row when nothing was deleted", async () => {
    seedMember("staff");
    await sec.revokeDevice("theirs");
    expect(db.audit.filter((a) => a.action === "device_removed")).toEqual([]);
  });
});
