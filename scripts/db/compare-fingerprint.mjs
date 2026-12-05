#!/usr/bin/env node
// =============================================================================
// scripts/db/compare-fingerprint.mjs
// Backlog: FND-01 · ADR-0001 (Amendment 2026-12-05) · Plan: docs/engineering/plans/M1-step2-plan.md §2.3
// Owner: Backend (S2)
// =============================================================================
//
// Compares the database "fingerprint" (supabase/checks/fingerprint.sql, sections
// F1..F7) of a database built from supabase/migrations/ with production's
// capture (supabase/checks/expected/<date>/F1.csv ... F7.csv).
//
//   * Compares PARSED CSV rows, never raw bytes (the Supabase SQL editor and
//     psql quote fields and end lines differently).
//   * Each file must end with its '~END Fn' row and that row's rows=N must equal
//     the number of rows above it (otherwise the file was cut off) - checked on
//     both sides, then the marker row is left out of the comparison.
//   * Differences are paired by each section's identity columns, so a changed
//     object shows as "changed" with the differing columns, not as two rows.
//   * A difference is accepted only if an entry of the allow-list file matches
//     it; every entry must carry a non-empty "reason". Unused entries are
//     reported (so the list does not silently rot).
//
// USAGE
//   Compare two folders of CSV files:
//     node scripts/db/compare-fingerprint.mjs \
//       --expected supabase/checks/expected/2026-12-05 \
//       --actual   <folder with F1.csv..F7.csv> \
//       [--allow   supabase/checks/fingerprint-allowlist.json] \
//       [--sections F1,F2,...]   (default: all seven)
//
//   Run the queries first (needs `psql` on PATH and a connection in the standard
//   libpq variables or --db-url), then compare:
//     node scripts/db/compare-fingerprint.mjs --run --db-url postgresql://... \
//       --actual out/fingerprint --expected supabase/checks/expected/2026-12-05
//   With --run each section is executed as
//     psql -X -q --csv -v ON_ERROR_STOP=1 -f <tmp file>
//   where the tmp file is "SET search_path TO <production's value>;" + the
//   section text. Production's search_path is read from the expected F7
//   'session' row, because pg_get_*def() qualifies names according to it.
//   (--search-path overrides it.)
//
// EXIT CODE
//   0 = no unexplained difference · 1 = unexplained differences or a broken
//   input file · 2 = usage / runtime error.
//   If GITHUB_STEP_SUMMARY is set, a Markdown summary is appended to it.
//
// No network access, no writes outside --actual (with --run) and the job summary.
// =============================================================================

import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ALL_SECTIONS = ["F1", "F2", "F3", "F4", "F5", "F6", "F7"];

/** Columns that identify an object in each section (used to pair differences). */
export const KEY_COLUMNS = {
  F1: ["table_name", "item", "kind"],
  F2: ["table_name", "constraint_name"],
  F3: ["table_name", "index_name"],
  F4: ["schema_name", "table_name", "policy_name"],
  F5: ["kind", "schema_name", "object_name", "target"],
  F6: ["object_type", "schema_name", "object_name"],
  F7: ["kind", "schema_name", "name"],
};

// ---------------------------------------------------------------------------
// CSV (RFC 4180: quoted fields, doubled quotes, CR/LF or LF line ends)
// ---------------------------------------------------------------------------
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"') { inQuotes = true; i++; continue; }
    if (ch === ",") { row.push(field); field = ""; i++; continue; }
    if (ch === "\r" && text[i + 1] === "\n") { row.push(field); rows.push(row); row = []; field = ""; i += 2; continue; }
    if (ch === "\n" || ch === "\r") { row.push(field); rows.push(row); row = []; field = ""; i++; continue; }
    field += ch; i++;
  }
  if (inQuotes) throw new Error("unterminated quoted field");
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  // drop fully empty trailing lines
  while (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === "") rows.pop();
  return rows;
}

export function toCsv(header, rows) {
  const q = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [header, ...rows].map((r) => r.map(q).join(",")).join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// fingerprint.sql -> sections
// ---------------------------------------------------------------------------
export function splitSections(sqlText) {
  const re = /-- >>> (F\d) START[^\n]*\n([\s\S]*?)-- <<< \1 END/g;
  const out = {};
  let m;
  while ((m = re.exec(sqlText))) out[m[1]] = m[2];
  return out;
}

/** Read production's search_path from an F7 file's 'session' row. */
export function searchPathFromF7(f7Text) {
  const rows = parseCsv(f7Text);
  const header = rows[0];
  const iKind = header.indexOf("kind");
  const iDetails = header.indexOf("details");
  for (const r of rows.slice(1)) {
    if (r[iKind] === "session") {
      const m = /(?:^|;\s*)search_path=(.*)$/.exec(r[iDetails]);
      if (m) return m[1];
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// One section file -> { header, rows (objects), endCount, problems }
// ---------------------------------------------------------------------------
export function loadSection(text, section) {
  const problems = [];
  const all = parseCsv(text);
  if (all.length === 0) return { header: [], rows: [], problems: ["file is empty"] };
  const header = all[0];
  const body = all.slice(1);
  const last = body[body.length - 1];
  const endMarker = `~END ${section}`;
  let data = body;
  if (!last || last[0] !== endMarker) {
    problems.push(`last row is not '${endMarker}' (file cut off or wrong section)`);
  } else {
    data = body.slice(0, -1);
    const m = /rows=(\d+)/.exec(last.join(","));
    if (!m) problems.push(`'${endMarker}' row has no rows=N`);
    else if (Number(m[1]) !== data.length)
      problems.push(`'${endMarker}' says rows=${m[1]} but ${data.length} rows are present (file cut off?)`);
  }
  const rows = [];
  data.forEach((r, idx) => {
    if (r.length !== header.length) {
      problems.push(`row ${idx + 2}: ${r.length} fields, header has ${header.length}`);
      return;
    }
    const o = {};
    header.forEach((h, j) => (o[h] = r[j]));
    rows.push(o);
  });
  return { header, rows, problems };
}

// ---------------------------------------------------------------------------
// Allow-list
// ---------------------------------------------------------------------------
export function loadAllowlist(path) {
  if (!path) return [];
  const doc = JSON.parse(readFileSync(path, "utf8"));
  const entries = Array.isArray(doc) ? doc : doc.entries;
  if (!Array.isArray(entries)) throw new Error(`${path}: expected { "entries": [...] }`);
  entries.forEach((e, i) => {
    const where = `${path} entry #${i + 1}${e && e.id ? ` (${e.id})` : ""}`;
    if (!e || typeof e !== "object") throw new Error(`${where}: not an object`);
    if (!e.id || typeof e.id !== "string") throw new Error(`${where}: missing "id"`);
    if (!ALL_SECTIONS.includes(e.section)) throw new Error(`${where}: "section" must be one of ${ALL_SECTIONS.join(", ")}`);
    if (!["expected-only", "actual-only", "both"].includes(e.side))
      throw new Error(`${where}: "side" must be expected-only | actual-only | both`);
    if (!e.reason || typeof e.reason !== "string" || e.reason.trim().length < 15)
      throw new Error(`${where}: every entry needs a real "reason"`);
    if (!e.match || typeof e.match !== "object" || Object.keys(e.match).length === 0)
      throw new Error(`${where}: "match" must name at least one column`);
    e._matchers = Object.entries(e.match).map(([col, want]) => {
      if (typeof want === "string") return { col, test: (v) => v === want };
      if (want && typeof want.regex === "string") {
        const rx = new RegExp(want.regex);
        return { col, test: (v) => rx.test(v) };
      }
      throw new Error(`${where}: match.${col} must be a string or { "regex": "..." }`);
    });
    e._used = 0;
  });
  return entries;
}

function allowedBy(entries, section, side, row) {
  for (const e of entries) {
    if (e.section !== section) continue;
    if (e.side !== "both" && e.side !== side) continue;
    if (e._matchers.every(({ col, test }) => col in row && test(row[col]))) return e;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Compare one section
// ---------------------------------------------------------------------------
const rowKey = (header, o) => header.map((h) => o[h]).join("\u0001");

export function compareSection(section, expected, actual, allow) {
  const res = {
    section, expectedRows: expected.rows.length, actualRows: actual.rows.length,
    matched: 0, problems: [], allowed: [], missing: [], extra: [], changed: [],
  };
  for (const p of expected.problems) res.problems.push(`expected: ${p}`);
  for (const p of actual.problems) res.problems.push(`actual: ${p}`);
  if (expected.header.join(",") !== actual.header.join(",")) {
    res.problems.push(`header differs: expected [${expected.header}] actual [${actual.header}]`);
    return res;
  }
  const header = expected.header;
  // multiset of full rows
  const count = new Map();
  for (const o of actual.rows) {
    const k = rowKey(header, o);
    count.set(k, (count.get(k) || 0) + 1);
  }
  const onlyExpected = [];
  for (const o of expected.rows) {
    const k = rowKey(header, o);
    const n = count.get(k) || 0;
    if (n > 0) { count.set(k, n - 1); res.matched++; } else onlyExpected.push(o);
  }
  const onlyActual = [];
  for (const o of actual.rows) {
    const k = rowKey(header, o);
    const n = count.get(k) || 0;
    if (n > 0) { count.set(k, n - 1); onlyActual.push(o); }
  }
  // pair by identity columns
  const keyCols = (KEY_COLUMNS[section] || header).filter((c) => header.includes(c));
  const idOf = (o) => keyCols.map((c) => o[c]).join(" | ");
  const actualById = new Map();
  for (const o of onlyActual) {
    const id = idOf(o);
    if (!actualById.has(id)) actualById.set(id, []);
    actualById.get(id).push(o);
  }
  const pairedActual = new Set();
  for (const e of onlyExpected) {
    const id = idOf(e);
    const cands = actualById.get(id);
    const a = cands && cands.find((x) => !pairedActual.has(x));
    if (a) {
      pairedActual.add(a);
      const ruleE = allowedBy(allow, section, "expected-only", e);
      const ruleA = allowedBy(allow, section, "actual-only", a);
      const diffCols = header.filter((h) => e[h] !== a[h]);
      if (ruleE && ruleA) {
        ruleE._used++; if (ruleA !== ruleE) ruleA._used++;
        res.allowed.push({ type: "changed", id, rule: ruleE.id === ruleA.id ? ruleE.id : `${ruleE.id} + ${ruleA.id}`, diffCols });
      } else {
        res.changed.push({ id, diffCols, expected: e, actual: a });
      }
    } else {
      const rule = allowedBy(allow, section, "expected-only", e);
      if (rule) { rule._used++; res.allowed.push({ type: "only in production", id, rule: rule.id }); }
      else res.missing.push({ id, row: e });
    }
  }
  for (const a of onlyActual) {
    if (pairedActual.has(a)) continue;
    const id = idOf(a);
    const rule = allowedBy(allow, section, "actual-only", a);
    if (rule) { rule._used++; res.allowed.push({ type: "only in rebuilt DB", id, rule: rule.id }); }
    else res.extra.push({ id, row: a });
  }
  return res;
}

// ---------------------------------------------------------------------------
// psql runner
// ---------------------------------------------------------------------------
function runSectionsWithPsql({ fingerprintPath, sections, outDir, dbUrl, searchPath }) {
  const parts = splitSections(readFileSync(fingerprintPath, "utf8"));
  mkdirSync(outDir, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), "fingerprint-"));
  try {
    for (const s of sections) {
      if (!parts[s]) throw new Error(`section ${s} not found in ${fingerprintPath}`);
      const file = join(tmp, `${s}.sql`);
      const prefix = searchPath ? `SET search_path TO ${searchPath};\n` : "";
      writeFileSync(file, prefix + parts[s]);
      const args = ["-X", "-q", "--csv", "-v", "ON_ERROR_STOP=1", "-f", file];
      if (dbUrl) args.unshift("-d", dbUrl);
      const r = spawnSync("psql", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      if (r.error) throw r.error;
      if (r.status !== 0) throw new Error(`psql failed on ${s} (exit ${r.status}): ${r.stderr}`);
      writeFileSync(join(outDir, `${s}.csv`), r.stdout);
      console.log(`ran ${s} -> ${join(outDir, `${s}.csv`)}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
function fmtRow(o) {
  return Object.entries(o).map(([k, v]) => `${k}=${v.length > 160 ? v.slice(0, 157) + "..." : v}`).join(" ; ");
}

export function compareDirs({ expectedDir, actualDir, allowPath, sections = ALL_SECTIONS }) {
  const allow = loadAllowlist(allowPath);
  const results = [];
  for (const s of sections) {
    const ef = join(expectedDir, `${s}.csv`);
    const af = join(actualDir, `${s}.csv`);
    if (!existsSync(ef) || !existsSync(af)) {
      results.push({ section: s, problems: [`missing file: ${!existsSync(ef) ? ef : af}`], allowed: [], missing: [], extra: [], changed: [], matched: 0, expectedRows: 0, actualRows: 0 });
      continue;
    }
    results.push(compareSection(s, loadSection(readFileSync(ef, "utf8"), s), loadSection(readFileSync(af, "utf8"), s), allow));
  }
  const unused = allow.filter((e) => e._used === 0 && sections.includes(e.section)).map((e) => e.id);
  return { results, unused };
}

function report({ results, unused }) {
  const lines = [];
  const md = ["### Database fingerprint vs production", "", "| Section | Prod rows | Rebuilt rows | Equal | Allow-listed | Changed | Only in prod | Only in rebuilt | Problems |", "|---|---|---|---|---|---|---|---|---|"];
  let bad = 0;
  for (const r of results) {
    const unexplained = r.changed.length + r.missing.length + r.extra.length + r.problems.length;
    bad += unexplained;
    lines.push(`${r.section}: prod=${r.expectedRows} rebuilt=${r.actualRows} equal=${r.matched} allow-listed=${r.allowed.length} changed=${r.changed.length} only-in-prod=${r.missing.length} only-in-rebuilt=${r.extra.length} problems=${r.problems.length}  ${unexplained ? "DIFF" : "OK"}`);
    md.push(`| ${r.section} | ${r.expectedRows} | ${r.actualRows} | ${r.matched} | ${r.allowed.length} | ${r.changed.length} | ${r.missing.length} | ${r.extra.length} | ${r.problems.length} |`);
  }
  lines.push("");
  for (const r of results) {
    for (const p of r.problems) lines.push(`  [${r.section}] PROBLEM ${p}`);
    for (const c of r.changed) {
      lines.push(`  [${r.section}] CHANGED ${c.id}`);
      for (const col of c.diffCols) {
        lines.push(`      ${col}: prod    = ${c.expected[col]}`);
        lines.push(`      ${col}: rebuilt = ${c.actual[col]}`);
      }
    }
    for (const m of r.missing) lines.push(`  [${r.section}] ONLY IN PRODUCTION ${m.id}\n      ${fmtRow(m.row)}`);
    for (const x of r.extra) lines.push(`  [${r.section}] ONLY IN REBUILT DB ${x.id}\n      ${fmtRow(x.row)}`);
  }
  const allowedLines = [];
  for (const r of results) for (const a of r.allowed) allowedLines.push(`  [${r.section}] allowed (${a.rule}) ${a.type}: ${a.id}`);
  if (allowedLines.length) { lines.push("Allow-listed differences:"); lines.push(...allowedLines); }
  if (unused.length) lines.push(`Allow-list entries not used in this run (review whether still needed): ${unused.join(", ")}`);
  lines.push("");
  lines.push(bad === 0 ? "RESULT: fingerprint matches production (no unexplained differences)." : `RESULT: ${bad} unexplained difference(s).`);
  md.push("", bad === 0 ? "**Result: matches production** (allow-listed differences only)." : `**Result: ${bad} unexplained difference(s)** — see the job log.`);
  if (unused.length) md.push("", `Unused allow-list entries: ${unused.join(", ")}`);
  return { text: lines.join("\n"), md: md.join("\n") + "\n", bad };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const a = { sections: ALL_SECTIONS };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(`${k} needs a value`); return argv[++i]; };
    if (k === "--expected") a.expected = next();
    else if (k === "--actual") a.actual = next();
    else if (k === "--allow") a.allow = next();
    else if (k === "--sections") a.sections = next().split(",").map((s) => s.trim().toUpperCase());
    else if (k === "--run") a.run = true;
    else if (k === "--db-url") a.dbUrl = next();
    else if (k === "--search-path") a.searchPath = next();
    else if (k === "--fingerprint") a.fingerprint = next();
    else if (k === "-h" || k === "--help") a.help = true;
    else throw new Error(`unknown argument ${k}`);
  }
  return a;
}

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const repo = resolve(here, "..", "..");
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(String(e.message)); process.exit(2); }
  if (args.help || !args.expected || !args.actual) {
    console.error("usage: compare-fingerprint.mjs --expected <dir> --actual <dir> [--allow <json>] [--sections F1,..] [--run [--db-url <url>] [--search-path <sp>] [--fingerprint <sql>]]");
    process.exit(args.help ? 0 : 2);
  }
  for (const s of args.sections) if (!ALL_SECTIONS.includes(s)) { console.error(`unknown section ${s}`); process.exit(2); }
  try {
    if (args.run) {
      let sp = args.searchPath;
      if (!sp) {
        const f7 = join(args.expected, "F7.csv");
        sp = existsSync(f7) ? searchPathFromF7(readFileSync(f7, "utf8")) : null;
        if (!sp) throw new Error("could not read production's search_path from expected F7.csv; pass --search-path");
      }
      console.log(`search_path for the run: ${sp}`);
      runSectionsWithPsql({
        fingerprintPath: args.fingerprint || join(repo, "supabase", "checks", "fingerprint.sql"),
        sections: args.sections, outDir: args.actual, dbUrl: args.dbUrl, searchPath: sp,
      });
    }
    const out = compareDirs({ expectedDir: args.expected, actualDir: args.actual, allowPath: args.allow, sections: args.sections });
    const { text, md, bad } = report(out);
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
    process.exit(bad === 0 ? 0 : 1);
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(2);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
