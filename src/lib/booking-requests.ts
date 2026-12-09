// BKG-01b / BKG-02 (PRs 3.13 + 3.14, PDR-0007 incl. founder addendum F1):
// the pure parts of online booking requests — date limits, the public site's
// answer codes and their texts (Albanian first, English for the site's language
// switch), the hold countdown and the back-office answer codes.
// Pure module: no Next / Supabase imports (safe in client components).
// The database (create_online_request / approve_online_request …, migration
// 202612091300) re-checks everything; this module never decides alone.
import { addDays, addTwelveMonths, daysBetween, localClock, localDay, localDayMonth } from "./local-time";

// ---------------------------------------------------------------------------
// Date limits (PDR-0007 D10): pickup from tomorrow (local day) to 12 months
// ahead, at most 30 days, return day not before pickup day. Same rule as
// create_online_request; checked here first so a typo does not use up one of
// the visitor's 3 requests per hour.

export const ONLINE_PICKUP_TIME = "09:00";
export const ONLINE_RETURN_TIME = "18:00";
export const ONLINE_MAX_DAYS = 30;

export type DateLimitCode = "invalid_dates" | "too_soon" | "too_far" | "too_long";

export function checkOnlineDates(fromDay: string, toDay: string, todayLocal: string): DateLimitCode | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDay) || !/^\d{4}-\d{2}-\d{2}$/.test(toDay)) return "invalid_dates";
  if (toDay < fromDay) return "invalid_dates";
  if (fromDay < addDays(todayLocal, 1)) return "too_soon";
  if (fromDay > addTwelveMonths(todayLocal)) return "too_far";
  if (daysBetween(fromDay, toDay) > ONLINE_MAX_DAYS) return "too_long";
  return null;
}

// ---------------------------------------------------------------------------
// Public site answers. `code` is stable (the UI may branch on it); `sq`/`en`
// are the texts. {when} = hold end ("sot në 18:30"), {phone} = business phone.

export type PublicRequestCode =
  | "held"
  | "stored_without_hold"
  | "missing_fields"
  | "invalid_name"
  | "invalid_phone"
  | "invalid_email"
  | "invalid_dates"
  | "too_soon"
  | "too_far"
  | "too_long"
  | "rate_limited"
  | "not_available"
  | "car_unavailable"
  | "car_booked"
  | "car_maintenance"
  | "car_held"
  | "already_requested"
  | "phone_blocked"
  | "price_unavailable"
  | "extras_changed"
  | "failed";

export type Lang = "sq" | "en";

export const PUBLIC_REQUEST_MESSAGES: Record<PublicRequestCode, Record<Lang, string>> = {
  held: {
    sq: "Kërkesa juaj u dërgua. Vetura mbahet për ju deri {when}. Biznesi do t'ju konfirmojë me telefon ose WhatsApp.",
    en: "Your request was sent. The car is held for you until {when}. The business will confirm by phone or WhatsApp.",
  },
  stored_without_hold: {
    sq: "Kërkesa juaj u dërgua. Biznesi do t'ju konfirmojë me telefon ose WhatsApp sa më shpejt. Vetura është e juaja vetëm pasi ta konfirmojnë.",
    en: "Your request was sent. The business will confirm by phone or WhatsApp as soon as possible. The car is yours only once they confirm.",
  },
  missing_fields: {
    sq: "Ju lutemi plotësoni emrin, numrin e telefonit dhe datat.",
    en: "Please fill in your name, phone number and dates.",
  },
  invalid_name: { sq: "Ju lutemi shkruani emrin tuaj.", en: "Please enter your name." },
  invalid_phone: {
    sq: "Numri i telefonit nuk duket i saktë. Shkruajeni me prefiks, p.sh. +383 ose +355.",
    en: "That phone number doesn't look right. Please include the country code, e.g. +383 or +355.",
  },
  invalid_email: { sq: "Email-i nuk duket i saktë.", en: "That email doesn't look right." },
  invalid_dates: {
    sq: "Datat nuk duken të sakta. Data e kthimit duhet të jetë pas datës së marrjes.",
    en: "Those dates look invalid. The return date must be after the pickup date.",
  },
  too_soon: {
    sq: "Për sot, na thirrni ose na shkruani në WhatsApp. Kërkesat online pranohen nga nesër.",
    en: "For today, please call us or message us on WhatsApp. Online requests start from tomorrow.",
  },
  too_far: {
    sq: "Kërkesat online pranohen deri në 12 muaj përpara. Për data më të largëta, na kontaktoni.",
    en: "Online requests are accepted up to 12 months ahead. For later dates, please contact us.",
  },
  too_long: {
    sq: "Për më shumë se 30 ditë, na kontaktoni drejtpërdrejt.",
    en: "For more than 30 days, please contact us directly.",
  },
  rate_limited: {
    sq: "Keni dërguar shumë kërkesa. Provoni përsëri më vonë ose na kontaktoni drejtpërdrejt.",
    en: "Too many requests. Please try again later or contact us directly.",
  },
  not_available: {
    sq: "Rezervimi online nuk është i mundur tani. Ju lutemi na kontaktoni drejtpërdrejt.",
    en: "Online booking isn't available right now. Please contact us directly.",
  },
  car_unavailable: {
    sq: "Na vjen keq, kjo veturë nuk është e disponueshme.",
    en: "Sorry, that car isn't available.",
  },
  car_booked: {
    sq: "Na vjen keq, kjo veturë sapo u rezervua për këto data. Zgjidhni data të tjera ose një veturë tjetër.",
    en: "Sorry — that car was just booked for those dates. Please pick other dates or another car.",
  },
  car_maintenance: {
    sq: "Na vjen keq, kjo veturë nuk është e lirë në këto data. Zgjidhni data të tjera ose një veturë tjetër.",
    en: "Sorry — that car isn't available on those dates. Please pick other dates or another car.",
  },
  car_held: {
    sq: "Kjo veturë mbahet për një kërkesë tjetër në këto data. Zgjidhni data të tjera ose një veturë tjetër.",
    en: "This car is held for another request on those dates. Please pick other dates or another car.",
  },
  already_requested: {
    sq: "Kërkesa juaj për këtë veturë në këto data është dërguar tashmë. Biznesi do t'ju kontaktojë së shpejti.",
    en: "Your request for this car on these dates was already sent. The business will contact you soon.",
  },
  phone_blocked: {
    sq: "Na vjen keq, këtë kërkesë nuk mund ta pranojmë online. Ju lutemi na kontaktoni drejtpërdrejt.",
    en: "Sorry, we can't accept this request online. Please contact us directly.",
  },
  price_unavailable: {
    sq: "Nuk arritëm ta llogarisim çmimin. Provoni përsëri ose na kontaktoni.",
    en: "We couldn't work out the price. Please try again or contact us.",
  },
  extras_changed: {
    sq: "Shërbimet shtesë kanë ndryshuar. Ju lutemi rifreskoni faqen.",
    en: "The extras have changed. Please reload the page.",
  },
  failed: {
    sq: "Kërkesa nuk u dërgua. Provoni përsëri ose na kontaktoni.",
    en: "Your request wasn't sent. Please try again or contact us.",
  },
};

/** Codes where the visitor should be offered tap-to-call / WhatsApp to the business. */
export const CONTACT_CODES: ReadonlySet<PublicRequestCode> = new Set<PublicRequestCode>([
  "too_soon", "too_far", "too_long", "phone_blocked", "rate_limited", "not_available", "failed",
]);

/** "sot në 18:30" / "nesër në 10:00" / "më 12/12 në 10:00" (en: "today at …"). Local time, Europe/Tirane. */
export function holdWhen(holdUntil: string | Date, now: Date, lang: Lang = "sq"): string {
  const at = typeof holdUntil === "string" ? new Date(holdUntil) : holdUntil;
  const day = localDay(at);
  const today = localDay(now);
  const time = localClock(at);
  if (day === today) return lang === "sq" ? `sot në ${time}` : `today at ${time}`;
  if (day === addDays(today, 1)) return lang === "sq" ? `nesër në ${time}` : `tomorrow at ${time}`;
  return lang === "sq" ? `më ${localDayMonth(at)} në ${time}` : `${localDayMonth(at)} at ${time}`;
}

export function publicRequestMessage(code: PublicRequestCode, lang: Lang = "sq", vars: { when?: string } = {}): string {
  const text = (PUBLIC_REQUEST_MESSAGES[code] ?? PUBLIC_REQUEST_MESSAGES.failed)[lang];
  return text.replace("{when}", vars.when ?? "");
}

/** What create_online_request answered -> the site's code (unknown -> failed). */
export function publicCodeForDb(code: unknown, samePhone: unknown): PublicRequestCode {
  switch (code) {
    case "held":
    case "stored_without_hold":
    case "invalid_name":
    case "invalid_phone":
    case "invalid_email":
    case "invalid_dates":
    case "too_soon":
    case "too_far":
    case "too_long":
    case "phone_blocked":
    case "car_unavailable":
    case "car_booked":
    case "car_maintenance":
      return code;
    case "car_held":
      return samePhone === true ? "already_requested" : "car_held";
    case "business_not_found":
      return "not_available";
    default:
      return "failed"; // invalid_input, invalid_quote, anything new
  }
}

/** Customer's WhatsApp text to the business — never "e rezervova" (PDR-0007 AC11). */
export function customerWaText(carName: string, fromLabel: string, toLabel: string): string {
  return `Përshëndetje, sapo dërgova një kërkesë për ${carName} për datat ${fromLabel} - ${toLabel}. A mund të ma konfirmoni?`;
}

/** Business -> customer after a walk-in took the car (PDR-0007 §2 team addition). Always Albanian. */
export function walkInDeclineWaText(carName: string, fromLabel: string, toLabel: string): string {
  return `Përshëndetje, na vjen keq, vetura ${carName} u zu ndërkohë për datat ${fromLabel} - ${toLabel}. A mund t'ju ofrojmë një veturë tjetër ose data të tjera?`;
}

/** Business -> customer when a request is declined for another reason. Always Albanian. */
export function declineWaText(carName: string, fromLabel: string, toLabel: string): string {
  return `Përshëndetje, na vjen keq, nuk mund ta konfirmojmë kërkesën tuaj për ${carName} për datat ${fromLabel} - ${toLabel}. A mund t'ju ndihmojmë me data ose veturë tjetër?`;
}

// ---------------------------------------------------------------------------
// Hold countdown (back office). "Expired" is calculated, never stored (AC3).

export type HoldState = "live" | "expired" | "released" | "none";

export function holdState(
  r: { status: string; hold_until: string | null; hold_released_at?: string | null },
  now: Date,
): HoldState {
  if (!r.hold_until) return "none";
  if (r.hold_released_at) return "released";
  return r.status === "pending" && new Date(r.hold_until).getTime() > now.getTime() ? "live" : "expired";
}

/** Whole minutes left on a live hold (0 when not live). */
export function holdMinutesLeft(holdUntil: string | null, now: Date): number {
  if (!holdUntil) return 0;
  return Math.max(0, Math.floor((new Date(holdUntil).getTime() - now.getTime()) / 60_000));
}

// ---------------------------------------------------------------------------
// Back-office answers (approve / decline / release / block / unblock / settings).

export type RequestActionCode =
  | "approved"
  | "declined"
  | "released"
  | "blocked"
  | "already_blocked"
  | "unblocked"
  | "saved"
  | "forbidden"
  | "not_found"
  | "already_handled"
  | "changed_retry"
  | "invalid_price"
  | "override_forbidden"
  | "override_reason_required"
  | "car_unavailable"
  | "car_on_hold"
  | "dates_past"
  | "car_booked"
  | "car_maintenance"
  | "car_held"
  | "no_live_hold"
  | "invalid_phone"
  | "invalid_input"
  | "no_walk_in_rental"
  | "failed";

/** English i18n keys (Albanian in src/lib/i18n/dict.ts). */
export const REQUEST_ACTION_MESSAGES: Record<RequestActionCode, string> = {
  approved: "Request approved. The booking is confirmed.",
  declined: "Request declined. Nothing was deleted.",
  released: "Hold released. The car is free on the website again; the request stays in the list.",
  blocked: "Number blocked. Its requests are refused and its holds have ended.",
  already_blocked: "This number is already blocked.",
  unblocked: "Number unblocked.",
  saved: "Saved.",
  forbidden: "You're not allowed to do this. If you need it, ask the owner.",
  not_found: "This record was not found.",
  already_handled: "This request was already handled by a colleague.",
  changed_retry: "The request changed meanwhile. Reload the page and try again.",
  invalid_price: "Enter a valid amount.",
  override_forbidden: "You're not allowed to change the price. Keep the price as it was, or ask the owner.",
  override_reason_required: "Write a reason for the price change.",
  car_unavailable: "This car is archived or no longer available.",
  car_on_hold: "This car is marked as in service or unavailable. Change its status first.",
  dates_past: "The pickup date has passed. Decline the request or create a new booking.",
  car_booked: "This car is no longer free for these dates.",
  car_maintenance: "This car is blocked for maintenance on those days. Move the maintenance or decline the request.",
  car_held: "Another customer's online request holds this car for these dates.",
  no_live_hold: "This request has no active hold.",
  invalid_phone: "This phone number doesn't look right.",
  invalid_input: "Check the values and try again.",
  no_walk_in_rental: "No office booking overlaps this request.",
  failed: "That didn't work and nothing was changed. Please try again.",
};

const KNOWN_DB_CODES = new Set<string>(Object.keys(REQUEST_ACTION_MESSAGES));

/** A database answer code -> a known back-office code (anything unknown -> failed). */
export function requestCodeForDb(code: unknown): RequestActionCode {
  return typeof code === "string" && KNOWN_DB_CODES.has(code) ? (code as RequestActionCode) : "failed";
}

export const HOLD_HOURS_OPTIONS = [2, 6, 12, 24] as const;
export const HOLD_CAP_MIN = 1;
export const HOLD_CAP_MAX = 10;
