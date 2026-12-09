import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/business";
import { SECTIONS } from "@/lib/permissions";
import { getPageCaps } from "@/lib/page-caps";
import { createClient } from "@/lib/supabase/server";
import { Sidebar } from "@/components/nav/sidebar";
import { BottomNav } from "@/components/nav/bottom-nav";
import { MobileTopBar } from "@/components/nav/mobile-top-bar";
import { SupportWidget } from "@/components/support-widget";
import { AppToaster } from "@/components/app-toaster";
import { GlobalSearch } from "@/components/global-search";
import { LocaleProvider } from "@/lib/i18n/provider";
import { isRTL } from "@/lib/i18n";
import { getLocale, getT } from "@/lib/i18n/server";
import { logout } from "@/app/actions";
import { AUTHZ_ERROR_KEYS } from "@/lib/action-errors";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // SEC-02 phase C (QA SEC-02-A D-1, PRD AC8): only a user with no business at
  // all goes to onboarding. An account linked to more than one business, or one
  // whose business can't be read, sees a message instead (onboarding would
  // refuse them anyway — one business per login).
  const app = await getAppContext();
  if (app.status === "signed_out") redirect("/login");
  if (app.status === "none") redirect("/onboarding");
  if (app.status !== "ok" || !app.business) {
    const t = await getT();
    const key = app.status === "ambiguous" ? AUTHZ_ERROR_KEYS.AMBIGUOUS_MEMBERSHIP : AUTHZ_ERROR_KEYS.CHECK_FAILED;
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
          <p className="text-sm font-semibold text-foreground">{t(key)}</p>
          <form action={logout} className="mt-5">
            <button type="submit" className="min-h-11 w-full rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground">
              {t("Log out")}
            </button>
          </form>
        </div>
      </div>
    );
  }
  const business = app.business;
  const locale = await getLocale();

  // Online requests waiting for a decision → count badge (BKG-01b). New
  // requests (booking_requests still pending / expired — both can be approved)
  // plus old unapproved online rentals (until PR 3.15). RLS + business_id
  // scope; a read error simply shows no badge. Sidebar/drawer: on "Requests";
  // phone bottom bar (no Requests slot): on "Rentals".
  const supabase = await createClient();
  const [{ count: newCount }, { count: oldCount }] = await Promise.all([
    supabase
      .from("booking_requests")
      .select("id", { count: "exact", head: true })
      .eq("business_id", business.id)
      .in("status", ["pending", "expired"]),
    supabase
      .from("rentals")
      .select("id", { count: "exact", head: true })
      .eq("business_id", business.id)
      .eq("source", "online")
      .eq("approved", false)
      .neq("status", "CANCELLED"),
  ]);
  const waiting = (newCount ?? 0) + (oldCount ?? 0);
  const badges = { "/requests": waiting };
  const bottomBadges = { "/rentals": waiting };

  // PRD M1-01 AC13 / design D1: the nav shows exactly the sections the server
  // allows (same decision as authorize() and the proxy; the nav maps
  // /calendar to Rentals via capabilityForPath, AC32). Fails
  // closed: if the check can't be made, only the always-open pages show.
  const caps = await getPageCaps();
  const allowed = SECTIONS.filter((k) => caps.can[k]);
  const isOwner = caps.can.owner;

  return (
    <LocaleProvider locale={locale}>
    <div className="min-h-screen" dir={isRTL(locale) ? "rtl" : "ltr"}>
      <Sidebar businessName={business.name} badges={badges} allowed={allowed} isOwner={isOwner} />
      <MobileTopBar businessName={business.name} badges={badges} allowed={allowed} isOwner={isOwner} />
      <main className="md:pl-64">
        <div className="w-full px-4 py-6 pb-28 md:px-8 md:pb-10">{children}</div>
      </main>
      <BottomNav badges={bottomBadges} allowed={allowed} isOwner={isOwner} />
      <SupportWidget />
      <AppToaster />
      <GlobalSearch />
    </div>
    </LocaleProvider>
  );
}
