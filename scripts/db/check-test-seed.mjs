#!/usr/bin/env node
// Test-seed personal-data guard — FND-02 phase 2 (PR 3.1), plan
// docs/engineering/plans/M1-step3-plan.md §2.1/§2.6. BLOCKING in .github/workflows/db.yml.
//
// The database test seed (supabase/tests-seed/), the pgTAP tests (supabase/tests/) and the
// real-login tests (tests/db/, PR 3.2) must contain synthetic data only (CLAUDE.md §5: no personal data in fixtures).
// Fails (exit 1) when any of these files contains:
//   - an email address that does not end in @example.test
//   - a webmail domain (gmail, hotmail, yahoo, outlook, icloud, live, msn, aol, proton)
//   - a phone number other than the fake pattern +38300000xxx
//   - an IBAN-shaped string (2 letters, 2 digits, 11-30 letters/digits)
//   - a JWT-looking token ("eyJ...")
//
// Read-only. Usage:
//   node scripts/db/check-test-seed.mjs              (scans ./supabase/tests-seed, ./supabase/tests and ./tests/db)
//   node scripts/db/check-test-seed.mjs --root <dir> (scans the same folders under <dir>; used by its test)

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const args = process.argv.slice(2);
const rootArg = args.indexOf("--root");
const ROOT = resolve(rootArg >= 0 ? args[rootArg + 1] : process.cwd());
const DIRS = ["supabase/tests-seed", "supabase/tests", "tests/db"];

const RULES = [
  {
    name: "email not @example.test",
    re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    bad: (m) => !m.toLowerCase().endsWith("@example.test"),
  },
  {
    name: "webmail domain",
    re: /\b(gmail|googlemail|hotmail|yahoo|outlook|icloud|live|msn|aol|proton(mail)?)\.(com|net|org|me|[a-z]{2})\b/gi,
    bad: () => true,
  },
  {
    // +<country><number>, optionally with spaces/dashes; only +38300000xxx is allowed
    name: "phone not +38300000xxx",
    re: /\+\d[\d\s-]{6,17}\d/g,
    bad: (m) => !/^\+38300000\d{3}$/.test(m.replace(/[\s-]/g, "")),
  },
  {
    name: "IBAN-shaped string",
    re: /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30}\b/g,
    bad: () => true,
  },
  {
    name: "JWT-looking token",
    re: /\beyJ[A-Za-z0-9_-]{10,}/g,
    bad: () => true,
  },
];

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = DIRS.flatMap((d) => walk(join(ROOT, d), []));
const problems = [];
for (const file of files) {
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const rule of RULES) {
      for (const m of line.matchAll(rule.re)) {
        if (rule.bad(m[0])) {
          problems.push(`${relative(ROOT, file)}:${i + 1}: ${rule.name}: ${m[0]}`);
        }
      }
    }
  });
}

if (files.length === 0) {
  console.error(`check-test-seed: no files found under ${DIRS.join(", ")} — nothing to check (FAIL, the seed should exist).`);
  process.exit(1);
}
if (problems.length > 0) {
  console.error(`check-test-seed: ${problems.length} problem(s) — test data must be synthetic (@example.test, +38300000xxx, no IBAN/tokens):`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`check-test-seed: OK (${files.length} file(s) scanned, synthetic data only)`);
