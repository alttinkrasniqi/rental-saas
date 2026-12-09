"use client";

import { AlertTriangle, Lock } from "lucide-react";
import { LockLine } from "@/components/lock-line";
import { useEffect, useMemo, useState, useActionState } from "react";
import Link from "next/link";
import { differenceInCalendarDays } from "date-fns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/date-field";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/submit-button";
import { PAYMENT_METHODS } from "@/lib/constants";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createRental, type RentalFormState } from "./actions";
import { useT } from "@/lib/i18n/provider";
import { bestPrice, applicablePriceRule, effectiveRates, type PriceRule } from "@/lib/pricing";
import { defaultQty, extraAmount, type ExtraDef } from "@/lib/extras";
import { carRates, standardRentalPrice, totalForRate, PRICE_REASON_MAX } from "@/lib/rental-price";
import { checkPromoCode } from "@/app/(app)/marketing/promo-actions";
import { keepValues } from "@/components/keep-form-values";
import { walkInKey } from "@/lib/request-ui";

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
interface Booking {
  vehicle_id: string;
  pickup_at: string;
  return_at: string;
  client_name: string | null;
}

export function RentalForm({
  cars,
  rules,
  clients,
  bookings,
  extras,
  currency,
  depositsEnabled,
  preselectClientId,
  preselectVehicleId,
  presetPickupDate,
  presetReturnDate,
  canOverride = false,
  canRecordPayment = false,
}: {
  cars: CarOption[];
  rules: PriceRule[];
  clients: ClientOption[];
  bookings: Booking[];
  extras: ExtraDef[];
  currency: string;
  depositsEnabled?: boolean;
  preselectClientId?: string;
  preselectVehicleId?: string;
  presetPickupDate?: string;
  presetReturnDate?: string;
  /** SEC-02 E2: the user has `pricing.override` (else the price is read-only). */
  canOverride?: boolean;
  /** QA SEC-02-F D-3 (display only; createRental re-checks): a deposit or an
   *  upfront payment needs `payments.record`. */
  canRecordPayment?: boolean;
}) {
  const t = useT();
  const [state, formAction] = useActionState(createRental, {} as RentalFormState);

  const presetCar = cars.find((c) => c.id === preselectVehicleId);
  const [clientId, setClientId] = useState(preselectClientId ?? "");
  const [carId, setCarId] = useState(presetCar ? presetCar.id : "");
  const [pickupDate, setPickupDate] = useState(presetPickupDate ?? "");
  const [returnDate, setReturnDate] = useState(presetReturnDate ?? "");
  const [openEnded, setOpenEnded] = useState(false);
  // BKG-03a: optional expected return of an open-ended rental (until then the car is blocked).
  const [expectedDate, setExpectedDate] = useState("");
  const [dailyRate, setDailyRate] = useState(
    presetCar ? (presetCar.daily_price_cents / 100).toString() : ""
  );
  const [total, setTotal] = useState("");
  const [totalTouched, setTotalTouched] = useState(false);
  const [rateTouched, setRateTouched] = useState(false);
  const [priceReason, setPriceReason] = useState("");
  const [paid, setPaid] = useState("");
  const [promoInput, setPromoInput] = useState("");
  const [applied, setApplied] = useState<{ code: string; discount_type: "percent" | "fixed"; discount_value: number; min_total_cents: number | null } | null>(null);
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoErr, setPromoErr] = useState<string | null>(null);
  // Chosen extras: id -> { on, qty-as-string }.
  const [exSel, setExSel] = useState<Record<string, { on: boolean; qty: string }>>({});

  const days = useMemo(() => {
    if (openEnded || !pickupDate || !returnDate) return 0;
    const d = differenceInCalendarDays(new Date(returnDate), new Date(pickupDate));
    return Math.max(1, d);
  }, [pickupDate, returnDate, openEnded]);

  // Can we check car availability yet? Need a pickup date, plus a return date
  // (unless the rental is open-ended).
  const canCheck = !!pickupDate && (openEnded || !!returnDate);

  function bookingFor(id: string): { by: string | null } | null {
    if (!canCheck) return null;
    const selStart = new Date(`${pickupDate}T00:00:00`);
    const selEnd = openEnded
      ? expectedDate
        ? new Date(`${expectedDate}T23:59:59`)
        : new Date(8640000000000000)
      : new Date(`${returnDate}T23:59:59`);
    for (const b of bookings) {
      if (b.vehicle_id !== id) continue;
      const bStart = new Date(b.pickup_at);
      const bEnd = new Date(b.return_at);
      if (bStart < selEnd && bEnd > selStart) return { by: b.client_name };
    }
    return null;
  }

  // If the chosen car becomes unavailable after the dates change, unselect it.
  useEffect(() => {
    if (carId && bookingFor(carId)) setCarId("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickupDate, returnDate, openEnded, expectedDate]);

  // Auto-fill the daily rate with the car's effective rate for the pickup date
  // (base rate adjusted by any scheduled price rule), until the owner edits it.
  useEffect(() => {
    if (!carId || rateTouched) return;
    const car = cars.find((c) => c.id === carId);
    if (!car) return;
    const rule = pickupDate ? applicablePriceRule(rules, carId, pickupDate) : null;
    const eff = effectiveRates(
      { daily: car.daily_price_cents, weekly: car.weekly_price_cents ?? null, monthly: car.monthly_price_cents ?? null },
      rule
    );
    setDailyRate((eff.daily / 100).toString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carId, pickupDate]);

  function selectCar(id: string) {
    setCarId(id);
  }

  function toggleExtra(e: ExtraDef, on: boolean) {
    setExSel((prev) => ({
      ...prev,
      [e.id]: { on, qty: on ? (prev[e.id]?.qty || String(defaultQty(e.kind, days))) : (prev[e.id]?.qty ?? "") },
    }));
  }
  function setExtraQty(id: string, qty: string) {
    setExSel((prev) => ({ ...prev, [id]: { on: prev[id]?.on ?? true, qty } }));
  }

  const rateNum = Number(dailyRate.replace(",", ".")) || 0;
  const activeRule = carId && pickupDate ? applicablePriceRule(rules, carId, pickupDate) : null;
  const ruleText = activeRule
    ? activeRule.adjust_type === "percent"
      ? `${activeRule.adjust_value > 0 ? "+" : ""}${activeRule.adjust_value}%`
      : `${formatMoney(activeRule.adjust_value, currency)}${t("/day")}`
    : "";
  const priceInfo = useMemo(() => {
    if (openEnded || days <= 0 || rateNum <= 0) return null;
    const car = cars.find((c) => c.id === carId);
    const eff = car
      ? effectiveRates(
          { daily: car.daily_price_cents, weekly: car.weekly_price_cents ?? null, monthly: car.monthly_price_cents ?? null },
          carId && pickupDate ? applicablePriceRule(rules, carId, pickupDate) : null
        )
      : { daily: 0, weekly: null, monthly: null };
    return bestPrice(days, Math.round(rateNum * 100), eff.weekly ?? 0, eff.monthly ?? 0);
  }, [days, rateNum, carId, pickupDate, openEnded, cars, rules]);
  const computedTotal = priceInfo ? priceInfo.cents / 100 : days > 0 ? days * rateNum : 0;
  const tieredUsed = !!priceInfo && (priceInfo.months > 0 || priceInfo.weeks > 0);
  const breakdown = priceInfo
    ? [
        priceInfo.months ? t(priceInfo.months === 1 ? "{n} month" : "{n} months", { n: priceInfo.months }) : null,
        priceInfo.weeks ? t(priceInfo.weeks === 1 ? "{n} week" : "{n} weeks", { n: priceInfo.weeks }) : null,
        priceInfo.days ? t(priceInfo.days === 1 ? "{n} day" : "{n} days", { n: priceInfo.days }) : null,
      ].filter(Boolean).join(" + ")
    : "";
  // SEC-02 E2: the calculated (standard) price — the same function the server uses.
  const std = useMemo(() => {
    const car = cars.find((c) => c.id === carId);
    if (!car || !pickupDate) return null;
    return standardRentalPrice({ rates: carRates(car), rules, vehicleId: car.id, pickupDate, days });
  }, [cars, carId, pickupDate, days, rules]);
  const typedRateCents = Math.round(rateNum * 100);
  const typedTotalCents =
    totalTouched && total.trim() !== ""
      ? Math.round((Number(total.replace(",", ".")) || 0) * 100)
      : std
      ? totalForRate(days, typedRateCents, std.effective)
      : Math.round(computedTotal * 100);
  const priceDiffers =
    canOverride && !!std && (typedRateCents !== std.dailyCents || (!openEnded && typedTotalCents !== std.totalCents));
  function resetToCalculated() {
    if (!std) return;
    setDailyRate((std.dailyCents / 100).toString());
    setRateTouched(false);
    setTotal("");
    setTotalTouched(false);
    setPriceReason("");
  }
  const effectiveTotal = totalTouched ? Number(total.replace(",", ".")) || 0 : computedTotal;
  const totalCentsNow = Math.round(effectiveTotal * 100);
  const belowMin = !!applied && applied.min_total_cents != null && totalCentsNow < applied.min_total_cents;
  const discountCents =
    applied && !openEnded && !belowMin
      ? Math.max(0, Math.min(applied.discount_type === "percent" ? Math.round((totalCentsNow * applied.discount_value) / 100) : applied.discount_value, totalCentsNow))
      : 0;

  // Extras selected, with per-line amounts (snapshot shape stored on the rental).
  const extrasItems = useMemo(
    () =>
      extras
        .filter((e) => exSel[e.id]?.on)
        .map((e) => {
          const qty = Math.max(0, Number(exSel[e.id]?.qty ?? "") || 0);
          // The server prices extras from the catalog by id (known issue #52); the rest is the preview.
          return { id: e.id, name: e.name, kind: e.kind, unit_cents: e.unit_cents, qty, amount_cents: extraAmount(e.kind, e.unit_cents, qty) };
        })
        .filter((x) => x.amount_cents > 0),
    [extras, exSel]
  );
  const extrasCents = extrasItems.reduce((s, x) => s + x.amount_cents, 0);

  const finalCents = Math.max(0, totalCentsNow - discountCents);
  const grandCents = finalCents + extrasCents;
  const paidNum = Number(paid.replace(",", ".")) || 0;
  const paidCents = Math.round(paidNum * 100);
  const remainingCents = Math.max(0, grandCents - paidCents);

  async function applyPromo() {
    const code = promoInput.trim();
    if (!code) return;
    setPromoBusy(true);
    setPromoErr(null);
    const r = await checkPromoCode(code, Math.round(effectiveTotal * 100));
    setPromoBusy(false);
    if (r.ok) {
      setApplied({ code: r.code!, discount_type: r.discount_type!, discount_value: r.discount_value!, min_total_cents: r.min_total_cents ?? null });
    } else {
      setApplied(null);
      setPromoErr(r.error || t("Code not found."));
    }
  }
  function removePromo() {
    setApplied(null);
    setPromoInput("");
    setPromoErr(null);
  }

  const selectedCar = cars.find((c) => c.id === carId);
  const selectedClient = clients.find((c) => c.id === clientId);

  // BKG-01b (PDR-0007 §2, mockup 3a): an online request holds this car for
  // these dates. The warning (and its "continue" button) belongs to the car and
  // dates that were checked; changing them hides it and the next save checks
  // again on the server.
  const [submittedKey, setSubmittedKey] = useState<string | null>(null);
  const currentKey = walkInKey({ carId, pickupDate, returnDate, openEnded });
  const showHoldConflict = !!state.holdConflict && submittedKey === currentKey;

  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        setSubmittedKey(currentKey);
        keepValues(formAction)(e);
      }}
      className="grid gap-6 lg:grid-cols-3"
    >
      <div className="space-y-5 lg:col-span-2">
        {/* 1. Client */}
        <Card>
          <CardHeader>
            <CardTitle>{t("1 · Client")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Select name="client_id" value={clientId} onChange={(e) => setClientId(e.target.value)} required>
              <option value="">{t("Select a client…")}</option>
              <option value="__new__">{t("➕ Add a new client")}</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </Select>
            {clientId === "__new__" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>{t("New client name")}</Label>
                  <Input name="new_client_name" placeholder="John Smith" />
                </div>
                <div className="space-y-1.5">
                  <Label>{t("Phone")}</Label>
                  <Input name="new_client_phone" placeholder="+383 4X XXX XXX" />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>{t("Email (for the confirmation)")}</Label>
                  <Input type="email" name="new_client_email" placeholder="klienti@example.com" />
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* 2. Dates */}
        <Card>
          <CardHeader>
            <CardTitle>{t("2 · Rental period")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>{t("Pickup date")}</Label>
                <DateField name="pickup_date" value={pickupDate} onChange={setPickupDate} required />
              </div>
              <div className="space-y-1.5">
                <Label>{t("Pickup time")}</Label>
                <Input type="time" name="pickup_time" defaultValue="09:00" />
              </div>
            </div>

            <label className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-3 text-sm font-medium">
              <input
                type="checkbox"
                name="open_ended"
                checked={openEnded}
                onChange={(e) => setOpenEnded(e.target.checked)}
                className="h-4 w-4"
              />
              {t("Flexible — no set return date (open-ended)")}
            </label>

            {openEnded ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  {t("The car stays out until you mark it returned. The total adds up automatically, one day at a time, from the pickup date.")}
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>{t("Expected return (optional)")}</Label>
                    <DateField name="expected_return_date" value={expectedDate} onChange={setExpectedDate} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>{t("Expected return time")}</Label>
                    <Input type="time" name="expected_return_time" defaultValue="18:00" />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("Without an expected return, this car is blocked for everyone — in the office and on the website — until it is returned.")}
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>{t("Return date")}</Label>
                  <DateField name="return_date" value={returnDate} onChange={setReturnDate} required={!openEnded} />
                </div>
                <div className="space-y-1.5">
                  <Label>{t("Return time")}</Label>
                  <Input type="time" name="return_time" defaultValue="18:00" />
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* 3. Car (with availability for the chosen dates) */}
        <Card>
          <CardHeader>
            <CardTitle>{t("3 · Car")}</CardTitle>
          </CardHeader>
          <CardContent>
            {cars.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("You have no cars yet.")}{" "}
                <Link href="/cars/new" className="text-primary hover:underline">
                  {t("Add a car first")}
                </Link>
                .
              </p>
            ) : !canCheck ? (
              <p className="text-sm text-muted-foreground">
                {t("Choose your dates above and the free cars will appear here.")}
              </p>
            ) : (
              <div className="space-y-2">
                {cars.map((c) => {
                  const booked = bookingFor(c.id);
                  const selected = carId === c.id;
                  return (
                    <button
                      type="button"
                      key={c.id}
                      disabled={!!booked}
                      onClick={() => selectCar(c.id)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-md border p-3 text-left transition-colors",
                        selected ? "border-primary ring-2 ring-primary/30" : "border-input",
                        booked ? "cursor-not-allowed opacity-60" : "hover:bg-muted"
                      )}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {c.make} {c.model} <span className="text-muted-foreground">{c.plate}</span>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatMoney(c.daily_price_cents, currency)}{t("/day")}
                          {c.weekly_price_cents ? ` · ${formatMoney(c.weekly_price_cents, currency)}${t("/week")}` : ""}
                          {c.monthly_price_cents ? ` · ${formatMoney(c.monthly_price_cents, currency)}${t("/month")}` : ""}
                        </p>
                      </div>
                      {booked ? (
                        <span className="shrink-0 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-medium text-rose-700">
                          {t("Booked")}{booked.by ? ` · ${booked.by}` : ""}
                        </span>
                      ) : (
                        <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                          {t("Available")}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            <input type="hidden" name="vehicle_id" value={carId} />
          </CardContent>
        </Card>

        {/* 4. Money */}
        <Card>
          <CardHeader>
            <CardTitle>{t("4 · Price & payment")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5">{t("Price per day ({currency})", { currency })}{!canOverride && <Lock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}</Label>
              <Input
                type="number"
                step="0.01"
                name="daily_rate"
                value={dailyRate}
                readOnly={!canOverride}
                aria-readonly={!canOverride}
                className={!canOverride ? "bg-muted" : undefined}
                onChange={(e) => {
                  if (!canOverride) return;
                  setDailyRate(e.target.value);
                  setRateTouched(true);
                }}
                placeholder="60"
                required
              />
              {activeRule && !rateTouched && (
                <p className="text-xs font-medium text-amber-700">
                  {t("Price rule applied")}: {ruleText}
                  {activeRule.label ? ` · ${activeRule.label}` : ""}
                </p>
              )}
            </div>
            {!openEnded && (
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1.5">{t("Total ({currency})", { currency })}{!canOverride && <Lock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}</Label>
                <Input
                  type="number"
                  step="0.01"
                  name="total"
                  value={totalTouched ? total : computedTotal ? String(computedTotal) : ""}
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
                {!canOverride ? (
                  <p className="text-xs text-muted-foreground">{t("The price is calculated automatically from the car's prices. For a different price, ask the owner.")}</p>
                ) : tieredUsed && !totalTouched ? (
                  <p className="text-xs font-medium text-emerald-700">{t("Best rate: {b}", { b: breakdown })}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">{t("Leave as-is for {n} × daily rate, or type a custom total.", { n: days || 0 })}</p>
                )}
              </div>
            )}
            {!canOverride && openEnded && (
              <p className="text-xs text-muted-foreground sm:col-span-2">{t("The price is calculated automatically from the car's prices. For a different price, ask the owner.")}</p>
            )}
            {priceDiffers && std && (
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
                <button type="button" onClick={resetToCalculated} className="min-h-11 text-sm font-semibold text-primary hover:underline">
                  {t("Use the calculated price ({p})", { p: formatMoney(openEnded ? std.dailyCents : std.totalCents, currency) + (openEnded ? t("/day") : "") })}
                </button>
              </div>
            )}
            {depositsEnabled && canRecordPayment && (
              <div className="space-y-1.5">
                <Label>{t("Deposit ({currency})", { currency })}</Label>
                <Input type="number" step="0.01" name="deposit" placeholder="0" />
              </div>
            )}
            {!canRecordPayment && (
              <LockLine className="sm:col-span-2">{t("Payments and deposits are recorded by the owner or a manager.")}</LockLine>
            )}
            {canRecordPayment && (
            <>
            <div className="space-y-1.5">
              <Label>{t("Amount paid now ({currency})", { currency })}</Label>
              <Input
                type="number"
                step="0.01"
                name="paid"
                value={paid}
                onChange={(e) => setPaid(e.target.value)}
                placeholder="0"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>{t("Payment method")}</Label>
              <Select name="payment_method" defaultValue="CASH">
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {t(m.label)}
                  </option>
                ))}
              </Select>
            </div>
            </>
            )}

            {!openEnded && (
              <div className="space-y-1.5 sm:col-span-2">
                <Label>{t("Discount code")}</Label>
                {applied ? (
                  <div className="flex items-center justify-between gap-3 rounded-md border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2">
                    <span className="text-sm font-medium text-emerald-800">
                      <span className="font-mono font-bold">{applied.code}</span>{" "}
                      {belowMin ? (
                        <span className="text-amber-700">· {t("below minimum")}</span>
                      ) : (
                        <span>· −{formatMoney(discountCents, currency)}</span>
                      )}
                    </span>
                    <button type="button" onClick={removePromo} className="text-xs font-semibold text-muted-foreground hover:text-foreground">
                      {t("Remove")}
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Input
                      value={promoInput}
                      onChange={(e) => { setPromoInput(e.target.value); setPromoErr(null); }}
                      placeholder="VERA25"
                      className="uppercase"
                    />
                    <button
                      type="button"
                      onClick={applyPromo}
                      disabled={promoBusy || !promoInput.trim()}
                      className="inline-flex h-10 shrink-0 items-center rounded-md border border-input bg-card px-4 text-sm font-semibold hover:bg-muted disabled:opacity-50"
                    >
                      {promoBusy ? "…" : t("Apply")}
                    </button>
                  </div>
                )}
                {promoErr && <p className="text-xs text-rose-600">{t(promoErr)}</p>}
              </div>
            )}
            <input type="hidden" name="promo_code" value={applied && !belowMin ? applied.code : ""} />
            <input type="hidden" name="extras_json" value={JSON.stringify(extrasItems)} />
          </CardContent>
        </Card>

        {/* 5. Extras & fees */}
        {extras.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>{t("5 · Extras & fees")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {extras.map((e) => {
                const sel = exSel[e.id];
                const on = !!sel?.on;
                const qty = Math.max(0, Number(sel?.qty ?? "") || 0);
                const amount = on ? extraAmount(e.kind, e.unit_cents, qty) : 0;
                return (
                  <div key={e.id} className="rounded-md border border-input p-3">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={on}
                        onChange={(ev) => toggleExtra(e, ev.target.checked)}
                      />
                      <span className="text-sm font-medium">{e.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatMoney(e.unit_cents, currency)}
                        {e.kind === "per_day" ? t("/day") : ""}
                      </span>
                      {on && <span className="ml-auto text-sm font-semibold">{formatMoney(amount, currency)}</span>}
                    </label>
                    {on && (
                      <div className="mt-2 flex items-center gap-2 pl-6">
                        <Label className="text-xs text-muted-foreground">
                          {e.kind === "per_day" ? t("Days") : t("Quantity")}
                        </Label>
                        <Input
                          type="number"
                          min="1"
                          step="1"
                          value={sel?.qty ?? ""}
                          onChange={(ev) => setExtraQty(e.id, ev.target.value)}
                          className="h-8 w-24"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>{t("Notes (optional)")}</CardTitle>
          </CardHeader>
          <CardContent>
            <Textarea name="notes" placeholder={t("Anything to remember about this rental")} />
          </CardContent>
        </Card>
      </div>

      {/* Summary */}
      <div className="lg:col-span-1">
        <div className="lg:sticky lg:top-6">
          <Card>
            <CardHeader>
              <CardTitle>{t("Summary")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <SummaryRow label={t("Client")} value={clientId === "__new__" ? t("New client") : selectedClient?.full_name ?? "—"} />
              <SummaryRow label={t("Duration")} value={openEnded ? t("Open-ended") : days ? t(days === 1 ? "{n} day" : "{n} days", { n: days }) : "—"} />
              <SummaryRow
                label={t("Car")}
                value={selectedCar ? `${selectedCar.make} ${selectedCar.model}` : "—"}
              />
              {selectedCar && <p className="-mt-2 text-xs text-muted-foreground">{selectedCar.plate}</p>}
              <div className="border-t border-border" />
              <SummaryRow label={t("Rate")} value={rateNum ? `${formatMoney(rateNum * 100, currency)}${t("/day")}` : "—"} />
              {openEnded ? (
                <>
                  {extrasCents > 0 && <SummaryRow label={t("Extras")} value={formatMoney(extrasCents, currency)} />}
                  <SummaryRow label={t("Total")} value={t("Adds up daily")} strong />
                </>
              ) : (
                <>
                  {discountCents > 0 && (
                    <>
                      <SummaryRow label={t("Subtotal")} value={formatMoney(totalCentsNow, currency)} />
                      <SummaryRow label={`${t("Discount")} · ${applied?.code}`} value={`−${formatMoney(discountCents, currency)}`} />
                    </>
                  )}
                  {extrasCents > 0 && <SummaryRow label={t("Extras")} value={formatMoney(extrasCents, currency)} />}
                  <SummaryRow label={t("Total")} value={formatMoney(grandCents, currency)} strong />
                </>
              )}
              {tieredUsed && !totalTouched && breakdown && (
                <p className="-mt-2 text-xs text-emerald-700">{t("Best rate")} · {breakdown}</p>
              )}
              <SummaryRow label={t("Paid:label")} value={formatMoney(paidCents, currency)} />
              {!openEnded && <SummaryRow label={t("Remaining")} value={formatMoney(remainingCents, currency)} strong />}

              {state.error && !state.holdConflict && (
                <p className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700">{state.error}</p>
              )}
              {showHoldConflict ? (
                <>
                  <div role="alert" className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {state.error}
                      <span className="mt-1 block text-xs">
                        {t("After saving, you'll get a ready WhatsApp message for the online customer.")}
                      </span>
                    </span>
                  </div>
                  <SubmitButton name="walk_in_confirmed" value="1" className="mt-2 min-h-11 w-full">
                    {t("Book and decline the online request")}
                  </SubmitButton>
                  <button
                    type="button"
                    onClick={() => setCarId("")}
                    className="min-h-11 w-full rounded-md text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {t("Choose another car")}
                  </button>
                </>
              ) : (
                <SubmitButton className="mt-2 w-full">{t("Confirm rental")}</SubmitButton>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </form>
  );
}

function SummaryRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className={strong ? "font-semibold" : "font-medium"}>{value}</span>
    </div>
  );
}
