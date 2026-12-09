// BKG-03a (M1 step 3.10, ADR-0005): an open-ended rental blocks its car until it is
// returned, or until its optional expected return. Pure rules (availability.ts),
// the server guards (rental-guards.server.ts) and the migration text.
// TZ=UTC (vitest.config.mts), like CI and Vercel.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  blockingWindow,
  dueAtMs,
  isPastDue,
  NO_END_ISO,
  overlappingOpenRentals,
  rentalBlockEndMs,
} from "./availability";

vi.mock("./audit", () => ({ logAudit: async () => {} }));
import {
  checkCarWindow,
  openRentalClashes,
  parseExpectedReturn,
  selectWithExpectedReturn,
} from "./rental-guards.server";

const REPO = fileURLToPath(new URL("../../", import.meta.url));

const open = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  status: "RESERVED",
  open_ended: true,
  pickup_at: "2027-03-01T09:00:00.000Z",
  return_at: "2027-03-01T09:00:00.000Z", // the placeholder the app stores
  expected_return_at: null as string | null,
  ...over,
});
const fixed = (over: Record<string, unknown> = {}) =>
  open({ open_ended: false, return_at: "2027-03-04T09:00:00.000Z", ...over });
const ms = (iso: string) => new Date(iso).getTime();

describe("rentalBlockEndMs / blockingWindow — the blocking window of one rental", () => {
  it("open-ended without an expected return blocks forever", () => {
    expect(rentalBlockEndMs(open())).toBe(Infinity);
    expect(blockingWindow(open())).toEqual({ pickup_at: "2027-03-01T09:00:00.000Z", return_at: NO_END_ISO });
  });
  it("open-ended with an expected return blocks until then", () => {
    const r = open({ expected_return_at: "2027-03-08T18:00:00.000Z" });
    expect(rentalBlockEndMs(r)).toBe(ms("2027-03-08T18:00:00.000Z"));
    expect(blockingWindow(r)?.return_at).toBe("2027-03-08T18:00:00.000Z");
  });
  it("an expected return that is not after the pickup (or not a date) is ignored: blocks until returned", () => {
    expect(rentalBlockEndMs(open({ expected_return_at: "2027-03-01T09:00:00.000Z" }))).toBe(Infinity);
    expect(rentalBlockEndMs(open({ expected_return_at: "2027-02-01T09:00:00.000Z" }))).toBe(Infinity);
    expect(rentalBlockEndMs(open({ expected_return_at: "garbage" }))).toBe(Infinity);
  });
  it("a fixed rental blocks until its return and ignores a leftover expected return", () => {
    const r = fixed({ expected_return_at: "2027-12-01T09:00:00.000Z" });
    expect(rentalBlockEndMs(r)).toBe(ms("2027-03-04T09:00:00.000Z"));
  });
  it("the public page can bound 'no end' (it draws the window day by day)", () => {
    expect(blockingWindow(open(), "2028-05-05T00:00:00.000Z")?.return_at).toBe("2028-05-05T00:00:00.000Z");
  });
  it("a rental without usable dates blocks nothing", () => {
    expect(rentalBlockEndMs({ open_ended: true, pickup_at: null })).toBeNull();
    expect(blockingWindow({ open_ended: false, pickup_at: "2027-03-01T09:00:00Z", return_at: null })).toBeNull();
  });
});

describe("overlappingOpenRentals — one overlap rule (pickup < end AND end > from, back-to-back allowed)", () => {
  const later = ["2027-06-01T09:00:00.000Z", "2027-06-03T09:00:00.000Z"] as const;

  it("a car out on an open-ended rental refuses ANY later booking (the BKG-03 gap)", () => {
    expect(overlappingOpenRentals([open()], ...later)).toHaveLength(1);
  });
  it("it does not refuse a booking that ends exactly at its pickup", () => {
    expect(overlappingOpenRentals([open()], "2027-02-26T09:00:00.000Z", "2027-03-01T09:00:00.000Z")).toEqual([]);
  });
  it("with an expected return: refuses before it, allows from it on (back-to-back)", () => {
    const r = open({ expected_return_at: "2027-03-08T18:00:00.000Z" });
    expect(overlappingOpenRentals([r], "2027-03-05T09:00:00.000Z", "2027-03-07T09:00:00.000Z")).toHaveLength(1);
    expect(overlappingOpenRentals([r], "2027-03-07T09:00:00.000Z", "2027-03-09T09:00:00.000Z")).toHaveLength(1);
    expect(overlappingOpenRentals([r], "2027-03-08T18:00:00.000Z", "2027-03-10T09:00:00.000Z")).toEqual([]);
    expect(overlappingOpenRentals([r], ...later)).toEqual([]);
  });
  it("a new open-ended rental (to = null) clashes with anything that starts after its pickup", () => {
    const booked = fixed({ id: "r2", pickup_at: "2027-09-01T09:00:00.000Z", return_at: "2027-09-03T09:00:00.000Z" });
    expect(overlappingOpenRentals([booked], "2027-03-01T09:00:00.000Z", null).map((r) => r.id)).toEqual(["r2"]);
    expect(overlappingOpenRentals([booked], "2027-09-03T09:00:00.000Z", null)).toEqual([]);
  });
  it("two open-ended rentals on one car clash (the old Q10 query missed this)", () => {
    const a = open({ id: "a" });
    expect(overlappingOpenRentals([a], "2027-04-01T09:00:00.000Z", null)).toHaveLength(1);
  });
  it("returned and cancelled rentals never block; the rental being edited is skipped", () => {
    expect(overlappingOpenRentals([open({ status: "COMPLETED" }), open({ status: "CANCELLED" })], ...later)).toEqual([]);
    expect(overlappingOpenRentals([open({ id: "me" })], ...later, "me")).toEqual([]);
  });
  it("a fixed rental behaves as before", () => {
    expect(overlappingOpenRentals([fixed()], "2027-03-03T09:00:00.000Z", "2027-03-05T09:00:00.000Z")).toHaveLength(1);
    expect(overlappingOpenRentals([fixed()], "2027-03-04T09:00:00.000Z", "2027-03-05T09:00:00.000Z")).toEqual([]);
  });
});

describe("isPastDue / dueAtMs — the overdue warning (never blocks anyone)", () => {
  const now = new Date("2027-03-10T12:00:00.000Z");
  it("open-ended is overdue only after its expected return", () => {
    expect(isPastDue(open({ expected_return_at: "2027-03-08T18:00:00.000Z" }), now)).toBe(true);
    expect(isPastDue(open({ expected_return_at: "2027-03-12T18:00:00.000Z" }), now)).toBe(false);
  });
  it("open-ended without an expected return is never overdue (no due date)", () => {
    expect(isPastDue(open(), now)).toBe(false);
    expect(dueAtMs(open())).toBeNull();
  });
  it("fixed rentals: the return date", () => {
    expect(isPastDue(fixed(), now)).toBe(true);
    expect(isPastDue(fixed({ return_at: "2027-03-11T09:00:00.000Z" }), now)).toBe(false);
  });
});

describe("parseExpectedReturn — optional, after the pickup", () => {
  const pickup = new Date("2027-03-01T09:00");
  it("empty = none", () => {
    expect(parseExpectedReturn("", "", pickup)).toEqual({ ok: true, value: null });
    expect(parseExpectedReturn(null, null, pickup)).toEqual({ ok: true, value: null });
  });
  it("a date after the pickup is read (default 18:00)", () => {
    const r = parseExpectedReturn("2027-03-05", "", pickup);
    expect(r.ok && r.value?.toISOString()).toBe(new Date("2027-03-05T18:00").toISOString());
    const t = parseExpectedReturn("2027-03-05", "10:30", pickup);
    expect(t.ok && t.value?.toISOString()).toBe(new Date("2027-03-05T10:30").toISOString());
  });
  it("not after the pickup, or not a date, is refused", () => {
    expect(parseExpectedReturn("2027-03-01", "09:00", pickup)).toEqual({ ok: false });
    expect(parseExpectedReturn("2027-02-20", "", pickup)).toEqual({ ok: false });
    expect(parseExpectedReturn("tomorrow", "", pickup)).toEqual({ ok: false });
    expect(parseExpectedReturn("2027-13-45", "", pickup)).toEqual({ ok: false });
  });
});

// ---- server guards with a tiny in-memory rentals table -----------------------------
function fakeDb(rows: any[], opts: { noColumn?: boolean; failRead?: boolean; blocks?: any[] } = {}) {
  const selects: string[] = [];
  return {
    selects,
    from(table: string) {
      const f: ((r: any) => boolean)[] = [];
      let cols = "";
      const q: any = {
        select: (c: string) => ((cols = c), q),
        eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
        in: (c: string, v: unknown[]) => (f.push((r) => v.includes(r[c])), q),
        lte: (c: string, v: string) => (f.push((r) => r[c] <= v), q),
        gte: (c: string, v: string) => (f.push((r) => r[c] >= v), q),
        then: (a: any, b: any) => {
          if (table === "maintenance_blocks") return Promise.resolve({ data: (opts.blocks ?? []).filter((r) => f.every((x) => x(r))), error: null }).then(a, b);
          selects.push(cols);
          if (opts.failRead) return Promise.resolve({ data: null, error: { code: "XX000", message: "boom" } }).then(a, b);
          if (opts.noColumn && /expected_return_at/.test(cols)) {
            return Promise.resolve({ data: null, error: { code: "42703", message: "column rentals.expected_return_at does not exist" } }).then(a, b);
          }
          return Promise.resolve({ data: rows.filter((r) => f.every((x) => x(r))).map((r) => ({ ...r })), error: null }).then(a, b);
        },
      };
      return q;
    },
  };
}
const BIZ = "b1";
const CAR = "c1";
const row = (over: Record<string, unknown> = {}) => ({ ...open({ business_id: BIZ, vehicle_id: CAR }), client: { full_name: "Ana" }, ...over });

describe("selectWithExpectedReturn — works before the migration is applied", () => {
  it("falls back to the columns without expected_return_at when the column is missing", async () => {
    const db = fakeDb([row()], { noColumn: true });
    const r = await selectWithExpectedReturn((cols) => db.from("rentals").select(cols), "id, pickup_at");
    expect(r.hasColumn).toBe(false);
    expect(r.error).toBeNull();
    expect(db.selects).toEqual(["id, pickup_at, expected_return_at", "id, pickup_at"]);
  });
  it("does not hide other errors", async () => {
    const db = fakeDb([row()], { failRead: true });
    const r = await selectWithExpectedReturn((cols) => db.from("rentals").select(cols), "id");
    expect(r.error).toBeTruthy();
    expect(db.selects).toHaveLength(1);
  });
});

describe("openRentalClashes / checkCarWindow — create, edit, extend share these two checks", () => {
  const from = "2027-06-01T09:00:00.000Z";
  const to = "2027-06-03T09:00:00.000Z";

  it("names the open-ended rental that holds the car", async () => {
    const r = await openRentalClashes(fakeDb([row()]), BIZ, CAR, from, to);
    expect(r).toEqual({ ok: true, clashes: [{ id: "r1", clientName: "Ana" }] });
  });
  it("another car or another business never clashes", async () => {
    expect(await openRentalClashes(fakeDb([row({ vehicle_id: "c2" })]), BIZ, CAR, from, to)).toEqual({ ok: true, clashes: [] });
    expect(await openRentalClashes(fakeDb([row({ business_id: "b2" })]), BIZ, CAR, from, to)).toEqual({ ok: true, clashes: [] });
  });
  it("still refuses (until returned) when the column does not exist yet", async () => {
    const r = await openRentalClashes(fakeDb([row()], { noColumn: true }), BIZ, CAR, from, to);
    expect(r).toMatchObject({ ok: true, clashes: [{ id: "r1" }] });
  });
  it("fails CLOSED on a read error: never 'free'", async () => {
    expect(await openRentalClashes(fakeDb([], { failRead: true }), BIZ, CAR, from, to)).toEqual({ ok: false });
    const v = await checkCarWindow(fakeDb([], { failRead: true }), BIZ, CAR, {
      pickup: new Date(from), pickupDay: "2027-06-01", end: new Date(to), endDay: "2027-06-03",
    });
    expect(v).toEqual({ ok: false, reason: "read_failed" });
  });
  it("overlap is reported before maintenance; an open-ended window checks the pickup day only", async () => {
    const blocks = [{ vehicle_id: CAR, business_id: BIZ, start_date: "2027-06-10", end_date: "2027-06-12" }];
    const free = await checkCarWindow(fakeDb([], { blocks }), BIZ, CAR, {
      pickup: new Date(from), pickupDay: "2027-06-01", end: null, endDay: null,
    });
    expect(free).toEqual({ ok: true });
    const withExpected = await checkCarWindow(fakeDb([], { blocks }), BIZ, CAR, {
      pickup: new Date(from), pickupDay: "2027-06-01", end: new Date("2027-06-11T18:00:00Z"), endDay: "2027-06-11",
    });
    expect(withExpected).toEqual({ ok: false, reason: "maintenance" });
    const clash = await checkCarWindow(fakeDb([row()], { blocks }), BIZ, CAR, {
      pickup: new Date(from), pickupDay: "2027-06-01", end: new Date(to), endDay: "2027-06-03",
    });
    expect(clash).toEqual({ ok: false, reason: "overlap", who: " (Ana)" });
  });
  it("the rental being edited does not clash with itself", async () => {
    const v = await checkCarWindow(fakeDb([row({ id: "me" })]), BIZ, CAR, {
      pickup: new Date(from), pickupDay: "2027-06-01", end: null, endDay: null, excludeId: "me",
    });
    expect(v).toEqual({ ok: true });
  });
});

describe("migration 202612101400 (text guards; the SQL itself is proven by pgTAP 080)", () => {
  const sql = readFileSync(join(REPO, "supabase/migrations/202612101400_bkg03a_expected_return.sql"), "utf8");
  it("adds the column and the validated check, additively", () => {
    expect(sql).toMatch(/add column if not exists expected_return_at timestamptz;/);
    expect(sql).toMatch(/check \(expected_return_at is null or expected_return_at > pickup_at\) not valid/);
    expect(sql).toMatch(/validate constraint rentals_expected_return_after_pickup/);
    expect(sql).not.toMatch(/drop\s+(table|column|constraint)/i);
  });
  it("updates exactly the two infinity spots, with a nested CASE (greatest(NULL, x) = x would block for zero minutes)", () => {
    expect(sql.match(/^create or replace function/gm)).toHaveLength(2);
    expect(sql.match(/when r\.expected_return_at is null then 'infinity'::timestamptz/g)).toHaveLength(2);
    expect(sql).not.toMatch(/coalesce\(\s*greatest\(\s*r\.expected_return_at/);
  });
  it("keeps the security attributes of the functions it replaces", () => {
    expect(sql).toMatch(/security definer\s+set search_path = ''/);
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(2);
  });
  it("a verification script and a pgTAP file exist", () => {
    expect(readFileSync(join(REPO, "supabase/checks/202612101400_bkg03a_expected_return.verify.sql"), "utf8")).toMatch(/expected_return_at/);
    expect(readFileSync(join(REPO, "supabase/tests/database/080_bkg03a_expected_return.test.sql"), "utf8")).toMatch(/plan\(29\)/);
  });
});
