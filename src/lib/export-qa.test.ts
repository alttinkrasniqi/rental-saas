// SEC-03 independent QA (2026-12-06): edge cases not covered by the implementer's
// tests — CSV-injection bypass attempts, null business, first-page failures on a
// later table, thrown fetches, no error detail leaked, team CSV columns.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { csvCell, toCsv, CSV_BOM } from "./csv";
import { EXPORT_TABLES } from "./export-tables";

describe("csvCell — bypass attempts", () => {
  it.each([
    ["-1e5", "'-1e5"], // scientific notation is not a "plain number" → neutralised (harmless)
    ["+1", "'+1"],
    ["+38344123456", "'+38344123456"], // phone numbers with + keep the + visible as text
    ["-1+2", "'-1+2"],
    ["--1", "'--1"],
    ["-.5", "'-.5"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["=HYPERLINK(\"http://x\")", "\"'=HYPERLINK(\"\"http://x\"\")\""],
    ["\t=1+1", "'\t=1+1"],
  ])("%j → %j", (input, out) => {
    expect(csvCell(input)).toBe(out);
  });

  it("a plain number with a formula on the next line is NOT treated as a plain number", () => {
    // JS `$` (no m flag) only matches at the very end, so this must be neutralised.
    expect(csvCell("-500\n=1+1")).toBe("\"'-500\n=1+1\"");
    expect(csvCell("-500\r=1+1")).toBe("\"'-500\r=1+1\"");
  });

  it("numeric values (typeof number) stay numbers, including negatives and zero", () => {
    expect(csvCell(-500)).toBe("-500");
    expect(csvCell(-12.5)).toBe("-12.5");
    expect(csvCell(0)).toBe("0");
    expect(csvCell(-1e21)).toBe("'-1e+21"); // String() gives exponent form → text, still harmless
  });

  it("jsonb scalar strings arrive as plain strings and are neutralised", () => {
    expect(csvCell("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
  });

  it("jsonb objects/arrays start with { or [ and cannot be formulas", () => {
    expect(csvCell({ "=x": "=y" })).toBe('"{""=x"":""=y""}"');
    expect(csvCell(["=1"])).toBe('"[""=1""]"');
  });

  it("leading LF / space before = is quoted but not prefixed (documented: spreadsheets do not run these as formulas)", () => {
    expect(csvCell("\n=1+1")).toBe('"\n=1+1"');
    expect(csvCell(" =1+1")).toBe(" =1+1");
  });

  it("dangerous header names are neutralised", () => {
    const out = toCsv([{ "=evil": 1, "-x": "a" }]);
    expect(out.startsWith(CSV_BOM + "'=evil,'-x\r\n")).toBe(true);
  });

  it("Albanian letters in values and quotes survive round-trip", () => {
    const out = toCsv([{ emri: "Arbër Çeku, \"Prishtinë\"" }]);
    expect(out).toBe(CSV_BOM + 'emri\r\n"Arbër Çeku, ""Prishtinë"""\r\n');
  });
});

// ---------------- route ----------------
const BIZ = "11111111-1111-4111-8111-111111111111";
type Row = Record<string, any>;
const db = {
  tables: {} as Record<string, Row[]>,
  queries: [] as { table: string; select: string; eq: [string, unknown][] }[],
  failFirstPage: null as string | null,
  throwOn: null as string | null,
  audit: [] as any[],
};
function query(table: string) {
  const q = { table, select: "*", eq: [] as [string, unknown][], range: null as [number, number] | null };
  db.queries.push(q);
  const run = () => {
    if (db.throwOn === table) throw new Error("network detail SECRET-123");
    if (db.failFirstPage === table) return { data: null, error: { message: "permission denied SECRET-456" } };
    let hit = (db.tables[table] ?? []).filter((r) => q.eq.every(([c, v]) => r[c] === v));
    if (q.range) hit = hit.slice(q.range[0], q.range[1] + 1);
    const cols = q.select === "*" ? null : q.select.split(",");
    return { data: hit.map((r) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c]])) : { ...r })), error: null };
  };
  const b: any = {
    select: (s: string) => ((q.select = s), b),
    eq: (c: string, v: unknown) => (q.eq.push([c, v]), b),
    order: () => b,
    range: (f: number, t: number) => ((q.range = [f, t]), b),
    then: (a: any, r: any) => {
      try {
        return Promise.resolve(run()).then(a, r);
      } catch (e) {
        return Promise.reject(e).then(a, r);
      }
    },
  };
  return b;
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => query(t) }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async (x: any) => void db.audit.push(x) }));
const guard = { businessId: BIZ as string | null };
vi.mock("@/lib/authorize", async () => {
  const actual = await vi.importActual<typeof import("./authorize")>("./authorize");
  return {
    ...actual,
    authorize: async () => ({ userId: "u", businessId: guard.businessId, role: "owner", can: () => true, assertOwns: async () => {} }),
  };
});
import { GET } from "@/app/(app)/export/route";
const req = (qs = "") => new NextRequest(`http://localhost/export${qs}`);

beforeEach(() => {
  guard.businessId = BIZ;
  db.queries = [];
  db.audit = [];
  db.failFirstPage = null;
  db.throwOn = null;
  db.tables = {};
  for (const t of EXPORT_TABLES) db.tables[t.name] = [{ id: `${t.name}-1`, business_id: BIZ, [t.scope]: BIZ }];
  db.tables.business_memberships = [
    { id: "m1", business_id: BIZ, user_id: "u", role: "owner", name: "Arta", email: "a@example.test", avatar_url: "x", password_hash: "NOPE", totp_secret: "NOPE" },
  ];
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("GET /export — QA edge cases", () => {
  it("owner context without a business → forbidden redirect, nothing read, nothing logged", async () => {
    guard.businessId = null;
    const res = await GET(req());
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/settings?toast=forbidden");
    expect(db.queries).toEqual([]);
    expect(db.audit).toEqual([]);
  });

  it.each(["audit_log", "role_permissions", "businesses"])("first page of %s fails → whole export fails, no detail leaked", async (t) => {
    db.failFirstPage = t;
    const res = await GET(req());
    expect(res.status).toBe(307);
    const loc = res.headers.get("location")!;
    expect(loc).toContain("/settings?toast=export_failed");
    expect(loc).not.toContain("SECRET");
    expect(await res.text()).not.toContain("SECRET");
    expect(db.audit).toEqual([]);
  });

  it("a thrown fetch (network) fails the whole export, no detail in the response or log", async () => {
    db.throwOn = "payments";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await GET(req());
    expect(res.headers.get("location")).toContain("toast=export_failed");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("SECRET");
    expect(db.audit).toEqual([]);
  });

  it("CSV of a failing table also fails closed", async () => {
    db.failFirstPage = "expenses";
    const res = await GET(req("?format=csv&table=expenses"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("toast=export_failed");
  });

  it("team CSV has exactly the whitelisted columns — no avatar or auth fields", async () => {
    const res = await GET(req("?format=csv&table=business_memberships"));
    const text = (await res.text()).replace(CSV_BOM, "");
    const header = text.split("\r\n")[0];
    expect(header).toBe("id,business_id,user_id,role,name,email,phone,position,permissions,created_at");
    expect(text).not.toContain("NOPE");
  });

  it("team CSV with zero rows still has the header", async () => {
    db.tables.business_memberships = [];
    const text = (await (await GET(req("?format=csv&table=business_memberships"))).text()).replace(CSV_BOM, "");
    expect(text).toBe("id,business_id,user_id,role,name,email,phone,position,permissions,created_at\r\n");
  });

  it("table name lookalikes are refused (case, whitespace, encoded)", async () => {
    for (const t of ["Rentals", "rentals%20", "rentals;drop", "__proto__", "constructor"]) {
      const res = await GET(req(`?format=csv&table=${t}`));
      expect(res.status, t).toBe(400);
    }
    expect(db.queries).toEqual([]);
  });

  it("JSON format_version 2 bundle shape; no-store; table param ignored for JSON", async () => {
    const res = await GET(req("?table=rentals"));
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = JSON.parse(await res.text());
    expect(Object.keys(body)).toEqual(["exported_at", "format_version", "business_id", "row_counts", "tables"]);
    expect(body.format_version).toBe(2);
    expect(body.business_id).toBe(BIZ);
    expect(Object.keys(body.tables)).toHaveLength(EXPORT_TABLES.length);
  });
});
