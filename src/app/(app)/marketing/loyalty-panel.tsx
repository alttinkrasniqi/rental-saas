import Link from "next/link";
import { Crown, Clock, Wallet, MessageCircle, Plus, Car } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getBusiness } from "@/lib/business";
import { getT } from "@/lib/i18n/server";
import { formatMoney, formatDate } from "@/lib/format";
import { computeLoyalty, waNumber, DEFAULT_LOYALTY, type ClientLite, type RentalLite, type ClientStat } from "@/lib/loyalty";
import { saveLoyaltySettings } from "../loyalty/actions";

const AV = ["#B12A32", "#1D4ED8", "#1E9E6A", "#C2410C", "#7C3AED", "#DB2777", "#0F766E", "#B45309"];
function initials(name: string) { return name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?"; }
function avatarColor(name: string) { let h = 0; for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0; return AV[h % AV.length]; }

export async function LoyaltyPanel() {
  const t = await getT();
  const business = await getBusiness();
  const supabase = await createClient();
  const biz = business?.name ?? "";
  const currency = (business as any)?.currency ?? "EUR";

  const settings = {
    minRentals: (business as any)?.loyalty_min_rentals ?? DEFAULT_LOYALTY.minRentals,
    winbackDays: (business as any)?.winback_days ?? DEFAULT_LOYALTY.winbackDays,
    discountPct: (business as any)?.loyalty_discount_pct ?? DEFAULT_LOYALTY.discountPct,
  };

  const [{ data: clientRows }, { data: rentalRows }] = await Promise.all([
    supabase.from("clients").select("id, full_name, phone, email").eq("deleted", false),
    supabase.from("rentals").select("client_id, status, paid_cents, total_cents, pickup_at, return_at, open_ended"),
  ]);

  const { vip, winback } = computeLoyalty((clientRows ?? []) as ClientLite[], (rentalRows ?? []) as RentalLite[], settings, Date.now());
  const topSpent = vip.reduce((a, s) => a + s.spentCents, 0);

  const vipMsg = (s: ClientStat) => `Përshëndetje ${s.name}! Si klient i rregullt i ${biz}, ke ${settings.discountPct}% zbritje për rentën e radhës. Shkruaj kur të duash kerr — faleminderit që na zgjedh! 🚗`;
  const backMsg = (s: ClientStat) => `Përshëndetje ${s.name}! Ka kohë që s'je ndalur te ${biz}. Kthehu, kemi një ofertë të mirë për ty për rentën e radhës. 🚗`;
  const wa = (s: ClientStat, msg: string) => { const n = waNumber(s.phone); return n ? `https://wa.me/${n}?text=${encodeURIComponent(msg)}` : null; };

  return (
    <div className="space-y-6">
      {/* settings as a natural sentence */}
      <form action={saveLoyaltySettings} className="rounded-2xl border border-border/60 bg-gradient-to-br from-card to-muted/40 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2.5 text-sm">
          <span className="text-muted-foreground">{t("Regular client after")}</span>
          <InlineNum name="min_rentals" value={settings.minRentals} />
          <span className="text-muted-foreground">{t("rentals · inactive after")}</span>
          <InlineNum name="winback_days" value={settings.winbackDays} />
          <span className="text-muted-foreground">{t("days · discount")}</span>
          <InlineNum name="discount_pct" value={settings.discountPct} suffix="%" />
          <button className="ml-auto h-9 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90">{t("Save")}</button>
        </div>
      </form>

      {/* KPI tiles */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Tile icon={Crown} value={String(vip.length)} label={t("Your best customers")} ring="ring-amber-200" bg="bg-amber-50 dark:bg-amber-950/40" fg="text-amber-600" />
        <Tile icon={Clock} value={String(winback.length)} label={t("Haven't been around")} ring="ring-sky-200" bg="bg-sky-50 dark:bg-sky-950/40" fg="text-sky-600" />
        <Tile icon={Wallet} value={formatMoney(topSpent, currency)} label={t("Earned from your best")} ring="ring-emerald-200" bg="bg-emerald-50 dark:bg-emerald-950/40" fg="text-emerald-600" />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* best customers */}
        <section>
          <div className="mb-2.5 flex items-center gap-2 px-1">
            <Crown className="h-4 w-4 text-amber-500" />
            <h3 className="text-sm font-semibold">{t("Your best customers")}</h3>
          </div>
          {vip.length === 0 ? (
            <Empty text={t("No regulars yet — they'll show up here as rentals add up.")} />
          ) : (
            <div className="space-y-2.5">
              {vip.map((s) => (
                <Row key={s.id} s={s} currency={currency}
                  chip={<span className="shrink-0 rounded-full bg-gradient-to-br from-amber-400 to-amber-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm">-{settings.discountPct}%</span>}
                  action={wa(s, vipMsg(s)) ? { href: wa(s, vipMsg(s))!, label: t("Send offer") } : null} t={t} />
              ))}
            </div>
          )}
        </section>

        {/* win-back */}
        <section>
          <div className="mb-2.5 flex items-center gap-2 px-1">
            <Clock className="h-4 w-4 text-sky-500" />
            <h3 className="text-sm font-semibold">{t("Haven't been around")}</h3>
          </div>
          {winback.length === 0 ? (
            <Empty text={t("No one to bring back right now — your customers are active.")} />
          ) : (
            <div className="space-y-2.5">
              {winback.map((s) => (
                <Row key={s.id} s={s} currency={currency}
                  chip={<span className="shrink-0 rounded-full bg-sky-100 px-2.5 py-1 text-[11px] font-semibold text-sky-700">{t("Away {n} days", { n: s.daysSince ?? 0 })}</span>}
                  action={wa(s, backMsg(s)) ? { href: wa(s, backMsg(s))!, label: t("Invite back") } : null} t={t} />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Row({ s, currency, chip, action, t }: { s: ClientStat; currency: string; chip: React.ReactNode; action: { href: string; label: string } | null; t: (k: string, v?: any) => string }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card p-3 transition hover:border-primary/40 hover:shadow-sm">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white" style={{ background: avatarColor(s.name) }}>{initials(s.name)}</div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{s.name}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1"><Car className="h-3.5 w-3.5" /> {t("{n} rentals", { n: s.count })}</span>
            {s.spentCents > 0 && <span className="inline-flex items-center gap-1"><Wallet className="h-3.5 w-3.5" /> {formatMoney(s.spentCents, currency)}</span>}
            {s.phone && <span className="truncate">{s.phone}</span>}
          </div>
        </div>
        {chip}
      </div>
      <div className="mt-3 flex gap-2">
        {action && <a href={action.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700"><MessageCircle className="h-3.5 w-3.5" /> {action.label}</a>}
        <Link href={`/rentals/new?client=${s.id}`} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3.5 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted"><Plus className="h-3.5 w-3.5" /> {t("New rental")}</Link>
      </div>
    </div>
  );
}

function Tile({ icon: Icon, value, label, ring, bg, fg }: { icon: any; value: string; label: string; ring: string; bg: string; fg: string }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4">
      <div className={"flex h-9 w-9 items-center justify-center rounded-xl ring-1 " + bg + " " + ring}><Icon className={"h-5 w-5 " + fg} /></div>
      <div className="mt-2.5 text-2xl font-bold tracking-tight">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

function InlineNum({ name, value, suffix }: { name: string; value: number; suffix?: string }) {
  return (
    <span className="inline-flex items-center rounded-xl border border-border bg-background shadow-sm focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20">
      <input name={name} type="number" defaultValue={value} className="w-14 bg-transparent px-2 py-1.5 text-center text-sm font-bold outline-none" />
      {suffix ? <span className="pr-2.5 text-sm font-semibold text-muted-foreground">{suffix}</span> : null}
    </span>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-2xl border border-dashed border-border bg-muted/20 p-6 text-center text-sm text-muted-foreground">{text}</p>;
}
