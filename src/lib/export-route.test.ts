// SEC-03 route: GET /export is owner-only, exports every listed table, pins every
// query to the caller's business, fails closed on a failed page and audits counts only.
// In-memory tables stand in for Supabase (same style as owner-only-actions.test.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { CSV_BOM } from "./csv";
import { EXPORT_TABLES } from "./export-tables";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

type Row = Record<string, any>;
type Q = { table: string; select: string; eq: [string, unknown][]; order: string | null; range: [number, number] | null };
const db = {
  tables: {} as Record<string, Row[]>,
  queries: [] as Q[],
  failTable: null as string | null,
  audit: [] as any[],
};

function query(table: string) {
  const q: Q = { table, select: "*", eq: [], order: null, range: null };
  db.queries.push(q);
  const run = () => {
    if (db.failTable === table && (q.range?.[0] ?? 0) > 0) return { data: null, error: { message: "boom" } };
    let hit = (db.tables[table] ?? []).filter((r) => q.eq.every(([c, v]) => r[c] === v));
    if (q.range) hit = hit.slice(q.range[0], q.range[1] + 1);
    const cols = q.select === "*" ? null : q.select.split(",");
    return { data: hit.map((r) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c]])) : { ...r })), error: null };
  };
  const b: any = {
    select: (s: string) => ((q.select = s), b),
    eq: (c: string, v: unknown) => (q.eq.push([c, v]), b),
    order: (c: string) => ((q.order = c), b),
    range: (f: number, t: number) => ((q.range = [f, t]), b),
    then: (a: any, r: any) => Promise.resolve(run()).then(a, r),
  };
  return b;
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => query(t) }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async (x: any) => void db.audit.push(x) }));

const guard = { deny: null as null | string, calls: [] as any[] };
vi.mock("@/lib/authorize", async () => {
  const actual = await vi.importActual<typeof import("./authorize")>("./authorize");
  return {
    ...actual,
    authorize: async (caps: unknown, opts?: { action?: string }) => {
      guard.calls.push({ caps, action: opts?.action });
      if (guard.deny) throw new actual.AuthzError(guard.deny as any);
      return { userId: OWNER, businessId: BIZ, business: { id: BIZ }, role: "owner", viaOwnerFallback: false, can: () => true, assertOwns: async () => {} };
    },
  };
});

import { GET } from "@/app/(app)/export/route";

const req = (qs = "") => new NextRequest(`http://localhost/export${qs}`);

beforeEach(() => {
  guard.deny = null;
  guard.calls = [];
  db.queries = [];
  db.failTable = null;
  db.audit = [];
  db.tables = {};
  for (const t of EXPORT_TABLES) {
    const scope = t.scope;
    db.tables[t.name] = [
      { id: `${t.name}-mine`, business_id: BIZ, [scope]: BIZ, secret_note: "=cmd", name: "Çelësi" },
      { id: `${t.name}-theirs`, business_id: OTHER, [scope]: OTHER, name: "other tenant" },
    ];
  }
  // 2,500 rentals to prove paging through the route.
  for (let i = 0; i < 2499; i++) db.tables.rentals.push({ id: `r${String(i).padStart(5, "0")}`, business_id: BIZ });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("GET /export — access", () => {
  it("asks for the owner capability first", async () => {
    await GET(req());
    expect(guard.calls[0]).toEqual({ caps: "owner", action: "export" });
  });

  it.each([
    ["OWNER_ONLY", "/settings?toast=owner_only"],
    ["FORBIDDEN", "/settings?toast=forbidden"],
    ["CHECK_FAILED", "/settings?toast=forbidden"],
    ["UNAUTHENTICATED", "/login"],
  ])("non-owner (%s) is refused, nothing read, nothing logged", async (code, to) => {
    guard.deny = code;
    const res = await GET(req("?format=csv&table=rentals"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname + new URL(res.headers.get("location")!).search).toBe(to);
    expect(db.queries).toEqual([]);
    expect(db.audit).toEqual([]);
  });
});

describe("GET /export — JSON full backup", () => {
  it("owner gets every listed table, only their own rows, all 2,500 rentals", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = JSON.parse(await res.text());
    expect(Object.keys(body.tables)).toEqual(EXPORT_TABLES.map((t) => t.name));
    for (const t of EXPORT_TABLES) {
      for (const r of body.tables[t.name]) expect(r[t.scope]).toBe(BIZ);
      expect(body.tables[t.name].some((r: Row) => r.name === "other tenant")).toBe(false);
    }
    expect(body.tables.rentals).toHaveLength(2500);
    expect(body.row_counts.rentals).toBe(2500);
  });

  it("every query is filtered by the caller's business (on the right column), ordered and paged", async () => {
    await GET(req());
    expect(db.queries.length).toBeGreaterThanOrEqual(EXPORT_TABLES.length);
    for (const q of db.queries) {
      const t = EXPORT_TABLES.find((x) => x.name === q.table)!;
      expect(q.eq, q.table).toEqual([[t.scope, BIZ]]);
      expect(q.order, q.table).toBe(t.order);
      expect(q.range, q.table).not.toBeNull();
    }
  });

  it("team export selects no auth data", async () => {
    await GET(req());
    const q = db.queries.find((x) => x.table === "business_memberships")!;
    expect(q.select).not.toBe("*");
  });

  it("audit has format, tables and counts only — no content", async () => {
    await GET(req());
    expect(db.audit).toHaveLength(1);
    const a = db.audit[0];
    expect(a.action).toBe("data_exported");
    expect(a.ctx.businessId).toBe(BIZ);
    expect(Object.keys(a.metadata).sort()).toEqual(["format", "row_counts", "tables"]);
    expect(a.metadata.format).toBe("json");
    expect(a.metadata.tables).toEqual(EXPORT_TABLES.map((t) => t.name));
    for (const v of Object.values(a.metadata.row_counts)) expect(typeof v).toBe("number");
    expect(JSON.stringify(a)).not.toContain("Çelësi");
  });

  it("a failed page fails the whole export: redirect with export_failed, no file, no audit", async () => {
    db.failTable = "rentals";
    const res = await GET(req());
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/settings?toast=export_failed");
    expect(db.audit).toEqual([]);
  });
});

describe("GET /export?format=csv", () => {
  it("any listed table as safe CSV with BOM, own rows only", async () => {
    const res = await GET(req("?format=csv&table=expenses"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("menaxhorentin-expenses-");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes.slice(3));
    expect(text).toContain("'=cmd");
    expect(text).toContain("Çelësi");
    expect(text).not.toContain("other tenant");
    expect(db.audit[0].metadata).toEqual({ format: "csv", tables: ["expenses"], row_counts: { expenses: 1 } });
  });

  it("CSV of rentals is complete (2,500 rows)", async () => {
    const res = await GET(req("?format=csv&table=rentals"));
    const text = await res.text();
    const lines = text.replace(CSV_BOM, "").trim().split("\r\n");
    expect(lines).toHaveLength(2501); // header + 2,500
  });

  it.each(["trusted_devices", "login_locations", "rate_limits", "nope", ""])("table=%j is refused with 400 and nothing is read", async (t) => {
    const res = await GET(req(`?format=csv&table=${t}`));
    expect(res.status).toBe(400);
    expect(db.queries).toEqual([]);
    expect(db.audit).toEqual([]);
  });
});
