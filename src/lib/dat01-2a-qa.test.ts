// QA (Teuta) — DAT-01 2a independent checks (2026-12-06), on top of the
// implementer's no-financial-delete-guard.test.ts.
//  1. A wider repository scan than the CI guard: TypeScript casts, comments and
//     optional chaining between .from("<table>") and the delete call, and
//     .from(<variable>) chains that delete.
//  2. The CI guard's known blind spots, pinned with it.fails — when someone
//     hardens the guard these start "failing" and should be flipped to it().
//  3. Removed actions/buttons leave no callers or copy behind; availability
//     queries keep ignoring CANCELLED rows.
// The forbidden method name is assembled at runtime so this file never matches
// the guard itself.
import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";

const REPO = resolve(__dirname, "../..");
const SCRIPT = join(REPO, "scripts", "check-no-financial-delete.mjs");
const DEL = ["de", "lete"].join("");
const FINANCIAL = ["rentals", "payments", "deposit_transactions", "expenses", "traffic_fines", "vehicles"];
// Same exceptions as the guard: none since DAT-01 2b (expenses/fines are voided).
const EXCEPT: Record<string, string> = {};

function srcFiles(dir = join(REPO, "src"), out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) srcFiles(p, out);
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name)) out.push(p);
  }
  return out;
}
const rel = (p: string) => relative(REPO, p).split(sep).join("/");

// Gap between ")" and ".delete": whitespace, // and /* */ comments, optional "?".
const GAP = String.raw`(?:\s|//[^\n]*|/\*[\s\S]*?\*/)*\??(?:\.\s*${DEL}\s*\(|\.?\[\s*["'\x60]${DEL}["'\x60]\s*\]\s*\()`;
const WIDE = new RegExp(
  String.raw`\.from\s*(?:<[^>]*>)?\s*\(\s*(["'\x60])(` + FINANCIAL.join("|") + String.raw`)\1\s*(?:as\s+[\w.<>\[\]]+\s*)?\)` + GAP,
  "g"
);
// A non-literal table in from(...) followed by the delete call in the same chain (no ";" in between).
const VARIABLE = new RegExp(String.raw`\.from\s*\(\s*[A-Za-z_$][\w$.]*\s*\)[^;]*?\.\s*${DEL}\s*\(`, "g");

describe("QA DAT-01 2a — wider repository scan (beyond the CI guard's pattern)", () => {
  const files = srcFiles();

  it("scans a realistic number of files", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("no financial hard delete, even with casts, comments, optional chaining or ['delete']", () => {
    const hits: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(WIDE)) {
        if (EXCEPT[rel(f)] === m[2]) continue;
        hits.push(`${rel(f)}: ${m[2]}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("no delete on a .from(<variable>) chain anywhere in src", () => {
    const hits: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(VARIABLE)) hits.push(`${rel(f)}: ${m[0].slice(0, 60)}`);
    }
    expect(hits).toEqual([]);
  });

  it("the wider regex really catches the variants (self-test)", () => {
    const samples = [
      `x.from("rentals" as any).${DEL}()`,
      `x.from("rentals") // why\n  .${DEL}()`,
      `x.from("payments")/* c */.${DEL}()`,
      `x.from("deposit_transactions")?.${DEL}()`,
      `x.from<"vehicles">("vehicles").${DEL}()`,
      `x.from('rentals')["${DEL}"]()`,
    ];
    for (const s of samples) expect([...s.matchAll(WIDE)].length, s).toBe(1);
    expect([...`x.from(tb.name).${DEL}().eq("id", id)`.matchAll(VARIABLE)].length).toBe(1);
    expect([...`x.from(tb.name).select("id"); y.${DEL}(k)`.matchAll(VARIABLE)].length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function plantedGuard(code: string) {
  const root = mkdtempSync(join(tmpdir(), "qa-nofindel-"));
  dirs.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "a.ts"), code);
  return spawnSync(process.execPath, [SCRIPT, "--root", root], { encoding: "utf8" }).status;
}

describe("QA DAT-01 2a — CI guard variants", () => {
  it.each([
    [`await supabase.from('rentals').${DEL}().eq('id', id)`],
    [`supabase\n\n  .from(\n "payments"\n )\n\n  .${DEL}(\n)`],
    [`supabase.from("payments").${DEL}({ count: "exact" }).in("rental_id", ids)`],
    [`admin.schema("public").from("vehicles").${DEL}()`],
    [`const { error } = await createAdminClient().from("deposit_transactions").${DEL}().eq("rental_id", r)`],
  ])("red on %j", (code) => {
    expect(plantedGuard(code)).toBe(1);
  });

  // Known blind spots (P3, reported). it.fails = "the guard does NOT catch this yet".
  it.fails.each([
    [`supabase.from("rentals" as any).${DEL}()`],
    [`supabase.from("rentals") // note\n  .${DEL}()`],
    [`supabase.from("payments")/* c */.${DEL}()`],
    [`supabase.from("deposit_transactions")?.${DEL}()`],
    [`const t = "rentals"; supabase.from(t).${DEL}()`],
    [`const q = supabase.from("rentals"); await q.${DEL}()`],
  ])("blind spot (not caught yet): %j", (code) => {
    expect(plantedGuard(code)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
describe("QA DAT-01 2a — no leftovers of the removed actions", () => {
  const files = srcFiles().filter((f) => !/\.test\.[tj]sx?$/.test(f));
  const all = files.map((f) => ({ f: rel(f), t: readFileSync(f, "utf8") }));

  it("deleteVehicleAction / deleteRentalAction are gone everywhere (code, authz list)", () => {
    const hits = all.filter(({ t }) => /deleteVehicleAction|deleteRentalAction/.test(t)).map(({ f }) => f);
    expect(hits).toEqual([]);
    const expected = readFileSync(join(REPO, "scripts", "authz-expected.json"), "utf8");
    expect(expected).not.toMatch(/deleteVehicleAction|deleteRentalAction/);
  });

  it("no UI still offers a permanent delete of a car or rental", () => {
    const hits = all
      .filter(({ t }) => /Delete permanently|Delete this rental|Permanently DELETE this (car|rental)/.test(t))
      .map(({ f }) => f);
    expect(hits).toEqual([]);
  });

  it("nothing new logs rental_deleted / car_deleted (the activity labels stay for old rows only)", () => {
    const hits = all
      .filter(({ f, t }) => f !== "src/app/(app)/activity/page.tsx" && f !== "src/lib/audit.ts" && /["'](rental|car)_deleted["']/.test(t))
      .map(({ f }) => f);
    expect(hits).toEqual([]);
  });

  it("availability reads (create/edit overlap, calendar, public site) only count open bookings", () => {
    const open = /\.in\(\s*"status",\s*\[\s*"ACTIVE",\s*"RESERVED"\s*\]\s*\)/;
    for (const f of [
      // BKG-03a: the create/edit/extend overlap read moved to rental-guards.server.ts (openRentalClashes).
      "src/lib/rental-guards.server.ts",
      "src/app/(app)/calendar/page.tsx",
      "src/app/s/[slug]/page.tsx",
      // BKG-01b: the public action no longer reads rentals — create_online_request
      // checks open rentals (status in ACTIVE/RESERVED) inside the database
      // (booking_request_conflict, pgTAP 060 S4).
    ]) {
      expect(readFileSync(join(REPO, f), "utf8"), f).toMatch(open);
    }
  });

  it("pending-request lists and the nav badge exclude CANCELLED (declined) requests", () => {
    // BKG-01b: the Requests page reads old requests through loadRequestsBoard
    // (src/lib/booking-requests.server.ts), so the filter is checked there.
    for (const f of ["src/lib/booking-requests.server.ts", "src/app/(app)/layout.tsx"]) {
      expect(readFileSync(join(REPO, f), "utf8"), f).toMatch(/\.neq\(\s*"status",\s*"CANCELLED"\s*\)/);
    }
    expect(readFileSync(join(REPO, "src/app/(app)/rentals/page.tsx"), "utf8")).toMatch(/status !== "CANCELLED"/);
  });
});
