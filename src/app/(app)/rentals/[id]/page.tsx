import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Car as CarIcon, User, FileText, Receipt as ReceiptIcon, Plane } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getBusiness } from "@/lib/business";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RentalStatusBadge, PaymentStatusBadge } from "@/components/status-badges";
import { RentalActions } from "./rental-actions";
import { RentalCondition, type Cond } from "@/components/rental-condition";
import {
  formatMoney,
  formatDate,
  formatDateTime,
  formatTime,
  rentalDays,
  remainingCents,
  effectiveStatus,
} from "@/lib/format";
import { PAYMENT_METHODS } from "@/lib/constants";
import { extrasSum, type ExtraItem } from "@/lib/extras";
import { getT } from "@/lib/i18n/server";
import { getPageCaps } from "@/lib/page-caps";
import { rentalHasMoney } from "@/lib/money-rules";
import { isPastDue } from "@/lib/availability";
import { telHref, waLink } from "@/lib/phone";
import { walkInDeclineWaText } from "@/lib/booking-requests";
import { dmyLocal } from "@/lib/request-ui";
import { WalkInNotice, type WalkInCustomer } from "./walk-in-notice";
import { memberNameLookup, recordedBy, type TeamMemberName } from "@/lib/recorded-by";

function methodLabel(m: string | null) {
  return PAYMENT_METHODS.find((x) => x.value === m)?.label ?? "—";
}

export default async function RentalDetailPage(props: { params: Promise<{ id: string }>; searchParams?: Promise<{ walkin?: string }> }) {
  const params = await props.params;
  const sp = (await props.searchParams) ?? {};
  const t = await getT();
  const business = await getBusiness();
  // AC13 / D1–D2: what this person may do here, decided once on the server.
  // Display only — every action below re-checks with authorize().
  const { can } = await getPageCaps();
  const currency = business?.currency ?? "EUR";
  const supabase = await createClient();

  const { data: rData } = await supabase
    .from("rentals")
    .select("*, vehicle:vehicles(id, make, model, plate, year), client:clients(id, full_name, phone, email)")
    .eq("id", params.id)
    .maybeSingle();
  if (!rData) notFound();
  const r = rData as any;

  const { data: pData } = await supabase
    .from("payments")
    .select("*")
    .eq("rental_id", r.id)
    .order("paid_at", { ascending: false });
  const payments = (pData ?? []) as any[];

  const { data: dData } = await supabase
    .from("deposit_transactions")
    .select("*")
    .eq("rental_id", r.id)
    .order("created_at", { ascending: false });
  const depositTx = (dData ?? []) as any[];

  // PAY-02: "Recorded by …" on each money line. created_by is filled by the
  // database (default auth.uid()); before migration 202612101300 is applied the
  // column is missing and every line shows "—". Names come from the team list
  // (members_read_team lets every member read it). If that read fails we show
  // "—" rather than wrongly calling someone a former member.
  let memberNames: Map<string, string | null> | null = null;
  if (payments.length > 0 || depositTx.length > 0) {
    const { data: mData, error: mErr } = await supabase
      .from("business_memberships")
      .select("user_id, name, email")
      .eq("business_id", r.business_id);
    if (!mErr) memberNames = memberNameLookup((mData ?? []) as TeamMemberName[]);
  }
  // QA-PAY02-3: when the person is unknown (lines recorded before PAY-02, or the
  // team list couldn't be read) the line is hidden instead of "Recorded by —".
  const recordedByText = (createdBy: unknown): string | null => {
    if (!memberNames) return null;
    const who = recordedBy(createdBy, memberNames, business?.owner_id ?? null);
    if (who.kind === "unknown") return null;
    const name =
      who.kind === "member"
        ? who.label
        : who.kind === "owner"
          ? t("the owner")
          : who.kind === "teammate"
            ? t("a team member")
            : t("a former team member");
    return t("Recorded by {name}", { name });
  };
  const depositHeld = r.deposit_cents ?? 0;
  const depositReturned = depositTx.filter((d) => d.kind === "return").reduce((s, d) => s + (d.amount_cents ?? 0), 0);
  const depositDeducted = depositTx.filter((d) => d.kind === "deduction").reduce((s, d) => s + (d.amount_cents ?? 0), 0);
  const depositOutstanding = Math.max(0, depositHeld - depositReturned - depositDeducted);

  const { data: condData } = await supabase
    .from("rental_conditions")
    .select("phase, fuel, odometer, notes, photos")
    .eq("rental_id", r.id);
  const conds = (condData ?? []) as any[];
  const findCond = (phase: string): Cond => {
    const c = conds.find((x) => x.phase === phase);
    if (!c) return { fuel: null, odometer: null, notes: null, photos: [] };
    return {
      fuel: c.fuel ?? null,
      odometer: c.odometer ?? null,
      notes: c.notes ?? null,
      photos: Array.isArray(c.photos) ? c.photos : [],
    };
  };

  // BKG-01b (mockup 3b): createRental redirects with &walkin=N when this office
  // booking declined online request(s) whose hold overlapped. Find them (same
  // car, declined as walk-in after this rental was created, overlapping dates;
  // RLS + business scope) to offer the prefilled Albanian WhatsApp.
  const walkInCount = /^\d{1,2}$/.test(sp.walkin ?? "") ? Number(sp.walkin) : 0;
  let walkInCustomers: WalkInCustomer[] = [];
  if (walkInCount > 0 && r.vehicle_id) {
    let q = supabase
      .from("booking_requests")
      .select("id, customer_name, phone, pickup_at, return_at")
      .eq("business_id", r.business_id)
      .eq("vehicle_id", r.vehicle_id)
      .eq("status", "declined")
      .eq("decline_kind", "walk_in")
      .gte("decided_at", r.created_at)
      .gt("return_at", r.pickup_at);
    if (!r.open_ended && r.return_at) q = q.lt("pickup_at", r.return_at);
    const { data: wk } = await q.order("decided_at", { ascending: false }).limit(10);
    const carName = r.vehicle ? `${r.vehicle.make} ${r.vehicle.model}` : "";
    walkInCustomers = ((wk ?? []) as any[]).map((w) => {
      const text = walkInDeclineWaText(carName, dmyLocal(w.pickup_at), dmyLocal(w.return_at));
      return { id: w.id, name: w.customer_name ?? "—", text, waHref: waLink(w.phone, text), callHref: telHref(w.phone) };
    });
  }

  const days = rentalDays(r.pickup_at, r.return_at);
  const openEnded = !!r.open_ended;
  const effStatus = effectiveStatus(r);
  const ongoing = openEnded && effStatus === "ACTIVE";
  const liveDays = ongoing ? rentalDays(r.pickup_at, new Date()) : days;
  const extraItems: ExtraItem[] = Array.isArray(r.extras) ? (r.extras as ExtraItem[]) : [];
  const extrasC = extrasSum(extraItems);
  const displayTotal = ongoing ? liveDays * (r.daily_rate_cents ?? 0) + extrasC : r.total_cents;
  const remaining = Math.max(0, displayTotal - (r.paid_cents ?? 0));
  const shortId = r.id.slice(0, 8).toUpperCase();
  // Same "has money" rule cancelRental uses for its second (rentals.void) check.
  const hasMoney = rentalHasMoney({
    paidCents: r.paid_cents,
    depositCents: r.deposit_cents,
    paymentRows: payments.length,
    depositMovements: depositTx.length,
  });

  return (
    <div className="space-y-6">
      <Link href="/rentals" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> {t("Back to rentals")}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">{t("Booking #{id}", { id: shortId })}</p>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="text-2xl font-semibold">
              {formatDate(r.pickup_at)} → {formatDate(r.return_at)}
            </h1>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <RentalStatusBadge status={effStatus} />
            <PaymentStatusBadge paid_cents={r.paid_cents} total_cents={displayTotal} />
            {openEnded && (
              <span className="inline-flex items-center rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
                {t("Open-ended")}
              </span>
            )}
            {ongoing && isPastDue(r) && (
              <span className="inline-flex items-center rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-medium text-rose-700">
                {t("Overdue")}
              </span>
            )}
          </div>
          {/* BKG-03a: until it is returned the car stays blocked, in the office and on the website. */}
          {ongoing && (
            <p className="mt-2 text-sm text-muted-foreground">
              {r.expected_return_at ? (
                t("Expected return {date} {time}", { date: formatDate(r.expected_return_at), time: formatTime(r.expected_return_at) })
              ) : (
                <>
                  {t("No expected return yet. This car is blocked until it is returned.")}{" "}
                  {can.rentals && (
                    <Link href={`/rentals/${r.id}/edit`} className="text-primary hover:underline">
                      {t("Set expected return")}
                    </Link>
                  )}
                </>
              )}
            </p>
          )}
        </div>
      </div>

      {walkInCount > 0 && <WalkInNotice count={walkInCount} customers={walkInCustomers} />}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Vehicle */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CarIcon className="h-4 w-4" /> {t("Vehicle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {r.vehicle && can.cars ? (
              <Link href={`/cars/${r.vehicle.id}`} className="hover:underline">
                <p className="font-medium">
                  {r.vehicle.make} {r.vehicle.model} {r.vehicle.year ? `· ${r.vehicle.year}` : ""}
                </p>
                <p className="text-sm text-muted-foreground">{r.vehicle.plate}</p>
              </Link>
            ) : r.vehicle ? (
              <div>
                <p className="font-medium">
                  {r.vehicle.make} {r.vehicle.model} {r.vehicle.year ? `· ${r.vehicle.year}` : ""}
                </p>
                <p className="text-sm text-muted-foreground">{r.vehicle.plate}</p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("Vehicle removed")}</p>
            )}
          </CardContent>
        </Card>

        {/* Client */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <User className="h-4 w-4" /> {t("Client")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {r.client && can.clients ? (
              <Link href={`/clients/${r.client.id}`} className="hover:underline">
                <p className="font-medium">{r.client.full_name}</p>
                <p className="text-sm text-muted-foreground">{r.client.phone ?? r.client.email ?? ""}</p>
              </Link>
            ) : r.client ? (
              <div>
                <p className="font-medium">{r.client.full_name}</p>
                <p className="text-sm text-muted-foreground">{r.client.phone ?? r.client.email ?? ""}</p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("Client removed")}</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Financial */}
      <Card>
        <CardHeader>
          <CardTitle>{t("Financial")}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Money label={t("Rate")} value={`${formatMoney(r.daily_rate_cents, currency)}${t("/day")}`} />
            <Money
              label={
                ongoing
                  ? t(liveDays === 1 ? "Running total ({n} day so far)" : "Running total ({n} days so far)", { n: liveDays })
                  : t(days === 1 ? "Total ({n} day)" : "Total ({n} days)", { n: days })
              }
              value={formatMoney(displayTotal, currency)}
            />
            <Money label={t("Paid:label")} value={formatMoney(r.paid_cents, currency)} />
            <Money label={t("Remaining")} value={formatMoney(remaining, currency)} highlight={remaining > 0} />
          </div>
          {extraItems.length > 0 && (
            <div className="mt-4 rounded-lg border border-border/70 bg-muted/40 p-4">
              <p className="mb-2 text-xs font-semibold text-muted-foreground">{t("Extras & fees")}</p>
              <div className="space-y-1">
                {extraItems.map((e, i) => (
                  <div key={i} className="flex items-center justify-between text-sm">
                    <span>
                      {e.name}
                      {e.kind === "per_day" ? ` · ${e.qty}× ${t("day")}` : e.qty > 1 ? ` · ${e.qty}×` : ""}
                    </span>
                    <span className="font-medium">{formatMoney(e.amount_cents, currency)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {depositHeld > 0 && (
            <div className="mt-4 rounded-lg border border-border/70 bg-muted/40 p-4">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Money label={t("Deposit held")} value={formatMoney(depositHeld, currency)} />
                {depositReturned > 0 && <Money label={t("Returned")} value={formatMoney(depositReturned, currency)} />}
                {depositDeducted > 0 && <Money label={t("Kept")} value={formatMoney(depositDeducted, currency)} />}
                <Money label={t("Still holding")} value={formatMoney(depositOutstanding, currency)} />
              </div>
              {depositOutstanding > 0 && can["payments.refund"] && (
                <p className="mt-3 text-xs text-muted-foreground">{t("Return it to the client, or keep part of it for damage/fuel/late — from Manage rental below.")}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Documents — generate & print branded PDFs for this rental. */}
      <Card>
        <CardHeader>
          <CardTitle>{t("Documents")}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className={`grid grid-cols-1 gap-2.5 ${can.finance ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
            <DocLink href={`/contract/${r.id}`} icon={FileText} label={t("Contract")} />
            {can.finance && <DocLink href={`/invoice/${r.id}`} icon={ReceiptIcon} label={t("Invoice")} />}
            <DocLink href={`/authorization/${r.id}`} icon={Plane} label={t("Cross-border authorization")} />
          </div>
        </CardContent>
      </Card>

      <RentalActions
        rentalId={r.id}
        vehicleId={r.vehicle?.id ?? ""}
        status={effStatus}
        clientPhone={r.client?.phone ?? null}
        remaining={remaining / 100}
        paid={(r.paid_cents ?? 0) / 100}
        depositOutstanding={depositOutstanding / 100}
        handedOver={!!r.handed_over_at}
        currency={currency}
        canRecordPayment={can["payments.record"]}
        canRefund={can["payments.refund"]}
        canCancel={!hasMoney || can["rentals.void"]}
        hasMoney={hasMoney}
      />

      {/* Car condition at pickup / return */}
      <RentalCondition rentalId={r.id} pickup={findCond("pickup")} ret={findCond("return")} />

      {/* Payments ledger (append-only: payments, refunds, corrections) */}
      {payments.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t("Payments")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {payments.map((p) => {
              const neg = (p.amount_cents ?? 0) < 0;
              const kindLabel =
                p.kind === "refund" ? t("Refund") : p.kind === "adjustment" ? t("Correction") : t("Payment");
              return (
                <div key={p.id} className="flex items-center justify-between gap-3 rounded-md border border-border p-3 text-sm">
                  <div className="min-w-0">
                    <p className={`font-semibold ${neg ? "text-rose-600" : ""}`}>{formatMoney(p.amount_cents, currency)}</p>
                    <p className="text-xs text-muted-foreground">
                      <span className={`font-medium ${neg ? "text-rose-600" : "text-foreground/70"}`}>{kindLabel}</span>
                      {" · "}{t(methodLabel(p.method))}
                      {p.note ? ` · ${p.note}` : ""}
                    </p>
                    {recordedByText(p.created_by) && <p className="mt-0.5 break-words text-xs text-muted-foreground">{recordedByText(p.created_by)}</p>}
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatDateTime(p.paid_at)}</span>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Deposit movements (returns / deductions) */}
      {depositTx.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t("Deposit movements")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {depositTx.map((d) => {
              const isReturn = d.kind === "return";
              return (
                <div key={d.id} className="flex items-center justify-between gap-3 rounded-md border border-border p-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold">{formatMoney(d.amount_cents, currency)}</p>
                    <p className="text-xs text-muted-foreground">
                      <span className={`font-medium ${isReturn ? "text-emerald-600" : "text-amber-600"}`}>
                        {isReturn ? t("Returned to client") : t("Kept (deduction)")}
                      </span>
                      {d.reason ? ` · ${d.reason}` : ""}
                    </p>
                    {recordedByText(d.created_by) && <p className="mt-0.5 break-words text-xs text-muted-foreground">{recordedByText(d.created_by)}</p>}
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatDateTime(d.created_at)}</span>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Booking meta + notes */}
      <Card>
        <CardHeader>
          <CardTitle>{t("Details")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <Row k={t("Pickup")} v={formatDateTime(r.pickup_at)} />
          {ongoing ? (
            <Row k={t("Return")} v={t("Open-ended — set when returned")} />
          ) : (
            <Row k={t("Return")} v={formatDateTime(r.return_at)} />
          )}
          {r.returned_at && <Row k={t("Returned")} v={formatDateTime(r.returned_at)} />}
          <Row k={t("Created")} v={formatDateTime(r.created_at)} />
          {r.notes && (
            <div className="rounded-md bg-muted p-3 text-muted-foreground">{r.notes}</div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function DocLink({ href, icon: Icon, label }: { href: string; icon: typeof FileText; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex flex-col items-center gap-2 rounded-xl border border-border p-4 text-center transition hover:border-primary/40 hover:bg-muted/50"
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="h-4 w-4" />
      </span>
      <span className="text-xs font-semibold leading-tight">{label}</span>
    </a>
  );
}

function Money({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-lg font-semibold ${highlight ? "text-rose-600" : ""}`}>{value}</p>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{k}</span>
      <span className="font-medium">{v}</span>
    </div>
  );
}
