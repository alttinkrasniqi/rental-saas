// SEC-02 phase E2: server helpers shared by the rental create / edit / extend
// actions. Server only; NOT a "use server" file (no browser entry point).
import { logAudit } from "./audit";
import type { PriceDecision, Money } from "./rental-price";
import { blocksOverlapDays, localDay } from "./availability";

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
