import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ArrowLeft, Pencil } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getBusiness } from "@/lib/business";
import { authorizeOrRedirect, ownsOrRedirect, withToast } from "@/lib/action-errors";
import { logAudit } from "@/lib/audit";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { VehicleStatusBadge, RentalStatusBadge, PaymentStatusBadge } from "@/components/status-badges";
import { ConfirmButton } from "@/components/confirm-button";
import { CarStatusActions } from "./car-status-actions";
import { archiveVehicle } from "../actions";
import { formatMoney, formatDate, rentalDays } from "@/lib/format";
import { carsOutNow, carsReservedSoon, liveVehicleStatus } from "@/lib/availability";
import type { Vehicle } from "@/lib/types";
import { getT } from "@/lib/i18n/server";
import { VehicleDocuments } from "@/components/vehicle-documents";
import { signVehicleDocs } from "@/lib/vehicle-docs";
import { cn } from "@/lib/utils";
import { getPageCaps } from "@/lib/page-caps";

// Permanently delete a car. Because rentals reference the car, we remove the
// car's rentals (and their payments) first, then the car itself.
// SEC-02 D: owner only, until DAT-01 2a removes this action (ADR-0006 — it
// hard-deletes payments; archive is the intended path). Each step is checked.
async function deleteVehicleAction(formData: FormData) {
  "use server";
  const id = String(formData.get("id") || "");
  const back = /^[0-9a-f-]{36}$/i.test(id) ? `/cars/${id}` : "/cars";
  const ctx = await authorizeOrRedirect("owner", back, { action: "deleteVehicleAction" });
  await ownsOrRedirect(ctx, "vehicles", id, back);
  const supabase = await createClient();
  const bid = ctx.businessId;

  const rs = await supabase.from("rentals").select("id").eq("vehicle_id", id).eq("business_id", bid);
  if (rs.error) redirect(withToast(back, "failed"));
  const ids = (rs.data ?? []).map((r: any) => r.id);
  if (ids.length) {
    const p = await supabase.from("payments").delete().in("rental_id", ids).eq("business_id", bid);
    if (p.error) redirect(withToast(back, "failed"));
    const r = await supabase.from("rentals").delete().eq("vehicle_id", id).eq("business_id", bid);
    if (r.error) redirect(withToast(back, "failed"));
  }
  const v = await supabase.from("vehicles").delete().eq("id", id).eq("business_id", bid).select("id");
  if (v.error || !Array.isArray(v.data) || v.data.length !== 1) redirect(withToast(back, "failed"));
  await logAudit({ action: "car_deleted", entity: "car", entityId: id, ctx, metadata: { rentals_deleted: ids.length } });
  revalidatePath("/cars");
  revalidatePath("/dashboard");
  redirect("/cars");
}

export default async function CarDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const t = await getT();
  const business = await getBusiness();
  // AC13 / D1: display only — each action re-checks with authorize().
  const { can } = await getPageCaps();
  const currency = business?.currency ?? "EUR";
  const supabase = await createClient();

  const { data: vData } = await supabase.from("vehicles").select("*").eq("id", params.id).maybeSingle();
  if (!vData) notFound();
  const vehicle = vData as any;
  const signedDocs = await signVehicleDocs(Array.isArray(vehicle.documents) ? vehicle.documents : []);

  const expiries = [
    { label: t("Insurance"), date: vehicle.insurance_expiry as string | null },
    { label: t("Registration"), date: vehicle.registration_expiry as string | null },
    { label: t("Technical inspection"), date: vehicle.inspection_expiry as string | null },
    { label: t("Next service"), date: vehicle.service_due as string | null },
  ].filter((e) => e.date);

  const { data: rData } = await supabase
    .from("rentals")
    .select("*, client:clients(id, full_name)")
    .eq("vehicle_id", vehicle.id)
    .order("pickup_at", { ascending: false });

  const rentals = (rData ?? []) as any[];

  // Live status from this car's rentals (same rule as everywhere else).
  const outNow = carsOutNow(rentals);
  const reservedSoon = carsReservedSoon(rentals, outNow);
  const liveStatus = liveVehicleStatus(vehicle.status, vehicle.id, outNow, reservedSoon);

  const active = rentals.filter((r) => r.status !== "CANCELLED");
  const revenue = active.reduce((sum, r) => sum + (r.paid_cents ?? 0), 0);
  const totalDays = active.reduce((sum, r) => sum + rentalDays(r.pickup_at, r.return_at), 0);
  const current = rentals.find((r) => r.status === "ACTIVE");
  const upcoming = rentals.filter((r) => r.status === "RESERVED");
  const history = rentals.filter((r) => r.status === "COMPLETED" || r.status === "CANCELLED");

  const specs: [string, string | number | null][] = [
    [t("Year"), vehicle.year],
    [t("Color"), vehicle.color],
    [t("Fuel"), vehicle.fuel_type],
    [t("Transmission"), vehicle.transmission],
    [t("Seats"), vehicle.seats],
    [t("Doors"), vehicle.doors],
    [t("Mileage"), vehicle.mileage != null ? `${vehicle.mileage.toLocaleString()} km` : null],
    [t("Chassis (VIN)"), vehicle.vin],
  ];

  return (
    <div className="space-y-6">
      <Link href="/cars" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> {t("Back to cars")}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold">
              {vehicle.make} {vehicle.model}
            </h1>
            <VehicleStatusBadge status={liveStatus as any} />
          </div>
          <p className="mt-1 text-muted-foreground">{vehicle.plate}</p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/cars/${vehicle.id}/edit`}
            className="inline-flex h-10 items-center gap-2 rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted"
          >
            <Pencil className="h-4 w-4" /> {t("Edit")}
          </Link>
        </div>
      </div>

      <div className={cn("grid gap-3", can.finance ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
        {can.finance && <StatCard label={t("Revenue collected")} value={formatMoney(revenue, currency)} />}
        <StatCard label={t("Total rental days")} value={String(totalDays)} />
        <StatCard label={t("Daily price")} value={`${formatMoney(vehicle.daily_price_cents, currency)}${t("/day")}`} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("Change status")}</CardTitle>
        </CardHeader>
        <CardContent>
          <CarStatusActions id={vehicle.id} current={vehicle.status} />
          <p className="mt-3 text-xs text-muted-foreground">
            {t("Rented / Available is set automatically from this car's rentals. Use this only to put it in or out of Maintenance.")}
          </p>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("Details")}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-y-3 text-sm">
              {specs
                .filter(([, v]) => v != null && v !== "")
                .map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="font-medium">{v}</dd>
                  </div>
                ))}
            </dl>
            {vehicle.notes && (
              <p className="mt-4 rounded-md bg-muted p-3 text-sm text-muted-foreground">{vehicle.notes}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("Current & upcoming")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {current && <RentalRow r={current} currency={currency} t={t} link={can.rentals} />}
            {upcoming.map((r) => (
              <RentalRow key={r.id} r={r} currency={currency} t={t} link={can.rentals} />
            ))}
            {!current && upcoming.length === 0 && (
              <p className="text-sm text-muted-foreground">{t("No current or upcoming rentals.")}</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Document vault + expiry dates (2.V.17) */}
      <Card>
        <CardHeader>
          <CardTitle>{t("Car documents")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {expiries.length > 0 && (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {expiries.map((e) => {
                const days = Math.round((new Date(e.date as string).getTime() - Date.now()) / 86400000);
                const tone = days < 0 ? "text-rose-600" : days <= 30 ? "text-amber-600" : "text-foreground";
                return (
                  <div key={e.label} className="rounded-xl border border-border/70 p-3">
                    <p className="text-[11px] font-medium text-muted-foreground">{e.label}</p>
                    <p className={cn("mt-0.5 text-sm font-bold", tone)}>{formatDate(e.date as string)}</p>
                    <p className={cn("text-[11px] font-medium", tone)}>
                      {days < 0 ? t("expired") : days === 0 ? t("today") : t("in {n} days", { n: days })}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
          <VehicleDocuments vehicleId={vehicle.id} initial={signedDocs} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("Rental history")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("No past rentals yet.")}</p>
          ) : (
            history.map((r) => <RentalRow key={r.id} r={r} currency={currency} t={t} link={can.rentals} />)
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-5 pt-2">
        <ConfirmButton
          action={archiveVehicle}
          id={vehicle.id}
          message={t("Archive this car? It will be hidden from your fleet but its history is kept.")}
          className="text-sm font-medium text-slate-600 hover:underline"
        >
          {t("Archive this car")}
        </ConfirmButton>
        {can.owner && (
        <ConfirmButton
          action={deleteVehicleAction}
          id={vehicle.id}
          message={t("Permanently DELETE this car? This also deletes all of its rentals and payment records and cannot be undone. (To simply hide it instead, use Archive.)")}
          className="text-sm font-medium text-rose-600 hover:underline"
        >
          {t("Delete permanently")}
        </ConfirmButton>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="pt-5">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-xl font-semibold">{value}</p>
      </CardContent>
    </Card>
  );
}

function RentalRow({ r, currency, t, link = true }: { r: any; currency: string; t: (k: string, v?: Record<string, string | number>) => string; link?: boolean }) {
  const body = (
    <>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{r.client?.full_name ?? t("Client")}</p>
        <p className="text-xs text-muted-foreground">
          {formatDate(r.pickup_at)} → {formatDate(r.return_at)}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <PaymentStatusBadge paid_cents={r.paid_cents} total_cents={r.total_cents} />
        <RentalStatusBadge status={r.status} />
      </div>
    </>
  );
  // No link into Rentals for someone without that section (D1).
  if (!link) {
    return <div className="flex items-center justify-between gap-3 rounded-md border border-border p-3">{body}</div>;
  }
  return (
    <Link
      href={`/rentals/${r.id}`}
      className="flex items-center justify-between gap-3 rounded-md border border-border p-3 hover:bg-muted"
    >
      {body}
    </Link>
  );
}
