// BKG-01b / BKG-02 (PRs 3.13 + 3.14): small pure helpers for the Requests
// screen, the walk-in warning and the public site's answer screens.
// Pure module: no Next / Supabase / React imports (safe in client components
// and unit tests). Display only — the server decides every action.
import { REQUEST_ACTION_MESSAGES, type HoldState, type PublicRequestCode, type RequestActionCode } from "./booking-requests";
import { localClock, localDay } from "./local-time";

// ---------------------------------------------------------------------------
// Hold countdown badge (mockup D6): amber "Mbahet edhe 3 orë 20 min"; rose
// under 1 hour; neutral "Afati skadoi" / "Pa mbajtje" / "Mbajtja u lirua".

export type HoldTone = "warn" | "urgent" | "neutral";
export type HoldBadge = { key: string; vars?: Record<string, number>; tone: HoldTone; live: boolean };

/** Whole minutes left until `holdUntil` at `nowMs` (never negative). */
export function minutesLeft(holdUntil: string | null, nowMs: number): number {
  if (!holdUntil) return 0;
  const end = Date.parse(holdUntil);
  if (!Number.isFinite(end)) return 0;
  return Math.max(0, Math.floor((end - nowMs) / 60_000));
}

/**
 * The badge for a request. `state` comes from the server (holdState); a live
 * hold whose end has passed meanwhile (the page stayed open) turns into
 * "expired" here without a reload.
 */
export function holdBadge(state: HoldState, holdUntil: string | null, nowMs: number): HoldBadge {
  if (state === "none") return { key: "No hold", tone: "neutral", live: false };
  if (state === "released") return { key: "Hold released", tone: "neutral", live: false };
  const end = holdUntil ? Date.parse(holdUntil) : NaN;
  if (state === "expired" || !Number.isFinite(end) || end <= nowMs) return { key: "Hold expired", tone: "neutral", live: false };
  const mins = minutesLeft(holdUntil, nowMs);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return { key: "Held for {m} min more", vars: { m: Math.max(1, m) }, tone: "urgent", live: true };
  if (m === 0) return { key: "Held for {h} h more", vars: { h }, tone: "warn", live: true };
  return { key: "Held for {h} h {m} min more", vars: { h, m }, tone: "warn", live: true };
}

/** i18n key explaining why a request was stored without a hold. */
export function noHoldReasonKey(reason: "phone_limit" | "business_cap" | null): string | null {
  if (reason === "phone_limit") return "This number already has 2 requests on hold, so this one doesn't hold the car.";
  if (reason === "business_cap") return "Your limit of cars on hold at once was reached, so this one doesn't hold the car.";
  return null;
}

// ---------------------------------------------------------------------------
// Answers of the back-office actions -> toast.

export type ToastKind = "success" | "info" | "error";

/** Which toast to show for an action's answer code (text = REQUEST_ACTION_MESSAGES, an i18n key). */
export function toastForCode(code: RequestActionCode | undefined, ok: boolean): { kind: ToastKind; key: string } {
  const c: RequestActionCode = code && code in REQUEST_ACTION_MESSAGES ? code : ok ? "saved" : "failed";
  if (ok) return { kind: c === "already_blocked" ? "info" : "success", key: REQUEST_ACTION_MESSAGES[c] };
  // A colleague was faster: not an error, the list just refreshes.
  if (c === "already_handled") return { kind: "info", key: REQUEST_ACTION_MESSAGES[c] };
  return { kind: "error", key: REQUEST_ACTION_MESSAGES[c] };
}

// ---------------------------------------------------------------------------
// Which buttons a person sees on a request card. Display only: every action
// re-checks the permission on the server (authorize + has_perm).

export type RequestCaps = { decide: boolean; manager: boolean; priceOverride: boolean };
export type RequestButtons = {
  approve: boolean;
  decline: boolean;
  release: boolean;
  block: boolean;
  priceOverride: boolean;
  /** Show the "who decides" line instead of Approve / Decline. */
  lockLine: boolean;
};

export function requestButtons(
  caps: RequestCaps,
  item: { group: "pending" | "expired" | "decided"; holdState: HoldState; liveNow?: boolean },
): RequestButtons {
  const open = item.group === "pending" || item.group === "expired";
  const live = item.liveNow ?? item.holdState === "live";
  return {
    approve: open && caps.decide,
    decline: open && caps.decide,
    release: open && caps.decide && live,
    block: open && caps.manager,
    priceOverride: open && caps.decide && caps.priceOverride,
    lockLine: open && !caps.decide,
  };
}

// ---------------------------------------------------------------------------
// Typed amount -> integer cents for the price override field. Only turns what
// the person typed into a number; the server validates and stores it.

export function parseAmountToCents(input: string): number | null {
  const s = String(input ?? "").trim().replace(/\s/g, "").replace(/€/g, "");
  if (!s) return null;
  // "1.234,50" / "1,234.50" / "1234,5" / "1234.50"
  let norm = s;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) norm = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) norm = s.replace(/,/g, "");
  else norm = s.replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(norm)) return null;
  const [whole, frac = ""] = norm.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isSafeInteger(cents) && cents <= 2_147_483_647 ? cents : null;
}

// ---------------------------------------------------------------------------
// Dates on Europe/Tirane (same zone as the server, so server and browser
// render the same text — no hydration mismatch).

/** "dd/MM/yyyy" of the local day. */
export function dmyLocal(iso: string | Date): string {
  const d = localDay(iso);
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
}

/** "dd/MM/yyyy HH:mm" on the local clock. */
export function dmyHmLocal(iso: string | Date): string {
  return `${dmyLocal(iso)} ${localClock(iso)}`;
}

/** "10:00, 05/12/2026" — the hold end on the public confirmation (shown with "(ora lokale)"). */
export function holdUntilText(iso: string): string {
  return `${localClock(iso)}, ${dmyLocal(iso)}`;
}

/** Whole calendar days between two instants' local days (at least 1). */
export function localDays(fromIso: string, toIso: string): number {
  const a = Date.parse(`${localDay(fromIso)}T00:00:00Z`);
  const b = Date.parse(`${localDay(toIso)}T00:00:00Z`);
  return Math.max(1, Math.round((b - a) / 86_400_000));
}

// ---------------------------------------------------------------------------
// Customer WhatsApp after approval (business -> customer). Always Albanian
// (design system §8), like the decline texts in booking-requests.ts.

export function approvedWaText(carName: string, fromLabel: string, toLabel: string): string {
  return `Përshëndetje, kërkesa juaj për ${carName} për datat ${fromLabel} - ${toLabel} u konfirmua. Ju presim!`;
}

/** Customer -> business when they want a car for today (mockup 1b). Always Albanian. */
export function sameDayWaText(carName: string): string {
  return carName ? `Përshëndetje, a keni ${carName} të lirë për sot?` : "Përshëndetje, a keni një veturë të lirë për sot?";
}

/** Customer -> business for dates the website can't take (more than 30 days, too far ahead, …). Always Albanian. */
export function contactWaText(carName: string, fromLabel: string, toLabel: string): string {
  return fromLabel && toLabel
    ? `Përshëndetje, jam i interesuar për ${carName} për datat ${fromLabel} - ${toLabel}. A mund të më ndihmoni?`
    : `Përshëndetje, jam i interesuar për ${carName}. A mund të më ndihmoni?`;
}

// ---------------------------------------------------------------------------
// Walk-in warning (rental form): the warning belongs to the car + dates that
// were checked. If the person changes them, the warning (and its "continue"
// button) must disappear — the server checks again on the next save.

export function walkInKey(f: { carId: string; pickupDate: string; returnDate: string; openEnded: boolean }): string {
  return [f.carId, f.pickupDate, f.openEnded ? "open" : f.returnDate].join("|");
}

// ---------------------------------------------------------------------------
// Public site: which screen to show for an answer.

export type PublicView = "sent_held" | "sent" | "contact" | "info" | "error";

export function publicView(st: { ok?: boolean; code?: PublicRequestCode; contact?: boolean }): PublicView {
  if (st.ok) return st.code === "held" ? "sent_held" : "sent";
  if (st.code === "already_requested") return "info";
  // "failed" offers contact links too, but the visitor must be able to try again.
  if (st.contact && st.code !== "failed") return "contact";
  return "error";
}
