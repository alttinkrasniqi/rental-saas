// SEC-03 (PRD M1-01 AC17/AC18): the export table list and the paging loop.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXPORT_EXCLUDED, EXPORT_TABLES, ExportFetchError, exportTable, fetchAll, type PageResult } from "./export-tables";

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i }));

/** Fake PostgREST range(): serves [from, to] from `all`, capped at `cap` rows. */
function fake(all: unknown[], cap = 1000) {
  const calls: [number, number][] = [];
  const fetch = async (from: number, to: number): Promise<PageResult> => {
    calls.push([from, to]);
    return { data: all.slice(from, Math.min(to + 1, from + cap)), error: null };
  };
  return { fetch, calls };
}

describe("fetchAll — paging", () => {
  it("returns all 2,500 rows, in order, over 1,000-row pages", async () => {
    const all = rows(2500);
    const f = fake(all);
    const got = await fetchAll("rentals", f.fetch);
    expect(got).toHaveLength(2500);
    expect(got).toEqual(all);
    expect(f.calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
      [2500, 3499],
    ]);
  });

  it("is still complete when the API caps pages below the page size", async () => {
    const all = rows(2500);
    const f = fake(all, 300);
    expect(await fetchAll("rentals", f.fetch)).toEqual(all);
  });

  it("exact multiple of the page size", async () => {
    expect(await fetchAll("x", fake(rows(2000)).fetch)).toHaveLength(2000);
  });

  it("empty table → []", async () => {
    expect(await fetchAll("x", fake([]).fetch)).toEqual([]);
  });

  it("a failed page (error) fails the whole export — no partial result", async () => {
    let n = 0;
    const fetch = async (from: number, to: number): Promise<PageResult> =>
      ++n === 2 ? { data: null, error: { message: "timeout" } } : { data: rows(2500).slice(from, to + 1), error: null };
    await expect(fetchAll("payments", fetch)).rejects.toBeInstanceOf(ExportFetchError);
  });

  it("a thrown page and a null-data page also fail", async () => {
    await expect(fetchAll("x", async () => Promise.reject(new Error("net")))).rejects.toBeInstanceOf(ExportFetchError);
    await expect(fetchAll("x", async () => ({ data: null, error: null }))).rejects.toBeInstanceOf(ExportFetchError);
  });
});

describe("EXPORT_TABLES", () => {
  it("contains the plan's list and none of the excluded tables", () => {
    const names = EXPORT_TABLES.map((t) => t.name);
    expect(names).toEqual([
      "businesses", "site_settings", "vehicles", "clients", "rentals", "payments", "deposit_transactions",
      "expenses", "traffic_fines", "rental_extras", "price_rules", "promo_codes", "maintenance_blocks",
      "rental_conditions", "leads", "reviews", "email_log", "audit_log", "business_memberships", "role_permissions",
      "booking_requests", "blocked_phones",
    ]);
    for (const x of EXPORT_EXCLUDED) expect(names).not.toContain(x);
  });

  it("only businesses is scoped by id; everything else by business_id", () => {
    for (const t of EXPORT_TABLES) expect(t.scope).toBe(t.name === "businesses" ? "id" : "business_id");
  });

  it("every table, scope column, order column and explicit column exists in the live-schema snapshot", () => {
    const csv = readFileSync("supabase/checks/expected/2026-12-09c/F1.csv", "utf8");
    const cols = new Map<string, Set<string>>();
    for (const line of csv.split(/\r?\n/).slice(1)) {
      const [table, , item, kind] = line.split(",");
      if (kind !== "column") continue;
      if (!cols.has(table)) cols.set(table, new Set());
      cols.get(table)!.add(item);
    }
    for (const t of EXPORT_TABLES) {
      const c = cols.get(t.name);
      expect(c, t.name).toBeTruthy();
      expect(c!.has(t.scope), `${t.name}.${t.scope}`).toBe(true);
      expect(c!.has(t.order), `${t.name}.${t.order}`).toBe(true);
      if (t.columns !== "*") for (const x of t.columns.split(",")) expect(c!.has(x), `${t.name}.${x}`).toBe(true);
    }
  });

  it("team export has no auth secrets", () => {
    const m = exportTable("business_memberships")!;
    expect(m.columns).not.toBe("*");
    expect(m.columns).not.toMatch(/token|password|secret|hash|totp/i);
  });

  it("booking requests export leaves out the IP hash; every other live column is exported", () => {
    const b = exportTable("booking_requests")!;
    const cols = b.columns.split(",");
    expect(cols).not.toContain("client_ip_hash");
    const csv = readFileSync("supabase/checks/expected/2026-12-09c/F1.csv", "utf8");
    const live = csv
      .split(/\r?\n/)
      .map((l) => l.split(","))
      .filter((p) => p[0] === "booking_requests" && p[3] === "column")
      .map((p) => p[2]);
    expect([...cols].sort()).toEqual(live.filter((c) => c !== "client_ip_hash").sort());
  });

  it("exportTable is a whitelist", () => {
    expect(exportTable("rentals")?.name).toBe("rentals");
    expect(exportTable("trusted_devices")).toBeNull();
    expect(exportTable("rentals; drop")).toBeNull();
    expect(exportTable(null)).toBeNull();
  });
});
