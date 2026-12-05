// Characterisation tests for src/lib/availability.ts (FND-02 phase 1, M1-step2-plan §3.3).
// Note: the "do two bookings overlap?" rule (pickup < otherReturn AND return > otherPickup)
// is NOT in this module — it lives in Supabase queries (rentals/actions.ts findOverlaps) and
// the DB constraint rentals_no_overlap. It is covered by FND-02 phase 2 (database tests).
import { describe, expect, it } from "vitest";
import { carsOutNow, carsReservedSoon, isOpenStatus, liveVehicleStatus } from "./availability";

const NOW = new Date("2026-07-10T10:00:00.000Z");

describe("isOpenStatus", () => {
  it("only ACTIVE and RESERVED hold a car", () => {
    expect(isOpenStatus("ACTIVE")).toBe(true);
    expect(isOpenStatus("RESERVED")).toBe(true);
    expect(isOpenStatus("COMPLETED")).toBe(false);
    expect(isOpenStatus("CANCELLED")).toBe(false);
    expect(isOpenStatus(null)).toBe(false);
    expect(isOpenStatus(undefined)).toBe(false);
  });

  it("is case-sensitive (lowercase status is not open)", () => {
    expect(isOpenStatus("active")).toBe(false);
  });
});

describe("carsOutNow", () => {
  it("an ACTIVE rental whose pickup has passed is out", () => {
    const out = carsOutNow([{ vehicle_id: "car-a", status: "ACTIVE", pickup_at: "2026-07-09T09:00:00Z", return_at: "2026-07-12T09:00:00Z" }], NOW);
    expect([...out]).toEqual(["car-a"]);
  });

  it("a RESERVED rental whose pickup has arrived counts as out (status not flipped yet)", () => {
    const out = carsOutNow([{ vehicle_id: "car-a", status: "RESERVED", pickup_at: "2026-07-10T09:59:59Z", return_at: "2026-07-12T09:00:00Z" }], NOW);
    expect(out.has("car-a")).toBe(true);
  });

  it("pickup exactly now is out; one millisecond later is not", () => {
    expect(carsOutNow([{ vehicle_id: "car-a", status: "RESERVED", pickup_at: "2026-07-10T10:00:00.000Z" }], NOW).has("car-a")).toBe(true);
    expect(carsOutNow([{ vehicle_id: "car-a", status: "RESERVED", pickup_at: "2026-07-10T10:00:00.001Z" }], NOW).has("car-a")).toBe(false);
  });

  it("COMPLETED and CANCELLED rentals never hold a car", () => {
    const out = carsOutNow(
      [
        { vehicle_id: "car-a", status: "COMPLETED", pickup_at: "2026-07-09T09:00:00Z", return_at: "2026-07-12T09:00:00Z" },
        { vehicle_id: "car-b", status: "CANCELLED", pickup_at: "2026-07-09T09:00:00Z", return_at: "2026-07-12T09:00:00Z" },
      ],
      NOW
    );
    expect(out.size).toBe(0);
  });

  it("an overdue rental (return date passed, not marked returned) stays out", () => {
    const out = carsOutNow([{ vehicle_id: "car-a", status: "ACTIVE", pickup_at: "2026-07-01T09:00:00Z", return_at: "2026-07-05T09:00:00Z" }], NOW);
    expect(out.has("car-a")).toBe(true);
  });

  it("an open-ended rental is out once picked up", () => {
    const out = carsOutNow([{ vehicle_id: "car-a", status: "ACTIVE", pickup_at: "2026-07-01T09:00:00Z", return_at: null, open_ended: true }], NOW);
    expect(out.has("car-a")).toBe(true);
  });

  it("back-to-back at the handover moment: earlier rental not yet marked returned -> car is out", () => {
    // Return 10:00 = next pickup 10:00. Until someone marks the first rental COMPLETED,
    // both are open; the car is reported out (correct: it has not been checked in).
    const out = carsOutNow(
      [
        { vehicle_id: "car-a", status: "ACTIVE", pickup_at: "2026-07-07T10:00:00Z", return_at: "2026-07-10T10:00:00Z" },
        { vehicle_id: "car-a", status: "RESERVED", pickup_at: "2026-07-10T10:00:00Z", return_at: "2026-07-13T10:00:00Z" },
      ],
      NOW
    );
    expect([...out]).toEqual(["car-a"]);
  });

  it("rows without vehicle_id or pickup_at are ignored", () => {
    const out = carsOutNow(
      [
        { vehicle_id: null, status: "ACTIVE", pickup_at: "2026-07-01T09:00:00Z" },
        { vehicle_id: "car-b", status: "ACTIVE", pickup_at: null },
      ],
      NOW
    );
    expect(out.size).toBe(0);
  });
});

describe("carsReservedSoon", () => {
  it("a future open booking marks the car reserved", () => {
    const rentals = [{ vehicle_id: "car-a", status: "RESERVED", pickup_at: "2026-07-10T10:00:00.001Z" }];
    expect(carsReservedSoon(rentals, new Set(), NOW).has("car-a")).toBe(true);
  });

  it("pickup exactly now is not 'reserved' (it is out)", () => {
    const rentals = [{ vehicle_id: "car-a", status: "RESERVED", pickup_at: "2026-07-10T10:00:00.000Z" }];
    expect(carsReservedSoon(rentals, new Set(), NOW).has("car-a")).toBe(false);
  });

  it("a car that is out now is not also listed as reserved", () => {
    const rentals = [{ vehicle_id: "car-a", status: "RESERVED", pickup_at: "2026-07-20T10:00:00Z" }];
    expect(carsReservedSoon(rentals, new Set(["car-a"]), NOW).size).toBe(0);
  });

  it("cancelled / completed future bookings do not reserve", () => {
    const rentals = [
      { vehicle_id: "car-a", status: "CANCELLED", pickup_at: "2026-07-20T10:00:00Z" },
      { vehicle_id: "car-b", status: "COMPLETED", pickup_at: "2026-07-20T10:00:00Z" },
    ];
    expect(carsReservedSoon(rentals, new Set(), NOW).size).toBe(0);
  });

  it("there is no 'soon' window: a booking a year ahead already marks the car reserved today", () => {
    // KNOWN ISSUE #59 (product to confirm): the name says "soon" but any future
    // open booking counts, so a car booked for next summer shows RESERVED (not AVAILABLE) now.
    const rentals = [{ vehicle_id: "car-a", status: "RESERVED", pickup_at: "2027-07-10T10:00:00Z" }];
    expect(carsReservedSoon(rentals, new Set(), NOW).has("car-a")).toBe(true);
  });
});

describe("liveVehicleStatus", () => {
  const out = new Set(["car-out"]);
  const soon = new Set(["car-soon"]);

  it("manual MAINTENANCE / UNAVAILABLE win over computed status", () => {
    expect(liveVehicleStatus("MAINTENANCE", "car-out", out, soon)).toBe("MAINTENANCE");
    expect(liveVehicleStatus("UNAVAILABLE", "car-soon", out, soon)).toBe("UNAVAILABLE");
  });

  it("out now -> RENTED; future booking -> RESERVED; otherwise AVAILABLE", () => {
    expect(liveVehicleStatus("AVAILABLE", "car-out", out, soon)).toBe("RENTED");
    expect(liveVehicleStatus("AVAILABLE", "car-soon", out, soon)).toBe("RESERVED");
    expect(liveVehicleStatus("AVAILABLE", "car-free", out, soon)).toBe("AVAILABLE");
  });

  it("a stale stored RENTED/RESERVED status is ignored when no open rental exists", () => {
    expect(liveVehicleStatus("RENTED", "car-free", out, soon)).toBe("AVAILABLE");
    expect(liveVehicleStatus("RESERVED", "car-free", out, soon)).toBe("AVAILABLE");
    expect(liveVehicleStatus(null, "car-free", out, soon)).toBe("AVAILABLE");
  });

  it("end to end: two cars, one out and one booked later", () => {
    const rentals = [
      { vehicle_id: "car-a", status: "ACTIVE", pickup_at: "2026-07-09T08:00:00Z" },
      { vehicle_id: "car-a", status: "RESERVED", pickup_at: "2026-07-15T08:00:00Z" },
      { vehicle_id: "car-b", status: "RESERVED", pickup_at: "2026-07-11T08:00:00Z" },
    ];
    const o = carsOutNow(rentals, NOW);
    const s = carsReservedSoon(rentals, o, NOW);
    expect(liveVehicleStatus("AVAILABLE", "car-a", o, s)).toBe("RENTED");
    expect(liveVehicleStatus("AVAILABLE", "car-b", o, s)).toBe("RESERVED");
    expect(liveVehicleStatus("AVAILABLE", "car-c", o, s)).toBe("AVAILABLE");
  });
});
