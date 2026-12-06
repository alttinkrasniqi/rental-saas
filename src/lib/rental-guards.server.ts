// SEC-02 phase E2: server helpers shared by the rental create / edit / extend
// actions. Server only; NOT a "use server" file (no browser entry point).
import { logAudit } from "./audit";
import type { PriceDecision, Money } from "./rental-price";

type Db = { from(table: string): any };

/**
 * Maintenance blocks of `vehicleId` (this business) overlapping the booking
 * window, inclusive dates. Used by create, extend and — since E2 — edit (QA-E-3).
 * A read error counts as "blocked" (fail closed: never book onto an unknown block).
 */
export async function maintenanceBlocksFor(
  db: Db,
  businessId: string,
  vehicleId: string,
  pickupISO: string,
  returnISO: string,
): Promise<{ blocked: boolean }> {
  try {
    const { data, error } = await db
      .from("maintenance_blocks")
      .select("id")
      .eq("vehicle_id", vehicleId)
      .eq("business_id", businessId)
      .lte("start_date", returnISO.slice(0, 10))
      .gte("end_date", pickupISO.slice(0, 10));
    if (error) return { blocked: true };
    return { blocked: Array.isArray(data) && data.length > 0 };
  } catch {
    return { blocked: true };
  }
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
