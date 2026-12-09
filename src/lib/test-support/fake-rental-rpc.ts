// TEST SUPPORT ONLY (imported by *.test.ts; never by app code).
// In-memory stand-in for the three VEH-00b database functions
// (supabase/migrations/202612091200_veh00b_rental_functions.sql), for the
// Supabase stubs used by the Server Action tests. Same rules as the SQL, except
// the permission check (has_perm), which the action tests cover through their
// authorize() mock and pgTAP covers in supabase/tests/database/050_rental_functions.test.sql:
//   record_handover  rental of p_business, status RESERVED/ACTIVE -> ACTIVE + handed_over_at
//   record_return    mileage 0..10,000,000; rental of p_business, open; COMPLETED ...;
//                    open-ended: return_at = now, total = rentalDays x rate + extrasSum;
//                    the rental's own car (same business) km only ever goes up
//   use_promo_code   code of p_business; true while used_count < max_uses (or no limit)
import { extrasSum } from "../extras";
import { fakeBookingRpc, isBookingFn, type FakeBookingOptions } from "./fake-booking-rpc";
import { rentalDays } from "../format";

type Row = Record<string, any>;
type RpcResult = { data: unknown; error: { code: string; message: string } | null };

export type FakeRpcOptions = {
  /** Called for every row write the fake makes (table, patch). */
  onWrite?: (table: string, patch: Row) => void;
  /** Force an error code for a function (e.g. "42501", "PGRST202"). */
  failWith?: Partial<Record<string, string>>;
  /** Every call, in order. */
  calls?: { fn: string; args: Record<string, unknown> }[];
  /** Runs just before the function's own logic (e.g. a concurrent booking taking the last use). */
  beforeCall?: (fn: string, tables: Record<string, Row[]>) => void;
  /** BKG-01b: options for the booking-request functions (test-support/fake-booking-rpc.ts). */
  booking?: FakeBookingOptions;
};

const err = (code: string, message: string): RpcResult => ({ data: null, error: { code, message } });

export function fakeRentalRpc(getTables: () => Record<string, Row[]>, opts: FakeRpcOptions = {}) {
  return async (fn: string, args: Record<string, any> = {}): Promise<RpcResult> => {
    opts.calls?.push({ fn, args: { ...args } });
    const forced = opts.failWith?.[fn];
    if (forced) return err(forced, `forced ${forced}`);
    const tables = getTables();
    opts.beforeCall?.(fn, tables);
    // BKG-01b: booking-request functions go to their own fake (same tables).
    if (isBookingFn(fn)) return fakeBookingRpc(getTables, { ...(opts.booking ?? {}), calls: undefined, failWith: undefined })(fn, args);
    const rentals = (tables.rentals ??= []);
    const nowIso = new Date().toISOString();
    const write = (table: string, row: Row, patch: Row) => {
      Object.assign(row, patch);
      opts.onWrite?.(table, patch);
    };

    if (fn === "record_handover") {
      const r = rentals.find((x) => x.id === args.p_rental && x.business_id === args.p_business);
      if (!r) return err("P0002", "record_handover: rental not found in this business");
      if (r.status !== "RESERVED" && r.status !== "ACTIVE") return err("55000", "record_handover: rental is not open");
      write("rentals", r, { handed_over_at: nowIso, updated_at: nowIso, status: "ACTIVE" });
      return { data: r.id, error: null };
    }

    if (fn === "record_return") {
      const km = args.p_return_mileage ?? null;
      if (km !== null && (!Number.isInteger(km) || km < 0 || km > 10_000_000)) return err("22023", "record_return: mileage out of range");
      const r = rentals.find((x) => x.id === args.p_rental && x.business_id === args.p_business);
      if (!r) return err("P0002", "record_return: rental not found in this business");
      if (r.status !== "RESERVED" && r.status !== "ACTIVE") return err("55000", "record_return: rental is not open");
      const patch: Row = { status: "COMPLETED", returned_at: nowIso, return_mileage: km, updated_at: nowIso };
      if (r.open_ended) {
        patch.return_at = nowIso;
        patch.total_cents = rentalDays(r.pickup_at, nowIso) * (r.daily_rate_cents ?? 0) + extrasSum(r.extras);
      }
      write("rentals", r, patch);
      if (km !== null && r.vehicle_id) {
        const v = (tables.vehicles ?? []).find((x) => x.id === r.vehicle_id && x.business_id === args.p_business);
        if (v && (v.mileage == null || v.mileage < km)) write("vehicles", v, { mileage: km, updated_at: nowIso });
      }
      return { data: r.id, error: null };
    }

    if (fn === "use_promo_code") {
      const p = (tables.promo_codes ?? []).find((x) => x.id === args.p_promo && x.business_id === args.p_business);
      if (!p) return err("P0002", "use_promo_code: code not found in this business");
      if (p.max_uses != null && (p.used_count ?? 0) >= p.max_uses) return { data: false, error: null };
      write("promo_codes", p, { used_count: (p.used_count ?? 0) + 1 });
      return { data: true, error: null };
    }

    return err("PGRST202", `Could not find the function public.${fn}`);
  };
}
