import { createClient } from "@/lib/supabase/server";
import { currentUserCan, getBusiness } from "@/lib/business";
import { PageHeader } from "@/components/page-header";
import { RentalForm } from "../rental-form";
import { getT } from "@/lib/i18n/server";
import type { ExtraDef } from "@/lib/extras";
import { blockingWindow } from "@/lib/availability";
import { selectWithExpectedReturn } from "@/lib/rental-guards.server";

export default async function NewRentalPage(
  props: {
    searchParams: Promise<{ client?: string; vehicle?: string; date?: string; return?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const t = await getT();
  const business = await getBusiness();
  const supabase = await createClient();
  // SEC-02 E2: without `pricing.override` the price is shown read-only (M1-01 mockup 3b).
  const canOverride = await currentUserCan("pricing.override");
  // QA SEC-02-F D-3: deposit / upfront payment needs payments.record.
  const canRecordPayment = await currentUserCan("payments.record");

  const [{ data: cars }, { data: clients }, { data: bookings }, { data: rules }, { data: extras }] = await Promise.all([
    supabase
      .from("vehicles")
      .select("id, make, model, plate, daily_price_cents, weekly_price_cents, monthly_price_cents")
      .eq("archived", false)
      .order("make", { ascending: true }),
    supabase.from("clients").select("id, full_name").eq("deleted", false).order("full_name", { ascending: true }),
    // Only OPEN rentals block a car's dates. Returned/completed and cancelled
    // rentals must NOT make a car look "Booked" — keeps this in sync with the
    // Cars page status.
    // BKG-03a: an open-ended rental blocks until its expected return, or until it is
    // returned (blockingWindow below) — read with expected_return_at when it exists.
    selectWithExpectedReturn(
      (cols) => supabase.from("rentals").select(cols).in("status", ["ACTIVE", "RESERVED"]),
      "vehicle_id, pickup_at, return_at, open_ended, client:clients(full_name)",
    ),
    supabase.from("price_rules").select("id, vehicle_id, label, start_date, end_date, adjust_type, adjust_value"),
    supabase
      .from("rental_extras")
      .select("id, name, kind, unit_cents")
      .eq("active", true)
      .order("sort", { ascending: true })
      .order("created_at", { ascending: true }),
  ]);

  const bookingsMapped = (bookings ?? []).flatMap((b: any) => {
    const w = blockingWindow(b);
    return w
      ? [{ vehicle_id: b.vehicle_id, pickup_at: w.pickup_at, return_at: w.return_at, client_name: b.client?.full_name ?? null }]
      : [];
  });

  return (
    <div>
      <PageHeader title={t("New rental")} subtitle={t("Pick the dates, then choose a free car")} />
      <RentalForm
        cars={cars ?? []}
        rules={rules ?? []}
        clients={clients ?? []}
        bookings={bookingsMapped}
        extras={(extras ?? []) as ExtraDef[]}
        currency={business?.currency ?? "EUR"}
        depositsEnabled={!!business?.deposits_enabled}
        preselectClientId={searchParams.client}
        preselectVehicleId={searchParams.vehicle}
        presetPickupDate={searchParams.date}
        presetReturnDate={searchParams.return}
        canOverride={canOverride}
        canRecordPayment={canRecordPayment}
      />
    </div>
  );
}
