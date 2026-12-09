import Link from "next/link";
import {
  startOfDay,
  endOfDay,
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  subMonths,
  isWithinInterval,
} from "date-fns";
import {
  ArrowRight, ArrowDownLeft, AlertTriangle, KeyRound, Globe, BellRing, RotateCcw, CalendarPlus,
  Plus, Car, ClipboardList, Wallet, Gauge, Wrench,
  CalendarCheck, UserPlus, CarFront, ArrowUpRight, ArrowDownRight, Inbox,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getAppContext } from "@/lib/business";
import { getPageCaps } from "@/lib/page-caps";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney, formatDate, formatTime, toDate, rentalDays, remainingCents, effectiveStatus } from "@/lib/format";
import { calculatedStatuses, carsOutNow, isPastDue, localDay } from "@/lib/availability";
import { selectWithExpectedReturn } from "@/lib/rental-guards.server";
import { kmServiceStatus } from "@/lib/maintenance";
import { markReturned } from "../rentals/actions";
import { getT } from "@/lib/i18n/server";
import type { TFunc } from "@/lib/i18n";
import type { Vehicle } from "@/lib/types";
import { GettingStarted } from "@/components/getting-started";
import { GoalCard } from "./goal-card";
import { WelcomeModal } from "@/components/welcome-modal";

const WEEK_OPTS = { weekStartsOn: 1 as const };

export default async function DashboardPage() {
  const t = await getT();
  const app = await getAppContext();
  const business = app.business;
  // AC13 / D1: links and cards only for sections this person can open.
  const { can } = await getPageCaps();
  const currency = business?.currency ?? "EUR";
  const supabase = await createClient();
  const now = new Date();

  const [{ data: vData }, { data: rData }, { data: pData }, clientsRes, siteRes] = await Promise.all([
    supabase.from("vehicles").select("*").eq("archived", false),
    // BKG-03a: expected_return_at (open-ended rentals) is read when the column exists.
    selectWithExpectedReturn(
      (cols) => supabase.from("rentals").select(cols).neq("status", "CANCELLED"),
      "id, vehicle_id, status, open_ended, handed_over_at, source, created_at, pickup_at, return_at, total_cents, paid_cents, vehicle:vehicles(make, model, plate), client:clients(full_name, phone)",
    ),
    supabase.from("payments").select("amount_cents, paid_at"),
    supabase.from("clients").select("id", { count: "exact", head: true }),
    business?.id
      ? supabase.from("site_settings").select("business_id").eq("business_id", business.id).maybeSingle()
      : Promise.resolve({ data: null } as any),
  ]);

  // SEC-02 E2 (PDR-0008 D2b): the owner sees typed price changes (with their
  // reason on Activity). Owner only; count of the last 7 days; never blocks the page.
  let priceChanges = 0;
  if (app.role === "owner" && business?.id) {
    try {
      const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
      const { count } = await supabase
        .from("audit_log")
        .select("id", { count: "exact", head: true })
        .eq("business_id", business.id)
        .in("action", ["price_overridden", "price_override_blocked"])
        .gte("created_at", since);
      priceChanges = count ?? 0;
    } catch {
      priceChanges = 0;
    }
  }

  const vehicles = (vData ?? []) as Vehicle[];
  const rentals = (rData ?? []) as any[];
  const payments = (pData ?? []) as any[];

  // "Get started" checklist completion
  const gsDetails = !!(business?.phone && business?.address);
  const gsCar = vehicles.length > 0;
  const gsWebsite = !!(siteRes as any)?.data;
  const gsClient = ((clientsRes as any)?.count ?? 0) > 0;
  const firstStepHref = !gsDetails ? "/settings" : !gsCar ? "/cars/new" : !gsWebsite ? "/website" : !gsClient ? "/clients/new" : undefined;

  const openRentals = rentals.filter((r) => r.status === "ACTIVE" || r.status === "RESERVED");
  // ADR-0005 (VEH-00a): calculated badges — rentals + today's maintenance blocks.
  const today = localDay(now);
  const { data: bData } = await supabase
    .from("maintenance_blocks")
    .select("vehicle_id, start_date, end_date")
    .lte("start_date", today)
    .gte("end_date", today);
  const outNow = carsOutNow(openRentals, now);
  const statusMap = calculatedStatuses(vehicles, openRentals, bData ?? [], now);
  const liveStatuses = vehicles.map((v: any) => statusMap.get(v.id) ?? "AVAILABLE");
  const countLive = (s: string) => liveStatuses.filter((x) => x === s).length;

  const todayItv = { start: startOfDay(now), end: endOfDay(now) };
  const pickupsToday = rentals.filter(
    (r) => (r.status === "RESERVED" || r.status === "ACTIVE") && isWithinInterval(toDate(r.pickup_at), todayItv)
  );
  const eff = (r: any) => effectiveStatus(r, now);
  const returnsToday = rentals.filter(
    (r) => eff(r) === "ACTIVE" && !r.open_ended && isWithinInterval(toDate(r.return_at), todayItv)
  );
  const activeCount = rentals.filter((r) => eff(r) === "ACTIVE").length;
  // BKG-03a: an open-ended rental is overdue once its expected return (if any) has passed.
  const overdue = rentals.filter((r) => eff(r) === "ACTIVE" && isPastDue(r, now));
  const stillOut = rentals.filter((r) => eff(r) === "ACTIVE" && r.open_ended && !overdue.some((o) => o.id === r.id));

  const attention = [
    ...overdue.map((r) => ({ r, kind: "overdue" as const })),
    ...returnsToday
      .filter((r) => !overdue.some((o) => o.id === r.id))
      .map((r) => ({ r, kind: "today" as const })),
  ];

  const { data: waitlistRows } = await supabase
    .from("leads")
    .select("id, name, phone, car_type, pickup_date, return_date, created_at")
    .eq("status", "new")
    .order("created_at", { ascending: false })
    .limit(5);
  const waitlist = can.clients ? waitlistRows ?? [] : [];

  const onlineBookings = rentals
    .filter((r) => r.source === "online")
    .sort((a, b) => toDate(b.created_at).getTime() - toDate(a.created_at).getTime());
  const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
  const recentOnline = onlineBookings.filter((r) => toDate(r.created_at) >= threeDaysAgo);

  const sumRange = (start: Date, end: Date) =>
    payments
      .filter((p) => {
        const d = toDate(p.paid_at);
        return d >= start && d <= end;
      })
      .reduce((s, p) => s + (p.amount_cents ?? 0), 0);
  const revMonth = sumRange(startOfMonth(now), endOfMonth(now));

  // This month vs last month (context for the headline number).
  const lastM = subMonths(now, 1);
  const revLastMonth = sumRange(startOfMonth(lastM), endOfMonth(lastM));
  const monthDelta =
    revLastMonth > 0 ? Math.round(((revMonth - revLastMonth) / revLastMonth) * 100) : null;

  // 6-month revenue trend (cash-basis, by payment date).
  const SQ_MONTHS = ["Jan", "Shk", "Mar", "Pri", "Maj", "Qer", "Kor", "Gsh", "Sht", "Tet", "Nën", "Dhj"];
  const trend = Array.from({ length: 6 }, (_, i) => {
    const d = subMonths(now, 5 - i);
    const s = startOfMonth(d);
    const e = endOfMonth(d);
    return {
      label: SQ_MONTHS[d.getMonth()],
      value: sumRange(s, e),
      from: s.toISOString().slice(0, 10),
      to: e.toISOString().slice(0, 10),
    };
  });
  const maxTrend = Math.max(1, ...trend.map((m) => m.value));

  // Fleet utilization right now + money still to collect on open rentals.
  const utilization = vehicles.length ? Math.round((outNow.size / vehicles.length) * 100) : 0;
  const toCollect = openRentals.reduce((s, r) => s + remainingCents(r), 0);
  const unpaidCount = openRentals.filter((r) => remainingCents(r) > 0).length;

  // Fleet breakdown for the status bar.
  const total = vehicles.length;
  const fleet = [
    { label: t("Available"), n: countLive("AVAILABLE"), color: "#10b981", href: "/cars?status=AVAILABLE" },
    { label: t("Rented"), n: countLive("RENTED"), color: "#3b82f6", href: "/cars?status=RENTED" },
    { label: t("Reserved"), n: countLive("RESERVED"), color: "#f59e0b", href: "/cars?status=RESERVED" },
    { label: t("Maintenance"), n: countLive("MAINTENANCE"), color: "#f97316", href: "/cars?status=MAINTENANCE" },
  ];

  const upcoming = [
    ...rentals
      .filter((r) => eff(r) === "RESERVED" && toDate(r.pickup_at) >= startOfDay(now))
      .map((r) => ({ type: "Pickup" as const, at: r.pickup_at, r })),
    ...rentals
      .filter((r) => eff(r) === "ACTIVE" && !r.open_ended && toDate(r.return_at) >= startOfDay(now))
      .map((r) => ({ type: "Return" as const, at: r.return_at, r })),
  ]
    .sort((a, b) => toDate(a.at).getTime() - toDate(b.at).getTime())
    .slice(0, 8);

  // Maintenance reminders: compliance/service dates within 30 days or past.
  const DUE_SOON_DAYS = 30;
  const today0 = startOfDay(now);
  const MAINT_ITEMS: { key: string; label: string }[] = [
    { key: "insurance_expiry", label: t("Insurance") },
    { key: "registration_expiry", label: t("Registration") },
    { key: "inspection_expiry", label: t("Technical inspection") },
    { key: "service_due", label: t("Service") },
  ];
  type Reminder = { vehicleId: string; name: string; plate: string; sub: string; badge: string; overdue: boolean; sortKey: number };
  const reminders: Reminder[] = [];
  for (const v of vehicles as any[]) {
    const name = `${v.make} ${v.model}`;
    for (const it of MAINT_ITEMS) {
      const ds = v[it.key] as string | null;
      if (!ds) continue;
      const days = Math.round((startOfDay(toDate(ds)).getTime() - today0.getTime()) / 86400000);
      if (days > DUE_SOON_DAYS) continue;
      const overdue = days < 0;
      const badge = overdue
        ? t(days === -1 ? "{n} day overdue" : "{n} days overdue", { n: -days })
        : days === 0
        ? t("Today")
        : t(days === 1 ? "in {n} day" : "in {n} days", { n: days });
      reminders.push({ vehicleId: v.id, name, plate: v.plate, sub: `${it.label} · ${formatDate(ds)}`, badge, overdue, sortKey: days });
    }
    const km = kmServiceStatus(v.mileage, v.last_service_km, v.service_interval_km);
    if (km && (km.overdue || km.dueSoon)) {
      const badge = km.overdue ? t("{n} km over", { n: -km.kmUntil }) : t("in {n} km", { n: km.kmUntil });
      reminders.push({ vehicleId: v.id, name, plate: v.plate, sub: `${t("Service")} · ${km.nextServiceKm.toLocaleString()} km`, badge, overdue: km.overdue, sortKey: km.overdue ? km.kmUntil : 1000 + km.kmUntil });
    }
  }
  reminders.sort((a, b) => (a.overdue === b.overdue ? a.sortKey - b.sortKey : a.overdue ? -1 : 1));

  // --- KPI sparkline series (6-month trends) + month-over-month deltas ---
  const { data: clientRows } = await supabase.from("clients").select("created_at");
  const clientList = (clientRows ?? []) as { created_at: string | null }[];
  const monthWindows = Array.from({ length: 6 }, (_, i) => {
    const d = subMonths(now, 5 - i);
    return { s: startOfMonth(d), e: endOfMonth(d) };
  });
  const inW = (iso: string | null, w: { s: Date; e: Date }) =>
    !!iso && isWithinInterval(toDate(iso), { start: w.s, end: w.e });
  const revSeries = monthWindows.map((w) => sumRange(w.s, w.e));
  const bookingsSeries = monthWindows.map((w) => rentals.filter((r) => inW(r.pickup_at, w)).length);
  const clientsSeries = monthWindows.map((w) => clientList.filter((c) => inW(c.created_at, w)).length);
  const carsSeries = monthWindows.map(
    (w) => rentals.filter((r) => toDate(r.pickup_at) <= w.e && (r.open_ended || toDate(r.return_at) >= w.s)).length
  );
  const pctDelta = (cur: number, prev: number): number | null =>
    prev > 0 ? Math.round(((cur - prev) / prev) * 100) : cur > 0 ? 100 : null;
  const bookingsMonth = bookingsSeries[5];
  const clientsMonth = clientsSeries[5];
  const bookingsDelta = pctDelta(bookingsSeries[5], bookingsSeries[4]);
  const clientsDelta = pctDelta(clientsSeries[5], clientsSeries[4]);
  const carsDelta = pctDelta(carsSeries[5], carsSeries[4]);


  return (
    <div className="space-y-6">
      <WelcomeModal seen={!can.owner || !!(business as any)?.welcome_seen} startHref={firstStepHref} />

      {/* Top bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {business ? business.name : t("Dashboard")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {formatDate(now)} · {t("Here's what's happening today.")}
          </p>
        </div>
        <div className="flex gap-2">
          {can.rentals && (
            <Link href="/rentals/new" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-semibold text-primary-foreground transition hover:opacity-90">
              <Plus className="h-4 w-4" /> {t("New rental")}
            </Link>
          )}
          {can.cars && (
            <Link href="/cars/new" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-input bg-card px-3.5 text-sm font-semibold transition hover:bg-muted">
              <Car className="h-4 w-4" /> {t("Add car")}
            </Link>
          )}
        </div>
      </div>

      {can.owner && <GettingStarted details={gsDetails} car={gsCar} website={gsWebsite} client={gsClient} />}

      {recentOnline.length > 0 && (
        <Link href="#online" className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 p-4 text-amber-900">
          <BellRing className="h-5 w-5 shrink-0" />
          <span className="text-sm font-medium">
            {t(
              recentOnline.length === 1
                ? "{count} new online booking in the last 3 days — scroll down to review."
                : "{count} new online bookings in the last 3 days — scroll down to review.",
              { count: recentOnline.length }
            )}
          </span>
        </Link>
      )}

      {priceChanges > 0 && (
        <Link href="/activity" className="flex min-h-11 items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm hover:bg-muted">
          <Wallet className="h-5 w-5 shrink-0 text-primary" />
          <span className="text-sm font-medium">
            {t(priceChanges === 1 ? "{count} price change in the last 7 days — see the reasons." : "{count} price changes in the last 7 days — see the reasons.", { count: priceChanges })}
          </span>
          <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
        </Link>
      )}

      {/* ====== OPERATIONS (reservations-first) ====== */}

      {attention.length > 0 && (
        <Card className="border-rose-200 dark:border-rose-900/50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-rose-700">
              <AlertTriangle className="h-4 w-4" />
              {t("Needs attention")}
              <span className="ml-1 rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700">{attention.length}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {attention.map(({ r, kind }) => (
              <AttentionRow key={r.id} r={r} kind={kind} now={now} t={t} canRentals={can.rentals} />
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("Today")}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-5 sm:grid-cols-2">
            <TodayBlock title={t("Pickups")} icon={<ArrowRight className="h-4 w-4 text-blue-600" />} items={pickupsToday} field="pickup_at" empty={t("No pickups today.")} tr={t} canRentals={can.rentals} />
            <TodayBlock title={t("Returns")} icon={<ArrowDownLeft className="h-4 w-4 text-emerald-600" />} items={returnsToday} field="return_at" empty={t("No returns today.")} tr={t} canRentals={can.rentals} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="flex items-center gap-2">
            {t("Upcoming reservations")}
            {upcoming.length > 0 && (
              <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">{upcoming.length}</span>
            )}
          </CardTitle>
          {can.rentals && <Link href="/calendar" className="text-xs font-semibold text-primary hover:underline">{t("View calendar")} →</Link>}
        </CardHeader>
        <CardContent className="space-y-2">
          {upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("Nothing scheduled. Your fleet is free.")}</p>
          ) : (
            upcoming.map((u, i) => <RezRow key={i} u={u} now={now} t={t} canRentals={can.rentals} />)
          )}
        </CardContent>
      </Card>

      {(onlineBookings.length > 0 || waitlist.length > 0) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {onlineBookings.length > 0 && (
            <Card id="online">
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Globe className="h-4 w-4 text-amber-600" /> {t("Online bookings")}
                </CardTitle>
                {recentOnline.length > 0 && (
                  <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-semibold text-white">{t("{n} new", { n: recentOnline.length })}</span>
                )}
              </CardHeader>
              <CardContent className="space-y-2">
                {onlineBookings.slice(0, 5).map((r) => (
                  <MaybeLink key={r.id} href={can.rentals ? `/rentals/${r.id}` : null} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 hover:bg-muted">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {r.vehicle ? `${r.vehicle.make} ${r.vehicle.model}` : t("Vehicle")}{" "}
                        <span className="text-muted-foreground">{r.vehicle?.plate}</span>
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {r.client?.full_name} · {formatDate(r.pickup_at)} → {formatDate(r.return_at)}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">{formatDate(r.created_at)}</span>
                  </MaybeLink>
                ))}
              </CardContent>
            </Card>
          )}

          {waitlist.length > 0 && (
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Inbox className="h-4 w-4 text-violet-600" /> {t("Waitlist")}
                </CardTitle>
                <Link href="/waitlist" className="text-xs font-semibold text-primary hover:underline">{t("View all")}</Link>
              </CardHeader>
              <CardContent className="space-y-2">
                {waitlist.map((w: any) => (
                  <Link key={w.id} href="/waitlist" className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 hover:bg-muted">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {w.name} <span className="text-muted-foreground">{w.phone}</span>
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {w.car_type || (w.pickup_date ? formatDate(w.pickup_date) : t("Requested a car"))}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">{formatDate(w.created_at)}</span>
                  </Link>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {stillOut.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4 text-indigo-600" /> {t("Cars still out")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {stillOut.map((r) => {
              const out = rentalDays(r.pickup_at, now);
              return (
                <MaybeLink key={r.id} href={can.rentals ? `/rentals/${r.id}` : null} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 hover:bg-muted">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {r.vehicle ? `${r.vehicle.make} ${r.vehicle.model}` : t("Vehicle")}{" "}
                      <span className="text-muted-foreground">{r.vehicle?.plate}</span>
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{r.client?.full_name} · {t("open-ended")}</p>
                  </div>
                  <span className="shrink-0 text-xs font-semibold">
                    {t(out === 1 ? "{n} day out" : "{n} days out", { n: out })}
                  </span>
                </MaybeLink>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Fleet status strip */}
      <Card className="p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("Fleet")}</p>
          {can.cars && <Link href="/cars" className="text-xs font-semibold text-primary hover:underline">{t("Cars")} →</Link>}
        </div>
        <div className="mb-3.5 flex h-2.5 overflow-hidden rounded-full bg-muted">
          {total > 0 &&
            fleet.map((f) =>
              f.n > 0 ? (
                <div key={f.label} style={{ width: `${(f.n / total) * 100}%`, backgroundColor: f.color }} />
              ) : null
            )}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <span className="flex items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: "#64748b" }} />
            {t("Total cars")} <b className="font-bold">{total}</b>
          </span>
          {fleet.map((f) =>
            can.cars ? (
              <Link key={f.label} href={f.href} className="flex items-center gap-2 text-sm hover:underline">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: f.color }} />
                {f.label} <b className="font-bold">{f.n}</b>
              </Link>
            ) : (
              <span key={f.label} className="flex items-center gap-2 text-sm">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: f.color }} />
                {f.label} <b className="font-bold">{f.n}</b>
              </span>
            )
          )}
        </div>
      </Card>

      {/* ====== SUMMARY & FINANCES ====== */}
      <div className="flex items-center gap-3 pt-2">
        <div className="h-px flex-1 bg-border" />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("Summary & finances")}</span>
        <div className="h-px flex-1 bg-border" />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
{can.finance && (
        <MaybeLink href={can.rentals ? "/rentals?paid=this_month" : null} className="group block">
          <Card className="relative h-full overflow-hidden rounded-2xl border-transparent bg-primary p-5 text-primary-foreground shadow-sm transition group-hover:shadow-md">
            <div className="flex items-start justify-between gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
                <Wallet className="h-4 w-4" />
              </span>
              {monthDelta != null && <TrendBadge delta={monthDelta} onDark />}
            </div>
            <p className="mt-3 text-[13px] font-medium text-primary-foreground/85">{t("Revenue this month")}</p>
            <p className="mt-1 text-[26px] font-extrabold leading-none tracking-tight">{formatMoney(revMonth, currency)}</p>
            <Sparkline data={revSeries} variant="light" className="mt-3 h-9 w-full" />
          </Card>
        </MaybeLink>
        )}

        <KpiCard href={can.rentals ? "/rentals" : null} icon={CalendarCheck} tone="bg-blue-100 text-blue-600" label={t("Bookings")} value={String(bookingsMonth)} delta={bookingsDelta} series={bookingsSeries} />
        <KpiCard href={can.clients ? "/clients" : null} icon={UserPlus} tone="bg-violet-100 text-violet-600" label={t("New clients")} value={String(clientsMonth)} delta={clientsDelta} series={clientsSeries} />
        <KpiCard href={can.cars ? "/cars?status=RENTED" : can.rentals ? "/rentals?status=ACTIVE" : null} icon={CarFront} tone="bg-amber-100 text-amber-600" label={t("Cars in use")} value={`${outNow.size} / ${vehicles.length}`} delta={carsDelta} series={carsSeries} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <KpiTile href={can.rentals ? "/rentals?status=ACTIVE" : null} label={t("Active rentals")} value={String(activeCount)} sub={t("cars out now")} icon={ClipboardList} />
        <KpiTile href={can.rentals ? "/rentals?unpaid=1" : null} label={t("To collect")} value={formatMoney(toCollect, currency)} sub={unpaidCount > 0 ? t("{n} unpaid", { n: unpaidCount }) : t("Unpaid on open rentals")} icon={Wallet} iconTone={toCollect > 0 ? "bg-rose-50 dark:bg-rose-950/40 text-rose-600" : undefined} valueTone={toCollect > 0 ? "text-rose-600" : undefined} />
      </div>

      {can["finance.write"] && <GoalCard target={business?.monthly_revenue_target_cents ?? 0} earned={revMonth} currency={currency} dayOfMonth={now.getDate()} daysInMonth={endOfMonth(now).getDate()} />}

      {can.finance && (
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm">{t("Revenue — last 6 months")}</CardTitle>
          <span className="text-xs text-muted-foreground">{t("by collection date")}</span>
        </CardHeader>
        <CardContent>
          <div className="flex items-end justify-between gap-2" style={{ height: 130 }}>
            {trend.map((m, i) => {
              const isCurrent = i === trend.length - 1;
              const h = Math.round((m.value / maxTrend) * 100);
              return (
                <MaybeLink key={i} href={can.rentals ? `/rentals?paid_from=${m.from}&paid_to=${m.to}` : null} className="group flex flex-1 flex-col items-center gap-1.5">
                  <span className={`text-[10px] font-medium ${isCurrent ? "text-primary" : "text-muted-foreground"}`}>
                    {m.value > 0 ? formatMoney(m.value, currency) : ""}
                  </span>
                  <div className="flex w-full flex-1 items-end">
                    <div className={`w-full rounded-t-md transition group-hover:opacity-80 ${isCurrent ? "bg-primary" : "bg-primary/25"}`} style={{ height: `${Math.max(h, 2)}%` }} />
                  </div>
                  <span className={`text-[11px] ${isCurrent ? "font-semibold" : "text-muted-foreground"}`}>{m.label}</span>
                </MaybeLink>
              );
            })}
          </div>
        </CardContent>
      </Card>
      )}

      {can.cars && reminders.length > 0 && (
        <Card className="border-amber-200 dark:border-amber-900/50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-amber-700">
              <Wrench className="h-4 w-4" />
              {t("Maintenance due")}
              <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">{reminders.length}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {reminders.slice(0, 8).map((rm, i) => (
              <Link key={i} href={`/cars/${rm.vehicleId}/edit`} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 hover:bg-muted">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {rm.name} <span className="text-muted-foreground">{rm.plate}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{rm.sub}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${rm.overdue ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-700"}`}>
                  {rm.badge}
                </span>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// A tiny inline-SVG sparkline for the KPI cards. "light" = white on the cherry
// hero card; "brand" = cherry on a white card.
function Sparkline({ data, variant = "brand", className }: { data: number[]; variant?: "brand" | "light"; className?: string }) {
  const w = 120, h = 36;
  const n = Math.max(1, data.length);
  const max = Math.max(1, ...data);
  const min = Math.min(0, ...data);
  const span = Math.max(1, max - min);
  const pts = data.map((v, i) => {
    const x = n === 1 ? w : (i / (n - 1)) * w;
    const y = h - ((v - min) / span) * (h - 6) - 3;
    return [x, y] as const;
  });
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
  const area = `${line} L${w.toFixed(1)} ${h} L0 ${h} Z`;
  const stroke = variant === "light" ? "rgba(255,255,255,0.95)" : "hsl(356 62% 48%)";
  const gid = `spark-${variant}`;
  const c0 = variant === "light" ? "rgba(255,255,255,0.35)" : "hsla(356,62%,48%,0.28)";
  const c1 = variant === "light" ? "rgba(255,255,255,0)" : "hsla(356,62%,48%,0)";
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={c0} />
          <stop offset="100%" stopColor={c1} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} />
      <path d={line} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function TrendBadge({ delta, onDark }: { delta: number; onDark?: boolean }) {
  const up = delta >= 0;
  const Arrow = up ? ArrowUpRight : ArrowDownRight;
  const cls = onDark
    ? "bg-white/20 text-white"
    : up
      ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600"
      : "bg-rose-50 dark:bg-rose-950/40 text-rose-600";
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-bold ${cls}`}>
      <Arrow className="h-3 w-3" /> {Math.abs(delta)}%
    </span>
  );
}

function KpiCard({
  href,
  icon: Icon,
  tone,
  label,
  value,
  delta,
  series,
}: {
  href: string | null;
  icon: LucideIcon;
  tone: string;
  label: string;
  value: string;
  delta: number | null;
  series: number[];
}) {
  return (
    <MaybeLink href={href} className="group block">
      <Card className="relative h-full overflow-hidden rounded-2xl p-5 shadow-sm transition group-hover:shadow-md">
        <div className="flex items-start justify-between gap-2">
          <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${tone}`}>
            <Icon className="h-4 w-4" />
          </span>
          {delta != null && <TrendBadge delta={delta} />}
        </div>
        <p className="mt-3 text-[13px] font-medium text-muted-foreground">{label}</p>
        <p className="mt-1 text-[24px] font-extrabold leading-none tracking-tight text-foreground">{value}</p>
        <Sparkline data={series} variant="brand" className="mt-3 h-9 w-full" />
      </Card>
    </MaybeLink>
  );
}

function KpiTile({
  href,
  label,
  value,
  sub,
  icon: Icon,
  iconTone,
  valueTone,
}: {
  href: string | null;
  label: string;
  value: string;
  sub: string;
  icon: LucideIcon;
  iconTone?: string;
  valueTone?: string;
}) {
  return (
    <MaybeLink href={href} className="group block">
      <Card className="h-full rounded-2xl p-5 shadow-sm transition group-hover:shadow-md">
        <div className="flex items-start justify-between gap-2">
          <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${iconTone ?? "bg-primary/10 text-primary"}`}>
            <Icon className="h-4 w-4" />
          </span>
        </div>
        <p className="mt-3 text-[13px] font-medium text-muted-foreground">{label}</p>
        <p className={`mt-1 text-[24px] font-extrabold leading-none tracking-tight ${valueTone ?? ""}`}>{value}</p>
        <p className="mt-2 text-[11.5px] text-muted-foreground">{sub}</p>
      </Card>
    </MaybeLink>
  );
}

function AttentionRow({ r, kind, now, t, canRentals }: { r: any; kind: "overdue" | "today"; now: Date; t: TFunc; canRentals: boolean }) {
  // BKG-03a: open-ended rentals are due at their expected return.
  const dueAt: string = r.open_ended ? r.expected_return_at ?? r.return_at : r.return_at;
  const lateDays = kind === "overdue" ? rentalDays(dueAt, now) : 0;
  const isOverdue = kind === "overdue";

  return (
    <div
      className={`flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between ${
        isOverdue ? "border-rose-200 dark:border-rose-900/50 bg-rose-50/60 dark:bg-rose-950/40" : "border-amber-200 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/40"
      }`}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <MaybeLink href={canRentals ? `/rentals/${r.id}` : null} className="truncate text-sm font-semibold hover:underline">
            {r.vehicle ? `${r.vehicle.make} ${r.vehicle.model}` : t("Vehicle")}
          </MaybeLink>
          {r.vehicle?.plate && (
            <span className="rounded bg-slate-900/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
              {r.vehicle.plate}
            </span>
          )}
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              isOverdue ? "bg-rose-600 text-white" : "bg-amber-500 text-white"
            }`}
          >
            {isOverdue
              ? t(lateDays === 1 ? "Overdue · {n} day" : "Overdue · {n} days", { n: lateDays })
              : t("Due back today")}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {r.client?.full_name ?? t("Client")}
          {r.client?.phone ? ` · ${r.client.phone}` : ""} · {t("was due {date} {time}", { date: formatDate(dueAt), time: formatTime(dueAt) })}
        </p>
      </div>

      {canRentals && (
      <div className="flex shrink-0 items-center gap-2">
        <form action={markReturned}>
          <input type="hidden" name="rental_id" value={r.id} />
          <input type="hidden" name="vehicle_id" value={r.vehicle_id} />
          <button
            type="submit"
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700"
          >
            <RotateCcw className="h-4 w-4" /> {t("Mark returned")}
          </button>
        </form>
        <Link
          href={`/rentals/${r.id}`}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-muted"
        >
          <CalendarPlus className="h-4 w-4" /> {t("Extend")}
        </Link>
      </div>
      )}
    </div>
  );
}

function TodayBlock({
  title,
  icon,
  items,
  field,
  empty,
  tr,
  canRentals,
}: {
  title: string;
  icon: React.ReactNode;
  items: any[];
  field: "pickup_at" | "return_at";
  empty: string;
  tr: TFunc;
  canRentals: boolean;
}) {
  return (
    <div>
      <p className="mb-2 flex items-center gap-2 text-sm font-medium">
        {icon} {title}
      </p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="space-y-2">
          {items.map((r) => (
            <MaybeLink
              key={r.id}
              href={canRentals ? `/rentals/${r.id}` : null}
              className="flex items-center justify-between gap-3 rounded-md border border-border p-2.5 hover:bg-muted"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">
                  {r.vehicle ? `${r.vehicle.make} ${r.vehicle.model}` : tr("Vehicle")}{" "}
                  <span className="text-muted-foreground">{r.vehicle?.plate}</span>
                </p>
                <p className="text-xs text-muted-foreground">{r.client?.full_name}</p>
              </div>
              <span className="text-xs font-medium">{formatTime(r[field])}</span>
            </MaybeLink>
          ))}
        </div>
      )}
    </div>
  );
}

function initials(name?: string | null) {
  if (!name) return "–";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")) || "–";
}

const REZ_AV_TONES = [
  "bg-primary/10 text-primary",
  "bg-blue-100 text-blue-600",
  "bg-emerald-100 text-emerald-600",
  "bg-amber-100 text-amber-600",
  "bg-violet-100 text-violet-600",
  "bg-rose-100 text-rose-700",
];

function RezRow({ u, now, t, canRentals }: { u: { type: "Pickup" | "Return"; at: string; r: any }; now: Date; t: TFunc; canRentals: boolean }) {
  const isPickup = u.type === "Pickup";
  const ini = initials(u.r.client?.full_name);
  const tone = REZ_AV_TONES[(ini.charCodeAt(0) || 0) % REZ_AV_TONES.length];
  const sameDay = startOfDay(toDate(u.at)).getTime() === startOfDay(now).getTime();
  return (
    <MaybeLink href={canRentals ? `/rentals/${u.r.id}` : null} className="flex items-center gap-3 rounded-xl border border-border/70 p-3 hover:bg-muted/40">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-bold uppercase ${tone}`}>{ini}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">
          {u.r.vehicle ? `${u.r.vehicle.make} ${u.r.vehicle.model}` : t("Vehicle")}
          {u.r.client?.full_name ? <span className="font-normal text-muted-foreground"> · {u.r.client.full_name}</span> : null}
        </p>
        <p className="truncate text-xs text-muted-foreground">{u.r.vehicle?.plate}</p>
      </div>
      <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${isPickup ? "bg-blue-100 text-blue-600" : "bg-emerald-100 text-emerald-600"}`}>{t(u.type)}</span>
      <div className="w-14 shrink-0 text-right">
        <p className="text-sm font-bold">{formatTime(u.at)}</p>
        <p className="text-[11px] text-muted-foreground">{sameDay ? t("Today") : formatDate(u.at)}</p>
      </div>
    </MaybeLink>
  );
}

// AC13 / D1 (QA SEC-02-F D-1): a link only when the person can open the target
// section; otherwise the same content without a link (no tap into a refusal).
function MaybeLink({ href, className, children }: { href: string | null; className?: string; children: React.ReactNode }) {
  if (href) return <Link href={href} className={className}>{children}</Link>;
  return <div className={className?.replace(/\S*hover:\S+/g, "").trim()}>{children}</div>;
}
