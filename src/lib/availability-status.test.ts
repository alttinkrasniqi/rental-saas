// VEH-00a (M1 step 3.4, ADR-0005): the CALCULATED car status and the
// Europe/Tirane local-day rules (#41, #59). Pure — no database.
// The suite runs with TZ=UTC (vitest.config.mts), like CI and Vercel, so every
// "Tirane day" below differs from the UTC day on purpose near midnight.
import { describe, expect, it } from "vitest";
import {
  BOOKING_TIME_ZONE,
  addDays,
  blocksOverlapDays,
  calculatedStatuses,
  carsInMaintenanceToday,
  carsReservedSoon,
  isManualCarStatus,
  localDay,
  manualHold,
} from "./availability";

const CAR = "car-a";
const car = (status: string | null = "AVAILABLE") => [{ id: CAR, status }];
const statusOf = (rentals: any[], blocks: any[] = [], now: Date, stored: string | null = "AVAILABLE") =>
  calculatedStatuses(car(stored), rentals, blocks, now).get(CAR);

// Friday 10 July 2026, 12:00 in Tirane (UTC+2 in summer).
const NOW = new Date("2026-07-10T10:00:00Z");

describe("test environment", () => {
  it("runs in UTC, so Tirane-day results are not an accident of the laptop's zone", () => {
    expect(process.env.TZ).toBe("UTC");
    expect(BOOKING_TIME_ZONE).toBe("Europe/Tirane");
  });
});

describe("calculated status (ADR-0005)", () => {
  it("free: no open rental, no block → AVAILABLE", () => {
    expect(statusOf([], [], NOW)).toBe("AVAILABLE");
    // closed rentals never hold a car
    expect(
      statusOf(
        [
          { vehicle_id: CAR, status: "COMPLETED", pickup_at: "2026-07-09T08:00:00Z", return_at: "2026-07-11T08:00:00Z" },
          { vehicle_id: CAR, status: "CANCELLED", pickup_at: "2026-07-10T14:00:00Z", return_at: "2026-07-11T08:00:00Z" },
        ],
        [],
        NOW,
      ),
    ).toBe("AVAILABLE");
  });

  it("reserved soon: next pickup later today → RESERVED", () => {
    expect(statusOf([{ vehicle_id: CAR, status: "RESERVED", pickup_at: "2026-07-10T16:00:00Z" }], [], NOW)).toBe("RESERVED");
  });

  it("reserved soon: next pickup tomorrow (any time) → RESERVED", () => {
    // 21:59Z on the 11th = 23:59 Tirane on the 11th = still tomorrow
    expect(statusOf([{ vehicle_id: CAR, status: "RESERVED", pickup_at: "2026-07-11T21:59:00Z" }], [], NOW)).toBe("RESERVED");
  });

  it("reserved later: pickup the day after tomorrow or later → AVAILABLE today (#59)", () => {
    // 22:00Z on the 11th = 00:00 Tirane on the 12th
    expect(statusOf([{ vehicle_id: CAR, status: "RESERVED", pickup_at: "2026-07-11T22:00:00Z" }], [], NOW)).toBe("AVAILABLE");
    expect(statusOf([{ vehicle_id: CAR, status: "RESERVED", pickup_at: "2027-07-10T10:00:00Z" }], [], NOW)).toBe("AVAILABLE");
  });

  it("out on rental: open rental whose pickup has passed → RENTED", () => {
    expect(
      statusOf([{ vehicle_id: CAR, status: "ACTIVE", pickup_at: "2026-07-08T08:00:00Z", return_at: "2026-07-12T08:00:00Z" }], [], NOW),
    ).toBe("RENTED");
    // a RESERVED row whose pickup time came is out too (status not flipped yet)
    expect(
      statusOf([{ vehicle_id: CAR, status: "RESERVED", pickup_at: "2026-07-10T09:00:00Z", return_at: "2026-07-12T08:00:00Z" }], [], NOW),
    ).toBe("RENTED");
  });

  it("early handover: ACTIVE + handed over before the pickup time → RENTED", () => {
    expect(
      statusOf(
        [{ vehicle_id: CAR, status: "ACTIVE", pickup_at: "2026-07-10T15:00:00Z", return_at: "2026-07-12T08:00:00Z", handed_over_at: "2026-07-10T09:30:00Z" }],
        [],
        NOW,
      ),
    ).toBe("RENTED");
  });

  it("overdue: return date passed, not marked returned → still RENTED", () => {
    expect(
      statusOf([{ vehicle_id: CAR, status: "ACTIVE", pickup_at: "2026-07-01T08:00:00Z", return_at: "2026-07-05T08:00:00Z" }], [], NOW),
    ).toBe("RENTED");
  });

  it("open-ended: RENTED once picked up; before pickup it follows the soon window", () => {
    expect(
      statusOf([{ vehicle_id: CAR, status: "ACTIVE", open_ended: true, pickup_at: "2026-07-01T08:00:00Z", return_at: "2026-07-01T08:00:00Z" }], [], NOW),
    ).toBe("RENTED");
    expect(
      statusOf([{ vehicle_id: CAR, status: "RESERVED", open_ended: true, pickup_at: "2026-07-11T08:00:00Z", return_at: "2026-07-11T08:00:00Z" }], [], NOW),
    ).toBe("RESERVED");
    expect(
      statusOf([{ vehicle_id: CAR, status: "RESERVED", open_ended: true, pickup_at: "2026-07-20T08:00:00Z", return_at: "2026-07-20T08:00:00Z" }], [], NOW),
    ).toBe("AVAILABLE");
  });

  it("maintenance block covering today → MAINTENANCE; block on other days → not", () => {
    expect(statusOf([], [{ vehicle_id: CAR, start_date: "2026-07-10", end_date: "2026-07-10" }], NOW)).toBe("MAINTENANCE");
    expect(statusOf([], [{ vehicle_id: CAR, start_date: "2026-07-08", end_date: "2026-07-12" }], NOW)).toBe("MAINTENANCE");
    expect(statusOf([], [{ vehicle_id: CAR, start_date: "2026-07-11", end_date: "2026-07-12" }], NOW)).toBe("AVAILABLE");
    expect(statusOf([], [{ vehicle_id: "car-b", start_date: "2026-07-10", end_date: "2026-07-10" }], NOW)).toBe("AVAILABLE");
  });

  it("a block today beats a booking that starts soon; a car physically out stays RENTED", () => {
    const block = [{ vehicle_id: CAR, start_date: "2026-07-10", end_date: "2026-07-10" }];
    expect(statusOf([{ vehicle_id: CAR, status: "RESERVED", pickup_at: "2026-07-11T08:00:00Z" }], block, NOW)).toBe("MAINTENANCE");
    expect(statusOf([{ vehicle_id: CAR, status: "ACTIVE", pickup_at: "2026-07-09T08:00:00Z" }], block, NOW)).toBe("RENTED");
  });

  it("manual MAINTENANCE / UNAVAILABLE win; stale stored RENTED / RESERVED are ignored", () => {
    const out = [{ vehicle_id: CAR, status: "ACTIVE", pickup_at: "2026-07-09T08:00:00Z" }];
    expect(statusOf(out, [], NOW, "MAINTENANCE")).toBe("MAINTENANCE");
    expect(statusOf(out, [], NOW, "UNAVAILABLE")).toBe("UNAVAILABLE");
    expect(statusOf([], [], NOW, "RENTED")).toBe("AVAILABLE");
    expect(statusOf([], [], NOW, "RESERVED")).toBe("AVAILABLE");
    expect(statusOf([], [], NOW, null)).toBe("AVAILABLE");
  });

  it("several cars at once", () => {
    const map = calculatedStatuses(
      [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e", status: "UNAVAILABLE" }],
      [
        { vehicle_id: "a", status: "ACTIVE", pickup_at: "2026-07-09T08:00:00Z" },
        { vehicle_id: "b", status: "RESERVED", pickup_at: "2026-07-11T08:00:00Z" },
        { vehicle_id: "c", status: "RESERVED", pickup_at: "2026-08-01T08:00:00Z" },
      ],
      [{ vehicle_id: "d", start_date: "2026-07-10", end_date: "2026-07-11" }],
      NOW,
    );
    expect(Object.fromEntries(map)).toEqual({ a: "RENTED", b: "RESERVED", c: "AVAILABLE", d: "MAINTENANCE", e: "UNAVAILABLE" });
  });
});

describe("Europe/Tirane local days (UTC test env)", () => {
  it("summer (UTC+2): 21:59:59Z is still the same day, 22:00Z is the next", () => {
    expect(localDay(new Date("2026-07-09T21:59:59Z"))).toBe("2026-07-09");
    expect(localDay(new Date("2026-07-09T22:00:00Z"))).toBe("2026-07-10");
    expect(localDay("2026-07-09T22:00:00.000Z")).toBe("2026-07-10");
  });

  it("winter (UTC+1): 22:59:59Z is still the same day, 23:00Z is the next", () => {
    expect(localDay(new Date("2026-01-09T22:59:59Z"))).toBe("2026-01-09");
    expect(localDay(new Date("2026-01-09T23:00:00Z"))).toBe("2026-01-10");
  });

  it("year end and DST change days", () => {
    expect(localDay(new Date("2026-12-31T23:00:00Z"))).toBe("2027-01-01");
    expect(localDay(new Date("2026-03-29T00:30:00Z"))).toBe("2026-03-29"); // spring forward
    expect(localDay(new Date("2026-10-25T22:59:00Z"))).toBe("2026-10-25"); // after fall back (UTC+1)
    expect(localDay(new Date("2026-10-25T23:00:00Z"))).toBe("2026-10-26");
  });

  it("addDays is plain calendar arithmetic", () => {
    expect(addDays("2026-07-10", 1)).toBe("2026-07-11");
    expect(addDays("2026-07-31", 1)).toBe("2026-08-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
  });

  it("'soon' uses Tirane days: 00:30 Tirane already counts as today, not yesterday", () => {
    // now = 23:30 Tirane on the 10th (21:30Z): tomorrow = the 11th.
    const lateNight = new Date("2026-07-10T21:30:00Z");
    // pickup 22:30Z on the 11th = 00:30 Tirane on the 12th → not soon (a UTC day would say the 11th)
    expect(carsReservedSoon([{ vehicle_id: CAR, status: "RESERVED", pickup_at: "2026-07-11T22:30:00Z" }], new Set(), lateNight).has(CAR)).toBe(false);
    // now = 00:30 Tirane on the 11th (22:30Z on the 10th): tomorrow = the 12th → the same pickup IS soon
    const justAfterMidnight = new Date("2026-07-10T22:30:00Z");
    expect(carsReservedSoon([{ vehicle_id: CAR, status: "RESERVED", pickup_at: "2026-07-11T22:30:00Z" }], new Set(), justAfterMidnight).has(CAR)).toBe(true);
  });

  it("maintenance 'today' uses Tirane days", () => {
    const block = [{ vehicle_id: CAR, start_date: "2026-07-10", end_date: "2026-07-10" }];
    expect(carsInMaintenanceToday(block, new Date("2026-07-09T21:30:00Z")).has(CAR)).toBe(false); // 23:30 on the 9th
    expect(carsInMaintenanceToday(block, new Date("2026-07-09T22:30:00Z")).has(CAR)).toBe(true); // 00:30 on the 10th
    expect(carsInMaintenanceToday(block, new Date("2026-07-10T21:59:00Z")).has(CAR)).toBe(true); // 23:59 on the 10th
    expect(carsInMaintenanceToday(block, new Date("2026-07-10T22:00:00Z")).has(CAR)).toBe(false); // 00:00 on the 11th
  });
});

describe("blocksOverlapDays (inclusive days)", () => {
  const b = [{ vehicle_id: CAR, start_date: "2026-07-10", end_date: "2026-07-12" }];
  it("touching the first or last day blocks; the day before/after does not", () => {
    expect(blocksOverlapDays(b, "2026-07-08", "2026-07-10")).toBe(true);
    expect(blocksOverlapDays(b, "2026-07-12", "2026-07-14")).toBe(true);
    expect(blocksOverlapDays(b, "2026-07-08", "2026-07-09")).toBe(false);
    expect(blocksOverlapDays(b, "2026-07-13", "2026-07-15")).toBe(false);
    expect(blocksOverlapDays(b, "2026-07-01", "2026-07-31")).toBe(true);
  });
  it("rows with missing dates never block", () => {
    expect(blocksOverlapDays([{ vehicle_id: CAR, start_date: null, end_date: "2026-07-12" }], "2026-07-01", "2026-07-31")).toBe(false);
  });
});

describe("manual statuses", () => {
  it("only AVAILABLE / MAINTENANCE / UNAVAILABLE can be set by hand", () => {
    expect(["AVAILABLE", "MAINTENANCE", "UNAVAILABLE"].every(isManualCarStatus)).toBe(true);
    expect(isManualCarStatus("RENTED")).toBe(false);
    expect(isManualCarStatus("RESERVED")).toBe(false);
    expect(isManualCarStatus("maintenance")).toBe(false);
    expect(isManualCarStatus(undefined)).toBe(false);
  });
  it("manualHold hides stale calculated values", () => {
    expect(manualHold("MAINTENANCE")).toBe("MAINTENANCE");
    expect(manualHold("UNAVAILABLE")).toBe("UNAVAILABLE");
    expect(manualHold("RENTED")).toBe("AVAILABLE");
    expect(manualHold("RESERVED")).toBe("AVAILABLE");
    expect(manualHold(null)).toBe("AVAILABLE");
  });
});
