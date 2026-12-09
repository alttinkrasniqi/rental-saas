"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyNewBooking } from "@/lib/notify";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { parseExtrasField } from "@/lib/extras";
import { normalizePromoCode } from "@/lib/rental-price";
import { quoteRental } from "@/lib/rental-price.server";
import { cleanTypedPhone, normalizePhone, telHref, waNumber } from "@/lib/phone";
import { hashIp } from "@/lib/request-ip";
import { daysBetween, localDay, localToUtc } from "@/lib/local-time";
import {
  CONTACT_CODES,
  ONLINE_PICKUP_TIME,
  ONLINE_RETURN_TIME,
  checkOnlineDates,
  customerWaText,
  holdWhen,
  publicCodeForDb,
  publicRequestMessage,
  type PublicRequestCode,
} from "@/lib/booking-requests";

export type BookingState = {
  ok?: boolean;
  /** Stable answer code (src/lib/booking-requests.ts PublicRequestCode). */
  code?: PublicRequestCode;
  /** Albanian text for the answer (success or refusal). */
  message?: string;
  /** English text for the site's language switch. */
  messageEn?: string;
  /** Refusal text (Albanian; same as `message` on a refusal). Kept for the existing form. */
  error?: string;
  /** Key in ./i18n.ts for errors the site shows in the visitor's language (falls back to `error`). */
  errorKey?: "priceUnavailable" | "extrasChanged" | "carNotAvailableDates";
  /** wa.me digits of the business (no "+"), for the WhatsApp button / redirect. */
  waPhone?: string;
  /** Customer's prefilled WhatsApp text ("sapo dërgova një kërkesë…", never "e rezervova"). */
  waText?: string;
  /** "tel:+383…" of the business, shown with too_soon / too_long / phone_blocked … */
  callPhone?: string;
  /** True when the UI should offer tap-to-call / WhatsApp instead of the form. */
  contact?: boolean;
  /** ISO end of the hold (code "held"), shown in local time. */
  holdUntil?: string | null;
  carName?: string;
  from?: string;
  to?: string;
};

const ERROR_KEYS: Partial<Record<PublicRequestCode, BookingState["errorKey"]>> = {
  price_unavailable: "priceUnavailable",
  extras_changed: "extrasChanged",
  car_maintenance: "carNotAvailableDates",
};

function ddmmyyyy(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}

function refuse(code: PublicRequestCode, biz?: { phone?: string | null } | null): BookingState {
  const message = publicRequestMessage(code, "sq");
  const st: BookingState = { ok: false, code, message, messageEn: publicRequestMessage(code, "en"), error: message };
  if (ERROR_KEYS[code]) st.errorKey = ERROR_KEYS[code];
  if (CONTACT_CODES.has(code)) {
    st.contact = true;
    st.callPhone = telHref(biz?.phone) ?? undefined;
    st.waPhone = waNumber(biz?.phone) ?? undefined;
  }
  return st;
}

// BKG-01b / BKG-02 (PRs 3.13 + 3.14, PDR-0007 incl. founder addendum F1):
// a public request is stored as a BOOKING REQUEST through the database function
// create_online_request (service role) — never a rental, never a client, and the
// discount code is NOT counted here (approval counts it, #87). The function takes
// the car lock and checks the date limits, availability (open rentals,
// maintenance, other live holds), the blocked-number list, 2 live holds per
// phone and the business cap; it decides "held" or "stored_without_hold".
// Here, before it: the business from the slug, the same date limits on
// Europe/Tirane days (#13: pickup 09:00 / return 18:00 LOCAL time, whatever the
// server's time zone), the phone rule (src/lib/phone.ts), then the per-IP limit
// (3 per hour + 6 per day, per business, keyed by an HMAC of the IP; fails
// closed) and the server quote (PRC-00, passed unchanged).
export async function createOnlineReservation(_prev: BookingState, formData: FormData): Promise<BookingState> {
  const slug = String(formData.get("slug") || "").trim();
  const vehicleId = String(formData.get("vehicle_id") || "").trim();
  const name = String(formData.get("name") || "").trim();
  // QA D-1: a number pasted from a phone's contacts carries invisible marks / non-breaking spaces.
  const phone = cleanTypedPhone(String(formData.get("phone") || ""));
  const email = String(formData.get("email") || "").trim() || null;
  const note = String(formData.get("note") || "").trim() || null;
  const fromDate = String(formData.get("pickup_date") || "").trim();
  const toDate = String(formData.get("return_date") || "").trim();

  if (!slug) return refuse("not_available");
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    console.error("[public request] admin client unavailable");
    return refuse("failed");
  }

  const { data: biz, error: bizErr } = await admin.from("businesses").select("id, phone, email").eq("slug", slug).maybeSingle();
  if (bizErr || !biz?.id) return refuse("not_available");

  // Cheap checks first: a typo must not use up one of the visitor's requests.
  if (!vehicleId || !name || !phone || !fromDate || !toDate) return refuse("missing_fields", biz);
  if (name.length > 200) return refuse("invalid_name", biz);
  if (phone.length > 40 || !normalizePhone(phone)) return refuse("invalid_phone", biz);
  if (email && (email.length > 320 || !/^[^@\s]+@[^@\s]+$/.test(email))) return refuse("invalid_email", biz);
  const dateCode = checkOnlineDates(fromDate, toDate, localDay(new Date()));
  if (dateCode) return refuse(dateCode, biz);
  const pickup = localToUtc(fromDate, ONLINE_PICKUP_TIME);
  const ret = localToUtc(toDate, ONLINE_RETURN_TIME);
  if (!pickup || !ret || ret <= pickup) return refuse("invalid_dates", biz);

  // Per-IP limit (F1 addendum): 3 per hour AND 6 per day, per business. The
  // limiter fails closed; no key for the IP hash also refuses.
  const ip = await clientIp();
  const ipHash = hashIp(ip);
  if (!ipHash) {
    console.error("[public request] no key for the IP hash (REQUEST_IP_HASH_SECRET / service key) — refusing");
    return refuse("failed", biz);
  }
  const perHour = await rateLimit(`booking-req:h:${biz.id}:${ipHash}`, 3, 3600);
  if (!perHour.allowed) return refuse("rate_limited", biz);
  const perDay = await rateLimit(`booking-req:d:${biz.id}:${ipHash}`, 6, 86400);
  if (!perDay.allowed) return refuse("rate_limited", biz);

  const { data: veh, error: vehErr } = await admin
    .from("vehicles")
    .select("id, make, model, plate, business_id, archived, status")
    .eq("id", vehicleId)
    .eq("business_id", biz.id)
    .maybeSingle();
  if (vehErr || !veh || veh.archived || veh.status === "MAINTENANCE" || veh.status === "UNAVAILABLE") {
    return refuse("car_unavailable", biz);
  }

  // PRC-00: the server's own quote (car prices, price rule, discount code,
  // extras catalog); anything price-like from the browser is ignored. The code
  // is only PRICED here; its use is counted when the owner approves (#87).
  const extrasField = parseExtrasField(formData.get("extras_json"));
  if (!extrasField.ok) return refuse("extras_changed", biz);
  const priced = await quoteRental(admin, biz.id, {
    vehicleId,
    pickupDate: fromDate,
    days: Math.max(1, daysBetween(fromDate, toDate)),
    promoCode: normalizePromoCode(formData.get("promo_code")),
    extrasRaw: extrasField.raw,
    today: localDay(new Date()),
  });
  if (!priced.ok) return refuse(priced.error === "extras_changed" ? "extras_changed" : "price_unavailable", biz);

  const { data, error } = await admin.rpc("create_online_request", {
    p_business_id: biz.id,
    p_vehicle_id: vehicleId,
    p_customer_name: name,
    p_phone: phone,
    p_email: email,
    p_pickup_at: pickup.toISOString(),
    p_return_at: ret.toISOString(),
    p_quote: priced.quote,
    p_client_ip_hash: ip && ip !== "unknown" ? ipHash : null,
    p_customer_note: note,
  });
  if (error) {
    console.error("[public request] create_online_request failed:", error.code ?? "unknown");
    return refuse("failed", biz);
  }
  const res = (data ?? null) as { ok?: unknown; code?: unknown; same_phone?: unknown; hold_until?: unknown } | null;
  if (!res || typeof res !== "object") return refuse("failed", biz);
  if (res.ok !== true) return refuse(publicCodeForDb(res.code, res.same_phone), biz);

  const code: PublicRequestCode = res.code === "held" ? "held" : "stored_without_hold";
  const holdUntil = code === "held" && typeof res.hold_until === "string" ? res.hold_until : null;
  const now = new Date();
  const carName = `${veh.make} ${veh.model}`;
  const fromLabel = ddmmyyyy(fromDate);
  const toLabel = ddmmyyyy(toDate);

  // Owner alert (existing email; the founder's abuse safeguard: every request is seen).
  try {
    await notifyNewBooking({
      to: biz.email || undefined,
      carName,
      plate: veh.plate || "",
      from: pickup.toISOString(),
      to_date: ret.toISOString(),
      customer: name,
      phone,
      businessId: biz.id,
    });
  } catch {
    console.error("[public request] owner email failed");
  }

  revalidatePath("/requests");
  revalidatePath("/dashboard");
  revalidatePath(`/s/${slug}`);

  return {
    ok: true,
    code,
    message: publicRequestMessage(code, "sq", { when: holdUntil ? holdWhen(holdUntil, now, "sq") : "" }),
    messageEn: publicRequestMessage(code, "en", { when: holdUntil ? holdWhen(holdUntil, now, "en") : "" }),
    holdUntil,
    waPhone: waNumber(biz.phone) ?? "",
    waText: customerWaText(carName, fromLabel, toLabel),
    callPhone: telHref(biz.phone) ?? undefined,
    carName,
    from: fromLabel,
    to: toLabel,
  };
}

export type LeadState = { ok?: boolean; error?: string };

// Public "request a car" lead when the customer can't find an available car.
export async function createLead(_prev: LeadState, formData: FormData): Promise<LeadState> {
  const rl = await rateLimit(`lead:ip:${await clientIp()}`, 15, 3600);
  if (!rl.allowed) return { error: "Too many requests. Please try again later." };

  const admin = createAdminClient();
  const slug = String(formData.get("slug") || "").trim();
  const name = String(formData.get("name") || "").trim();
  const phone = String(formData.get("phone") || "").trim();
  const email = String(formData.get("email") || "").trim() || null;
  const pickup = String(formData.get("pickup_date") || "").trim() || null;
  const ret = String(formData.get("return_date") || "").trim() || null;
  const carType = String(formData.get("car_type") || "").trim() || null;
  const note = String(formData.get("note") || "").trim() || null;

  if (!slug) return { error: "Something went wrong. Please reload the page." };
  if (!name) return { error: "Please enter your name." };
  if (!phone) return { error: "Please enter your phone number." };

  const { data: biz } = await admin.from("businesses").select("id").eq("slug", slug).maybeSingle();
  if (!biz?.id) return { error: "Not available right now. Please contact us directly." };

  const { error } = await admin.from("leads").insert({
    business_id: biz.id,
    name,
    phone,
    email,
    pickup_date: pickup,
    return_date: ret,
    car_type: carType,
    note,
    status: "new",
    source: "public",
  });
  if (error) return { error: "Couldn't send your request. Please try again." };

  revalidatePath("/waitlist");
  revalidatePath("/dashboard");
  return { ok: true };
}

export type ReviewState = { ok?: boolean; error?: string; googleUrl?: string | null };

// Public review submission. Happy ratings (>=4) are offered the Google link;
// low ratings become private feedback the owner reads in the app.
export async function submitReview(_prev: ReviewState, formData: FormData): Promise<ReviewState> {
  const rl = await rateLimit(`review:ip:${await clientIp()}`, 20, 3600);
  if (!rl.allowed) return { error: "Too many submissions. Please try again later." };

  const admin = createAdminClient();
  const slug = String(formData.get("slug") || "").trim();
  const rating = Math.max(0, Math.min(5, parseInt(String(formData.get("rating") || "0"), 10) || 0));
  const comment = String(formData.get("comment") || "").trim() || null;
  const name = String(formData.get("name") || "").trim() || null;

  if (!slug) return { error: "Something went wrong. Please reload the page." };
  if (rating < 1) return { error: "Please choose a rating." };

  const { data: biz } = await admin
    .from("businesses")
    .select("id, google_review_url")
    .eq("slug", slug)
    .maybeSingle();
  if (!biz?.id) return { error: "Not available right now." };

  await admin.from("reviews").insert({ business_id: biz.id, rating, comment, name });

  revalidatePath("/reviews");
  revalidatePath("/dashboard");
  return { ok: true, googleUrl: rating >= 4 ? (biz.google_review_url || null) : null };
}
