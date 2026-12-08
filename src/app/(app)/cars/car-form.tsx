"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/submit-button";
import { CarPhotos } from "@/components/car-photos";
import { MANUAL_STATUS_OPTIONS, FUEL_TYPES, TRANSMISSIONS } from "@/lib/constants";
import type { Vehicle } from "@/lib/types";
import type { VehicleFormState } from "./actions";
import { useT } from "@/lib/i18n/provider";
import { keepValues } from "@/components/keep-form-values";

type Action = (prev: VehicleFormState, formData: FormData) => Promise<VehicleFormState>;

export function CarForm({
  action,
  vehicle,
  submitLabel,
}: {
  action: Action;
  vehicle?: Vehicle;
  submitLabel: string;
}) {
  const t = useT();
  const [state, formAction] = useActionState(action, {} as VehicleFormState);
  const priceValue = vehicle ? (vehicle.daily_price_cents / 100).toString() : "";

  return (
    <form action={formAction} onSubmit={keepValues(formAction)} className="space-y-5">
      {vehicle && <input type="hidden" name="id" value={vehicle.id} />}

      <Card>
        <CardContent className="grid gap-4 pt-5 sm:grid-cols-2">
          <Field label={t("Make")} required>
            <Input name="make" defaultValue={vehicle?.make} placeholder="BMW" required />
          </Field>
          <Field label={t("Model")} required>
            <Input name="model" defaultValue={vehicle?.model} placeholder="5 Series" required />
          </Field>
          <Field label={t("Registration plate")} required>
            <Input name="plate" defaultValue={vehicle?.plate} placeholder="01-777-KS" required />
          </Field>
          <Field label={t("Chassis (VIN)")}>
            <Input name="vin" defaultValue={(vehicle as any)?.vin ?? ""} placeholder="WVWZZZ..." />
          </Field>
          <Field label={t("Year")}>
            <Input name="year" type="number" defaultValue={vehicle?.year ?? ""} placeholder="2020" />
          </Field>
          <Field label={t("Daily price (€)")} required>
            <Input name="daily_price" type="number" step="0.01" defaultValue={priceValue} placeholder="60" required />
          </Field>
          <Field label={t("Weekly price (€)")}>
            <Input name="weekly_price" type="number" step="0.01" defaultValue={vehicle?.weekly_price_cents ? (vehicle.weekly_price_cents / 100).toString() : ""} placeholder={t("optional")} />
          </Field>
          <Field label={t("Monthly price (€)")}>
            <Input name="monthly_price" type="number" step="0.01" defaultValue={vehicle?.monthly_price_cents ? (vehicle.monthly_price_cents / 100).toString() : ""} placeholder={t("optional")} />
          </Field>
          <Field label={t("Status")}>
            {/* ADR-0005: only manual holds; Rented / Reserved are calculated from bookings. */}
            <Select
              name="status"
              defaultValue={vehicle?.status === "MAINTENANCE" || vehicle?.status === "UNAVAILABLE" ? vehicle.status : "AVAILABLE"}
            >
              {MANUAL_STATUS_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {t(label)}
                </option>
              ))}
            </Select>
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-4 pt-5 sm:grid-cols-2">
          <Field label={t("Color")}>
            <Input name="color" defaultValue={vehicle?.color ?? ""} placeholder="Black" />
          </Field>
          <Field label={t("Mileage (km)")}>
            <Input name="mileage" type="number" defaultValue={vehicle?.mileage ?? ""} placeholder="120000" />
          </Field>
          <Field label={t("Fuel type")}>
            <Select name="fuel_type" defaultValue={vehicle?.fuel_type ?? ""}>
              <option value="">—</option>
              {FUEL_TYPES.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("Transmission")}>
            <Select name="transmission" defaultValue={vehicle?.transmission ?? ""}>
              <option value="">—</option>
              {TRANSMISSIONS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("Seats")}>
            <Input name="seats" type="number" defaultValue={vehicle?.seats ?? ""} placeholder="5" />
          </Field>
          <Field label={t("Doors")}>
            <Input name="doors" type="number" defaultValue={vehicle?.doors ?? ""} placeholder="4" />
          </Field>
          <div className="sm:col-span-2">
            <Field label={t("Notes")}>
              <Textarea name="notes" defaultValue={vehicle?.notes ?? ""} placeholder={t("Anything worth remembering about this car")} />
            </Field>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-5">
          <h3 className="mb-1 text-sm font-semibold">{t("Maintenance & dates")}</h3>
          <p className="mb-4 text-xs text-muted-foreground">{t("Set expiry/service dates — the dashboard reminds you before they run out.")}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("Insurance expiry")}>
              <Input name="insurance_expiry" type="date" defaultValue={vehicle?.insurance_expiry ?? ""} />
            </Field>
            <Field label={t("Registration expiry")}>
              <Input name="registration_expiry" type="date" defaultValue={vehicle?.registration_expiry ?? ""} />
            </Field>
            <Field label={t("Technical inspection expiry")}>
              <Input name="inspection_expiry" type="date" defaultValue={vehicle?.inspection_expiry ?? ""} />
            </Field>
            <Field label={t("Next service")}>
              <Input name="service_due" type="date" defaultValue={vehicle?.service_due ?? ""} />
            </Field>
            <Field label={t("Service interval (km)")}>
              <Input name="service_interval_km" type="number" defaultValue={vehicle?.service_interval_km ?? ""} placeholder="10000" />
            </Field>
            <Field label={t("Last service at (km)")}>
              <Input name="last_service_km" type="number" defaultValue={vehicle?.last_service_km ?? ""} placeholder="90000" />
            </Field>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{t("Photos")}</h3>
            {vehicle && <span className="text-xs text-muted-foreground">{t("Photos save instantly, separately from the form.")}</span>}
          </div>
          {vehicle ? (
            <CarPhotos vehicleId={vehicle.id} initial={vehicle.photos ?? []} coverPosition={vehicle.cover_position} />
          ) : (
            <p className="rounded-lg border border-dashed border-input bg-muted/30 px-4 py-6 text-center text-sm text-muted-foreground">
              {t("Save the car first, then come back to add photos.")}
            </p>
          )}
        </CardContent>
      </Card>

      {state.error && (
        <p className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700">{state.error}</p>
      )}

      <div className="flex items-center gap-3">
        <SubmitButton>{submitLabel}</SubmitButton>
        <Link
          href={vehicle ? `/cars/${vehicle.id}` : "/cars"}
          className="inline-flex h-10 items-center justify-center rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted"
        >
          {t("Cancel")}
        </Link>
      </div>
    </form>
  );
}

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label>
        {label}
        {required && <span className="text-rose-500"> *</span>}
      </Label>
      {children}
    </div>
  );
}
