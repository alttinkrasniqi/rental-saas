import { redirect } from "next/navigation";
import { getBusiness, getCurrentMembership, getRoleDefaults } from "@/lib/business";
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
import { getLocale } from "@/lib/i18n/server";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const business = await getBusiness();
  if (!business) redirect("/onboarding");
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

  const membership = await getCurrentMembership();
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
