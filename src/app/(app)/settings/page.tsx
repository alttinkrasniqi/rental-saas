import { redirect } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { Globe, Languages, Download, ExternalLink, Tag, Star, Users, ShieldCheck, Clock } from "lucide-react";
import { getBusiness } from "@/lib/business";
import { PageHeader } from "@/components/page-header";
import { SettingsForm } from "./settings-form";
import { publicBookingUrl } from "@/lib/brand";
import { getT } from "@/lib/i18n/server";
import { LanguageSwitch } from "@/components/language-switch";
import { createClient } from "@/lib/supabase/server";
import { ExtrasSettings } from "./extras-settings";
import { ReviewSettings } from "./review-settings";
import { RequestHoldSettings } from "./request-hold-settings";
import type { ExtraDef } from "@/lib/extras";
import { getPageCaps } from "@/lib/page-caps";
import { EXPORT_TABLES } from "@/lib/export-tables";

const TONES: Record<string, string> = {
  primary: "bg-primary/10 text-primary",
  blue: "bg-blue-100 text-blue-600",
  violet: "bg-violet-100 text-violet-600",
  amber: "bg-amber-100 text-amber-600",
  emerald: "bg-emerald-100 text-emerald-600",
  slate: "bg-slate-100 text-slate-600",
};

function SettingsCard({
  icon: Icon,
  tone,
  title,
  subtitle,
  right,
  children,
}: {
  icon: LucideIcon;
  tone: keyof typeof TONES;
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-start gap-3 p-5">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${TONES[tone]}`}>
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold tracking-tight">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        {right}
      </div>
      {children && <div className="border-t border-border/60 p-5">{children}</div>}
    </div>
  );
}

export default async function SettingsPage() {
  const t = await getT();
  const business = await getBusiness();
  if (!business) redirect("/onboarding");
  // AC13 / D1: identity + export are owner-only; extras & reviews need Marketing.
  // Display only — every action re-checks with authorize().
  const { can } = await getPageCaps();

  const publicUrl = business.slug ? publicBookingUrl(business.slug) : null;

  const supabase = await createClient();
  const { data: extrasData } = await supabase
    .from("rental_extras")
    .select("id, name, kind, unit_cents")
    .eq("active", true)
    .order("sort", { ascending: true })
    .order("created_at", { ascending: true });

  const { data: reviewRows } = await supabase.from("reviews").select("rating");
  const reviewCount = (reviewRows ?? []).length;
  const reviewAvg = reviewCount ? (reviewRows as any[]).reduce((sum, r) => sum + (r.rating ?? 0), 0) / reviewCount : 0;
  const reviewLink = publicUrl ? `${publicUrl}/review` : null;


  return (
    <div>
      <PageHeader title={t("Settings")} subtitle={t("Your business profile")} />

      <div className="space-y-5">
        {publicUrl && (
          <SettingsCard
            icon={Globe}
            tone="blue"
            title={t("Your public booking page")}
            subtitle={t("Share this link with customers so they can reserve online.")}
          >
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg bg-muted px-3 py-2 font-mono text-[13px] text-foreground">
                {publicUrl}
              </code>
              <a
                href={publicUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
              >
                <ExternalLink className="h-4 w-4" /> {t("Open")}
              </a>
            </div>
          </SettingsCard>
        )}

        <SettingsForm business={business} readOnly={!can.owner} />

        {/* BKG-01b (PDR-0007 D10 + F1): website request holds. Visible with
            Settings; editable by owner/manager (the action re-checks). */}
        <div id="online-requests" className="scroll-mt-20">
          <SettingsCard
            icon={Clock}
            tone="primary"
            title={t("Online requests")}
            subtitle={t("How long a website request holds the car, and safeguards against fake requests.")}
          >
            <RequestHoldSettings
              hours={(business as any).request_hold_hours ?? 6}
              cap={(business as any).request_hold_cap ?? 3}
              canEdit={!!can.manager}
            />
          </SettingsCard>
        </div>

        {/* SEC-07: 2-step login and trusted devices are personal → Profile. */}
        <SettingsCard
          icon={ShieldCheck}
          tone="primary"
          title={t("Login security")}
          subtitle={t("2-step login and trusted devices are now in your profile.")}
          right={
            <Link
              href="/profile#security"
              className="inline-flex min-h-[44px] shrink-0 items-center rounded-xl border border-border px-4 text-sm font-semibold transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("Open profile")}
            </Link>
          }
        />

        {can.marketing && (
        <SettingsCard
          icon={Tag}
          tone="violet"
          title={t("Extras & fees")}
          subtitle={t("Optional charges you can add to any rental.")}
        >
          <ExtrasSettings extras={(extrasData ?? []) as ExtraDef[]} currency={business.currency ?? "EUR"} />
        </SettingsCard>
        )}

        {can.marketing && (
        <SettingsCard
          icon={Star}
          tone="amber"
          title={t("Reviews")}
          subtitle={t("Turn happy customers into Google reviews.")}
        >
          <ReviewSettings googleUrl={(business as any).google_review_url ?? null} reviewLink={reviewLink} avg={reviewAvg} count={reviewCount} />
        </SettingsCard>
        )}

        <SettingsCard
          icon={Languages}
          tone="amber"
          title={t("Language")}
          subtitle={t("Choose the language of the app.")}
        >
          <LanguageSwitch />
        </SettingsCard>

        {can.owner && (
        <SettingsCard
          icon={Download}
          tone="slate"
          title={t("Export your data")}
          subtitle={t("Download a full backup, or individual tables as CSV for your accountant.")}
        >
          <div className="flex flex-wrap gap-2">
            <a
              href="/export"
              className="rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90"
            >
              {t("Full backup (JSON)")}
            </a>
            <a href="/export?format=csv&table=rentals" className="rounded-lg border border-border px-3.5 py-2 text-xs font-semibold transition hover:bg-muted">
              {t("Rentals (CSV)")}
            </a>
            <a href="/export?format=csv&table=clients" className="rounded-lg border border-border px-3.5 py-2 text-xs font-semibold transition hover:bg-muted">
              {t("Clients (CSV)")}
            </a>
            <a href="/export?format=csv&table=vehicles" className="rounded-lg border border-border px-3.5 py-2 text-xs font-semibold transition hover:bg-muted">
              {t("Cars (CSV)")}
            </a>
            <a href="/export?format=csv&table=payments" className="rounded-lg border border-border px-3.5 py-2 text-xs font-semibold transition hover:bg-muted">
              {t("Payments (CSV)")}
            </a>
          </div>
          {/* SEC-03 (AC19): every exported table is also available as CSV. */}
          <details className="mt-3">
            <summary className="flex min-h-[44px] cursor-pointer items-center text-xs font-semibold text-muted-foreground">
              {t("More tables (CSV)")}
            </summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {EXPORT_TABLES.filter((x) => !["rentals", "clients", "vehicles", "payments"].includes(x.name)).map((x) => (
                <a
                  key={x.name}
                  href={`/export?format=csv&table=${x.name}`}
                  className="rounded-lg border border-border px-3.5 py-2 text-xs font-semibold transition hover:bg-muted"
                >
                  {t(x.label)}
                </a>
              ))}
            </div>
          </details>
        </SettingsCard>
        )}
      </div>
    </div>
  );
}
