// QA (independent, SEC-02 phase C review 2026-12-05): getAppContext() — the one
// read the back-office layout uses. The layout (src/app/(app)/layout.tsx) maps
// signed_out → /login, none → /onboarding, everything else that isn't "ok" → an
// in-place message page (no redirect). `route()` below restates that mapping so
// the 0 / 1 / 2 memberships and unreadable-business cases are checked end to end
// at the decision level (the JSX itself is not rendered here).
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db: { user: { id: string } | null; tables: Record<string, Row[]>; fail: Set<string> } = { user: null, tables: {}, fail: new Set() };

function chain(table: string) {
  const filters: [string, unknown][] = [];
  let lim: number | null = null;
  const res = () => {
    if (db.fail.has(table)) return { data: null, error: { message: "boom" } };
    let r = (db.tables[table] ?? []).filter((row) => filters.every(([c, v]) => row[c] === v));
    if (lim !== null) r = r.slice(0, lim);
    return { data: r, error: null };
  };
  const q: any = {
    select: () => q,
    eq: (c: string, v: unknown) => (filters.push([c, v]), q),
    limit: (n: number) => ((lim = n), q),
    maybeSingle: async () => {
      const r = res();
      if (r.error) return r;
      return r.data!.length > 1 ? { data: null, error: { message: "multiple" } } : { data: r.data![0] ?? null, error: null };
    },
    then: (a: any, b: any) => Promise.resolve(res()).then(a, b),
  };
  return q;
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: db.user }, error: null }) }, from: (t: string) => chain(t) }),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error("REDIRECT:" + to); } }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));

import { getAppContext, getBusiness, getCurrentMembership, getCurrentRole } from "./business";

const U = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

// Restatement of layout.tsx:28-46.
function route(status: string): string {
  if (status === "signed_out") return "redirect:/login";
  if (status === "none") return "redirect:/onboarding";
  if (status !== "ok") return "message";
  return "render";
}

beforeEach(() => {
  db.user = { id: U };
  db.fail = new Set();
  db.tables = { businesses: [{ id: A, owner_id: U, name: "A" }, { id: B, owner_id: "other", name: "B" }], business_memberships: [] };
});

describe("QA-L getAppContext / layout decision", () => {
  it("signed out → /login", async () => {
    db.user = null;
    const c = await getAppContext();
    expect([c.status, route(c.status), c.business, c.role]).toEqual(["signed_out", "redirect:/login", null, null]);
  });

  it("0 memberships, owns nothing → none → /onboarding", async () => {
    db.tables.businesses = [{ id: B, owner_id: "other" }];
    const c = await getAppContext();
    expect([c.status, route(c.status)]).toEqual(["none", "redirect:/onboarding"]);
  });

  it("0 memberships but owns a business (owner_id fallback) → ok as owner", async () => {
    const c = await getAppContext();
    expect([c.status, c.business?.id, c.role]).toEqual(["ok", A, "owner"]);
  });

  it("1 membership (staff) → ok with role + overrides", async () => {
    db.tables.business_memberships = [{ user_id: U, business_id: B, role: "staff", permissions: { rentals: true } }];
    const c = await getAppContext();
    expect([c.status, c.business?.id, c.role, c.permissions]).toEqual(["ok", B, "staff", { rentals: true }]);
    expect(await getCurrentMembership()).toEqual({ role: "staff", permissions: { rentals: true } });
  });

  it("2 memberships in different businesses → ambiguous → message page, NOT /onboarding", async () => {
    db.tables.business_memberships = [
      { user_id: U, business_id: A, role: "owner", permissions: null },
      { user_id: U, business_id: B, role: "staff", permissions: null },
    ];
    const c = await getAppContext();
    expect([c.status, route(c.status), c.business, c.role, c.permissions]).toEqual(["ambiguous", "message", null, null, null]);
    expect([await getBusiness(), await getCurrentRole(), await getCurrentMembership()]).toEqual([null, null, null]);
  });

  it("membership whose business row is unreadable (RLS-hidden / missing) → error → message page, no role leak", async () => {
    db.tables.business_memberships = [{ user_id: U, business_id: "33333333-3333-4333-8333-333333333333", role: "manager", permissions: null }];
    const c = await getAppContext();
    expect([c.status, route(c.status), c.business, c.role]).toEqual(["error", "message", null, null]);
    expect(await getCurrentRole()).toBeNull();
  });

  it("businesses read errors → error → message page", async () => {
    db.tables.business_memberships = [{ user_id: U, business_id: A, role: "owner", permissions: null }];
    db.fail.add("businesses");
    const c = await getAppContext();
    expect([c.status, route(c.status)]).toEqual(["error", "message"]);
  });

  it("memberships read errors → error → message page (fails closed, not /onboarding)", async () => {
    db.fail.add("business_memberships");
    const c = await getAppContext();
    expect([c.status, route(c.status)]).toEqual(["error", "message"]);
  });
});
