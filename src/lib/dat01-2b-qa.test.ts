// QA (Teuta) — DAT-01 2b independent checks (2026-12-06), on top of void.test.ts
// and money-actions.test.ts.
//  1. The 2b migration file is additive only: add column if not exists, no
//     default, no NOT NULL, one transaction, no RLS/policy/grant change.
//  2. Supabase's SQL editor must not see destructive words, even in comments
//     (fixed 2026-12-06: the comment no longer uses the word).
//  3. No embedded read of expenses/traffic_fines (PostgREST join inside a select
//     string) escapes the void filter — void.test.ts only finds .from("...").
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

const REPO = resolve(__dirname, "../..");
const MIG = readFileSync(join(REPO, "supabase/migrations/202612061200_financial_cancel_void_metadata.sql"), "utf8");
const code = MIG.split(/\r?\n/).filter((l) => !/^\s*--/.test(l)).join("\n");

describe("DAT-01 2b migration is additive only", () => {
  it("only nine `add column if not exists`, nullable, no default, inside begin/commit", () => {
    const adds = code.match(/add column if not exists\s+\w+\s+\w+/gi) ?? [];
    expect(adds).toHaveLength(9);
    expect(code).not.toMatch(/\bdefault\b|not null|\bdrop\b|truncate|rename|\btype\b|policy|grant|revoke|row level security|delete/i);
    expect(code).toMatch(/^\s*begin;/m);
    expect(code).toMatch(/^\s*commit;/m);
  });

  it("no destructive word anywhere in the file, comments included (QA-DAT01-2b-1)", () => {
    expect(MIG).not.toMatch(/\b(drop|truncate)\b/i);
  });
});

describe("no embedded expenses / traffic_fines read outside the void-aware pages", () => {
  it("no select string embeds expenses(...) or traffic_fines(...)", () => {
    const hits: string[] = [];
    (function walk(dir: string) {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) {
          const txt = readFileSync(p, "utf8");
          if (/["'`][^"'`\n]*\b(expenses|traffic_fines)(![\w]+)?\s*\(/.test(txt)) hits.push(relative(REPO, p).split(sep).join("/"));
        }
      }
    })(join(REPO, "src"));
    expect(hits).toEqual([]);
  });
});
