// BKG-01b (PR 3.13): data for the Requests screen. Server only (Server
// Components); NOT a "use server" file — no browser entry point. Reads with the
// caller's RLS client: booking_requests is visible to members whose Rentals
// section is on, blocked_phones to owner/manager only (policies from migration
// 202612091300). Every query is also scoped by business_id. Fails soft: a read
// error gives an empty list plus `error: true` (the page shows "try again"),
// never another business's rows.
import { holdMinutesLeft, holdState, holdWhen, declineWaText, walkInDeclineWaText, type HoldState } from "./booking-requests";
import { localDay } from "./local-time";
import { telHref, waLink } from "./phone";
import { loadRentalPricing } from "./rental-price.server";
import { standardRentalPrice } from "./rental-price";

type Q = any;
export type RequestsDb = { from(table: string): Q };

export type RequestGroup = "pending" | "expired" | "decided";

export type RequestItem = {
  id: string;
  group: RequestGroup;
  status: "pending" | "approved" | "declined" | "expired" | "cancelled";
  /** live = car held now; expired = hold ended ("Afati skadoi"); released = ended by the owner; none = stored without a hold. */
  holdState: HoldState;
  holdUntil: string | null;
  /** Whole minutes left on a live hold (for "Mbahet edhe 3 orë"); 0 otherwise. */
  holdMinutesLeft: number;
  /** "sot në 18:30" / "nesër në 10:00" (Albanian, Europe/Tirane) or null. */
  holdEndsLabel: string | null;
  /** Why the request got no hold: phone_limit (3rd for that phone) / business_cap. */
  noHoldReason: "phone_limit" | "business_cap" | null;
  vehicleId: string;
  carName: string;
  plate: string;
  customerName: string;
  phone: string;
  email: string | null;
  note: string | null;
  /** A client with this phone already exists (new vs existing client). */
  existingClient: boolean;
  pickupAt: string;
  returnAt: string;
  /** dd/MM/yyyy on Europe/Tirane days. */
  fromLabel: string;
  toLabel: string;
  /** The price the customer was shown (approval honours it). */
  quotedTotalCents: number;
  /** Car price part of the quote, and today's car price for the same dates (null if it can't be worked out). */
  quotedCarCents: number | null;
  todayCarCents: number | null;
  /** True when today's car price differs from the quoted one (approver sees both, PDR-0007 rule 5). */
  priceChanged: boolean;
  createdAt: string;
  decidedAt: string | null;
  declineKind: "owner" | "walk_in" | null;
  declineReason: string | null;
  rentalId: string | null;
  approvedTotalCents: number | null;
  callHref: string | null;
  /** WhatsApp to the customer; after a decline it carries the polite Albanian prefill. */
  waHref: string | null;
};

export type LegacyRequestItem = {
  id: string;
  carName: string;
  plate: string;
  customer: string;
  phone: string;
  email: string;
  from: string;
  to: string;
  createdAt: string;
};

export type RequestsBoard = {
  pending: RequestItem[];
  expired: RequestItem[];
  decided: RequestItem[];
  /** Old unapproved online RENTALS (before 3.13); handled by approveRequest/declineRequest until F4 = 0 (3.15). */
  legacy: LegacyRequestItem[];
  error: boolean;
};

const COLS =
  "id, status, vehicle_id, customer_name, phone, email, customer_note, client_id, pickup_at, return_at, quoted_total_cents, quote, " +
  "hold_until, no_hold_reason, hold_released_at, decided_at, decline_kind, decline_reason, rental_id, approved_total_cents, created_at, " +
  "vehicle:vehicles(make, model, plate)";

export const DECIDED_LIMIT = 50;

function dmyLocal(iso: string): string {
  const d = localDay(iso);
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
}

function toItem(r: any, now: Date, todayCar: Map<string, number | null>): RequestItem {
  const hs = holdState(r, now);
  const decided = r.status === "approved" || r.status === "declined" || r.status === "cancelled";
  const group: RequestGroup = decided ? "decided" : hs === "live" || hs === "none" ? "pending" : "expired";
  const carName = [r.vehicle?.make, r.vehicle?.model].filter(Boolean).join(" ") || "—";
  const fromLabel = dmyLocal(r.pickup_at);
  const toLabel = dmyLocal(r.return_at);
  const q = r.quote && typeof r.quote === "object" ? r.quote : {};
  const quotedCar = Number.isSafeInteger(q.base_cents) ? (q.base_cents as number) : null;
  const today = todayCar.has(r.id) ? todayCar.get(r.id)! : null;
  const waText =
    r.status === "declined" ? (r.decline_kind === "walk_in" ? walkInDeclineWaText : declineWaText)(carName, fromLabel, toLabel) : null;
  return {
    id: r.id,
    group,
    status: r.status,
    holdState: hs,
    holdUntil: r.hold_until ?? null,
    holdMinutesLeft: hs === "live" ? holdMinutesLeft(r.hold_until, now) : 0,
    holdEndsLabel: r.hold_until ? holdWhen(r.hold_until, now, "sq") : null,
    noHoldReason: r.no_hold_reason ?? null,
    vehicleId: r.vehicle_id,
    carName,
    plate: r.vehicle?.plate ?? "",
    customerName: r.customer_name ?? "—",
    phone: r.phone ?? "",
    email: r.email ?? null,
    note: r.customer_note ?? null,
    existingClient: !!r.client_id,
    pickupAt: r.pickup_at,
    returnAt: r.return_at,
    fromLabel,
    toLabel,
    quotedTotalCents: r.quoted_total_cents ?? 0,
    quotedCarCents: quotedCar,
    todayCarCents: today,
    priceChanged: quotedCar !== null && today !== null && today !== quotedCar,
    createdAt: r.created_at,
    decidedAt: r.decided_at ?? null,
    declineKind: r.decline_kind ?? null,
    declineReason: r.decline_reason ?? null,
    rentalId: r.rental_id ?? null,
    approvedTotalCents: r.approved_total_cents ?? null,
    callHref: telHref(r.phone),
    waHref: waLink(r.phone, waText),
  };
}

/** Today's car price for each undecided request (same calculation as the quote, ADR-0004). */
async function todayCarPrices(db: RequestsDb, businessId: string, rows: any[]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  const pricing = new Map<string, Awaited<ReturnType<typeof loadRentalPricing>>>();
  for (const r of rows) {
    const q = r.quote && typeof r.quote === "object" ? r.quote : null;
    if (!q || typeof q.pickup_date !== "string" || !(q.days > 0)) {
      out.set(r.id, null);
      continue;
    }
    if (!pricing.has(r.vehicle_id)) pricing.set(r.vehicle_id, await loadRentalPricing(db, businessId, r.vehicle_id));
    const p = pricing.get(r.vehicle_id)!;
    out.set(
      r.id,
      p.ok ? standardRentalPrice({ rates: p.rates, rules: p.rules, vehicleId: r.vehicle_id, pickupDate: q.pickup_date, days: q.days }).totalCents : null,
    );
  }
  return out;
}

export async function loadRequestsBoard(db: RequestsDb, businessId: string, now: Date = new Date()): Promise<RequestsBoard> {
  const board: RequestsBoard = { pending: [], expired: [], decided: [], legacy: [], error: false };
  try {
    const [open, done, legacy] = await Promise.all([
      db
        .from("booking_requests")
        .select(COLS)
        .eq("business_id", businessId)
        .in("status", ["pending", "expired"])
        .order("created_at", { ascending: false }),
      db
        .from("booking_requests")
        .select(COLS)
        .eq("business_id", businessId)
        .in("status", ["approved", "declined", "cancelled"])
        .order("decided_at", { ascending: false })
        .limit(DECIDED_LIMIT),
      db
        .from("rentals")
        .select("id, pickup_at, return_at, created_at, vehicle:vehicles(make, model, plate), client:clients(full_name, phone, email)")
        .eq("business_id", businessId)
        .eq("source", "online")
        .eq("approved", false)
        .neq("status", "CANCELLED")
        .order("created_at", { ascending: false }),
    ]);
    if (open?.error || done?.error || legacy?.error) board.error = true;
    const openRows: any[] = Array.isArray(open?.data) ? open.data : [];
    const doneRows: any[] = Array.isArray(done?.data) ? done.data : [];
    const prices = await todayCarPrices(db, businessId, openRows);
    for (const r of openRows) {
      const it = toItem(r, now, prices);
      (it.group === "pending" ? board.pending : board.expired).push(it);
    }
    // Live holds first, soonest-ending first; then requests without a hold.
    board.pending.sort((a, b) =>
      a.holdState === b.holdState ? (a.holdUntil ?? "").localeCompare(b.holdUntil ?? "") : a.holdState === "live" ? -1 : 1,
    );
    board.decided = doneRows.map((r) => toItem(r, now, new Map()));
    board.legacy = (Array.isArray(legacy?.data) ? legacy.data : []).map((r: any) => ({
      id: r.id,
      carName: [r.vehicle?.make, r.vehicle?.model].filter(Boolean).join(" ") || "Car",
      plate: r.vehicle?.plate || "",
      customer: r.client?.full_name || "—",
      phone: r.client?.phone || "",
      email: r.client?.email || "",
      from: r.pickup_at,
      to: r.return_at,
      createdAt: r.created_at,
    }));
  } catch {
    board.error = true;
  }
  return board;
}

export type BlockedPhoneItem = { id: string; phone: string; reason: string | null; blockedAt: string };

/** Active blocked numbers (owner/manager; others get [] through RLS). */
export async function loadBlockedPhones(db: RequestsDb, businessId: string): Promise<{ items: BlockedPhoneItem[]; error: boolean }> {
  try {
    const r = await db
      .from("blocked_phones")
      .select("id, phone_normalized, reason, blocked_at")
      .eq("business_id", businessId)
      .is("unblocked_at", null)
      .order("blocked_at", { ascending: false });
    if (r?.error) return { items: [], error: true };
    return {
      items: (Array.isArray(r?.data) ? r.data : []).map((x: any) => ({
        id: x.id,
        phone: x.phone_normalized,
        reason: x.reason ?? null,
        blockedAt: x.blocked_at,
      })),
      error: false,
    };
  } catch {
    return { items: [], error: true };
  }
}

export type LiveHold = { id: string; holdUntil: string; pickupAt: string; returnAt: string };

/**
 * Live holds of online requests on a car that overlap [pickup, return) — the
 * office's walk-in warning (PDR-0007 §2). `returnAt` null = open-ended (to
 * infinity). Back-to-back allowed. Throws on a read error (callers fail closed).
 */
export async function liveHoldsOverlapping(
  db: RequestsDb,
  businessId: string,
  vehicleId: string,
  pickupAt: string,
  returnAt: string | null,
  now: Date = new Date(),
): Promise<LiveHold[]> {
  let q = db
    .from("booking_requests")
    .select("id, hold_until, pickup_at, return_at")
    .eq("business_id", businessId)
    .eq("vehicle_id", vehicleId)
    .eq("status", "pending")
    .gt("hold_until", now.toISOString())
    .gt("return_at", pickupAt);
  if (returnAt) q = q.lt("pickup_at", returnAt);
  const r = await q;
  if (r?.error || !Array.isArray(r?.data)) throw new Error("booking_requests read failed");
  return r.data.map((x: any) => ({ id: x.id, holdUntil: x.hold_until, pickupAt: x.pickup_at, returnAt: x.return_at }));
}
