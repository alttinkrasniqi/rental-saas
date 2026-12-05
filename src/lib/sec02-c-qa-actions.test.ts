// QA (independent, SEC-02 phase C review 2026-12-05): adversarial tests for the
// owner-only actions — Team rules (AC6/AC9/AC29), updateBusiness, onboarding
// (F-6 / #51). Unlike owner-only-actions.test.ts the REAL logAudit runs here
// (next/headers stubbed), so assertions are on the persisted `audit_log` row,
// not on the call arguments. In-memory tables stand in for Supabase; no live DB.
import { beforeEach, describe, expect, it, vi } from "vitest";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER_BIZ = "22222222-2222-4222-8222-222222222222";
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const FRESH = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const M_OWNER = "0000000a-0000-4000-8000-00000000000a";
const M_AGENT = "0000000b-0000-4000-8000-00000000000b";
const M_FOREIGN_OWNER = "0000000c-0000-4000-8000-00000000000c";
const M_MANAGER = "0000000e-0000-4000-8000-00000000000e";

type Row = Record<string, any>;
const db = {
  tables: {} as Record<string, Row[]>,
  failSelect: new Set<string>(),
  failWrite: new Set<string>(),
  rlsUser: OWNER as string,
};

function query(table: string, opts: { rls: boolean }) {
  const filters: ((r: Row) => boolean)[] = [];
  let op: "select" | "update" | "delete" | "upsert" | "insert" = "select";
  let patch: any = null;
  let lim: number | null = null;
  const rows = () => (db.tables[table] ??= []);
  const run = () => {
    if (op === "select" && db.failSelect.has(table)) return { data: null, error: { message: "boom" } };
    if (op !== "select" && db.failWrite.has(table)) return { data: null, error: { message: "write boom" } };
    if (op === "upsert") {
      for (const p of patch as Row[]) {
        const i = rows().findIndex((r) => r.business_id === p.business_id && r.role === p.role);
        if (i >= 0) rows()[i] = { ...rows()[i], ...p };
        else rows().push({ ...p });
      }
      return { data: (patch as Row[]).map((p) => ({ role: p.role })), error: null };
    }
    if (op === "insert") {
      const r = { id: "new-" + rows().length, ...patch };
      rows().push(r);
      return { data: [r], error: null };
    }
    let hit = rows().filter((r) => filters.every((f) => f(r)));
    if (opts.rls && table === "businesses" && op === "update") hit = hit.filter((r) => r.owner_id === db.rlsUser);
    if (op === "update") for (const r of hit) Object.assign(r, patch);
    if (op === "delete") db.tables[table] = rows().filter((r) => !hit.includes(r));
    if (lim !== null) hit = hit.slice(0, lim);
    return { data: hit.map((r) => ({ ...r })), error: null };
  };
  const q: any = {
    select: () => q,
    update: (p: any) => ((op = "update"), (patch = p), q),
    delete: () => ((op = "delete"), q),
    upsert: (p: any) => ((op = "upsert"), (patch = p), q),
    insert: (p: any) => ((op = "insert"), (patch = p), q),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
    limit: (n: number) => ((lim = n), q),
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

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => query(t, { rls: false }),
    auth: { admin: { createUser: async () => ({ data: { user: { id: "new-user" } }, error: null }), deleteUser: async () => ({}) } },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: guard.userId, email: "x@example.test", user_metadata: {} } }, error: null }) },
    from: (t: string) => query(t, { rls: true }),
  }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => (k: string) => k }));

// Guard stub: allows, or throws the AuthzError code in `guard.deny`.
const guard = { userId: OWNER, businessId: BIZ as string | null, role: "owner", deny: null as string | null };
vi.mock("@/lib/authorize", async () => {
  const actual = await vi.importActual<typeof import("./authorize")>("./authorize");
  return {
    ...actual,
    authorize: async () => {
      if (guard.deny) throw new actual.AuthzError(guard.deny as any);
      const business = guard.businessId ? (db.tables.businesses ?? []).find((b) => b.id === guard.businessId) ?? null : null;
      return {
        userId: guard.userId,
        businessId: guard.businessId,
        business: business ? { ...business } : null,
        role: guard.businessId ? guard.role : null,
        viaOwnerFallback: false,
        can: () => true,
        assertOwns: async () => {},
      };
    },
  };
});

import * as staff from "@/app/(app)/settings/staff-actions";
import * as settings from "@/app/(app)/settings/actions";
import * as onboarding from "@/app/onboarding/actions";

function fd(entries: [string, string | Blob][] | Record<string, string> = {}): FormData {
  const f = new FormData();
  const list = Array.isArray(entries) ? entries : Object.entries(entries);
  for (const [k, v] of list) f.append(k, v as any);
  return f;
}
const member = (id: string) => db.tables.business_memberships.find((m) => m.id === id);
const audit = () => db.tables.audit_log ?? [];
const snapshot = () => structuredClone({ m: db.tables.business_memberships, rp: db.tables.role_permissions, b: db.tables.businesses });

beforeEach(() => {
  guard.userId = OWNER;
  guard.businessId = BIZ;
  guard.role = "owner";
  guard.deny = null;
  db.failSelect = new Set();
  db.failWrite = new Set();
  db.rlsUser = OWNER;
  db.tables = {
    businesses: [
      { id: BIZ, owner_id: OWNER, name: "Biz", currency: "EUR", timezone: "Europe/Tirane", bank_name: "BKT Secret", bank_iban: "XK051212012345678906", fiscal_number: "FN-777", vat_rate: 0, deposits_enabled: false },
      { id: OTHER_BIZ, owner_id: "zzz", name: "Other" },
    ],
    business_memberships: [
      { id: M_OWNER, business_id: BIZ, user_id: OWNER, role: "owner", permissions: null },
      { id: M_AGENT, business_id: BIZ, user_id: AGENT, role: "staff", permissions: { rentals: true } },
      { id: M_MANAGER, business_id: BIZ, user_id: "mgr", role: "manager", permissions: null },
      { id: M_FOREIGN_OWNER, business_id: OTHER_BIZ, user_id: "zzz", role: "owner", permissions: null },
    ],
    role_permissions: [],
    audit_log: [],
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("QA-C1 last owner / owner rows immutable (AC9)", () => {
  it.each(["manager", "staff"])("only owner demoted to %s → last_owner, unchanged, no log", async (role) => {
    const before = snapshot();
    await expect(staff.updateStaffRole(fd({ membership_id: M_OWNER, role }))).rejects.toThrow("REDIRECT:/team?toast=last_owner");
    expect(snapshot()).toEqual(before);
    expect(audit()).toEqual([]);
  });

  it("promote staff to 'owner' via crafted role → failed, unchanged", async () => {
    await expect(staff.updateStaffRole(fd({ membership_id: M_AGENT, role: "owner" }))).rejects.toThrow("REDIRECT:/team?toast=failed");
    expect(member(M_AGENT)!.role).toBe("staff");
  });

  it("second owner present: changing an owner's permissions → owner_member, unchanged", async () => {
    db.tables.business_memberships.push({ id: "0000000d-0000-4000-8000-00000000000d", business_id: BIZ, user_id: "co", role: "owner", permissions: null });
    const before = snapshot();
    await expect(staff.updateStaffPermissions(fd({ membership_id: M_OWNER, perm_rentals: "on" }))).rejects.toThrow("REDIRECT:/team?toast=owner_member");
    await expect(staff.updateStaffRole(fd({ membership_id: M_OWNER, role: "staff" }))).rejects.toThrow("REDIRECT:/team?toast=owner_member");
    expect(snapshot()).toEqual(before);
  });

  it("another business's OWNER membership → generic failed (no last_owner leak), untouched", async () => {
    const before = snapshot();
    for (const call of [
      () => staff.removeStaff(fd({ membership_id: M_FOREIGN_OWNER })),
      () => staff.updateStaffRole(fd({ membership_id: M_FOREIGN_OWNER, role: "staff" })),
      () => staff.updateStaffPermissions(fd({ membership_id: M_FOREIGN_OWNER, perm_rentals: "on" })),
    ]) await expect(call()).rejects.toThrow("REDIRECT:/team?toast=failed");
    expect(snapshot()).toEqual(before);
    expect(audit()).toEqual([]);
  });

  it.each(["", " ", "not-a-uuid", "0000000b-0000-4000-8000-00000000000b' OR '1'='1", "../0000000b"])("non-UUID id %j → failed everywhere, untouched", async (id) => {
    const before = snapshot();
    await expect(staff.removeStaff(fd({ membership_id: id }))).rejects.toThrow("REDIRECT:/team?toast=failed");
    await expect(staff.updateStaffRole(fd({ membership_id: id, role: "manager" }))).rejects.toThrow("REDIRECT:/team?toast=failed");
    await expect(staff.updateStaffPermissions(fd({ membership_id: id, perm_rentals: "on" }))).rejects.toThrow("REDIRECT:/team?toast=failed");
    expect(snapshot()).toEqual(before);
  });

  it("delete write error → failed, no log", async () => {
    db.failWrite.add("business_memberships");
    await expect(staff.removeStaff(fd({ membership_id: M_AGENT }))).rejects.toThrow("REDIRECT:/team?toast=failed");
    expect(member(M_AGENT)).toBeTruthy();
    expect(audit()).toEqual([]);
  });
});

describe("QA-C2 per-person override whitelist (AC6)", () => {
  it.each(["team", "export", "__proto__", "constructor", "prototype", "rentals[admin]", "rentals.extra", "settings.identity", "owner"])(
    "perm_%s → whole save refused, nothing saved, refusal row persisted",
    async (k) => {
      const before = snapshot();
      await expect(staff.updateStaffPermissions(fd({ membership_id: M_AGENT, perm_rentals: "on", perm_cars: "on", [`perm_${k}`]: "on" }))).rejects.toThrow(
        "REDIRECT:/team?toast=failed",
      );
      expect(snapshot()).toEqual(before);
      expect(audit()).toHaveLength(1);
      expect(audit()[0]).toMatchObject({ action: "permission_change_refused", business_id: BIZ, user_id: OWNER, entity_id: M_AGENT });
      expect(audit()[0].metadata.rejected).toEqual([k]);
      expect(Object.prototype.hasOwnProperty.call({}, "team")).toBe(false); // no prototype pollution
    },
  );

  it("non-boolean values: only 'on' grants; 'true'/'1'/'yes'/file → false, stored map all booleans", async () => {
    await staff.updateStaffPermissions(
      fd([
        ["membership_id", M_AGENT],
        ["perm_rentals", "true"],
        ["perm_cars", "1"],
        ["perm_clients", "yes"],
        ["perm_finance", new Blob(["on"])],
        ["perm_payments.refund", "TRUE"],
        ["perm_marketing", "on"],
      ]),
    );
    const p = member(M_AGENT)!.permissions;
    expect(p).toMatchObject({ rentals: false, cars: false, clients: false, finance: false, marketing: true, "payments.refund": false });
    for (const v of Object.values(p)) expect(typeof v).toBe("boolean");
  });

  it("stored JSON with own __proto__ / nested object / string value is not carried over", async () => {
    member(M_AGENT)!.permissions = JSON.parse('{"__proto__":{"team":true},"rentals.void":{"x":1},"payments.record":"true","finance.write":true,"export":true}');
    await staff.updateStaffPermissions(fd({ membership_id: M_AGENT, perm_finance: "on" }));
    const p = member(M_AGENT)!.permissions;
    expect(Object.keys(p).sort()).toEqual(
      ["calendar", "cars", "clients", "finance", "finance.write", "marketing", "rentals", "settings", "website"].sort(),
    );
    expect(p["finance.write"]).toBe(true);
    expect((p as any).team).toBeUndefined();
  });

  it("duplicated field: last value wins, still only booleans", async () => {
    await staff.updateStaffPermissions(fd([["membership_id", M_AGENT], ["perm_cars", "on"], ["perm_cars", "off"]]));
    expect(member(M_AGENT)!.permissions.cars).toBe(false);
  });
});

describe("QA-C3 role defaults (AC6)", () => {
  it("crafted owner-role fields (o_/owner_/role=owner) are ignored; no owner row written", async () => {
    await staff.updateRoleDefaults(fd({ role: "owner", o_team: "on", owner_export: "on", m_rentals: "on", s_rentals: "on" }));
    expect(db.tables.role_permissions.map((r) => r.role).sort()).toEqual(["manager", "staff"]);
    for (const r of db.tables.role_permissions) {
      expect(r.business_id).toBe(BIZ);
      expect(r.permissions).not.toHaveProperty("team");
      expect(r.permissions).not.toHaveProperty("export");
    }
  });

  it.each(["m___proto__", "s_constructor", "m_team", "s_export", "m_owner"])("%s → refused, nothing saved, refusal row persisted", async (f) => {
    await expect(staff.updateRoleDefaults(fd({ m_rentals: "on", [f]: "on" }))).rejects.toThrow("REDIRECT:/team?toast=failed");
    expect(db.tables.role_permissions).toEqual([]);
    expect(audit()[0]).toMatchObject({ action: "permission_change_refused", entity: "role_defaults", business_id: BIZ });
  });

  it("upsert error → failed, no change log", async () => {
    db.failWrite.add("role_permissions");
    await expect(staff.updateRoleDefaults(fd({ m_rentals: "on" }))).rejects.toThrow("REDIRECT:/team?toast=failed");
    expect(audit()).toEqual([]);
  });
});

describe("QA-C4 updateBusiness", () => {
  const form = () => fd({ name: "New name", currency: "EUR", timezone: "Europe/Tirane", bank_name: "Raiffeisen Hidden", bank_iban: "AL47212110090000000235698741", fiscal_number: "FN-888" });

  it.each(["OWNER_ONLY", "FORBIDDEN", "CHECK_FAILED", "AMBIGUOUS_MEMBERSHIP"])("guard refuses (%s, e.g. manager) → error, no write, no log", async (code) => {
    guard.deny = code;
    guard.role = "manager";
    const before = snapshot();
    const r = await settings.updateBusiness({}, form());
    expect(r.ok).toBeUndefined();
    expect(typeof r.error).toBe("string");
    if (code === "OWNER_ONLY") expect(r.error).toBe("Only the owner can do this.");
    expect(snapshot()).toEqual(before);
    expect(audit()).toEqual([]);
  });

  it("0 rows (RLS refuses) → honest error, nothing logged", async () => {
    db.rlsUser = "nobody";
    expect(await settings.updateBusiness({}, form())).toEqual({ error: "That didn't work and nothing was changed. Please try again." });
    expect(audit()).toEqual([]);
  });

  it("update error → honest error, raw DB message not shown", async () => {
    db.failWrite.add("businesses");
    const r = await settings.updateBusiness({}, form());
    expect(r.error).toBe("That didn't work and nothing was changed. Please try again.");
    expect(JSON.stringify(r)).not.toContain("boom");
  });

  it("persisted audit row holds field NAMES only — no IBAN / bank / fiscal values (old or new)", async () => {
    expect(await settings.updateBusiness({}, form())).toEqual({ ok: true });
    expect(audit()).toHaveLength(1);
    const row = audit()[0];
    expect(row).toMatchObject({ action: "settings_updated", entity: "business", entity_id: BIZ, business_id: BIZ, user_id: OWNER });
    expect(row.metadata.changed).toEqual(expect.arrayContaining(["name", "bank_name", "bank_iban", "fiscal_number"]));
    const s = JSON.stringify(row);
    for (const v of ["XK051212012345678906", "AL47212110090000000235698741", "BKT Secret", "Raiffeisen Hidden", "FN-777", "FN-888", "New name"]) expect(s).not.toContain(v);
  });

  it("empty name → refused before any write", async () => {
    const before = snapshot();
    expect(await settings.updateBusiness({}, fd({ name: "  " }))).toEqual({ error: "Business name is required." });
    expect(snapshot()).toEqual(before);
  });
});

describe("QA-C5 onboarding — one business per login (F-6)", () => {
  it("owner via owner_id only (no membership row) → dashboard, nothing created", async () => {
    db.tables.business_memberships = db.tables.business_memberships.filter((m) => m.user_id !== OWNER);
    await expect(onboarding.createBusiness({}, fd({ name: "Second" }))).rejects.toThrow("REDIRECT:/dashboard");
    expect(db.tables.businesses).toHaveLength(2);
  });

  it("resolver says none but user owns a business row → refused (belt and braces)", async () => {
    guard.businessId = null;
    db.tables.business_memberships = db.tables.business_memberships.filter((m) => m.user_id !== OWNER);
    await expect(onboarding.createBusiness({}, fd({ name: "Second" }))).rejects.toThrow("REDIRECT:/dashboard");
    expect(db.tables.businesses).toHaveLength(2);
  });

  it("businesses check query errors → refused with message, nothing created", async () => {
    guard.userId = FRESH;
    guard.businessId = null;
    db.failSelect.add("businesses");
    expect(await onboarding.createBusiness({}, fd({ name: "New" }))).toEqual({ error: "We couldn't check your access. Try again." });
    expect(db.tables.businesses).toHaveLength(2);
    expect(db.tables.business_memberships.some((m) => m.user_id === FRESH)).toBe(false);
  });

  it.each([
    ["AMBIGUOUS_MEMBERSHIP", "This account is linked to more than one business. Contact us."],
    ["CHECK_FAILED", "We couldn't check your access. Try again."],
  ])("guard %s → message (no redirect), nothing created", async (code, msg) => {
    guard.deny = code;
    expect(await onboarding.createBusiness({}, fd({ name: "New" }))).toEqual({ error: msg });
    expect(db.tables.businesses).toHaveLength(2);
  });

  it("signed out → /login", async () => {
    guard.deny = "UNAUTHENTICATED";
    await expect(onboarding.createBusiness({}, fd({ name: "New" }))).rejects.toThrow("REDIRECT:/login");
  });
});

describe("QA-C6 owner regression — normal flows still succeed", () => {
  it("owner: settings save → add member → change role → change permissions → remove member", async () => {
    expect(await settings.updateBusiness({}, fd({ name: "Biz 2", currency: "EUR", timezone: "Europe/Tirane" }))).toEqual({ ok: true });
    expect(db.tables.businesses[0].name).toBe("Biz 2");

    const add = await staff.createStaff({}, fd({ email: "new@example.test", role: "staff", name: "N" }));
    expect(add.ok).toBe(true);

    await staff.updateStaffRole(fd({ membership_id: M_AGENT, role: "manager" }));
    expect(member(M_AGENT)!.role).toBe("manager");

    await staff.updateStaffPermissions(fd({ membership_id: M_AGENT, perm_rentals: "on", perm_finance: "on", "perm_finance.write": "on" }));
    expect(member(M_AGENT)!.permissions).toMatchObject({ rentals: true, finance: true, "finance.write": true, cars: false });

    await staff.updateRoleDefaults(fd({ m_rentals: "on", s_rentals: "on" }));
    expect(db.tables.role_permissions).toHaveLength(2);

    await staff.removeStaff(fd({ membership_id: M_MANAGER }));
    expect(member(M_MANAGER)).toBeUndefined();
    expect(member(M_OWNER)!.role).toBe("owner");

    expect(audit().map((a) => a.action)).toEqual([
      "settings_updated",
      "member_added",
      "member_role_changed",
      "member_permissions_changed",
      "role_defaults_changed",
      "role_defaults_changed",
      "member_removed",
    ]);
    for (const a of audit()) expect(a.business_id).toBe(BIZ);
  });

  it("brand-new user onboarding creates business + owner membership", async () => {
    guard.userId = FRESH;
    guard.businessId = null;
    await expect(onboarding.createBusiness({}, fd({ name: "Fresh Rent" }))).rejects.toThrow("REDIRECT:/dashboard");
    const b = db.tables.businesses.find((x) => x.owner_id === FRESH);
    expect(b).toMatchObject({ name: "Fresh Rent" });
    expect(db.tables.business_memberships.find((m) => m.user_id === FRESH)).toMatchObject({ role: "owner" });
  });
});
