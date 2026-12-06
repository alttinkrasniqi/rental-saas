// DAT-01 2a — the blocking guard scripts/check-no-financial-delete.mjs.
// Runs the real script against throwaway folders with planted code (red) and
// against this repository (green, with no exceptions since DAT-01 2b).
import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO = resolve(__dirname, "../..");
const SCRIPT = join(REPO, "scripts", "check-no-financial-delete.mjs");
const dirs: string[] = [];

function run(args: string[] = [], cwd = REPO) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

// Planted code writes "DEL" for the method name so this test file itself never
// contains the forbidden pattern (the repository scan includes test files).
function planted(code: string, file = "app/x/actions.ts") {
  const root = mkdtempSync(join(tmpdir(), "nofindel-"));
  dirs.push(root);
  const p = join(root, "src", ...file.split("/"));
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, code.replace(/DEL/g, ["de", "lete"].join("")));
  return run(["--root", root]);
}

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("check-no-financial-delete", () => {
  it("the repository passes with NO exceptions (DAT-01 2b emptied the list)", () => {
    const r = run();
    expect(r.code).toBe(0);
    expect(r.out).toContain("OK");
    expect(r.out).not.toContain("exception");
  });

  it("the exception list in the script is empty", () => {
    const src = readFileSync(SCRIPT, "utf8");
    expect(src).toMatch(/const EXCEPTIONS = \[\];/);
  });

  it.each(["rentals", "payments", "deposit_transactions", "expenses", "traffic_fines", "vehicles"])(
    "a planted delete on %s fails",
    (table) => {
      const r = planted(`await supabase.from("${table}").DEL().eq("id", id);`);
      expect(r.code).toBe(1);
      expect(r.out).toContain(`hard delete of "${table}"`);
    }
  );

  it("catches single quotes, backticks, spaces and line breaks", () => {
    expect(planted(`supabase.from('rentals').DEL()`).code).toBe(1);
    expect(planted("supabase.from(`payments`).DEL()").code).toBe(1);
    expect(planted(`supabase\n  .from( "rentals" )\n  .DEL ()\n  .eq("id", id)`).code).toBe(1);
    expect(planted(`admin.from("vehicles")\r\n    .DEL()`, "lib/y.tsx").code).toBe(1);
  });

  it("non-financial deletes and updates pass", () => {
    const r = planted(
      [
        `await supabase.from("promo_codes").DEL().eq("id", id);`,
        `await supabase.from("rentals").update({ status: "CANCELLED" }).eq("id", id);`,
        `await supabase.from("rentals_archive_view").select("id");`,
      ].join("\n")
    );
    expect(r.code).toBe(0);
  });

  it("exceptions do not apply outside the repository's own files", () => {
    const r = planted(`supabase.from("expenses").DEL()`, "app/(app)/expenses/actions.ts");
    expect(r.code).toBe(1);
  });
});
