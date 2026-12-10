// SINGLE SOURCE OF TRUTH for "is a car busy?" used by every screen
// (Cars list, car detail, dashboard, calendar, new rental, public site).
//
// ADR-0005 (VEH-00a, M1 step 3.4): the car badge is CALCULATED here, from the
// open rentals and the maintenance blocks, every time. The app no longer writes
// `vehicles.status` when a booking is created, handed over, returned, extended,
// cancelled, requested online, approved or declined. The stored column only
// carries what a person decides on purpose: MAINTENANCE / UNAVAILABLE (and
// archive). Old stored RENTED / RESERVED values are ignored (cleaned in VEH-01).
//
// Rules:
//  - A rental "holds" a car only while it is OPEN = status ACTIVE or RESERVED.
//    Returned (COMPLETED) and CANCELLED rentals never hold a car.
//  - A car is OUT/RENTED now if it has an open rental whose pickup has arrived.
//    It stays out until someone marks it returned (status -> COMPLETED), even if
//    the scheduled return date has passed (overdue) or it has no return date
//    (open-ended).
//  - A car is in MAINTENANCE today if one of its maintenance blocks covers
//    today's date (Europe/Tirane local day, inclusive start..end).
//  - A car is RESERVED only when its next booking's pickup is TODAY or TOMORROW
//    (Europe/Tirane local days) — known issue #59, decided 2026-12-08. A booking
//    further ahead does not change today's badge; it still blocks its own dates.
//  - Manual MAINTENANCE / UNAVAILABLE always win over the computed value.
//
// Days are Europe/Tirane local days until ADR-0007 (business time zone) ships.
// The overlap rule for two bookings — pickup < otherReturn AND return >
// otherPickup, back-to-back allowed — lives in `overlappingOpenRentals` below
// (BKG-03a: an open-ended rental blocks until its expected return, or until it is
// returned), the booking-request SQL functions and the DB constraint
// `rentals_no_overlap` (which cannot see open-ended rentals until BKG-03b).

type R = {
  id?: string | null;
  vehicle_id?: string | null;
  status?: string | null;
  pickup_at?: string | null;
  return_at?: string | null;
  open_ended?: boolean | null;
  /** BKG-03a: optional, only used while open_ended. Missing/null = blocked until returned. */
  expected_return_at?: string | null;
  handed_over_at?: string | null;
};

export type MaintenanceBlock = {
  vehicle_id?: string | null;
  start_date?: string | null; // YYYY-MM-DD, inclusive
  end_date?: string | null; // YYYY-MM-DD, inclusive
};

export type CarStatus = "AVAILABLE" | "RESERVED" | "RENTED" | "MAINTENANCE" | "UNAVAILABLE";

/** Statuses a person may set on a car by hand (ADR-0005). AVAILABLE = "no manual hold, calculate it". */
export const MANUAL_CAR_STATUSES = ["AVAILABLE", "MAINTENANCE", "UNAVAILABLE"] as const;
export type ManualCarStatus = (typeof MANUAL_CAR_STATUSES)[number];

export function isManualCarStatus(s: unknown): s is ManualCarStatus {
  return typeof s === "string" && (MANUAL_CAR_STATUSES as readonly string[]).includes(s);
}

/** The manual hold stored on the car, or AVAILABLE when none (stale RENTED/RESERVED are ignored). */
export function manualHold(rawStatus: string | null | undefined): ManualCarStatus {
  return rawStatus === "MAINTENANCE" || rawStatus === "UNAVAILABLE" ? rawStatus : "AVAILABLE";
}

// ---------- Local days (Europe/Tirane until ADR-0007) ----------

export const BOOKING_TIME_ZONE = "Europe/Tirane";

/** How many days after today still count as "soon" for the Reserved badge (1 = today + tomorrow). */
export const RESERVED_SOON_DAYS = 1;

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/** The local calendar day (YYYY-MM-DD) of an instant in `timeZone` (default Europe/Tirane). */
export function localDay(at: Date | string, timeZone: string = BOOKING_TIME_ZONE): string {
  const d = typeof at === "string" ? new Date(at) : at;
  let f = dayFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    dayFormatters.set(timeZone, f);
  }
  const parts = f.formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Adds whole days to a YYYY-MM-DD string (calendar arithmetic, no time zone). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** True when the inclusive day range [fromDay, toDay] touches any block (inclusive). */
export function blocksOverlapDays(blocks: MaintenanceBlock[], fromDay: string, toDay: string): boolean {
  return blocks.some(
    (b) => !!b.start_date && !!b.end_date && b.start_date <= toDay && b.end_date >= fromDay
  );
}

// ---------- Rentals ----------

export function isOpenStatus(status: string | null | undefined): boolean {
  return status === "ACTIVE" || status === "RESERVED";
}

// ---------- Blocking window of one rental (BKG-03a, ADR-0005) ----------
//
// Same rule as the database functions booking_request_conflict /
// decline_online_request (migration 202612101400):
//   open-ended rental  -> blocks [pickup, expected_return_at), or [pickup, forever)
//                         when no (valid) expected return is set
//   any other rental   -> blocks [pickup, max(return, pickup))
// Only OPEN rentals (ACTIVE / RESERVED) block; the caller filters by status.

/** Public site / client-side stand-in for "no end": far beyond any date a customer can pick. */
export const NO_END_ISO = "9999-12-31T00:00:00.000Z";

function toMs(v: string | null | undefined): number | null {
  if (!v) return null;
  const n = new Date(v).getTime();
  return Number.isNaN(n) ? null : n;
}

/**
 * End of the window a rental blocks, in ms. `Infinity` = until it is returned.
 * `null` = the rental has no usable dates (it blocks nothing).
 */
export function rentalBlockEndMs(r: R): number | null {
  const pickup = toMs(r.pickup_at);
  if (pickup === null) return null;
  if (r.open_ended) {
    const exp = toMs(r.expected_return_at);
    // A missing or malformed expected return, or one not after pickup, means "until returned".
    return exp !== null && exp > pickup ? exp : Infinity;
  }
  const ret = toMs(r.return_at);
  return ret === null ? null : Math.max(ret, pickup);
}

/**
 * The blocking window as ISO strings (public page, new-rental form). An open-ended
 * rental without an end uses `noEndIso` (default NO_END_ISO). Callers that expand
 * the window day by day (the public calendar) pass a bounded date instead.
 */
export function blockingWindow(r: R, noEndIso: string = NO_END_ISO): { pickup_at: string; return_at: string } | null {
  const end = rentalBlockEndMs(r);
  if (end === null || !r.pickup_at) return null;
  return { pickup_at: r.pickup_at, return_at: end === Infinity ? noEndIso : new Date(end).toISOString() };
}

/**
 * Open rentals of one car that overlap [from, to): `pickup < to AND end > from`
 * (back-to-back allowed). `to = null` means "no end" (a new open-ended rental
 * with no expected return). `excludeId` skips the rental being edited/extended.
 */
export function overlappingOpenRentals<T extends R>(
  rentals: T[],
  from: Date | string,
  to: Date | string | null,
  excludeId?: string | null,
): T[] {
  const fromMs = new Date(from).getTime();
  const toMsV = to === null ? Infinity : new Date(to).getTime();
  if (Number.isNaN(fromMs) || Number.isNaN(toMsV)) return [];
  return rentals.filter((r) => {
    if (!isOpenStatus(r.status)) return false;
    if (excludeId && r.id === excludeId) return false;
    const pickup = toMs(r.pickup_at);
    const end = rentalBlockEndMs(r);
    if (pickup === null || end === null) return false;
    return pickup < toMsV && end > fromMs;
  });
}

/**
 * The moment a rental is due back, or null (open-ended without an expected return,
 * or no usable date). Used for the overdue warning.
 */
export function dueAtMs(r: R): number | null {
  if (r.open_ended) {
    const exp = toMs(r.expected_return_at);
    const pickup = toMs(r.pickup_at);
    return exp !== null && (pickup === null || exp > pickup) ? exp : null;
  }
  return toMs(r.return_at);
}

/**
 * Past its due moment. Fixed rentals: the return date; open-ended: the expected
 * return, when one was entered (without one there is no due date, so nothing is
 * overdue). The caller decides "still out" (effective status ACTIVE); this only
 * compares dates. Never blocks anyone - it is a warning only.
 */
export function isPastDue(r: R, now: Date | number = new Date()): boolean {
  const due = dueAtMs(r);
  return due !== null && due < (typeof now === "number" ? now : now.getTime());
}

// Vehicle ids that are physically out right now: an open rental whose pickup
// has arrived, or an ACTIVE one already handed over (early pickup).
export function carsOutNow(rentals: R[], now: Date = new Date()): Set<string> {
  const out = new Set<string>();
  for (const r of rentals) {
    if (!r.vehicle_id || !isOpenStatus(r.status)) continue;
    if (r.pickup_at && new Date(r.pickup_at) <= now) out.add(r.vehicle_id);
    else if (r.status === "ACTIVE" && r.handed_over_at) out.add(r.vehicle_id);
  }
  return out;
}

// Vehicle ids (not already out now) whose next open booking starts soon: pickup
// still ahead AND on today's or tomorrow's local day (#59). Later bookings
// don't change today's badge.
export function carsReservedSoon(
  rentals: R[],
  outNow: Set<string>,
  now: Date = new Date(),
  timeZone: string = BOOKING_TIME_ZONE
): Set<string> {
  const lastSoonDay = addDays(localDay(now, timeZone), RESERVED_SOON_DAYS);
  const res = new Set<string>();
  for (const r of rentals) {
    if (!r.vehicle_id || outNow.has(r.vehicle_id) || !isOpenStatus(r.status)) continue;
    if (!r.pickup_at) continue;
    const pickup = new Date(r.pickup_at);
    if (pickup > now && localDay(pickup, timeZone) <= lastSoonDay) res.add(r.vehicle_id);
  }
  return res;
}

// Vehicle ids with a maintenance block covering today's local day.
export function carsInMaintenanceToday(
  blocks: MaintenanceBlock[],
  now: Date = new Date(),
  timeZone: string = BOOKING_TIME_ZONE
): Set<string> {
  const today = localDay(now, timeZone);
  const res = new Set<string>();
  for (const b of blocks) {
    if (b.vehicle_id && blocksOverlapDays([b], today, today)) res.add(b.vehicle_id);
  }
  return res;
}

// Final display status for one car.
export function liveVehicleStatus(
  rawStatus: string | null | undefined,
  vehicleId: string,
  outNow: Set<string>,
  reservedSoon: Set<string>,
  maintenanceToday: Set<string> = new Set()
): CarStatus {
  if (rawStatus === "MAINTENANCE" || rawStatus === "UNAVAILABLE") return rawStatus;
  if (outNow.has(vehicleId)) return "RENTED";
  if (maintenanceToday.has(vehicleId)) return "MAINTENANCE";
  if (reservedSoon.has(vehicleId)) return "RESERVED";
  return "AVAILABLE";
}

/**
 * Calculated status for every car in one go (cars list, car page, dashboard).
 * `rentals` may contain closed rentals and other cars; only open ones count.
 */
export function calculatedStatuses(
  vehicles: { id: string; status?: string | null }[],
  rentals: R[],
  blocks: MaintenanceBlock[] = [],
  now: Date = new Date()
): Map<string, CarStatus> {
  const outNow = carsOutNow(rentals, now);
  const soon = carsReservedSoon(rentals, outNow, now);
  const maint = carsInMaintenanceToday(blocks, now);
  const map = new Map<string, CarStatus>();
  for (const v of vehicles) map.set(v.id, liveVehicleStatus(v.status, v.id, outNow, soon, maint));
  return map;
}
