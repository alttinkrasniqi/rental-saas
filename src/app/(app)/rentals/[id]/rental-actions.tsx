"use client";

import Link from "next/link";
import { useState, useActionState } from "react";
import { Phone, CreditCard, CheckCircle2, CalendarClock, XCircle, Pencil, Undo2, ShieldMinus, ClipboardCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { PAYMENT_METHODS } from "@/lib/constants";
import { recordPayment, recordRefund, moveDeposit, markReturned, extendRental, cancelRental, type RentalFormState } from "../actions";
import { useT } from "@/lib/i18n/provider";
import { keepValues } from "@/components/keep-form-values";
import { LockLine } from "@/components/lock-line";

type Panel = "payment" | "refund" | "deposit-return" | "deposit-deduct" | "return" | "extend" | "cancel" | null;

const DEDUCT_REASONS = [
  { value: "Dëmtim", label: "Damage" },
  { value: "Karburant", label: "Fuel" },
  { value: "Vonesë", label: "Late return" },
  { value: "Tjetër", label: "Other" },
];

export function RentalActions({
  rentalId,
  vehicleId,
  status,
  clientPhone,
  remaining,
  paid,
  depositOutstanding,
  handedOver,
  currency,
  canRecordPayment = false,
  canRefund = false,
  canCancel = false,
  hasMoney = false,
}: {
  rentalId: string;
  vehicleId: string;
  status: string;
  clientPhone: string | null;
  remaining: number;
  paid: number;
  depositOutstanding: number;
  handedOver: boolean;
  currency: string;
  // AC13 / D1–D2: computed on the server (getPageCaps). Display only — each
  // action checks again; a hidden button is never the security check.
  canRecordPayment?: boolean;
  canRefund?: boolean;
  /** false = the rental has money on it and this person can't void it → explain instead. */
  canCancel?: boolean;
  /** Payments, a deposit or deposit movements exist — the refund is recorded separately. */
  hasMoney?: boolean;
}) {
  const t = useT();
  const [panel, setPanel] = useState<Panel>(null);
  const [extendState, extendAction] = useActionState(extendRental, {} as RentalFormState);

  const isOpen = status === "ACTIVE" || status === "RESERVED";
  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Manage rental")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {isOpen && !handedOver && (
            <Link
              href={`/rentals/${rentalId}/handover?phase=pickup`}
              className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              <ClipboardCheck className="h-4 w-4" /> {t("Hand over car")}
            </Link>
          )}
          {isOpen && handedOver && (
            <Link
              href={`/rentals/${rentalId}/handover?phase=return`}
              className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              <ClipboardCheck className="h-4 w-4" /> {t("Return car")}
            </Link>
          )}
          <Link
            href={`/rentals/${rentalId}/edit`}
            className="inline-flex h-10 items-center gap-2 rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted"
          >
            <Pencil className="h-4 w-4" /> {t("Edit")}
          </Link>
          {canRecordPayment && remaining > 0 && (
            <Button type="button" variant="outline" onClick={() => toggle("payment")}>
              <CreditCard className="h-4 w-4" /> {t("Record payment")}
            </Button>
          )}
          {canRefund && paid > 0 && (
            <Button type="button" variant="outline" onClick={() => toggle("refund")}>
              <Undo2 className="h-4 w-4" /> {t("Refund / correction")}
            </Button>
          )}
          {canRefund && depositOutstanding > 0 && (
            <Button type="button" variant="outline" onClick={() => toggle("deposit-return")}>
              <Undo2 className="h-4 w-4" /> {t("Return deposit")}
            </Button>
          )}
          {canRefund && depositOutstanding > 0 && (
            <Button type="button" variant="outline" onClick={() => toggle("deposit-deduct")}>
              <ShieldMinus className="h-4 w-4" /> {t("Deduct from deposit")}
            </Button>
          )}
          {isOpen && (
            <Button type="button" variant="outline" onClick={() => toggle("return")}>
              <CheckCircle2 className="h-4 w-4" /> {t("Mark returned")}
            </Button>
          )}
          {isOpen && (
            <Button type="button" variant="outline" onClick={() => toggle("extend")}>
              <CalendarClock className="h-4 w-4" /> {t("Extend")}
            </Button>
          )}
          {clientPhone && (
            <a
              href={`tel:${clientPhone}`}
              className="inline-flex h-10 items-center gap-2 rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted"
            >
              <Phone className="h-4 w-4" /> {t("Call client")}
            </a>
          )}
        </div>

        {panel === "payment" && (
          <form action={recordPayment} onSubmit={keepValues(recordPayment)} className="grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2">
            <input type="hidden" name="rental_id" value={rentalId} />
            <div className="space-y-1.5">
              <Label>{t("Amount ({currency})", { currency })}</Label>
              <Input type="number" step="0.01" name="amount" placeholder={String(remaining)} required />
            </div>
            <div className="space-y-1.5">
              <Label>{t("Method")}</Label>
              <Select name="method" defaultValue="CASH">
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {t(m.label)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>{t("Date received")}</Label>
              <Input type="date" name="paid_on" defaultValue={new Date().toISOString().slice(0, 10)} />
              <p className="text-xs text-muted-foreground">{t("The day the money came in — counts toward that month's revenue.")}</p>
            </div>
            <div className="sm:col-span-2">
              <SubmitButton>{t("Save payment")}</SubmitButton>
            </div>
          </form>
        )}

        {panel === "refund" && (
          <form action={recordRefund} onSubmit={keepValues(recordRefund)} className="grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2">
            <input type="hidden" name="rental_id" value={rentalId} />
            <div className="space-y-1.5">
              <Label>{t("Amount ({currency})", { currency })}</Label>
              <Input type="number" step="0.01" name="amount" placeholder={String(paid)} required />
            </div>
            <div className="space-y-1.5">
              <Label>{t("Type")}</Label>
              <Select name="kind" defaultValue="refund">
                <option value="refund">{t("Refund (money back)")}</option>
                <option value="adjustment">{t("Correction")}</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t("Method")}</Label>
              <Select name="method" defaultValue="CASH">
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {t(m.label)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t("Date")}</Label>
              <Input type="date" name="paid_on" defaultValue={new Date().toISOString().slice(0, 10)} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>{t("Note (optional)")}</Label>
              <Input type="text" name="note" placeholder={t("e.g. cancelled early")} />
            </div>
            <div className="sm:col-span-2">
              <SubmitButton>{t("Save")}</SubmitButton>
            </div>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              {t("This adds a new line to the history and lowers the amount collected — it never edits a past payment.")}
            </p>
          </form>
        )}

        {panel === "deposit-return" && (
          <form action={moveDeposit} onSubmit={keepValues(moveDeposit)} className="grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2">
            <input type="hidden" name="rental_id" value={rentalId} />
            <input type="hidden" name="kind" value="return" />
            <div className="space-y-1.5">
              <Label>{t("Amount ({currency})", { currency })}</Label>
              <Input type="number" step="0.01" name="amount" placeholder={String(depositOutstanding)} defaultValue={String(depositOutstanding)} required />
            </div>
            <div className="flex items-end">
              <SubmitButton>{t("Return to client")}</SubmitButton>
            </div>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              {t("Give the deposit (or what's left of it) back to the client.")}
            </p>
          </form>
        )}

        {panel === "deposit-deduct" && (
          <form action={moveDeposit} onSubmit={keepValues(moveDeposit)} className="grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2">
            <input type="hidden" name="rental_id" value={rentalId} />
            <input type="hidden" name="kind" value="deduction" />
            <div className="space-y-1.5">
              <Label>{t("Amount ({currency})", { currency })}</Label>
              <Input type="number" step="0.01" name="amount" placeholder={String(depositOutstanding)} required />
            </div>
            <div className="space-y-1.5">
              <Label>{t("Reason")}</Label>
              <Select name="reason" defaultValue="Dëmtim">
                {DEDUCT_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {t(r.label)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="sm:col-span-2">
              <SubmitButton>{t("Keep from deposit")}</SubmitButton>
            </div>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              {t("Keep part of the deposit for damage, fuel or a late return. Back it up with the car-condition photos above.")}
            </p>
          </form>
        )}

        {panel === "return" && (
          <form action={markReturned} onSubmit={keepValues(markReturned)} className="grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2">
            <input type="hidden" name="rental_id" value={rentalId} />
            <input type="hidden" name="vehicle_id" value={vehicleId} />
            <div className="space-y-1.5">
              <Label>{t("Return mileage (optional)")}</Label>
              <Input type="number" name="return_mileage" placeholder="e.g. 121500" />
            </div>
            <div className="flex items-end">
              <SubmitButton>{t("Confirm return")}</SubmitButton>
            </div>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              {t("This completes the rental and marks the car available again.")}
            </p>
          </form>
        )}

        {panel === "extend" && (
          <form action={extendAction} onSubmit={keepValues(extendAction)} className="grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2">
            <input type="hidden" name="rental_id" value={rentalId} />
            <input type="hidden" name="vehicle_id" value={vehicleId} />
            <div className="space-y-1.5">
              <Label>{t("New return date")}</Label>
              <Input type="date" name="return_date" required />
            </div>
            <div className="space-y-1.5">
              <Label>{t("New return time")}</Label>
              <Input type="time" name="return_time" defaultValue="18:00" />
            </div>
            {extendState.error && (
              <p className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700 sm:col-span-2">
                {extendState.error}
              </p>
            )}
            <div className="sm:col-span-2">
              <SubmitButton>{t("Extend rental")}</SubmitButton>
            </div>
          </form>
        )}

        {status !== "CANCELLED" && status !== "COMPLETED" && !canCancel && (
          <LockLine>{t("Has payments — cancelling is done by the owner or a manager.")}</LockLine>
        )}
        {status !== "CANCELLED" && status !== "COMPLETED" && canCancel && panel !== "cancel" && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => toggle("cancel")}
              className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-rose-600 hover:underline"
            >
              <XCircle className="h-4 w-4" /> {t("Cancel rental")}
            </button>
          </div>
        )}

        {/* DAT-01 2a: cancelling keeps the booking and its history; a reason is required. */}
        {status !== "CANCELLED" && status !== "COMPLETED" && canCancel && panel === "cancel" && (
          <form
            action={cancelRental}
            onSubmit={(e) => {
              if (!window.confirm(t("Cancel this rental? The booking stays in your records as cancelled and the car becomes free."))) e.preventDefault();
            }}
            className="grid gap-3 rounded-md border border-border p-4"
          >
            <input type="hidden" name="id" value={rentalId} />
            <div className="space-y-1.5">
              <Label htmlFor="cancel-reason">{t("Reason for cancelling")}</Label>
              <Textarea id="cancel-reason" name="reason" required maxLength={500} placeholder={t("e.g. the client changed plans")} />
            </div>
            <p className="text-xs text-muted-foreground">
              {t("Nothing is deleted — the booking stays in your records as cancelled.")}
            </p>
            {hasMoney && (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                {t("This booking has payments or a deposit. Cancelling doesn't return any money by itself — if you give money back, record the refund separately.")}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <SubmitButton variant="destructive">{t("Cancel rental")}</SubmitButton>
              <Button type="button" variant="ghost" onClick={() => setPanel(null)}>
                {t("Keep the rental")}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
