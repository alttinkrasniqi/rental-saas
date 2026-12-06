#!/usr/bin/env node
// Repository guard — DAT-01 2a (ADR-0006, PDR-0007, M1-step2-plan §6). Blocking in CI.
//
// Money history is never hard-deleted: bookings are cancelled, cars archived,
// expenses/fines voided (2b). This fails (exit 1) when code under src/ calls
//   .from("<table>").delete(
// for a financial table — with any whitespace or line breaks between the parts
// and with "…", '…' or `…` quotes. Tables: see FINANCIAL below.
//
// EXCEPTIONS is an explicit, dated list of the deletes still allowed (file +
// table). Each entry must still match something; an unused entry also fails,
// so the list is emptied when DAT-01 2b replaces those deletes with "Void".
//
// Read-only. Usage:
//   node scripts/check-no-financial-delete.mjs              (scans ./src)
//   node scripts/check-no-financial-delete.mjs --root <dir> (scans <dir>/src;
//       used by the guard's own test; exceptions are not applied there)

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

const FINANCIAL = ["rentals", "payments", "deposit_transactions", "expenses", "traffic_fines", "vehicles"];

// Until DAT-01 2b (void instead of delete). Remove each entry with that PR.
const EXCEPTIONS = [
  { file: "src/app/(app)/expenses/actions.ts", table: "expenses", added: "2026-12-06", until: "DAT-01 2b (voidExpense)" },
  { file: "src/app/(app)/fines/actions.ts", table: "traffic_fines", added: "2026-12-06", until: "DAT-01 2b (voidFine)" },
];

const EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const SKIP_DIRS = new Set(["node_modules", ".next", ".git"]);

const PATTERN = new RegExp(
  String.raw`\.from\s*\(\s*(["'\x60])(` + FINANCIAL.join("|") + String.raw`)\1\s*\)\s*\.delete\s*\(`,
  "g"
);

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(p, out);
    else if (EXTS.has(name.slice(name.lastIndexOf(".")))) out.push(p);
  }
  return out;
}

const args = process.argv.slice(2);
const rootIdx = args.indexOf("--root");
const custom = rootIdx >= 0;
const root = resolve(custom ? args[rootIdx + 1] ?? "." : ".");
const files = walk(join(root, "src"), []);

const problems = [];
const allowed = [];
const used = new Set();

for (const abs of files) {
  const rel = relative(root, abs).split(sep).join("/");
  const text = readFileSync(abs, "utf8");
  for (const m of text.matchAll(PATTERN)) {
    const line = text.slice(0, m.index).split("\n").length;
    const table = m[2];
    const ex = custom ? -1 : EXCEPTIONS.findIndex((e) => e.file === rel && e.table === table);
    if (ex >= 0) {
      used.add(ex);
      allowed.push(`${rel}:${line}: ${table} (exception until ${EXCEPTIONS[ex].until})`);
    } else {
      problems.push(`${rel}:${line}: hard delete of "${table}" — cancel, archive or void instead (ADR-0006)`);
    }
  }
}

if (!custom) {
  EXCEPTIONS.forEach((e, i) => {
    if (!used.has(i)) problems.push(`exception no longer needed — remove it from the list: ${e.file} (${e.table})`);
  });
}

if (allowed.length) {
  console.log(`check-no-financial-delete: ${allowed.length} temporary exception(s):`);
  for (const a of allowed) console.log(`  ${a}`);
}
if (problems.length) {
  console.error(`check-no-financial-delete: ${problems.length} problem(s) in ${files.length} scanned files`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`check-no-financial-delete: OK (${files.length} files scanned)`);
