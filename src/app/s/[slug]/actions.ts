"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { rentalDays, formatDate } from "@/lib/format";
import { notifyNewBooking } from "@/lib/notify";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { isOverlapViolation } from "@/lib/db-errors";
import { parseIsoDate } from "@/lib/money-rules";
import { parseExtrasField } from "@/lib/extras";
import { normalizePromoCode } from "@/lib/rental-price";
import { quoteRental } from "@/lib/rental-price.server";
import { maintenanceBlocksFor } from "@/lib/rental-guards.server";
import { claimPromoUse } from "@/lib/rental-functions";

export type BookingState = {
  ok?: boolean;
  error?: string;
  /** Key in ./i18n.ts for errors the site shows in the visitor's language (falls back to `error`). */
  errorKey?: "priceUnavailable" | "extrasChanged" | "carNotAvailableDates";
  waPhone?: string;
  waText?: string;
  carName?: string;
  from?: string;
  to?: string;
};

// Public, anonymous reservation. The tenant is resolved from the submitted
// slug (a hidden field on the form) and every row is validated to belong to
// that one business. Online requests start approved = false (they appear under
// Requests until the owner approves).
export async function createOnlineReservation(
  _prev: BookingState,
  formData: FormData
): Promise<BookingState> {
  // Throttle anonymous booking spam per IP.
  const rl = await rateLimit(`booking:ip:${await clientIp()}`, 10, 3600);
  if (!rl.allowed) return { error: "Too many booking attempts. Please try again later." };

  const admin = createAdminClient();

  const slug = String(formData.get("slug") || "").trim();
  const vehicleId = String(formData.get("vehicle_id") || "");
  const name = String(formData.get("name") || "").trim();
  const phone = String(formData.get("phone") || "").trim();
  const email = String(formData.get("email") || "").trim() || null;
  const fromDate = String(formData.get("pickup_date") || "");
  const toDate = String(formData.get("return_date") || "");

  if (!slug) return { error: "Something went wrong. Please reload the page." };
  if (!vehicleId) return { error: "Please choose a car." };
  if (!name) return { error: "Please enter your name." };
  if (!phone) return { error: "Please enter your phone number." };
  if (!fromDate || !toDate) return { error: "Please choose your dates." };

  const pickup = new Date(`${fromDate}T09:00`);
  const ret = new Date(`${toDate}T18:00`);
  const pickupDay = parseIsoDate(fromDate);
  if (!pickupDay || !parseIsoDate(toDate) || Number.isNaN(pickup.getTime()) || Number.isNaN(ret.getTime()))
    return { error: "Those dates look invalid." };
  if (ret <= pickup) return { error: "The return date must be after the pickup date." };

  const { data: biz } = await admin
    .from("businesses")
    .select("id, phone, email")
    .eq("slug", slug)
    .maybeSingle();
  if (!biz?.id) return { error: "Online booking isn't available right now. Please contact us directly." };

  const { data: veh } = await admin
    .from("vehicles")
    .select("id, make, model, plate, business_id, archived, status")
    .eq("id", vehicleId)
    .maybeSingle();
  if (
    !veh ||
    veh.archived ||
    veh.business_id !== biz.id ||
    veh.status === "MAINTENANCE" ||
    veh.status === "UNAVAILABLE"
  ) {
    return { error: "Sorry, that car isn't available." };
  }

  const JUST_BOOKED = "Sorry — that car was just booked for those dates. Please pick other dates or another car.";
  const { data: clash } = await admin
    .from("rentals")
    .select("id")
    .eq("vehicle_id", vehicleId)
    .in("status", ["ACTIVE", "RESERVED"])
    .lt("pickup_at", ret.toISOString())
    .gt("return_at", pickup.toISOString());
  if (clash && clash.length > 0) {
    return { error: JUST_BOOKED };
  }

  // VEH-00a (#41, ADR-0005): maintenance blocks are checked here too, on the
  // local days the customer picked (Europe/Tirane). Fails closed on a read error.
  const maint = await maintenanceBlocksFor(admin, biz.id, vehicleId, fromDate, toDate);
  if (maint.blocked) {
    return {
      error: "Sorry — that car isn't available on those dates. Please pick other dates or another car.",
      errorKey: "carNotAvailableDates",
    };
  }

  // PRC-00 (M1-step3-plan §4.2): the price is worked out here, by the same
  // calculation as the back office (car day/week/month prices + the price rule
  // on the pickup day + discount code + extras from this business's catalog).
  // Any price, total or extra amount the browser sends is ignored; only extra
  // ids + quantities and a code are read. Done before the client row is
  // created so a refused price leaves nothing behind.
  const extrasField = parseExtrasField(formData.get("extras_json"));
  if (!extrasField.ok) return { error: "The extras have changed. Please reload the page.", errorKey: "extrasChanged" };
  const priced = await quoteRental(admin, biz.id, {
    vehicleId,
    pickupDate: pickupDay,
    days: rentalDays(pickup, ret),
    promoCode: normalizePromoCode(formData.get("promo_code")),
    extrasRaw: extrasField.raw,
    today: new Date().toISOString().slice(0, 10),
  });
  if (!priced.ok) {
    return priced.error === "extras_changed"
      ? { error: "The extras have changed. Please reload the page.", errorKey: "extrasChanged" }
      : { error: "We couldn't work out the price. Please try again or contact us.", errorKey: "priceUnavailable" };
  }
  let quote = priced.quote;

  // VEH-00b (#20): take one use of the code now, in one database statement that
  // never goes above the code's limit (use_promo_code, allowed for the service
  // key only inside this business). If the last use was taken since the quote,
  // the request goes ahead at the price without the code — the same as for a
  // code that was already used up. Counted on the request, not on approval
  // (#87, moves with BKG-01a). If saving fails below, the use stays counted.
  if (quote.promo_code && priced.promoRow) {
    const use = await claimPromoUse(admin, biz.id, priced.promoRow.id);
    if (use === "error") return { error: "Couldn't create the reservation. Please try again." };
    if (use === "used_up") {
      const plain = await quoteRental(admin, biz.id, {
        vehicleId,
        pickupDate: pickupDay,
        days: rentalDays(pickup, ret),
        promoCode: "",
        extrasRaw: extrasField.raw,
        today: new Date().toISOString().slice(0, 10),
      });
      if (!plain.ok) return { error: "We couldn't work out the price. Please try again or contact us.", errorKey: "priceUnavailable" };
      quote = plain.quote;
    }
  }

  const { data: client, error: cErr } = await admin
    .from("clients")
    .insert({ business_id: biz.id, full_name: name, phone, email, notes: "Online booking" })
    .select("id")
    .single();
  if (cErr || !client) return { error: "Couldn't save your details. Please try again." };

  const status = pickup <= new Date() ? "ACTIVE" : "RESERVED";

  const { error: rErr } = await admin.from("rentals").insert({
    business_id: biz.id,
    vehicle_id: vehicleId,
    client_id: client.id,
    status,
    source: "online",
    approved: false, // waits for the owner's approval under Requests
    open_ended: false,
    pickup_at: pickup.toISOString(),
    return_at: ret.toISOString(),
    // The quote snapshot, in the rental's existing price columns (the full
    // snapshot incl. the price rule gets its own column with BKG-01a).
    daily_rate_cents: quote.daily_cents,
    total_cents: quote.total_cents,
    discount_cents: quote.discount_cents,
    promo_code: quote.promo_code,
    extras: quote.extras,
    deposit_cents: 0,
    paid_cents: 0,
    payment_method: null,
    notes: "Online reservation",
  });
  if (rErr) {
    // DB guard (rentals_no_overlap): someone booked the same car between our
    // check above and this insert. The client row created above is left as-is
    // (same as before for any insert failure).
    if (isOverlapViolation(rErr)) return { error: JUST_BOOKED };
    console.error("[public booking] insert failed:", rErr.code);
    return { error: "Couldn't create the reservation. Please try again." };
  }

  // VEH-00a (ADR-0005): an anonymous request no longer writes the car's status
  // (it could mark a car RENTED or leave it RESERVED after a decline, #29).

  const carName = `${veh.make} ${veh.model}`;

  // Email the owner (their own business email, falling back to NOTIFY_EMAIL).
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

  revalidatePath("/dashboard");
  revalidatePath("/rentals");
  revalidatePath("/calendar");
  revalidatePath("/requests");
  revalidatePath(`/s/${slug}`);

  const fromLabel = formatDate(pickup);
  const toLabel = formatDate(ret);
  const waPhone = String(biz.phone || "").replace(/[^0-9]/g, "");
  const waText = `Përshëndetje, e rezervova ${carName} për datat ${fromLabel} - ${toLabel}`;

  return { ok: true, waPhone, waText, carName, from: fromLabel, to: toLabel };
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
