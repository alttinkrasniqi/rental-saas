// SEC-02 phase E2: server helpers shared by the rental create / edit / extend
// actions. Server only; NOT a "use server" file (no browser entry point).
import { logAudit } from "./audit";
import type { PriceDecision, Money } from "./rental-price";
import { blocksOverlapDays, localDay, overlappingOpenRentals } from "./availability";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

type Db = { from(table: string): any };

/**
 * Maintenance blocks of `vehicleId` (this business) touching the booking's
 * local days, inclusive (`fromDay`..`toDay`, YYYY-MM-DD). VEH-00a (#41): the
 * days are Europe/Tirane local days — the date the person typed, or
 * `localDay()` of a stored time — never UTC slices of a timestamp. Used by
 * create, edit, extend, the public request and approval.
 * A read error or a malformed day counts as "blocked" (fail closed: never book
 * onto an unknown block).
 */
export async function maintenanceBlocksFor(
  db: Db,
  businessId: string,
  vehicleId: string,
  fromDay: string,
  toDay: string,
): Promise<{ blocked: boolean }> {
  if (!DAY_RE.test(fromDay) || !DAY_RE.test(toDay)) return { blocked: true };
  try {
    const { data, error } = await db
      .from("maintenance_blocks")
      .select("id, vehicle_id, start_date, end_date")
      .eq("vehicle_id", vehicleId)
      .eq("business_id", businessId)
      .lte("start_date", toDay)
      .gte("end_date", fromDay);
    if (error || !Array.isArray(data)) return { blocked: true };
    // Re-checked here (inclusive days) so the rule is the one in availability.ts.
    return { blocked: blocksOverlapDays(data, fromDay, toDay) };
  } catch {
    return { blocked: true };
  }
}

// ---- BKG-03a: open-ended rentals block their car (ADR-0005) -----------------

/** True when the read failed because `rentals.expected_return_at` does not exist yet (migration not applied). */
function missingExpectedReturn(error: any): boolean {
  if (!error) return false;
  return error.code === "42703" || error.code === "PGRST204" || /expected_return_at/i.test(String(error.message ?? ""));
}

/**
 * Runs a rentals select with `expected_return_at` added to `baseCols`; if the
 * column does not exist yet (the app is deployed before migration
 * 202612101400 is applied) it runs again without it. `hasColumn` says which
 * happened, so writers never send a column that is not there.
 */
export async function selectWithExpectedReturn(
  run: (cols: string) => PromiseLike<{ data: any; error: any }>,
  baseCols: string,
): Promise<{ data: any; error: any; hasColumn: boolean }> {
  const first = await run(`${baseCols}, expected_return_at`);
  if (!first.error) return { ...first, hasColumn: true };
  if (!missingExpectedReturn(first.error)) return { ...first, hasColumn: true };
  const second = await run(baseCols);
  return { ...second, hasColumn: false };
}

export type RentalClash = { id: string; clientName: string | null };

/**
 * Open rentals of this car (this business) that overlap [fromISO, toISO) — the
 * one overlap rule, including open-ended rentals (they block until their expected
 * return, or until returned). `toISO = null` = no end. `excludeId` = the rental
 * being edited/extended. Fails CLOSED: a read error returns `{ ok: false }` (never
 * "no clash"), like the maintenance check.
 */
export async function openRentalClashes(
  db: Db,
  businessId: string,
  vehicleId: string,
  fromISO: string,
  toISO: string | null,
  excludeId?: string | null,
): Promise<{ ok: true; clashes: RentalClash[] } | { ok: false }> {
  try {
    const { data, error } = await selectWithExpectedReturn(
      (cols) =>
        db
          .from("rentals")
          .select(cols)
          .eq("vehicle_id", vehicleId)
          .eq("business_id", businessId)
          .in("status", ["ACTIVE", "RESERVED"]),
      "id, pickup_at, return_at, open_ended, status, client:clients(full_name)",
    );
    if (error || !Array.isArray(data)) return { ok: false };
    const hits = overlappingOpenRentals(data as any[], fromISO, toISO, excludeId);
    return {
      ok: true,
      clashes: hits.map((h: any) => ({ id: String(h.id), clientName: h.client?.full_name ?? null })),
    };
  } catch {
    return { ok: false };
  }
}

export type WindowVerdict =
  | { ok: true }
  | { ok: false; reason: "overlap"; who: string }
  | { ok: false; reason: "maintenance" | "read_failed" };

/**
 * BKG-03a: is this car free for the window? Used by create, edit and extend, so
 * open-ended and fixed rentals get the SAME two checks (overlap with open rentals
 * incl. open-ended ones, then maintenance days).
 *  - `end` / `endDay`: the end instant and its local day (Europe/Tirane or the typed
 *    day); both `null` = an open-ended rental with no expected return: it blocks
 *    other RENTALS until returned (no end), and maintenance is checked on its
 *    pickup day only (as before BKG-03a - a maintenance block planned weeks later
 *    must not stop staff from saving a car that is already out; the maintenance
 *    form in turn refuses to block a car that has an open-ended rental).
 *  - `excludeId`: the rental being edited/extended.
 * Fails closed: a read error is `read_failed`, never "free".
 */
export async function checkCarWindow(
  db: Db,
  businessId: string,
  vehicleId: string,
  w: { pickup: Date; pickupDay: string; end: Date | null; endDay: string | null; excludeId?: string | null },
): Promise<WindowVerdict> {
  const c = await openRentalClashes(db, businessId, vehicleId, w.pickup.toISOString(), w.end ? w.end.toISOString() : null, w.excludeId);
  if (!c.ok) return { ok: false, reason: "read_failed" };
  if (c.clashes.length > 0) {
    const name = c.clashes[0].clientName;
    return { ok: false, reason: "overlap", who: name ? ` (${name})` : "" };
  }
  const m = await maintenanceBlocksFor(db, businessId, vehicleId, w.pickupDay, w.endDay ?? w.pickupDay);
  if (m.blocked) return { ok: false, reason: "maintenance" };
  return { ok: true };
}

/**
 * Optional "expected return" of an open-ended rental, from the form fields.
 * Empty date = none. Must be a real date and after the pickup (same rule as the
 * database CHECK), else `ok: false`. `time` defaults to 18:00 like a return.
 */
export function parseExpectedReturn(
  date: unknown,
  time: unknown,
  pickup: Date,
): { ok: true; value: Date | null } | { ok: false } {
  const d = typeof date === "string" ? date.trim() : "";
  if (!d) return { ok: true, value: null };
  if (!DAY_RE.test(d)) return { ok: false };
  const t = typeof time === "string" && /^\d{2}:\d{2}$/.test(time.trim()) ? time.trim() : "18:00";
  const v = new Date(`${d}T${t}`);
  if (Number.isNaN(v.getTime()) || v <= pickup) return { ok: false };
  return { ok: true, value: v };
}

/**
 * The local day a booking starts/ends on: a typed `YYYY-MM-DD` wins (it is the
 * day the person meant), otherwise the Europe/Tirane day of the stored time.
 */
export function bookingDay(typed: unknown, at: Date | string): string {
  const s = typeof typed === "string" ? typed.trim() : "";
  return DAY_RE.test(s) ? s : localDay(at);
}

/**
 * Activity log for a price that differs from the calculated one:
 * - with `pricing.override` → `price_overridden` (+ the reason; shown to the owner on Activity);
 * - without it → `price_override_blocked` (the typed price was ignored; tamper signal).
 */
export async function logPriceDecision(
  ctx: { userId: string; businessId: string },
  rentalId: string,
  at: "create" | "edit",
  d: Extract<PriceDecision, { ok: true }>,
  calculated: Money,
  submitted: Money,
): Promise<void> {
  if (!d.overridden && !d.ignored) return;
  await logAudit({
    action: d.overridden ? "price_overridden" : "price_override_blocked",
    entity: "rental",
    entityId: rentalId,
    ctx,
    metadata: {
      at,
      calculated_daily_cents: calculated.dailyCents,
      calculated_total_cents: calculated.totalCents,
      typed_daily_cents: submitted.dailyCents,
      typed_total_cents: submitted.totalCents,
      ...(d.overridden ? { reason: d.reason } : {}),
    },
  });
}
