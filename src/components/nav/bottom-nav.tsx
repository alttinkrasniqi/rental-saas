"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { MOBILE_NAV_ITEMS } from "@/lib/nav";
import { capabilityForPath } from "@/lib/authz";
import { useT } from "@/lib/i18n/provider";

export function BottomNav({ badges, allowed, isOwner }: { badges?: Record<string, number>; allowed?: string[]; isOwner?: boolean }) {
  const pathname = usePathname();
  const t = useT();
  // Same path → capability rule as the proxy (Calendar = Rentals).
  const allowSet = new Set(allowed ?? []);
  const canPath = (href: string) => {
    const need = capabilityForPath(href);
    if (!need) return true;
    if (need === "owner") return !!isOwner;
    return allowSet.has(need);
  };
  const items = MOBILE_NAV_ITEMS.filter((i) => canPath(i.href));
  const canNewRental = canPath("/rentals/new");

  return (
    <>
      {/* Floating New Rental button (mobile) */}
      {canNewRental && (
        <Link
          href="/rentals/new"
          className="fixed bottom-20 right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg md:hidden"
          aria-label={t("New rental")}
        >
          <Plus className="h-6 w-6" />
        </Link>
      )}

      <nav className="fixed bottom-0 left-0 right-0 z-30 grid border-t border-border bg-card md:hidden" style={{ gridTemplateColumns: `repeat(${Math.max(1, items.length)}, minmax(0, 1fr))` }}>
        {items.map((item) => {
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex flex-col items-center gap-1 py-2 text-[11px] font-medium",
                active ? "text-primary" : "text-muted-foreground"
              )}
            >
              <span className="relative">
                <Icon className="h-5 w-5" />
                {badges?.[item.href] ? (
                  <span className="absolute -right-2.5 -top-1.5 inline-flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">
                    {badges[item.href]}
                  </span>
                ) : null}
              </span>
              {t(item.label)}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
