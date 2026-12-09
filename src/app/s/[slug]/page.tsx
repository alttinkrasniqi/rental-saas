import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { BookingApp } from "./booking-app";
import { mergeSettings } from "@/lib/site";
import { sanitizePriceRules } from "@/lib/rental-price";
import { addDays, blockingWindow, localDay } from "@/lib/availability";
import { selectWithExpectedReturn } from "@/lib/rental-guards.server";

export const dynamic = "force-dynamic";

async function getBusinessBySlug(slug: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("businesses")
    .select("id, name, phone, address, currency, slug")
    .eq("slug", slug)
    .maybeSingle();
  return data;
}

export default async function PublicBookingPage(props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  const admin = createAdminClient();
  const biz = await getBusinessBySlug(params.slug);
  if (!biz?.id) notFound();

  const today = localDay(new Date());
  const nowIso = new Date().toISOString();
  // BKG-03a: "until it is returned" is shown as taken for the whole booking horizon
  // (pickup up to 12 months ahead + 30 days); bounded because the page draws it day by day.
  const noEndIso = `${addDays(today, 430)}T00:00:00.000Z`;
  const [{ data: v }, { data: r }, { data: st }, { data: pr }, { data: mb }, { data: holds }] = await Promise.all([
    admin
      .from("vehicles")
      .select(
        "id, make, model, year, color, fuel_type, transmission, seats, doors, daily_price_cents, weekly_price_cents, monthly_price_cents, status, photos, description"
      )
      .eq("business_id", biz.id)
      .eq("archived", false)
      .order("make", { ascending: true }),
    // BKG-03a (ADR-0005): an open-ended rental keeps its car taken until its
    // expected return, or until it is returned (blockingWindow below). Only the car
    // and the dates are used — never who has it. Read with expected_return_at when
    // the column exists; without it an open-ended car is taken "until returned".
    selectWithExpectedReturn(
      (cols) => admin.from("rentals").select(cols).eq("business_id", biz.id).in("status", ["ACTIVE", "RESERVED"]),
      "vehicle_id, pickup_at, return_at, open_ended",
    ),
    admin.from("site_settings").select("data").eq("business_id", biz.id).maybeSingle(),
    // PRC-00: the price rules, so the estimate uses the same calculation the
    // server stores (rental-price.ts). Only what the sum needs reaches the page
    // (no internal labels).
    admin
      .from("price_rules")
      .select("vehicle_id, start_date, end_date, adjust_type, adjust_value")
      .eq("business_id", biz.id),
    // VEH-00a: maintenance blocks that are not over yet, so their days show as
    // taken (the request is refused on the server anyway). Only the car and the
    // days reach the page — never the reason.
    admin
      .from("maintenance_blocks")
      .select("vehicle_id, start_date, end_date")
      .eq("business_id", biz.id)
      .gte("end_date", today),
    // BKG-01b (PDR-0007 AC2): LIVE holds of online requests (pending and
    // hold_until > now) show the car as taken for those dates. Only the car and
    // the dates are read — never the customer's name, phone or the request id.
    // An expired hold is simply not returned (no job needed, AC3).
    admin
      .from("booking_requests")
      .select("vehicle_id, pickup_at, return_at")
      .eq("business_id", biz.id)
      .eq("status", "pending")
      .gt("hold_until", nowIso),
  ]);

  // NOTE: plate is intentionally NOT selected — it must not reach the public page.
  const cars = (v ?? []).map((c: any) => ({
    ...c,
    photos: Array.isArray(c.photos) ? c.photos : [],
  }));
  // QA-VEH00a-3: only rows for cars shown on this page reach the browser (no
  // ids or dates of archived cars). `shownCarIds` is also used for price rules.
  const shownCarIds = new Set(cars.map((c: any) => String(c.id)));
  const bookings = [
    ...(r ?? []).filter((b: any) => shownCarIds.has(String(b.vehicle_id))).flatMap((b: any) => {
      const w = blockingWindow(b, noEndIso);
      return w ? [{ vehicle_id: b.vehicle_id, pickup_at: w.pickup_at, return_at: w.return_at }] : [];
    }),
    // A block covers whole local days, start..end inclusive: shown as taken from
    // the start of its first day to the start of the day after its last day
    // (no "Z": the visitor's browser reads it as a local day, like the picker).
    ...(mb ?? [])
      .filter((b: any) => shownCarIds.has(String(b.vehicle_id)) && /^\d{4}-\d{2}-\d{2}$/.test(String(b.start_date)) && /^\d{4}-\d{2}-\d{2}$/.test(String(b.end_date)))
      .map((b: any) => ({
        vehicle_id: b.vehicle_id,
        pickup_at: `${b.start_date}T00:00:00`,
        return_at: `${addDays(String(b.end_date), 1)}T00:00:00`,
      })),
    ...(holds ?? []).filter((b: any) => shownCarIds.has(String(b.vehicle_id))).map((b: any) => ({
      vehicle_id: b.vehicle_id,
      pickup_at: b.pickup_at,
      return_at: b.return_at,
    })),
  ];
  const settings = mergeSettings(st?.data ?? {});
  // #89: only rules that can still apply (not ended) to a car shown here or to all cars,
  // so past pricing and archived cars' rules are not published. A day of slack
  // covers time-zone differences; the stored price is always computed on the server.
  const cutoff = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const priceRules = sanitizePriceRules(pr ?? [])
    .filter((x) => (!x.end_date || x.end_date >= cutoff) && (!x.vehicle_id || shownCarIds.has(String(x.vehicle_id))))
    .map((x, i) => ({ ...x, id: String(i), label: null }));

  return (
    <BookingApp
      slug={biz.slug as string}
      cars={cars}
      bookings={bookings}
      priceRules={priceRules}
      currency={biz.currency ?? "EUR"}
      businessName={biz.name ?? "Car rental"}
      phone={biz.phone ?? null}
      address={biz.address ?? null}
      settings={settings}
    />
  );
}
