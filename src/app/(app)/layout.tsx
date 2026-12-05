import { redirect } from "next/navigation";
import { getAppContext, getRoleDefaults } from "@/lib/business";
import { effectivePermissions, PERMISSIONS } from "@/lib/permissions";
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

  // Pending online booking requests → badge on the Rentals nav item.
  const supabase = await createClient();
  const { count } = await supabase
    .from("rentals")
    .select("id", { count: "exact", head: true })
    .eq("source", "online")
    .eq("approved", false)
    .neq("status", "CANCELLED");
  const badges = { "/rentals": count ?? 0 };

  const membership = app.role ? { role: app.role, permissions: app.permissions as any } : null;
  const roleDefaults = await getRoleDefaults(business.id);
  const eff = membership ? effectivePermissions(membership.role, membership.permissions, roleDefaults) : null;
  const allowed = eff ? PERMISSIONS.filter((k) => eff[k]) : [...PERMISSIONS];
  const isOwner = !membership || membership.role === "owner";

  return (
    <LocaleProvider locale={locale}>
    <div className="min-h-screen" dir={isRTL(locale) ? "rtl" : "ltr"}>
      <Sidebar businessName={business.name} badges={badges} allowed={allowed} isOwner={isOwner} />
      <MobileTopBar businessName={business.name} badges={badges} allowed={allowed} isOwner={isOwner} />
      <main className="md:pl-64">
        <div className="w-full px-4 py-6 pb-28 md:px-8 md:pb-10">{children}</div>
      </main>
      <BottomNav badges={badges} allowed={allowed} isOwner={isOwner} />
      <SupportWidget />
      <AppToaster />
      <GlobalSearch />
    </div>
    </LocaleProvider>
  );
}
