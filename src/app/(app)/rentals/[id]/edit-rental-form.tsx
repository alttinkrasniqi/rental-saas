"use client";

import { Lock } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useActionState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/submit-button";
import { PAYMENT_METHODS } from "@/lib/constants";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/provider";
import { keepValues } from "@/components/keep-form-values";
import type { PriceRule } from "@/lib/pricing";
import { carRates, dayCount, editCalculatedPrice, standardRentalPrice, PRICE_REASON_MAX } from "@/lib/rental-price";

export type EditState = { error?: string };

interface CarOption {
  id: string;
  make: string;
  model: string;
  plate: string;
  daily_price_cents: number;
  weekly_price_cents?: number | null;
  monthly_price_cents?: number | null;
}
interface ClientOption {
  id: string;
  full_name: string;
}

// Split a stored timestamp into date + time fields, using UTC parts so it
// round-trips with how the server stores them.
function splitUTC(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
  };
}

export function EditRentalForm({
  action,
  rental,
  cars,
  clients,
  currency,
  depositsEnabled,
  rules = [],
  storedDays = 0,
  storedExtrasCents = 0,
  canOverride = false,
  canRecordPayment = false,
  canRefund = false,
}: {
  action: (prev: EditState, formData: FormData) => Promise<EditState>;
  rental: any;
  cars: CarOption[];
  clients: ClientOption[];
  currency: string;
  depositsEnabled?: boolean;
  /** SEC-02 E2: inputs of the calculated price (rental-price.ts), computed on the server page. */
  rules?: PriceRule[];
  storedDays?: number;
  storedExtrasCents?: number;
  /** The user has `pricing.override` (else the price is read-only). */
  canOverride?: boolean;
  /** QA SEC-02-F D-3 (display only; the save re-checks): raising the deposit
   *  needs `payments.record`, lowering it needs `payments.refund`. */
  canRecordPayment?: boolean;
  canRefund?: boolean;
}) {
  const t = useT();
  const [state, formAction] = useActionState(action, {} as EditState);

  const p = splitUTC(rental.pickup_at);
  const r = splitUTC(rental.return_at);

  const [clientId, setClientId] = useState<string>(rental.client_id);
  const [carId, setCarId] = useState<string>(rental.vehicle_id);
  const [pickupDate, setPickupDate] = useState(p.date);
  const [returnDate, setReturnDate] = useState(rental.open_ended ? "" : r.date);
  const [openEnded, setOpenEnded] = useState(!!rental.open_ended);
  // BKG-03a: optional expected return of an open-ended rental (until then the car is blocked).
  const ex = rental.expected_return_at ? splitUTC(rental.expected_return_at) : null;
  const [expectedDate, setExpectedDate] = useState(ex ? ex.date : "");
  // SEC-02 E2: the price follows the CALCULATED price (same function as the
  // server) until a user with `pricing.override` types another one.
  const [dailyRate, setDailyRate] = useState("");
  const [rateTouched, setRateTouched] = useState(false);
  const [total, setTotal] = useState("");
  const [totalTouched, setTotalTouched] = useState(false);
  const [priceReason, setPriceReason] = useState("");

  const days = openEnded ? 0 : dayCount(pickupDate, returnDate);

  const stored = useMemo(
    () => ({
      vehicleId: String(rental.vehicle_id ?? ""),
      openEnded: !!rental.open_ended,
      days: storedDays,
      dailyCents: rental.daily_rate_cents,
      totalCents: rental.total_cents,
      discountCents: rental.discount_cents,
      extrasCents: storedExtrasCents,
    }),
    [rental, storedDays, storedExtrasCents]
  );
  const std = useMemo(() => {
    const car = cars.find((c) => c.id === carId);
    if (!car || car.id === stored.vehicleId) return { dailyCents: 0, totalCents: 0, effective: { daily: 0, weekly: null, monthly: null } };
    return standardRentalPrice({ rates: carRates(car), rules, vehicleId: car.id, pickupDate, days });
  }, [cars, carId, stored.vehicleId, rules, pickupDate, days]);
  const target = { vehicleId: carId, openEnded, days };
  const calc = editCalculatedPrice(stored, target, std);
  const rateCents = rateTouched ? Math.round((Number(dailyRate.replace(",", ".")) || 0) * 100) : calc.dailyCents;
  const autoTotalCents = editCalculatedPrice(stored, target, std, rateCents).totalCents;
  const totalCents = totalTouched && total.trim() !== "" ? Math.round((Number(total.replace(",", ".")) || 0) * 100) : autoTotalCents;
  const priceDiffers =
    canOverride && (calc.needsOverride || rateCents !== calc.dailyCents || (!openEnded && totalCents !== calc.totalCents));
  function resetToCalculated() {
    setRateTouched(false);
    setDailyRate("");
    setTotalTouched(false);
    setTotal("");
    setPriceReason("");
  }
  const lockedHelp = t("The price is calculated automatically from the car's prices. For a different price, ask the owner.");

  return (
    <form action={formAction} onSubmit={keepValues(formAction)} className="space-y-5">
      <input type="hidden" name="id" value={rental.id} />

      {/* Client */}
      <Card>
        <CardHeader>
          <CardTitle>{t("Client")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Select name="client_id" value={clientId} onChange={(e) => setClientId(e.target.value)} required>
            <option value="">{t("Select a client…")}</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.full_name}
              </option>
            ))}
          </Select>
        </CardContent>
      </Card>

      {/* Dates */}
      <Card>
        <CardHeader>
          <CardTitle>{t("Rental period")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{t("Pickup date")}</Label>
              <Input type="date" name="pickup_date" value={pickupDate} onChange={(e) => setPickupDate(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label>{t("Pickup time")}</Label>
              <Input type="time" name="pickup_time" defaultValue={p.time} />
            </div>
          </div>

          <label className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-3 text-sm font-medium">
            <input
              type="checkbox"
              name="open_ended"
              checked={openEnded}
              // QA-E-1: turning a fixed-price rental into an open-ended one drops
              // the agreed total — only with `pricing.override` (the server checks too).
              disabled={!canOverride && !rental.open_ended}
              onChange={(e) => setOpenEnded(e.target.checked)}
              className="h-4 w-4"
            />
            {t("Flexible — no set return date (open-ended)")}
          </label>
          {!canOverride && !rental.open_ended && (
            <p className="-mt-2 text-xs text-muted-foreground">{t("Only someone allowed to change prices can make this rental open-ended.")}</p>
          )}

          {openEnded && (
            <div className="space-y-3">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>{t("Expected return (optional)")}</Label>
                  <Input type="date" name="expected_return_date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>{t("Expected return time")}</Label>
                  <Input type="time" name="expected_return_time" defaultValue={ex ? ex.time : "18:00"} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("Without an expected return, this car is blocked for everyone — in the office and on the website — until it is returned.")}
              </p>
            </div>
          )}

          {!openEnded && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>{t("Return date")}</Label>
                <Input type="date" name="return_date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} required={!openEnded} />
              </div>
              <div className="space-y-1.5">
                <Label>{t("Return time")}</Label>
                <Input type="time" name="return_time" defaultValue={rental.open_ended ? "18:00" : r.time} />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Car */}
      <Card>
        <CardHeader>
          <CardTitle>{t("Car")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Select name="vehicle_id" value={carId} onChange={(e) => setCarId(e.target.value)} required>
            <option value="">{t("Select a car…")}</option>
            {cars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.make} {c.model} — {c.plate} ({formatMoney(c.daily_price_cents, currency)}{t("/day")})
              </option>
            ))}
          </Select>
          <p className="mt-2 text-xs text-muted-foreground">
            {t("If the car or dates clash with another booking, you'll get a warning when you save.")}
          </p>
        </CardContent>
      </Card>

      {/* Price */}
      <Card>
        <CardHeader>
          <CardTitle>{t("Price")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5">{t("Price per day ({currency})", { currency })}{!canOverride && <Lock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}</Label>
            <Input
              type="number"
              step="0.01"
              name="daily_rate"
              value={rateTouched ? dailyRate : String(calc.dailyCents / 100)}
              readOnly={!canOverride}
              aria-readonly={!canOverride}
              className={!canOverride ? "bg-muted" : undefined}
              onChange={(e) => {
                if (!canOverride) return;
                setRateTouched(true);
                setDailyRate(e.target.value);
              }}
              required
            />
            {!canOverride && openEnded && <p className="text-xs text-muted-foreground">{lockedHelp}</p>}
          </div>
          {!openEnded && (
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5">{t("Total ({currency})", { currency })}{!canOverride && <Lock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}</Label>
              <Input
                type="number"
                step="0.01"
                name="total"
                value={totalTouched ? total : String(autoTotalCents / 100)}
                readOnly={!canOverride}
                aria-readonly={!canOverride}
                className={!canOverride ? "bg-muted" : undefined}
                onChange={(e) => {
                  if (!canOverride) return;
                  setTotalTouched(true);
                  setTotal(e.target.value);
                }}
                placeholder="auto"
              />
              <p className="text-xs text-muted-foreground">
                {canOverride ? t("Extra or fewer days are charged at this rental's price per day. You can type another total.") : lockedHelp}
              </p>
            </div>
          )}
          {priceDiffers && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="price_reason">{t("Reason for the price change")}</Label>
              <Textarea
                id="price_reason"
                name="price_reason"
                value={priceReason}
                onChange={(e) => setPriceReason(e.target.value)}
                maxLength={PRICE_REASON_MAX}
                required
                rows={2}
              />
              <p className="text-xs text-muted-foreground">{t("Required. The owner sees it in the activity log.")}</p>
              {!calc.needsOverride && (
                <button type="button" onClick={resetToCalculated} className="min-h-11 text-sm font-semibold text-primary hover:underline">
                  {t("Use the calculated price ({p})", { p: formatMoney(openEnded ? calc.dailyCents : calc.totalCents, currency) + (openEnded ? t("/day") : "") })}
                </button>
              )}
            </div>
          )}
          {(depositsEnabled || rental.deposit_cents > 0) && (() => {
            const curDeposit = (rental.deposit_cents ?? 0) / 100;
            const locked = !canRecordPayment && !canRefund;
            return (
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1.5">
                  {t("Deposit ({currency})", { currency })}
                  {locked && <Lock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
                </Label>
                <Input
                  type="number"
                  step="0.01"
                  name="deposit"
                  defaultValue={rental.deposit_cents ? curDeposit.toString() : ""}
                  placeholder="0"
                  readOnly={locked}
                  aria-readonly={locked}
                  className={locked ? "bg-muted" : undefined}
                  min={canRefund ? 0 : curDeposit}
                  max={!canRecordPayment && canRefund ? curDeposit : undefined}
                />
                {locked ? (
                  <p className="text-xs text-muted-foreground">{t("Changing the deposit is done by the owner or a manager.")}</p>
                ) : !canRefund && curDeposit > 0 ? (
                  <p className="text-xs text-muted-foreground">{t("You can raise the deposit. Lowering it is done by the owner or a manager.")}</p>
                ) : null}
              </div>
            );
          })()}
          <div className="space-y-1.5">
            <Label>{t("Payment method")}</Label>
            <Select name="payment_method" defaultValue={rental.payment_method ?? "CASH"}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {t(m.label)}
                </option>
              ))}
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Notes */}
      <Card>
        <CardHeader>
          <CardTitle>{t("Notes")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Textarea name="notes" defaultValue={rental.notes ?? ""} />
        </CardContent>
      </Card>

      {state.error && <p className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700">{state.error}</p>}

      <div className="flex items-center gap-3">
        <SubmitButton>{t("Save changes")}</SubmitButton>
        <Link
          href={`/rentals/${rental.id}`}
          className="inline-flex h-10 items-center justify-center rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted"
        >
          {t("Cancel")}
        </Link>
      </div>
    </form>
  );
}
