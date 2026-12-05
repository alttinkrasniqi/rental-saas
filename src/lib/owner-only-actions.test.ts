// SEC-02 phase C — owner-only actions with the guard ALLOWING (refusals before
// the guard are covered in master-key-actions.test.ts): updateBusiness, the Team
// actions (last-owner rule AC9, owner-only keys AC6, before → after log AC29),
// onboarding (one business per login, F-6 / #51) and the honest "nothing saved"
// for businesses writes (#48). In-memory tables stand in for Supabase.
import { beforeEach, describe, expect, it, vi } from "vitest";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER_BIZ = "22222222-2222-4222-8222-222222222222";
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const M_OWNER = "0000000a-0000-4000-8000-00000000000a";
const M_AGENT = "0000000b-0000-4000-8000-00000000000b";
const M_FOREIGN = "0000000c-0000-4000-8000-00000000000c";

type Row = Record<string, any>;
const db = {
  tables: {} as Record<string, Row[]>,
  failSelect: new Set<string>(),
  // RLS stand-in for `businesses`: only the owner_id user may update.
  rlsUser: OWNER as string,
  audit: [] as any[],
};

function query(table: string, opts: { rls: boolean }) {
  const filters: ((r: Row) => boolean)[] = [];
  let op: "select" | "update" | "delete" | "upsert" | "insert" = "select";
  let patch: any = null;
  let lim: number | null = null;
  const rows = () => (db.tables[table] ??= []);
  const run = () => {
    if (op === "select" && db.failSelect.has(table)) return { data: null, error: { message: "boom" } };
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
vi.mock("@/lib/audit", () => ({ logAudit: async (x: any) => void db.audit.push(x) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/i18n/server", () => ({ getT: async () => (k: string) => k }));

const guard = { userId: OWNER, businessId: BIZ as string | null, role: "owner", calls: [] as any[] };
vi.mock("@/lib/authorize", async () => {
  const actual = await vi.importActual<typeof import("./authorize")>("./authorize");
  return {
    ...actual,
    authorize: async (caps: unknown, opts?: { action?: string }) => {
      guard.calls.push({ caps, action: opts?.action });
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
import * as goal from "@/app/(app)/dashboard/goal-actions";
import * as loyalty from "@/app/(app)/loyalty/actions";
import * as marketing from "@/app/(app)/marketing/marketing-actions";
import * as review from "@/app/(app)/settings/review-actions";

function fd(entries: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}
const member = (id: string) => db.tables.business_memberships.find((m) => m.id === id);

beforeEach(() => {
  guard.userId = OWNER;
  guard.businessId = BIZ;
  guard.role = "owner";
  guard.calls = [];
  db.failSelect = new Set();
  db.rlsUser = OWNER;
  db.audit = [];
  db.tables = {
    businesses: [
      { id: BIZ, owner_id: OWNER, name: "Biz", currency: "EUR", timezone: "Europe/Tirane", bank_iban: "XK05 0000", vat_rate: 0, deposits_enabled: false },
      { id: OTHER_BIZ, owner_id: "zzz", name: "Other" },
    ],
    business_memberships: [
      { id: M_OWNER, business_id: BIZ, user_id: OWNER, role: "owner", permissions: null },
      { id: M_AGENT, business_id: BIZ, user_id: AGENT, role: "staff", permissions: { rentals: true, "payments.refund": true, team: true } },
      { id: M_FOREIGN, business_id: OTHER_BIZ, user_id: "y", role: "staff", permissions: null },
    ],
    role_permissions: [],
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("Team — last-owner rule (AC9)", () => {
  it("owner cannot change their own role → last_owner toast, nothing changed, nothing logged", async () => {
    await expect(staff.updateStaffRole(fd({ membership_id: M_OWNER, role: "manager" }))).rejects.toThrow("REDIRECT:/team?toast=last_owner");
    expect(member(M_OWNER)!.role).toBe("owner");
    expect(db.audit).toEqual([]);
  });

  it("owner cannot remove themselves → last_owner toast, membership kept", async () => {
    await expect(staff.removeStaff(fd({ membership_id: M_OWNER }))).rejects.toThrow("REDIRECT:/team?toast=last_owner");
    expect(member(M_OWNER)).toBeTruthy();
  });

  it("with a second owner, an owner membership is still not changeable here", async () => {
    db.tables.business_memberships.push({ id: "0000000d-0000-4000-8000-00000000000d", business_id: BIZ, user_id: "co", role: "owner" });
    await expect(staff.removeStaff(fd({ membership_id: M_OWNER }))).rejects.toThrow("REDIRECT:/team?toast=owner_member");
    expect(member(M_OWNER)).toBeTruthy();
  });

  it("owner's per-person permissions cannot be set", async () => {
    await expect(staff.updateStaffPermissions(fd({ membership_id: M_OWNER, perm_rentals: "on" }))).rejects.toThrow("REDIRECT:/team?toast=last_owner");
    expect(member(M_OWNER)!.permissions).toBeNull();
  });

  it("owner-count query failing → refused (fail closed)", async () => {
    db.failSelect.add("business_memberships");
    await expect(staff.removeStaff(fd({ membership_id: M_AGENT }))).rejects.toThrow("REDIRECT:/team?toast=failed");
    expect(member(M_AGENT)).toBeTruthy();
  });
});

describe("Team — membership ids pinned to the caller's business", () => {
  it.each([
    ["updateStaffRole", () => staff.updateStaffRole(fd({ membership_id: M_FOREIGN, role: "manager" }))],
    ["removeStaff", () => staff.removeStaff(fd({ membership_id: M_FOREIGN }))],
    ["updateStaffPermissions", () => staff.updateStaffPermissions(fd({ membership_id: M_FOREIGN, perm_rentals: "on" }))],
  ])("%s on another business's member → failed, untouched", async (_n, call) => {
    await expect(call()).rejects.toThrow("REDIRECT:/team?toast=failed");
    expect(member(M_FOREIGN)).toEqual({ id: M_FOREIGN, business_id: OTHER_BIZ, user_id: "y", role: "staff", permissions: null });
  });

  it("QA-C D-1: owner-only key on ANOTHER business's member → failed, nothing logged here (membership pinned first)", async () => {
    await expect(staff.updateStaffPermissions(fd({ membership_id: M_FOREIGN, perm_rentals: "on", perm_team: "on" }))).rejects.toThrow(
      "REDIRECT:/team?toast=failed"
    );
    expect(db.audit).toEqual([]);
    expect(member(M_FOREIGN)).toEqual({ id: M_FOREIGN, business_id: OTHER_BIZ, user_id: "y", role: "staff", permissions: null });
  });

  it("non-uuid membership id → failed, no query", async () => {
    await expect(staff.removeStaff(fd({ membership_id: "1 or 1=1" }))).rejects.toThrow("REDIRECT:/team?toast=failed");
  });
});

describe("Team — changes are saved and logged before → after (AC29)", () => {
  it("role change: saved, one log row with before/after", async () => {
    await staff.updateStaffRole(fd({ membership_id: M_AGENT, role: "manager" }));
    expect(member(M_AGENT)!.role).toBe("manager");
    expect(db.audit).toEqual([
      expect.objectContaining({ action: "member_role_changed", entityId: M_AGENT, metadata: { before: { role: "staff" }, after: { role: "manager" } } }),
    ]);
  });

  it("same role → no write, no log", async () => {
    await staff.updateStaffRole(fd({ membership_id: M_AGENT, role: "staff" }));
    expect(db.audit).toEqual([]);
  });

  it("remove: membership gone, log keeps the previous role", async () => {
    await staff.removeStaff(fd({ membership_id: M_AGENT }));
    expect(member(M_AGENT)).toBeUndefined();
    expect(db.audit[0]).toMatchObject({ action: "member_removed", metadata: { before: { role: "staff" }, after: null } });
  });

  it("permissions: stored owner-only junk is stripped, valid switch kept, diff logged", async () => {
    await staff.updateStaffPermissions(fd({ membership_id: M_AGENT, perm_rentals: "on", perm_cars: "on" }));
    const p = member(M_AGENT)!.permissions;
    expect(p).not.toHaveProperty("team");
    expect(p["payments.refund"]).toBe(true);
    expect(p.cars).toBe(true);
    const row = db.audit.find((a) => a.action === "member_permissions_changed");
    expect(row.metadata.before).toMatchObject({ team: true, cars: null });
    expect(row.metadata.after).toMatchObject({ team: null, cars: true });
  });

  it("role defaults: saved for both roles, a log row per changed role", async () => {
    await staff.updateRoleDefaults(fd({ m_rentals: "on", m_cars: "on", s_rentals: "on" }));
    const rp = db.tables.role_permissions;
    expect(rp.find((r) => r.role === "manager")!.permissions.cars).toBe(true);
    expect(rp.find((r) => r.role === "staff")!.permissions.cars).toBe(false);
    expect(db.audit.map((a) => [a.action, a.metadata.role])).toEqual([
      ["role_defaults_changed", "manager"],
      ["role_defaults_changed", "staff"],
    ]);
  });

  it("createStaff logs member_added with the role", async () => {
    const r = await staff.createStaff({}, fd({ email: "new@example.test", role: "staff" }));
    expect(r.ok).toBe(true);
    expect(db.audit[0]).toMatchObject({ action: "member_added", metadata: { after: { role: "staff" } } });
  });
});

describe("Team — owner-only keys can never be granted (AC6)", () => {
  it.each(["team", "export", "owner", "iban", "billing"])("per-person perm_%s → refused, nothing saved, attempt logged", async (k) => {
    const before = structuredClone(member(M_AGENT));
    await expect(staff.updateStaffPermissions(fd({ membership_id: M_AGENT, perm_rentals: "on", [`perm_${k}`]: "on" }))).rejects.toThrow("REDIRECT:/team?toast=failed");
    expect(member(M_AGENT)).toEqual(before);
    expect(db.audit).toEqual([expect.objectContaining({ action: "permission_change_refused", metadata: { rejected: [k] } })]);
  });

  it.each(["m_team", "s_export", "m_owner"])("role default %s → refused, nothing saved", async (field) => {
    await expect(staff.updateRoleDefaults(fd({ m_rentals: "on", [field]: "on" }))).rejects.toThrow("REDIRECT:/team?toast=failed");
    expect(db.tables.role_permissions).toEqual([]);
  });

  it("stored role default with an owner-only key is not carried over", async () => {
    db.tables.role_permissions = [{ business_id: BIZ, role: "staff", permissions: { rentals: true, team: true, "finance.write": true } }];
    await staff.updateRoleDefaults(fd({ s_rentals: "on" }));
    const p = db.tables.role_permissions.find((r) => r.role === "staff")!.permissions;
    expect(p).not.toHaveProperty("team");
    expect(p["finance.write"]).toBe(true);
  });
});

describe("updateBusiness — owner only, honest result", () => {
  const form = () => fd({ name: "New name", currency: "EUR", timezone: "Europe/Tirane", bank_iban: "XK05 9999" });

  it("asks for the owner capability", async () => {
    await settings.updateBusiness({}, form());
    expect(guard.calls[0]).toEqual({ caps: "owner", action: "updateBusiness" });
  });

  it("owner: saved, ok, changed field NAMES logged (no IBAN value)", async () => {
    expect(await settings.updateBusiness({}, form())).toEqual({ ok: true });
    expect(db.tables.businesses[0].bank_iban).toBe("XK05 9999");
    const row = db.audit[0];
    expect(row.action).toBe("settings_updated");
    expect(row.metadata.changed).toContain("bank_iban");
    expect(JSON.stringify(row.metadata)).not.toContain("XK05");
  });

  it("0 rows updated (database refused) → error, never ok", async () => {
    db.rlsUser = "someone-else";
    const r = await settings.updateBusiness({}, form());
    expect(r.ok).toBeUndefined();
    expect(r.error).toBe("That didn't work and nothing was changed. Please try again.");
    expect(db.audit).toEqual([]);
  });

  it("writes only the guard's business", async () => {
    await settings.updateBusiness({}, fd({ name: "X", id: OTHER_BIZ, business_id: OTHER_BIZ }));
    expect(db.tables.businesses[1].name).toBe("Other");
  });
});

describe("Onboarding — one business per login (F-6, #51)", () => {
  it("agent of a business → back to dashboard, no new business", async () => {
    guard.userId = AGENT;
    guard.role = "staff";
    await expect(onboarding.createBusiness({}, fd({ name: "Second" }))).rejects.toThrow("REDIRECT:/dashboard");
    expect(db.tables.businesses).toHaveLength(2);
  });

  it("owner → back to dashboard, no new business", async () => {
    await expect(onboarding.createBusiness({}, fd({ name: "Second" }))).rejects.toThrow("REDIRECT:/dashboard");
    expect(db.tables.businesses).toHaveLength(2);
  });

  it("belt and braces: resolver says none but a membership row exists → refused", async () => {
    guard.userId = AGENT;
    guard.businessId = null;
    await expect(onboarding.createBusiness({}, fd({ name: "Second" }))).rejects.toThrow("REDIRECT:/dashboard");
    expect(db.tables.businesses).toHaveLength(2);
  });

  it("membership check fails → refused with the check-failed message", async () => {
    guard.userId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    guard.businessId = null;
    db.failSelect.add("business_memberships");
    expect(await onboarding.createBusiness({}, fd({ name: "New" }))).toEqual({ error: "We couldn't check your access. Try again." });
    expect(db.tables.businesses).toHaveLength(2);
  });

  it("brand-new user → business + owner membership created", async () => {
    const NEW = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    guard.userId = NEW;
    guard.businessId = null;
    await expect(onboarding.createBusiness({}, fd({ name: "Fresh Rent" }))).rejects.toThrow("REDIRECT:/dashboard");
    expect(db.tables.businesses.find((b) => b.owner_id === NEW)).toMatchObject({ name: "Fresh Rent" });
    expect(db.tables.business_memberships.find((m) => m.user_id === NEW)).toMatchObject({ role: "owner" });
  });
});

describe("#48 — businesses writes that change nothing are not reported as saved", () => {
  beforeEach(() => {
    guard.userId = AGENT; // requireBusiness() resolves via the RLS stub below
    db.rlsUser = "someone-else"; // database refuses the update (non-owner)
    db.tables.business_memberships = db.tables.business_memberships.filter((m) => m.user_id !== OWNER);
  });

  it("revenue goal → owner-only message", async () => {
    expect(await goal.setRevenueGoal({}, fd({ target: "8000" }))).toEqual({ error: "Only the owner can do this." });
  });
  it("loyalty → owner_only toast", async () => {
    await expect(loyalty.saveLoyaltySettings(fd({ min_rentals: "3" }))).rejects.toThrow("REDIRECT:/marketing?toast=owner_only");
  });
  it("marketing switch → owner_only toast", async () => {
    await expect(marketing.setMarketingFeature(fd({ feature: "loyalty", on: "1" }))).rejects.toThrow("REDIRECT:/marketing?toast=owner_only");
  });
  it("Google review link → owner_only toast", async () => {
    await expect(review.saveGoogleReview(fd({ google_review_url: "g.page/x" }))).rejects.toThrow("REDIRECT:/settings?toast=owner_only");
  });
  it("owner: goal saves as before", async () => {
    db.rlsUser = OWNER;
    guard.userId = OWNER;
    db.tables.business_memberships.push({ id: M_OWNER, business_id: BIZ, user_id: OWNER, role: "owner", permissions: null });
    expect(await goal.setRevenueGoal({}, fd({ target: "8000" }))).toEqual({ ok: true });
    expect(db.tables.businesses[0].monthly_revenue_target_cents).toBe(800000);
  });
});
