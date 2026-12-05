import Link from "next/link";
import { Tags, Ticket, Gift } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getBusiness } from "@/lib/business";
import { PageHeader } from "@/components/page-header";
import { PriceRules } from "../pricing/price-rules";
import { PromoCodes } from "./promo-codes";
import { LoyaltyPanel } from "./loyalty-panel";
import { FeatureIntro } from "./feature-intro";
import { FeatureToggle } from "./feature-toggle";
import { cn } from "@/lib/utils";
import { getT } from "@/lib/i18n/server";

const TABS = [
  { key: "pricing", label: "Price rules", icon: Tags },
  { key: "discounts", label: "Discount codes", icon: Ticket },
  { key: "loyalty", label: "Reward regulars", icon: Gift },
] as const;

export default async function MarketingPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const searchParams = await props.searchParams;
  const t = await getT();
  const tab = TABS.some((x) => x.key === searchParams.tab) ? searchParams.tab! : "pricing";
  const business = await getBusiness();
  const currency = business?.currency ?? "EUR";
  const supabase = await createClient();

  const flags: Record<string, boolean> = {
    pricing: (business as any)?.mk_pricing_on ?? false,
    discounts: (business as any)?.mk_discounts_on ?? false,
    loyalty: (business as any)?.mk_loyalty_on ?? false,
  };
  const on = flags[tab];

  const [{ count: ruleCount }, { count: codeCount }] = await Promise.all([
    supabase.from("price_rules").select("id", { count: "exact", head: true }),
    supabase.from("promo_codes").select("id", { count: "exact", head: true }),
  ]);
  const counts: Record<string, number> = { pricing: ruleCount ?? 0, discounts: codeCount ?? 0 };

  let cars: any[] = [], rules: any[] = [], codes: any[] = [];
  if (tab === "pricing" && on) {
    const [{ data: c }, { data: r }] = await Promise.all([
      supabase.from("vehicles").select("id, make, model, plate").eq("archived", false).order("make", { ascending: true }),
      supabase.from("price_rules").select("*").order("start_date", { ascending: false }),
    ]);
    cars = c ?? []; rules = r ?? [];
  } else if (tab === "discounts" && on) {
    const { data } = await supabase.from("promo_codes").select("*").order("created_at", { ascending: false });
    codes = data ?? [];
  }

  const INTROS: Record<string, { icon: any; title: string; desc: string; benefits: string[] }> = {
    pricing: {
      icon: Tags,
      title: t("Seasonal pricing"),
      desc: t("Change prices automatically by period — pricier in summer, discounts in winter. Set it once, it applies itself."),
      benefits: [t("Rules with a date range"), t("Percent or fixed price"), t("Applies to bookings automatically")],
    },
    discounts: {
      icon: Ticket,
      title: t("Discount codes"),
      desc: t("Create promo codes your customers enter when they book."),
      benefits: [t("Validity & usage limits"), t("Percent or fixed amount"), t("Optional minimum rental")],
    },
    loyalty: {
      icon: Gift,
      title: t("Reward regulars"),
      desc: t("Keep the ones who come back and win back the ones who've been away — from data you already have."),
      benefits: [t("Your best customers + a discount"), t("A 'bring them back' list"), t("One-tap WhatsApp offer")],
    },
  };

  return (
    <div>
      <PageHeader title={t("Pricing & promos")} subtitle={t("Three tools to sell more: change prices for a set period, create discount coupons, and reward regular customers.")} />

      {/* Segmented control */}
      <div className="mb-6">
        <div className="inline-flex w-full gap-1 rounded-2xl border border-border/60 bg-muted/60 p-1 sm:w-auto">
          {TABS.map((x) => {
            const active = x.key === tab;
            const Icon = x.icon;
            const n = counts[x.key];
            return (
              <Link
                key={x.key}
                href={`/marketing?tab=${x.key}`}
                className={cn(
                  "inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold transition-all sm:flex-none",
                  active ? "bg-card text-foreground shadow-sm ring-1 ring-black/5" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Icon className={cn("h-4 w-4", active ? "text-primary" : "")} />
                {t(x.label)}
                {flags[x.key] && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" title="On" />}
                {n > 0 && (
                  <span className={cn("ml-0.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold", active ? "bg-primary/10 text-primary" : "bg-foreground/10 text-muted-foreground")}>{n}</span>
                )}
              </Link>
            );
          })}
        </div>
      </div>

      {on ? (
        <div>
          <div className="mb-4 flex items-center justify-between rounded-2xl border border-border/60 bg-card px-4 py-2.5">
            <span className="inline-flex items-center gap-2 text-sm font-medium"><span className="h-2 w-2 rounded-full bg-emerald-500" /> {t("Active")}</span>
            <FeatureToggle feature={tab} on={true} />
          </div>
          {tab === "pricing" ? (
            <PriceRules cars={cars} rules={rules} currency={currency} />
          ) : tab === "discounts" ? (
            <PromoCodes codes={codes} currency={currency} />
          ) : (
            <LoyaltyPanel />
          )}
        </div>
      ) : (
        <FeatureIntro feature={tab} icon={INTROS[tab].icon} title={INTROS[tab].title} desc={INTROS[tab].desc} benefits={INTROS[tab].benefits} cta={t("Turn on to start")} />
      )}
    </div>
  );
}
