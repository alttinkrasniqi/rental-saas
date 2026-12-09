import Link from "next/link";
import { startOfDay, endOfDay, startOfWeek, endOfWeek, startOfMonth, endOfMonth } from "date-fns";
import { X, Inbox, ChevronRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getBusiness } from "@/lib/business";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { ClipboardList } from "lucide-react";
import { RentalsList } from "./rentals-list";
import { RentalRequests } from "./rental-requests";
import { remainingCents, effectiveStatus } from "@/lib/format";
import { isPastDue } from "@/lib/availability";
import { getT } from "@/lib/i18n/server";
import { getPageCaps } from "@/lib/page-caps";
import type { RentalStatus } from "@/lib/types";

const WEEK_OPTS = { weekStartsOn: 1 as const };
const STATUSES = ["ACTIVE", "RESERVED", "COMPLETED", "CANCELLED"];

export default async function RentalsPage(
  props: {
    searchParams: Promise<{ status?: string; paid?: string; paid_from?: string; paid_to?: string; unpaid?: string; overdue?: string; car?: string; client?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const t = await getT();
  const { can } = await getPageCaps();
  const business = await getBusiness();
  const supabase = await createClient();
  const now = new Date();

  const { data } = await supabase
    .from("rentals")
    .select("*, vehicle:vehicles(make, model, plate), client:clients(full_name, phone, email)")
    .order("pickup_at", { ascending: false });

  let rentals = (data ?? []) as any[];

  // BKG-01b: new online requests live on /requests; on a phone (no Requests
  // slot in the bottom bar) this line is the way there. Count only; RLS-scoped.
  const { count: newRequests } = business?.id
    ? await supabase
        .from("booking_requests")
        .select("id", { count: "exact", head: true })
        .eq("business_id", business.id)
        .in("status", ["pending", "expired"])
    : { count: 0 };

  // Pending online booking requests live at the top (approve/decline) and are
  // kept out of the main list until approved.
  const pendingRequests = rentals
    .filter((r) => r.source === "online" && r.approved === false && r.status !== "CANCELLED")
    .map((r: any) => ({
      id: r.id,
      carName: [r.vehicle?.make, r.vehicle?.model].filter(Boolean).join(" ") || t("Car"),
      plate: r.vehicle?.plate || "",
      customer: r.client?.full_name || "—",
      phone: r.client?.phone || "",
      email: r.client?.email || "",
      from: r.pickup_at,
      to: r.return_at,
      createdAt: r.created_at,
    }))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  rentals = rentals.filter((r) => !(r.source === "online" && r.approved === false));

  // ---- Drill-down filters (from dashboard cards) ----
  let banner: string | null = null;

  // Collected in a period → rentals that received a payment in that range.
  const paidRange = (() => {
    if (searchParams.paid === "today") return { start: startOfDay(now), end: endOfDay(now), label: t("today") };
    if (searchParams.paid === "this_week")
      return { start: startOfWeek(now, WEEK_OPTS), end: endOfWeek(now, WEEK_OPTS), label: t("this week") };
    if (searchParams.paid === "this_month")
      return { start: startOfMonth(now), end: endOfMonth(now), label: t("this month") };
    if (searchParams.paid_from && searchParams.paid_to) {
      const s = new Date(`${searchParams.paid_from}T00:00:00`);
      const e = new Date(`${searchParams.paid_to}T23:59:59`);
      if (!isNaN(s.getTime()) && !isNaN(e.getTime())) return { start: s, end: e, label: null };
    }
    return null;
  })();

  if (paidRange) {
    const { data: pays } = await supabase
      .from("payments")
      .select("rental_id, paid_at")
      .gte("paid_at", paidRange.start.toISOString())
      .lte("paid_at", paidRange.end.toISOString());
    const ids = new Set((pays ?? []).map((p: any) => p.rental_id));
    rentals = rentals.filter((r) => ids.has(r.id));
    banner = paidRange.label ? t("Paid {range}", { range: paidRange.label }) : t("Paid in the selected range");
  } else if (searchParams.unpaid === "1") {
    rentals = rentals.filter(
      (r) => (r.status === "ACTIVE" || r.status === "RESERVED") && remainingCents(r) > 0
    );
    banner = t("With a balance to collect");
  } else if (searchParams.overdue === "1") {
    rentals = rentals.filter((r) => effectiveStatus(r, now) === "ACTIVE" && isPastDue(r, now));
    banner = t("Overdue");
  }

  // History of a single car (from the calendar car menu).
  const carId = searchParams.car;
  if (carId) {
    const carName = rentals.find((r) => r.vehicle_id === carId)?.vehicle;
    rentals = rentals.filter((r) => r.vehicle_id === carId);
    if (carName) banner = `${carName.make} ${carName.model}${carName.plate ? ` · ${carName.plate}` : ""}`;
  }

  // History of a single client (from the clients panel).
  const clientId = searchParams.client;
  if (clientId) {
    const cName = rentals.find((r) => r.client_id === clientId)?.client?.full_name;
    rentals = rentals.filter((r) => r.client_id === clientId);
    if (cName) banner = cName;
  }

  const initialFilter = STATUSES.includes(searchParams.status || "")
    ? (searchParams.status as RentalStatus)
    : undefined;

  return (
    <div>
      <PageHeader
        title={t("Rentals")}
        subtitle={t("{n} total", { n: rentals.length })}
        action={{ href: "/rentals/new", label: t("New rental") }}
      />

      {(newRequests ?? 0) > 0 && (
        <Link
          href="/requests"
          className="mb-4 flex min-h-11 items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-sm shadow-sm transition hover:bg-muted/40"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Inbox className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1 font-semibold">
            {t(newRequests === 1 ? "1 online request is waiting for you" : "{n} online requests are waiting for you", { n: newRequests ?? 0 })}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Link>
      )}

      <RentalRequests items={pendingRequests} canDecide={can["requests.decide"]} />

      {banner && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm">
          <span className="font-medium text-primary">{t("Filtered: {filter}", { filter: banner })}</span>
          <Link href="/rentals" className="flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground">
            <X className="h-3.5 w-3.5" /> {t("Clear")}
          </Link>
        </div>
      )}

      {rentals.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={banner ? t("Nothing matches this filter") : t("No rentals yet")}
          description={
            banner
              ? t("Try clearing the filter to see all rentals.")
              : t("Create your first rental to see it here and on your calendar.")
          }
          action={banner ? { href: "/rentals", label: t("Clear filter") } : { href: "/rentals/new", label: t("New rental") }}
        />
      ) : (
        <RentalsList
          rentals={rentals}
          currency={business?.currency ?? "EUR"}
          initialFilter={initialFilter}
          initialCar={carId}
          canRecordPayment={can["payments.record"]}
          canInvoice={can.finance}
        />
      )}
    </div>
  );
}
