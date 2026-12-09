// QA (independent) — PAY-02 (PR 3.9) gap tests.
// 1. No database function / numbered migration writes a money line: created_by relies on the
//    column default auth.uid(), so a future SQL insert (e.g. an RPC run with the service key)
//    must be reviewed for created_by. This pins "none today" so a new one fails loudly.
// 2. The rental page reads the team list with the SESSION client (RLS), scoped to the rental's
//    own business, and only the three columns it needs (no phone/permissions of colleagues).
// 3. Display edge cases not covered by the implementer's tests.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { memberNameLookup, recordedBy } from "./recorded-by";

const REPO = resolve(__dirname, "../..");

describe("QA PAY-02 — no SQL writes a money line (created_by default stays the only source)", () => {
  const dir = join(REPO, "supabase/migrations");
  const files = readdirSync(dir).filter((f) => /^\d{12}_.+\.sql$/.test(f));
  const INSERT = /insert\s+into\s+(public\.)?"?(payments|deposit_transactions)"?\b/i;

  it("there are numbered migrations to scan", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it.each(files)("%s has no insert into payments / deposit_transactions", (f) => {
    const code = readFileSync(join(dir, f), "utf8")
      .split("\n")
      .filter((l) => !/^\s*--/.test(l))
      .join("\n");
    expect(code).not.toMatch(INSERT);
  });
});

describe("QA PAY-02 — rental page team-name read", () => {
  const src = readFileSync(join(REPO, "src/app/(app)/rentals/[id]/page.tsx"), "utf8");
  const block = src.slice(src.indexOf('.from("business_memberships")'), src.indexOf('.from("business_memberships")') + 300);

  it("uses the session client only (no service-role client on this page)", () => {
    expect(src).not.toMatch(/createAdminClient|supabase\/admin/);
    expect(src).toMatch(/from "@\/lib\/supabase\/server"/);
  });

  it("selects only user_id, name, email, scoped to the rental's own business", () => {
    expect(block).toMatch(/\.select\("user_id, name, email"\)/);
    expect(block).toMatch(/\.eq\("business_id", r\.business_id\)/);
  });
});

describe("QA PAY-02 — display edge cases", () => {
  const U = "11111111-1111-4111-8111-111111111111";
  it("undefined column (migration not applied) and non-string values read as unknown", () => {
    const m = memberNameLookup([{ user_id: U, name: "Arta", email: null }]);
    for (const v of [undefined, null, "", "   ", 42, {}, [U]]) expect(recordedBy(v, m, U)).toEqual({ kind: "unknown" });
  });
  it("owner who IS a named member shows the name, not 'the owner'", () => {
    const m = memberNameLookup([{ user_id: U, name: "Besa", email: "b@example.test" }]);
    expect(recordedBy(U, m, U)).toEqual({ kind: "member", label: "Besa" });
  });
  it("an id from another business (not in this team list) never resolves to a name", () => {
    const m = memberNameLookup([{ user_id: U, name: "Besa", email: null }]);
    expect(recordedBy("22222222-2222-4222-8222-222222222222", m, U)).toEqual({ kind: "former" });
  });
});
