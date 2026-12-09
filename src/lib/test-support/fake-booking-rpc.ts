// TEST SUPPORT ONLY (imported by *.test.ts; never by app code).
// In-memory stand-in for the BKG-01a booking-request functions
// (supabase/migrations/202612091300_bkg01a_booking_requests.sql + the BKG-02
// normalize_phone), for the Supabase stubs of the Server Action tests. Same
// answers ({ok, code, ...}) and the same main rules; the real functions (locks,
// has_perm, tenant guard, night rule, 23P01) are covered by pgTAP 060/061/062.
//   create_online_request  date limits (Europe/Tirane days), phone rule, quote shape,
//                          blocked phone, car checks, conflicts (open rentals incl.
//                          open-ended, maintenance local days, live holds),
//                          2 live holds per phone, business cap -> held / stored_without_hold
//                          (hold = now + hours, capped at pickup; no night rule here)
//   approve_online_request / decline_online_request / release_hold /
//   block_phone / unblock_phone — simplified; `answers` can script any of them.
import { checkOnlineDates } from "../booking-requests";
import { localDay } from "../local-time";
import { normalizePhone } from "../phone";

type Row = Record<string, any>;
export type RpcResult = { data: unknown; error: { code: string; message: string } | null };

export type FakeBookingOptions = {
  calls?: { fn: string; args: Record<string, unknown> }[];
  /** Force a transport/SQL error for a function (e.g. "PGRST202" = function missing). */
  failWith?: Partial<Record<string, string>>;
  /** Scripted answer for a function (data returned as-is). */
  answers?: Partial<Record<string, (args: Record<string, any>) => unknown>>;
  /** The signed-in user for decision functions (null = service role). */
  uid?: string | null;
  /** The caller's business for decision functions. */
  businessId?: string;
};

const BOOKING_FNS = new Set([
  "create_online_request", "approve_online_request", "decline_online_request", "release_hold", "block_phone", "unblock_phone",
]);

export function isBookingFn(fn: string): boolean {
  return BOOKING_FNS.has(fn);
}

const overlaps = (a1: number, a2: number, b1: number, b2: number) => a1 < b2 && b1 < a2;

function openRentalBlocks(tables: Record<string, Row[]>, biz: string, car: string, p: number, r: number): boolean {
  return (tables.rentals ?? []).some((x) => {
    if (x.business_id !== biz || x.vehicle_id !== car || !(x.status === "ACTIVE" || x.status === "RESERVED")) return false;
    const s = Date.parse(x.pickup_at);
    const e = x.open_ended ? Infinity : Math.max(Date.parse(x.return_at), s);
    return overlaps(s, e, p, r);
  });
}

function liveHolds(tables: Record<string, Row[]>, biz: string, now: number): Row[] {
  return (tables.booking_requests ?? []).filter(
    (q) => q.business_id === biz && q.status === "pending" && q.hold_until && Date.parse(q.hold_until) > now,
  );
}

function conflict(tables: Record<string, Row[]>, biz: string, car: string, pIso: string, rIso: string, exclude: string | null, now: number): string | null {
  const p = Date.parse(pIso);
  const r = Date.parse(rIso);
  if (openRentalBlocks(tables, biz, car, p, r)) return "car_booked";
  const from = localDay(pIso);
  const to = localDay(rIso);
  if ((tables.maintenance_blocks ?? []).some((m) => m.business_id === biz && m.vehicle_id === car && m.start_date <= to && m.end_date >= from)) {
    return "car_maintenance";
  }
  if (liveHolds(tables, biz, now).some((q) => q.vehicle_id === car && q.id !== exclude && overlaps(Date.parse(q.pickup_at), Date.parse(q.return_at), p, r))) {
    return "car_held";
  }
  return null;
}

let seq = 0;
const newId = () => `bbbbbbbb-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

export function fakeBookingRpc(getTables: () => Record<string, Row[]>, opts: FakeBookingOptions = {}) {
  return async (fn: string, args: Record<string, any> = {}): Promise<RpcResult> => {
    opts.calls?.push({ fn, args: JSON.parse(JSON.stringify(args)) });
    const forced = opts.failWith?.[fn];
    if (forced) return { data: null, error: { code: forced, message: `forced ${forced}` } };
    const scripted = opts.answers?.[fn];
    if (scripted) return { data: scripted(args), error: null };
    const t = getTables();
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const ok = (o: Row) => ({ data: { ok: true, ...o }, error: null });
    const no = (code: string, o: Row = {}) => ({ data: { ok: false, code, ...o }, error: null });

    if (fn === "create_online_request") {
      const biz = args.p_business_id;
      const car = args.p_vehicle_id;
      const name = String(args.p_customer_name ?? "").trim();
      const phoneRaw = String(args.p_phone ?? "").trim();
      if (!biz || !car || !args.p_pickup_at || !args.p_return_at) return no("invalid_input");
      if (name.length < 1 || name.length > 200) return no("invalid_name");
      const phone = normalizePhone(phoneRaw);
      if (!phone || phoneRaw.length > 40) return no("invalid_phone");
      if (Date.parse(args.p_return_at) <= Date.parse(args.p_pickup_at)) return no("invalid_dates");
      const dc = checkOnlineDates(localDay(args.p_pickup_at), localDay(args.p_return_at), localDay(new Date(now)));
      if (dc) return no(dc);
      const q = args.p_quote;
      if (!q || typeof q !== "object" || typeof q.total_cents !== "number" || q.vehicle_id !== car) return no("invalid_quote");
      const b = (t.businesses ?? []).find((x) => x.id === biz);
      if (!b) return no("business_not_found");
      if ((t.blocked_phones ?? []).some((x) => x.business_id === biz && x.phone_normalized === phone && !x.unblocked_at)) return no("phone_blocked");
      const v = (t.vehicles ?? []).find((x) => x.id === car);
      if (!v || v.business_id !== biz || v.archived || v.status === "MAINTENANCE" || v.status === "UNAVAILABLE") return no("car_unavailable");
      const c = conflict(t, biz, car, args.p_pickup_at, args.p_return_at, null, now);
      if (c) {
        const same =
          c === "car_held" &&
          liveHolds(t, biz, now).some(
            (x) => x.vehicle_id === car && x.phone_normalized === phone &&
              overlaps(Date.parse(x.pickup_at), Date.parse(x.return_at), Date.parse(args.p_pickup_at), Date.parse(args.p_return_at)),
          );
        return no(c, { same_phone: same });
      }
      const live = liveHolds(t, biz, now);
      let hold: string | null = null;
      let noHold: string | null = null;
      if (live.filter((x) => x.phone_normalized === phone).length >= 2) noHold = "phone_limit";
      else if (live.length >= (b.request_hold_cap ?? 3)) noHold = "business_cap";
      else hold = new Date(Math.min(now + (b.request_hold_hours ?? 6) * 3_600_000, Date.parse(args.p_pickup_at))).toISOString();
      const client = (t.clients ?? []).find((x) => x.business_id === biz && !x.deleted && normalizePhone(x.phone) === phone);
      const row: Row = {
        id: newId(),
        business_id: biz,
        vehicle_id: car,
        status: "pending",
        source: "public_site",
        customer_name: name,
        phone: phoneRaw,
        phone_normalized: phone,
        email: args.p_email ?? null,
        customer_note: args.p_customer_note ?? null,
        client_id: client?.id ?? null,
        pickup_at: args.p_pickup_at,
        return_at: args.p_return_at,
        quoted_total_cents: q.total_cents,
        quote: q,
        hold_until: hold,
        no_hold_reason: noHold,
        client_ip_hash: args.p_client_ip_hash ?? null,
        created_at: nowIso,
      };
      (t.booking_requests ??= []).push(row);
      return ok({ code: hold ? "held" : "stored_without_hold", request_id: row.id, hold_until: hold, no_hold_reason: noHold, existing_client: !!client });
    }

    // Decision functions: the caller's tenant (the real ones use my_tenant_id + has_perm).
    if (opts.uid === null) return no("forbidden");
    const biz = opts.businessId;
    const req = (t.booking_requests ?? []).find((x) => x.id === args.p_request_id && x.business_id === biz);

    if (fn === "approve_online_request") {
      if (!req) return no("not_found");
      if (!(req.status === "pending" || req.status === "expired")) return no("already_handled", { status: req.status });
      const c = conflict(t, biz!, req.vehicle_id, req.pickup_at, req.return_at, req.id, now);
      if (c) return no(c);
      const total = args.p_total_cents ?? req.quoted_total_cents;
      const rental = { id: newId(), business_id: biz, vehicle_id: req.vehicle_id, status: "RESERVED", source: "online", approved: true, pickup_at: req.pickup_at, return_at: req.return_at, total_cents: total };
      (t.rentals ??= []).push(rental);
      Object.assign(req, { status: "approved", rental_id: rental.id, approved_total_cents: total, decided_at: nowIso });
      return ok({ code: "approved", rental_id: rental.id, client_id: null, client_created: true, total_cents: total, price_overridden: total !== req.quoted_total_cents, promo_over_limit: false });
    }
    if (fn === "decline_online_request") {
      if (!req) return no("not_found");
      if (!(req.status === "pending" || req.status === "expired")) return no("already_handled", { status: req.status });
      if (args.p_walk_in && !openRentalBlocks(t, biz!, req.vehicle_id, Date.parse(req.pickup_at), Date.parse(req.return_at))) return no("no_walk_in_rental");
      Object.assign(req, { status: "declined", decline_kind: args.p_walk_in ? "walk_in" : "owner", decline_reason: args.p_reason ?? null, decided_at: nowIso });
      return ok({ code: "declined", kind: req.decline_kind });
    }
    if (fn === "release_hold") {
      if (!req) return no("not_found");
      if (!(req.status === "pending" && req.hold_until && Date.parse(req.hold_until) > now)) return no("no_live_hold");
      Object.assign(req, { hold_until: nowIso, hold_released_at: nowIso });
      return ok({ code: "released" });
    }
    if (fn === "block_phone") {
      const phone = normalizePhone(args.p_phone);
      if (!phone) return no("invalid_phone");
      const bp = (t.blocked_phones ??= []);
      const ex = bp.find((x) => x.business_id === biz && x.phone_normalized === phone && !x.unblocked_at);
      if (ex) return ok({ code: "already_blocked", blocked_phone_id: ex.id, holds_released: 0 });
      const row = { id: newId(), business_id: biz, phone_normalized: phone, reason: args.p_reason ?? null, blocked_at: nowIso, unblocked_at: null };
      bp.push(row);
      let n = 0;
      for (const q of liveHolds(t, biz!, now)) if (q.phone_normalized === phone) (Object.assign(q, { hold_until: nowIso, hold_released_at: nowIso }), n++);
      return ok({ code: "blocked", blocked_phone_id: row.id, holds_released: n });
    }
    if (fn === "unblock_phone") {
      const row = (t.blocked_phones ?? []).find((x) => x.id === args.p_blocked_phone_id && x.business_id === biz && !x.unblocked_at);
      if (!row) return no("not_found");
      row.unblocked_at = nowIso;
      return ok({ code: "unblocked" });
    }
    return { data: null, error: { code: "PGRST202", message: `unknown function ${fn}` } };
  };
}
