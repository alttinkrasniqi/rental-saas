import { createClient } from "@/lib/supabase/server";
import { getBusiness } from "@/lib/business";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { Car } from "lucide-react";
import { CarsList } from "./cars-list";
import type { Vehicle } from "@/lib/types";
import { calculatedStatuses, localDay } from "@/lib/availability";
import { getT } from "@/lib/i18n/server";
import { getPageCaps } from "@/lib/page-caps";

const CAR_STATUSES = ["AVAILABLE", "RENTED", "RESERVED", "MAINTENANCE", "UNAVAILABLE"];

export default async function CarsPage(props: { searchParams: Promise<{ status?: string }> }) {
  const searchParams = await props.searchParams;
  const t = await getT();
  const { can } = await getPageCaps();
  const business = await getBusiness();
  const supabase = await createClient();
  const initialStatus = CAR_STATUSES.includes(searchParams.status || "") ? (searchParams.status as any) : undefined;

  const now = new Date();
  const today = localDay(now);
  const [{ data: vData }, { data: rData }, { data: bData }] = await Promise.all([
    supabase.from("vehicles").select("*").eq("archived", false).order("make", { ascending: true }),
    supabase
      .from("rentals")
      .select("vehicle_id, status, pickup_at, return_at, open_ended, handed_over_at")
      .in("status", ["ACTIVE", "RESERVED"]),
    // VEH-00a: a maintenance block covering today shows the car as Maintenance.
    supabase
      .from("maintenance_blocks")
      .select("vehicle_id, start_date, end_date")
      .lte("start_date", today)
      .gte("end_date", today),
  ]);

  // ADR-0005: the badge is calculated (rentals + maintenance blocks), never the stored value.
  const statuses = calculatedStatuses((vData ?? []) as Vehicle[], rData ?? [], bData ?? [], now);
  const vehicles = ((vData ?? []) as Vehicle[]).map((v: any) => ({
    ...v,
    status: statuses.get(v.id) ?? "AVAILABLE",
  })) as Vehicle[];

  return (
    <div>
      <PageHeader
        title={t("Cars")}
        subtitle={t(vehicles.length === 1 ? "{n} vehicle in your fleet" : "{n} vehicles in your fleet", { n: vehicles.length })}
        action={{ href: "/cars/new", label: t("Add car") }}
      />
      {vehicles.length === 0 ? (
        <EmptyState
          icon={Car}
          title={t("No cars yet")}
          description={t("Add your first car to start managing your fleet.")}
          action={{ href: "/cars/new", label: t("Add car") }}
        />
      ) : (
        <CarsList vehicles={vehicles} currency={business?.currency ?? "EUR"} initialStatus={initialStatus} canRentals={can.rentals} />
      )}
    </div>
  );
}
