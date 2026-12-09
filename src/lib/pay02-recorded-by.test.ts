// PAY-02 (PR 3.9) — "Regjistruar nga …".
// 1. The display helper (src/lib/recorded-by.ts).
// 2. Every place in the app that writes a money line (payments /
//    deposit_transactions) uses the user's SESSION client and never sends
//    created_by, so the database default auth.uid() records the real person.
//    (Behaviour per action: money-actions.test.ts › "PAY-02 — …".)
// 3. The migration is additive only (no policy, grant, function, trigger, delete).
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { memberNameLookup, recordedBy } from "./recorded-by";
import { SQ } from "./i18n/dict";

const REPO = resolve(__dirname, "../..");
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const GONE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NONAME = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

describe("recordedBy — who recorded a money line", () => {
  const team = memberNameLookup([
    { user_id: AGENT, name: "  Arta  ", email: "arta@example.test" },
    { user_id: NONAME, name: " ", email: null },
    { user_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", name: null, email: "only-mail@example.test" },
  ]);

  it("a current member → their name (trimmed)", () => {
    expect(recordedBy(AGENT, team, OWNER)).toEqual({ kind: "member", label: "Arta" });
  });

  it("no name saved → 'a team member', never their e-mail (QA-PAY02-2)", () => {
    expect(recordedBy("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", team, OWNER)).toEqual({ kind: "teammate" });
  });

  it.each([null, undefined, "", "   ", 42, {}])("no id (%j: old line, service role, deleted login, column not there yet) → unknown", (v) => {
    expect(recordedBy(v, team, OWNER)).toEqual({ kind: "unknown" });
  });

  it("the owner without a membership row (owner_id fallback) → owner", () => {
    expect(recordedBy(OWNER, team, OWNER)).toEqual({ kind: "owner" });
  });

  it("the owner WITH a named membership row → their name", () => {
    const withOwner = memberNameLookup([{ user_id: OWNER, name: "Blerim", email: null }]);
    expect(recordedBy(OWNER, withOwner, OWNER)).toEqual({ kind: "member", label: "Blerim" });
  });

  it("someone no longer on the team → former member", () => {
    expect(recordedBy(GONE, team, OWNER)).toEqual({ kind: "former" });
    expect(recordedBy(GONE, team, null)).toEqual({ kind: "former" });
  });

  it("on the team but neither name nor e-mail → teammate (not 'former')", () => {
    expect(recordedBy(NONAME, team, OWNER)).toEqual({ kind: "teammate" });
  });

  it("lookup tolerates junk rows and empty input", () => {
    expect(memberNameLookup(null).size).toBe(0);
    expect(memberNameLookup(undefined).size).toBe(0);
    const m = memberNameLookup([
      { user_id: null, name: "x", email: null },
      { user_id: AGENT, name: null, email: null },
      { user_id: AGENT, name: "Second row", email: null },
    ]);
    expect(m.size).toBe(1);
    expect(m.get(AGENT)).toBe("Second row");
  });

  it("Albanian copy exists for every string the page shows", () => {
    expect(SQ["Recorded by {name}"]).toBe("Regjistruar nga {name}");
    expect(SQ["the owner"]).toBe("pronari");
    expect(SQ["a former team member"]).toBe("një ish-anëtar i ekipit");
  });
});

// ---------------------------------------------------------------------------
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("money-line inserts run with the user's session (static scan of src/)", () => {
  const files = walk(join(REPO, "src"));
  // .from("payments") / .from("deposit_transactions") followed by .insert( before the next .from(
  const INSERT = /\.from\(\s*["'`](payments|deposit_transactions)["'`]\s*\)(?:(?!\.from\()[\s\S]){0,200}?\.insert\(/g;
  const hits = files
    .map((f) => ({ file: relative(REPO, f).split("\\").join("/"), src: readFileSync(f, "utf8") }))
    .map((x) => ({ ...x, n: [...x.src.matchAll(INSERT)].length }))
    .filter((x) => x.n > 0);

  it("the only writers are the four rental money actions in rentals/actions.ts", () => {
    expect(hits.map((h) => [h.file, h.n])).toEqual([["src/app/(app)/rentals/actions.ts", 4]]);
  });

  it("that file never uses the service-role client", () => {
    for (const h of hits) {
      expect(h.src).not.toMatch(/createAdminClient|supabase\/admin/);
      expect(h.src).toMatch(/from "@\/lib\/supabase\/server"/);
    }
  });

  it("no app code sends created_by for a money line (the database fills it)", () => {
    for (const h of hits) expect(h.src).not.toMatch(/created_by/);
  });
});

// ---------------------------------------------------------------------------
describe("migration 202612101300 is additive only", () => {
  const sql = readFileSync(join(REPO, "supabase/migrations/202612101300_pay02_recorded_by.sql"), "utf8");
  const code = sql
    .split("\n")
    .filter((l) => !/^\s*--/.test(l))
    .join("\n")
    .toLowerCase();

  it("adds the two columns with default auth.uid() and FK on delete set null", () => {
    for (const t of ["payments", "deposit_transactions"]) {
      expect(code).toContain(`alter table public.${t} add column if not exists created_by uuid;`);
      expect(code).toContain(`alter table public.${t} alter column created_by set default auth.uid();`);
      expect(code).toMatch(new RegExp(`add constraint ${t}_created_by_fkey\\s+foreign key \\(created_by\\) references auth.users \\(id\\) on delete set null`));
    }
  });

  it("no policy, grant, function, trigger, drop, delete or back-fill", () => {
    const rest = code.replace(/on delete set null/g, "");
    expect(rest).not.toMatch(/\b(policy|grant|revoke|create (or replace )?function|trigger|drop|delete|update|truncate)\b/);
    expect(code).not.toMatch(/row level security/);
  });

  it("the column is added WITHOUT a default first (old rows stay null)", () => {
    expect(code).not.toMatch(/add column if not exists created_by uuid[^;]*default/);
  });
});
