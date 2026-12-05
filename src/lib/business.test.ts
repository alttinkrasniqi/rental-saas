// QA (independent, SEC-02 phase A review 2026-12-05): business.ts behaviour
// preservation. The pre-SEC-02 getBusiness / getCurrentRole / getCurrentMembership
// (git HEAD df9e025, src/lib/business.ts) are re-stated below as the LEGACY
// reference and run against the same stubbed Supabase data as the new code.
// Live account shapes (M1-step2-plan §4.1, Q18): owners, 1 agent, 0 managers,
// 0 users in two businesses.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db: { user: { id: string } | null; tables: Record<string, Row[]> } = { user: null, tables: {} };

// Minimal PostgREST-like stub: select / eq / limit / maybeSingle / await.
function chain(table: string) {
  const filters: [string, unknown][] = [];
  let lim: number | null = null;
  const rows = () => {
    let r = (db.tables[table] ?? []).filter((row) => filters.every(([c, v]) => row[c] === v));
    if (lim !== null) r = r.slice(0, lim);
    return r;
  };
  const q: any = {
    select: () => q,
    eq: (c: string, v: unknown) => (filters.push([c, v]), q),
    limit: (n: number) => ((lim = n), q),
    maybeSingle: async () => {
      const r = rows();
      return r.length > 1 ? { data: null, error: { message: "multiple rows" } } : { data: r[0] ?? null, error: null };
    },
    then: (res: any, rej: any) => Promise.resolve({ data: rows(), error: null }).then(res, rej),
  };
  return q;
}
const client = () => ({
  auth: { getUser: async () => ({ data: { user: db.user }, error: null }) },
  from: (t: string) => chain(t),
});
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error("REDIRECT:" + to); } }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));

import { getBusiness, getCurrentMembership, getCurrentRole, requireRole } from "./business";

// ---- LEGACY reference (verbatim logic from HEAD:src/lib/business.ts) ----
async function legacyGetBusiness(): Promise<Row | null> {
  const supabase: any = client();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: m } = await supabase.from("business_memberships").select("business_id").eq("user_id", user.id).limit(1).maybeSingle();
  if (m?.business_id) {
    const { data } = await supabase.from("businesses").select("*").eq("id", m.business_id).maybeSingle();
    if (data) return data;
  }
  const { data } = await supabase.from("businesses").select("*").eq("owner_id", user.id).limit(1).maybeSingle();
  return data ?? null;
}
async function legacyGetCurrentRole(): Promise<string | null> {
  const supabase: any = client();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const business: any = await legacyGetBusiness();
  if (!business) return null;
  const { data } = await supabase.from("business_memberships").select("role").eq("user_id", user.id).eq("business_id", business.id).maybeSingle();
  if (data?.role) return data.role;
  return business.owner_id === user.id ? "owner" : null;
}
async function legacyGetCurrentMembership(): Promise<{ role: string; permissions: unknown } | null> {
  const supabase: any = client();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const business: any = await legacyGetBusiness();
  if (!business) return null;
  const { data } = await supabase.from("business_memberships").select("role, permissions").eq("user_id", user.id).eq("business_id", business.id).maybeSingle();
  if (data?.role) return { role: data.role, permissions: data.permissions ?? null };
  return business.owner_id === user.id ? { role: "owner", permissions: null } : null;
}
async function outcome(p: Promise<unknown>) {
  try { await p; return "ok"; } catch (e) { return (e as Error).message; }
}
async function legacyRequireOwner() {
  const r = await legacyGetCurrentRole();
  if (!r || r !== "owner") throw new Error("FORBIDDEN");
}
// --------------------------------------------------------------------------

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

async function snapshot() {
  const nb = await getBusiness();
  const ob = await legacyGetBusiness();
  return {
    newer: { business: nb?.id ?? null, role: await getCurrentRole(), membership: await getCurrentMembership(), owner: await outcome(requireRole(["owner"])) },
    legacy: { business: (ob?.id as string) ?? null, role: await legacyGetCurrentRole(), membership: await legacyGetCurrentMembership(), owner: await outcome(legacyRequireOwner()) },
  };
}

beforeEach(() => {
  db.user = null;
  db.tables = {};
});

describe("QA — business.ts gives the same answers as before for the live account shapes", () => {
  it("signed out", async () => {
    const s = await snapshot();
    expect(s.newer).toEqual(s.legacy);
  });
  it("owner with an owner membership row (every business created by onboarding)", async () => {
    db.user = { id: OWNER };
    db.tables = { businesses: [{ id: A, owner_id: OWNER }], business_memberships: [{ user_id: OWNER, business_id: A, role: "owner", permissions: null }] };
    const s = await snapshot();
    expect(s.newer).toEqual(s.legacy);
    expect(s.newer).toMatchObject({ business: A, role: "owner", owner: "ok" });
  });
  it("owner via owner_id only (no membership row, pre-migration)", async () => {
    db.user = { id: OWNER };
    db.tables = { businesses: [{ id: A, owner_id: OWNER }], business_memberships: [] };
    const s = await snapshot();
    expect(s.newer).toEqual(s.legacy);
    expect(s.newer).toMatchObject({ business: A, role: "owner", owner: "ok" });
  });
  for (const permissions of [null, {}, { rentals: true, calendar: true, clients: true }, { finance: false, cars: true }]) {
    it(`agent (staff membership, overrides ${JSON.stringify(permissions)})`, async () => {
      db.user = { id: AGENT };
      db.tables = { businesses: [{ id: A, owner_id: OWNER }], business_memberships: [{ user_id: AGENT, business_id: A, role: "staff", permissions }] };
      const s = await snapshot();
      expect(s.newer).toEqual(s.legacy);
      expect(s.newer).toMatchObject({ business: A, role: "staff", owner: "FORBIDDEN" });
    });
  }
  it("signed in, no business → both null (layout sends to onboarding)", async () => {
    db.user = { id: AGENT };
    const s = await snapshot();
    expect(s.newer).toEqual(s.legacy);
  });
});

describe("QA — intended differences (shapes not live: 0 accounts per plan §4.1, not verified by QA)", () => {
  it("two memberships: legacy picked an arbitrary first row; new refuses (null)", async () => {
    db.user = { id: AGENT };
    db.tables = {
      businesses: [{ id: A, owner_id: OWNER }, { id: B, owner_id: "x" }],
      business_memberships: [
        { user_id: AGENT, business_id: A, role: "staff", permissions: null },
        { user_id: AGENT, business_id: B, role: "manager", permissions: null },
      ],
    };
    const s = await snapshot();
    expect(s.legacy.business).toBe(A);
    expect(s.newer).toEqual({ business: null, role: null, membership: null, owner: "FORBIDDEN" });
  });
  it("membership whose business row is missing/hidden while the user owns another: legacy fell back to the owned one; new returns no business", async () => {
    db.user = { id: OWNER };
    db.tables = { businesses: [{ id: B, owner_id: OWNER }], business_memberships: [{ user_id: OWNER, business_id: A, role: "staff", permissions: null }] };
    const s = await snapshot();
    expect(s.legacy).toMatchObject({ business: B, role: "owner" });
    expect(s.newer.business).toBeNull();
    // SEC-02 C fixed QA D-2: no business → no role and no membership either; requireRole(owner) refuses.
    expect(s.newer).toEqual({ business: null, role: null, membership: null, owner: "FORBIDDEN" });
  });
});
