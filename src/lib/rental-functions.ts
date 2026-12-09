// VEH-00b (PR 3.8, ADR-0005 M1 slice 4, known issues #39 #20): the app's only
// way to hand over / return a rental and to count a discount-code use. Each
// call goes to a permission-checked database function
// (supabase/migrations/202612091200_veh00b_rental_functions.sql):
//   record_handover(p_business, p_rental)
//   record_return(p_business, p_rental, p_return_mileage)
//   use_promo_code(p_business, p_promo)
// The database checks has_perm(p_business, 'rentals') AND that the rental / code
// belongs to p_business; the Server Actions still call authorize() first
// (defence in depth). No fallback to direct table writes: the migration must be
// applied before this code ships (runbook 2026-12-09-VEH-00b-migration.md).
// Pure module: no Next imports; the caller passes its Supabase client.

type RpcClient = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
};

/** What the database answered, in the words the actions turn into toasts/messages. */
export type RentalFnOutcome = "ok" | "forbidden" | "not_found" | "not_open" | "overlap" | "failed";

/** SQLSTATE -> outcome. Anything unknown (incl. "function missing", 42883 / PGRST202, or a malformed id, 22P02) is "failed". */
export function outcomeFor(error: { code?: string } | null | undefined): RentalFnOutcome {
  if (!error) return "ok";
  switch (error.code) {
    case "42501":
      return "forbidden"; // has_perm said no (or no EXECUTE)
    case "P0002":
      return "not_found"; // not in this business
    case "55000":
      return "not_open"; // rental is COMPLETED / CANCELLED
    case "23P01":
      return "overlap"; // open-ended return would overlap the next booking
    default:
      return "failed";
  }
}

/** `?toast=` key for a non-ok outcome (existing keys in app-toaster.tsx; same messages as before). */
export function toastFor(outcome: Exclude<RentalFnOutcome, "ok">): "forbidden" | "not_found" | "failed" {
  if (outcome === "forbidden") return "forbidden";
  if (outcome === "not_found") return "not_found";
  return "failed";
}

function logFailure(fn: string, error: { code?: string } | null | undefined) {
  // SQLSTATE only: no ids, no personal data.
  console.error(`[rental-functions] ${fn} failed:`, error?.code ?? "unexpected result");
}

/** Hand the car to the client: handed_over_at = now, RESERVED -> ACTIVE. */
export async function recordHandover(db: RpcClient, businessId: string, rentalId: string): Promise<RentalFnOutcome> {
  const { data, error } = await db.rpc("record_handover", { p_business: businessId, p_rental: rentalId });
  if (error) {
    logFailure("record_handover", error);
    return outcomeFor(error);
  }
  if (data !== rentalId) {
    logFailure("record_handover", null);
    return "failed";
  }
  return "ok";
}

/**
 * Close the rental (open-ended: final date and total worked out in the database)
 * and raise its own car's odometer to `mileage` (never down). `mileage` must
 * already be validated (null or 0..10,000,000); the database re-checks it.
 */
export async function recordReturn(
  db: RpcClient,
  businessId: string,
  rentalId: string,
  mileage: number | null,
): Promise<RentalFnOutcome> {
  if (mileage !== null && (!Number.isInteger(mileage) || mileage < 0 || mileage > 10_000_000)) return "failed";
  const { data, error } = await db.rpc("record_return", {
    p_business: businessId,
    p_rental: rentalId,
    p_return_mileage: mileage,
  });
  if (error) {
    logFailure("record_return", error);
    return outcomeFor(error);
  }
  if (data !== rentalId) {
    logFailure("record_return", null);
    return "failed";
  }
  return "ok";
}

/** "counted" = one use taken; "used_up" = no uses left (nothing changed); "error" = refused or failed. */
export type PromoUse = "counted" | "used_up" | "error";

/**
 * Take one use of a discount code, atomically, never above max_uses (#20).
 * Call it BEFORE saving the booking: on "used_up" the booking goes ahead without
 * the discount (exactly as for a code that was already used up when the form
 * was checked); on "error" the booking is not saved (fail closed).
 */
export async function claimPromoUse(db: RpcClient, businessId: string, promoId: string): Promise<PromoUse> {
  if (!businessId || !promoId) return "error";
  const { data, error } = await db.rpc("use_promo_code", { p_business: businessId, p_promo: promoId });
  if (error) {
    logFailure("use_promo_code", error);
    return "error";
  }
  if (data === true) return "counted";
  if (data === false) return "used_up";
  logFailure("use_promo_code", null);
  return "error";
}
