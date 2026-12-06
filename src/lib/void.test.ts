// DAT-01 2b — void helpers and "voided rows never count" across the app.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { isVoided, parseReason, REASON_MAX, sumActiveCents, withoutVoided } from "./void";

describe("parseReason", () => {
  it("trims and accepts 1..500 characters", () => {
    expect(parseReason("  dup  ")).toEqual({ ok: true, reason: "dup" });
    expect(parseReason("x".repeat(REASON_MAX))).toEqual({ ok: true, reason: "x".repeat(500) });
    expect(parseReason(`  ${"x".repeat(500)}  `)).toEqual({ ok: true, reason: "x".repeat(500) });
  });

  it.each([[undefined], [null], [""], ["   "], ["\n\t"], ["x".repeat(501)], [5], [{}]])("refuses %j", (v) => {
    expect(parseReason(v)).toEqual({ ok: false });
  });
});

describe("voided rows are excluded from totals", () => {
  const rows = [
    { id: "a", amount_cents: 1000, voided_at: null },
    { id: "b", amount_cents: 2500, voided_at: "2026-12-06T10:00:00Z" },
    { id: "c", amount_cents: 400 }, // before the migration: no column at all
    { id: "d", amount_cents: 99, voided_at: "" },
  ];

  it("isVoided only for a real timestamp", () => {
    expect(rows.map(isVoided)).toEqual([false, true, false, false]);
    expect(isVoided(null)).toBe(false);
    expect(isVoided(undefined)).toBe(false);
  });

  it("withoutVoided / sumActiveCents leave the voided row out", () => {
    expect(withoutVoided(rows).map((r) => r.id)).toEqual(["a", "c", "d"]);
    expect(sumActiveCents(rows)).toBe(1499);
    expect(sumActiveCents(null)).toBe(0);
    expect(sumActiveCents([{ amount_cents: "12" as unknown as number }, { amount_cents: 3 }])).toBe(3);
  });
});

// Every page that reads expenses or traffic_fines for display/totals must use the
// void helpers. Actions (writes) and the export (keeps everything) are exempt.
describe("every reader of expenses / traffic_fines filters voided rows", () => {
  const REPO = resolve(__dirname, "../..");
  const files: string[] = [];
  (function walk(dir: string) {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) files.push(p);
    }
  })(join(REPO, "src"));
  const rel = (p: string) => relative(REPO, p).split(sep).join("/");
  const EXEMPT = new Set([
    "src/app/(app)/expenses/actions.ts",
    "src/app/(app)/fines/actions.ts",
    "src/app/(app)/export/route.ts",
  ]);

  it("found the known readers and each imports the void helpers", () => {
    const readers = files
      .filter((f) => /\.from\(\s*["'`](expenses|traffic_fines)["'`]\s*\)/.test(readFileSync(f, "utf8")))
      .map(rel)
      .filter((f) => !EXEMPT.has(f))
      .sort();
    expect(readers).toEqual([
      "src/app/(app)/expenses/page.tsx",
      "src/app/(app)/fines/page.tsx",
      "src/app/(app)/reports/pnl/page.tsx",
    ]);
    for (const f of readers) expect(readFileSync(join(REPO, f), "utf8"), f).toMatch(/from "@\/lib\/void"/);
  });
});
