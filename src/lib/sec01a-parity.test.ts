// SEC-01a (PR 3.7) — parity between the app's permission rule and the database's.
// ADR-0003 §2: one source of role defaults in the database; permissions.ts mirrors it
// and THIS test proves they agree. It reads the SQL text of the newest migration that
// defines public.role_default_perms / public.has_perm (a later migration that redefines
// them is picked up automatically), so changing only one side turns it red.
//
// What runs in the database is proven by supabase/tests/database/040_has_perm.test.sql
// (pgTAP, blocking in db.yml): it checks the applied function returns exactly these
// arrays and every has_perm matrix cell. Part C below replays the same scenarios through
// decide() in src/lib/authz.ts, so both implementations answer the same cases alike.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decide, FIXED, type Capability, type Tenant } from "./authz";
import { ROLE_SECTION_DEFAULTS, ROLE_SWITCH_DEFAULTS, SECTIONS, SWITCHES, SWITCH_PARENT } from "./permissions";

const ROOT = process.cwd();
const MIG_DIR = join(ROOT, "supabase", "migrations");
const PGTAP_FILE = join(ROOT, "supabase", "tests", "database", "040_has_perm.test.sql");

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "");
}

/** Newest timestamped migration whose code (not comments) contains `needle`. */
function newestMigrationWith(needle: RegExp): { file: string; code: string } {
  const files = readdirSync(MIG_DIR).filter((f) => /^\d{12}_.+\.sql$/.test(f)).sort();
  for (let i = files.length - 1; i >= 0; i--) {
    const code = stripSqlComments(readFileSync(join(MIG_DIR, files[i]), "utf8"));
    if (needle.test(code)) return { file: files[i], code };
  }
  throw new Error(`no migration matches ${needle}`);
}

/** Body of `create or replace function public.<name>(...) ... as $fn$ <body> $fn$`. */
function functionBody(code: string, name: string): string {
  const re = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${name}\\s*\\([\\s\\S]*?\\$fn\\$([\\s\\S]*?)\\$fn\\$`, "i");
  const m = code.match(re);
  if (!m) throw new Error(`function public.${name} not found`);
  return m[1];
}

/** 'a', 'b', ... inside array[ ... ] → ["a", "b", ...] */
function quoted(list: string): string[] {
  return Array.from(list.matchAll(/'([^']*)'/g), (m) => m[1]);
}

const ROLE_DEFAULTS_DB = (() => {
  const { code } = newestMigrationWith(/create\s+or\s+replace\s+function\s+public\.role_default_perms\s*\(/i);
  const body = functionBody(code, "role_default_perms");
  const out: Record<string, string[]> = {};
  for (const m of body.matchAll(/when\s+'(\w+)'\s+then\s+array\s*\[([\s\S]*?)\]/gi)) out[m[1]] = quoted(m[2]);
  return { out, body };
})();

const HAS_PERM_DB = (() => {
  const { code, file } = newestMigrationWith(/create\s+or\s+replace\s+function\s+public\.has_perm\s*\(/i);
  const body = functionBody(code, "has_perm");
  const arr = (name: string) => {
    const m = body.match(new RegExp(`${name}\\s+constant\\s+text\\[\\]\\s*:=\\s*array\\s*\\[([\\s\\S]*?)\\]`, "i"));
    if (!m) throw new Error(`${name} not found in has_perm`);
    return quoted(m[1]);
  };
  const caseBlock = body.match(/v_section\s*:=\s*case\s+p_perm([\s\S]*?)else\s+p_perm\s+end/i);
  if (!caseBlock) throw new Error("switch → parent CASE not found in has_perm");
  const parents: Record<string, string> = {};
  for (const m of caseBlock[1].matchAll(/when\s+'([^']+)'\s+then\s+'([^']+)'/gi)) parents[m[1]] = m[2];
  const fixed = body.match(/p_perm\s+in\s*\(([^)]*)\)/i);
  return { file, body, sections: arr("v_sections"), switches: arr("v_switches"), parents, fixed: fixed ? quoted(fixed[1]) : [] };
})();

describe("SEC-01a parity — A. built-in role defaults: database = permissions.ts", () => {
  for (const role of ["owner", "manager", "staff"] as const) {
    it(`role_default_perms('${role}') = ROLE_SECTION_DEFAULTS + ROLE_SWITCH_DEFAULTS (same items, same order)`, () => {
      expect(ROLE_DEFAULTS_DB.out[role]).toEqual([...ROLE_SECTION_DEFAULTS[role], ...ROLE_SWITCH_DEFAULTS[role]]);
    });
  }

  it("covers exactly the three roles; anything else gets an empty list", () => {
    expect(Object.keys(ROLE_DEFAULTS_DB.out).sort()).toEqual(["manager", "owner", "staff"]);
    expect(ROLE_DEFAULTS_DB.body).toMatch(/else\s+array\s*\[\s*\]\s*::\s*text\s*\[\s*\]/i);
  });

  it("the pgTAP matrix's literal PDR-0008 copy agrees too (tests.pdr_defaults = defaults + fixed items)", () => {
    const code = stripSqlComments(readFileSync(PGTAP_FILE, "utf8"));
    const m = code.match(/create function tests\.pdr_defaults[\s\S]*?\$\$([\s\S]*?)\$\$/i);
    expect(m).not.toBeNull();
    const lists: Record<string, string[]> = {};
    for (const x of m![1].matchAll(/when\s+'(\w+)'\s+then\s+array\s*\[([\s\S]*?)\]/gi)) lists[x[1]] = quoted(x[2]);
    expect(lists.owner).toEqual([...ROLE_SECTION_DEFAULTS.owner, ...ROLE_SWITCH_DEFAULTS.owner, "owner", "manager", "member"]);
    expect(lists.manager).toEqual([...ROLE_SECTION_DEFAULTS.manager, ...ROLE_SWITCH_DEFAULTS.manager, "manager", "member"]);
    expect(lists.staff).toEqual([...ROLE_SECTION_DEFAULTS.staff, ...ROLE_SWITCH_DEFAULTS.staff, "member"]);
  });
});

describe("SEC-01a parity — B. has_perm vocabulary: database = authz.ts", () => {
  it("sections and switches are the same lists", () => {
    expect(HAS_PERM_DB.sections).toEqual([...SECTIONS]);
    expect(HAS_PERM_DB.switches).toEqual([...SWITCHES]);
  });

  it("every switch has the same parent section", () => {
    expect(HAS_PERM_DB.parents).toEqual(SWITCH_PARENT);
  });

  it("fixed items: owner, manager, member (not 'self': it needs no business)", () => {
    expect(HAS_PERM_DB.fixed).toEqual(["owner", "manager", "member"]);
    expect(FIXED.filter((f) => f !== "self")).toEqual(["owner", "manager", "member"]);
  });

  it("has_perm stays STABLE + SECURITY DEFINER with a fixed empty search_path", () => {
    const { code } = newestMigrationWith(/create\s+or\s+replace\s+function\s+public\.has_perm\s*\(/i);
    const header = code.match(/create\s+or\s+replace\s+function\s+public\.has_perm[\s\S]*?\$fn\$/i)![0];
    expect(header).toMatch(/\bstable\b/i);
    expect(header).toMatch(/\bsecurity\s+definer\b/i);
    expect(header).toMatch(/set\s+search_path\s*=\s*''/i);
  });
});

describe("SEC-01a — C. the migration is additive (changes no existing policy, table or grant on a table)", () => {
  const code = stripSqlComments(readFileSync(join(MIG_DIR, "202612081200_sec01a_has_perm.sql"), "utf8")).toLowerCase();
  it.each([
    ["create policy", /\bcreate\s+policy\b/],
    ["alter policy", /\balter\s+policy\b/],
    ["drop anything", /\bdrop\b/],
    ["alter table", /\balter\s+table\b/],
    ["row level security", /\brow\s+level\s+security\b/],
    ["delete/truncate/update data", /\b(delete\s+from|truncate|update\s+public\.)/],
    ["grant/revoke on a table", /\b(grant|revoke)\b[^;]*\bon\s+(table\s+)?public\.(?!has_perm|role_default_perms)/],
  ])("no %s", (_label, re) => {
    expect(code).not.toMatch(re);
  });
});

// ---------------------------------------------------------------------------
// C. Same scenarios as the pgTAP file (S1–S4), through the APP's decide().
// Literal expectations, identical to 040_has_perm.test.sql.
const KNOWN: Capability[] = [...SECTIONS, ...SWITCHES, "owner", "manager", "member"];
const BIZ = "00000000-0000-4000-8000-00000000000a";
const t = (role: string, overrides: unknown = null): Tenant => ({ kind: "one", businessId: BIZ, role, overrides, viaOwnerFallback: false });
const allowed = (tenant: Tenant, rows: unknown) => KNOWN.filter((c) => decide(tenant, c, rows).ok);

describe("SEC-01a parity — D. decide() gives the pgTAP matrix's answers", () => {
  const S2 = [
    { role: "staff", permissions: { rentals: true, cars: true, "payments.refund": true, "payments.record": false } },
    { role: "manager", permissions: { rentals: true, clients: true, finance: false, "finance.write": true } },
  ];
  const cases: [string, Tenant, unknown, string[]][] = [
    ["S1 owner", t("owner"), [], [...KNOWN]],
    ["S1 manager", t("manager"), [], KNOWN.filter((c) => c !== "owner")],
    ["S1 staff", t("staff"), [], ["rentals", "clients", "payments.record", "requests.decide", "member"]],
    ["S2 staff custom", t("staff"), S2, ["rentals", "cars", "payments.refund", "requests.decide", "member"]],
    ["S2 manager custom", t("manager"), S2,
      ["rentals", "clients", "payments.record", "payments.refund", "pricing.override", "rentals.void", "requests.decide", "manager", "member"]],
    ["S2b staff, row without section keys", t("staff"), [{ role: "staff", permissions: { "rentals.create": true, "payments.record": true } }], ["member"]],
    ["S3 staff overrides", t("staff", { cars: true, rentals: false, "payments.refund": true, owner: true, manager: true, member: false, calendar: true }), [],
      ["clients", "cars", "member"]],
    ["S3 manager overrides", t("manager", { finance: false, "finance.write": true, website: false, "rentals.void": false, owner: true }), [],
      ["rentals", "clients", "cars", "marketing", "settings", "payments.record", "payments.refund", "pricing.override", "requests.decide", "manager", "member"]],
    ["S3 switch override, parent on", t("staff", { "payments.refund": true, "requests.decide": false }), [],
      ["rentals", "clients", "payments.record", "payments.refund", "member"]],
    ["S3 override beats role row", t("staff", { rentals: true, "payments.record": true }),
      [{ role: "staff", permissions: { rentals: false, clients: true, "payments.record": false } }],
      ["rentals", "clients", "payments.record", "requests.decide", "member"]],
    ["S4 overrides not an object", t("staff", []), [], ["member"]],
    ["S4 JSON null overrides", t("staff", null), [], ["rentals", "clients", "payments.record", "requests.decide", "member"]],
    ["S4 override values not boolean", t("staff", { rentals: "true", clients: 1, "requests.decide": null }), [], ["member"]],
    ["S4 role row not an object (staff)", t("staff"), [{ role: "staff", permissions: [] }], ["member"]],
    ["S4 role row not an object (manager)", t("manager"), [{ role: "staff", permissions: [] }], ["manager", "member"]],
    ["S4 role row not an object (owner)", t("owner"), [{ role: "staff", permissions: [] }], [...KNOWN]],
    ["S4 role row value not boolean", t("manager"), [{ role: "manager", permissions: { rentals: "yes", clients: true } }], ["clients", "manager", "member"]],
  ];
  it.each(cases)("%s", (_name, tenant, rows, expected) => {
    expect(allowed(tenant, rows)).toEqual(KNOWN.filter((c) => expected.includes(c)));
  });

  it("S5 two businesses / none: refused everywhere", () => {
    expect(allowed({ kind: "ambiguous", count: 2 }, [])).toEqual([]);
    expect(allowed({ kind: "none" }, [])).toEqual([]);
  });
});
