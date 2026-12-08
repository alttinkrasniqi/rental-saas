// FND-02 phase 2 (PR 3.1) — the blocking guard scripts/db/check-test-seed.mjs.
// Runs the real script against throwaway folders with planted data (red) and
// against this repository's seed and pgTAP tests (green).
import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO = resolve(__dirname, "../..");
const SCRIPT = join(REPO, "scripts", "db", "check-test-seed.mjs");
const dirs: string[] = [];

function run(args: string[] = []) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

// Planted values are assembled at runtime so this file never holds them literally.
function planted(line: string) {
  const root = mkdtempSync(join(tmpdir(), "seedguard-"));
  dirs.push(root);
  const dir = join(root, "supabase", "tests-seed");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "30_data.sql"), `insert into public.clients (full_name, email, phone) values ${line};\n`);
  return run(["--root", root]);
}

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("check-test-seed", () => {
  it("the repository seed and pgTAP tests pass", () => {
    const r = run();
    expect(r.code).toBe(0);
    expect(r.out).toContain("OK");
  });

  it("synthetic values pass", () => {
    const r = planted(`('Klient Test 1', 'klient-1@example.test', '+38300000101')`);
    expect(r.code).toBe(0);
  });

  it.each([
    ["a webmail address", `('X', 'someone@${"gm" + "ail"}.com', '+38300000101')`, "email not @example.test"],
    ["another real-looking domain", `('X', 'info@${"rent" + "acar"}.com', '+38300000101')`, "email not @example.test"],
    ["a real-looking phone", `('X', 'x@example.test', '+383 44 ${"123"} 456')`, "phone not +38300000xxx"],
    ["an IBAN", `('X', 'x@example.test', '+38300000101', '${"XK05" + "1212012345678906"}')`, "IBAN-shaped string"],
    ["a JWT", `('X', 'x@example.test', '+38300000101', '${"ey" + "JhbGciOiJIUzI1NiJ9"}')`, "JWT-looking token"],
  ])("fails on %s", (_label, line, rule) => {
    const r = planted(line);
    expect(r.code).toBe(1);
    expect(r.out).toContain(rule);
  });

  it("fails when there is nothing to scan", () => {
    const root = mkdtempSync(join(tmpdir(), "seedguard-empty-"));
    dirs.push(root);
    const r = run(["--root", root]);
    expect(r.code).toBe(1);
  });
});
