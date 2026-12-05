#!/usr/bin/env node
// Repository guard (FND-02 phase 1, ADR-0008, M1-step2-plan §3.4 step 2). Blocking in CI.
//
// Fails (exit 1) when:
//   1. any file has a line starting with "<<<<<<< " or ">>>>>>> " (git conflict markers);
//   2. any non-Markdown file has a line that is exactly "=======";
//   3. any file whose name starts with ".env" is in the repository, except ".env.example".
//
// Files checked: everything git tracks plus new files not ignored by .gitignore
// (`git ls-files --cached --others --exclude-standard`). Binary files are skipped.
// Read-only: never modifies anything. Usage: node scripts/check-merge-markers.mjs

import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";

// Built with repeat() so this script does not flag itself.
const OPEN = "<".repeat(7) + " ";
const CLOSE = ">".repeat(7) + " ";
const MID = "=".repeat(7);
const MARKDOWN = new Set([".md", ".mdx", ".markdown"]);
const ENV_ALLOWED = new Set([".env.example"]);

const listed = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
)
  .split("\0")
  .filter(Boolean);
const files = [...new Set(listed)];

const problems = [];
let scanned = 0;

for (const file of files) {
  const name = basename(file);
  if (name.startsWith(".env") && !ENV_ALLOWED.has(name)) {
    problems.push(`${file}: environment file must not be in the repository`);
  }

  let buf;
  try {
    if (!statSync(file).isFile()) continue;
    buf = readFileSync(file);
  } catch {
    continue; // staged deletion or unreadable path: nothing to scan
  }
  if (buf.subarray(0, 8000).includes(0)) continue; // binary
  scanned++;

  const isMarkdown = MARKDOWN.has(extname(file).toLowerCase());
  const lines = buf.toString("utf8").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith(OPEN) || line.startsWith(CLOSE)) {
      problems.push(`${file}:${i + 1}: merge conflict marker`);
    } else if (!isMarkdown && line === MID) {
      problems.push(`${file}:${i + 1}: merge conflict separator`);
    }
  }
}

if (problems.length) {
  console.error(`check-merge-markers: ${problems.length} problem(s) in ${scanned} scanned files`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`check-merge-markers: OK (${scanned} text files scanned, ${files.length} listed)`);
