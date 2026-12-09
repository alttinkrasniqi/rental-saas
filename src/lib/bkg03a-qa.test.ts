// QA (Teuta) for BKG-03a: independent edge checks of the blocking window.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { overlappingOpenRentals, blockingWindow, isPastDue } from "./availability";

const D = (d: string) => `2027-03-${d}T10:00:00.000Z`;
const open = (o: object) => ({ id: "x", status: "ACTIVE", pickup_at: D("10"), return_at: D("10"), open_ended: true, ...o });

describe("QA BKG-03a", () => {
  it("open-ended without expected return blocks any later window; back-to-back before pickup is free", () => {
    const r = [open({})];
    expect(overlappingOpenRentals(r, D("20"), D("22"))).toHaveLength(1);
    expect(overlappingOpenRentals(r, D("05"), D("10"))).toHaveLength(0);
  });
  it("expected return is exclusive: new pickup exactly at it is free", () => {
    const r = [open({ expected_return_at: D("15") })];
    expect(overlappingOpenRentals(r, D("15"), D("17"))).toHaveLength(0);
    expect(overlappingOpenRentals(r, D("14"), D("17"))).toHaveLength(1);
  });
  it("a stale expected_return_at on a fixed rental is ignored; COMPLETED/CANCELLED never block", () => {
    const fixed = [{ id: "f", status: "ACTIVE", pickup_at: D("10"), return_at: D("12"), open_ended: false, expected_return_at: D("28") }];
    expect(overlappingOpenRentals(fixed, D("20"), D("22"))).toHaveLength(0);
    expect(overlappingOpenRentals([open({ status: "COMPLETED" }), open({ status: "CANCELLED" })], D("20"), null)).toHaveLength(0);
  });
  it("expected_return_at not after pickup is treated as 'until returned' (never a zero-minute block)", () => {
    expect(overlappingOpenRentals([open({ expected_return_at: D("10") })], D("20"), D("22"))).toHaveLength(1);
    expect(blockingWindow(open({}), "NOEND")?.return_at).toBe("NOEND");
  });
  it("open-ended without expected return is never 'overdue'; with one it is after that moment", () => {
    expect(isPastDue(open({}), new Date("2030-01-01"))).toBe(false);
    expect(isPastDue(open({ expected_return_at: D("15") }), new Date("2027-03-16"))).toBe(true);
  });
  it("migration keeps the nested CASE (no plain greatest on a NULL expected return) in both functions", () => {
    const sql = readFileSync(join(__dirname, "../../supabase/migrations/202612101400_bkg03a_expected_return.sql"), "utf8");
    const n = sql.match(/case when r\.expected_return_at is null then 'infinity'::timestamptz/g) ?? [];
    expect(n).toHaveLength(2);
    expect(sql).not.toMatch(/greatest\(\s*r\.expected_return_at\s*,\s*r\.pickup_at\s*,/);
  });
});
