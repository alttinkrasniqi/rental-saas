"use client";

import { useState } from "react";
import Link from "next/link";
import { Menu, X, LogOut, Plus, UserRound } from "lucide-react";
import { logout } from "@/app/actions";
import { APP_NAME } from "@/lib/brand";
import { Logo } from "@/components/logo";
import { NavLinks } from "@/components/nav/nav-links";
import { SearchTrigger } from "@/components/search-trigger";
import { useT } from "@/lib/i18n/provider";
import { LanguageSwitch } from "@/components/language-switch";
import { ThemeToggle } from "@/components/theme-toggle";

export function MobileTopBar({ businessName, badges, allowed, isOwner }: { businessName: string; badges?: Record<string, number>; allowed?: string[]; isOwner?: boolean }) {
  const [open, setOpen] = useState(false);
  const t = useT();

  return (
    <>
      {/* Top bar (mobile only) */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-card px-4 md:hidden">
        <Link href="/dashboard" className="flex items-center gap-2" onClick={() => setOpen(false)}>
          <Logo className="h-7 w-7" />
          <span className="font-semibold">{APP_NAME}</span>
        </Link>
        <div className="flex items-center gap-1">
          <SearchTrigger variant="icon" />
          <button
            onClick={() => setOpen(true)}
            aria-label="Open menu"
            className="flex h-10 w-10 items-center justify-center rounded-md text-foreground hover:bg-muted"
          >
            <Menu className="h-6 w-6" />
          </button>
        </div>
      </header>

      {/* Full menu drawer */}
      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-0 flex h-full w-72 max-w-[85%] flex-col bg-card shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-border px-4">
              <span className="truncate font-semibold">{businessName}</span>
              <button
                onClick={() => setOpen(false)}
                aria-label="Close menu"
                className="flex h-10 w-10 items-center justify-center rounded-md hover:bg-muted"
              >
                <X className="h-6 w-6" />
              </button>
            </div>

            <div className="p-3">
              <Link
                href="/rentals/new"
                onClick={() => setOpen(false)}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                <Plus className="h-4 w-4" /> {t("New Rental")}
              </Link>
            </div>

            <nav className="flex-1 overflow-y-auto px-3 pb-4">
              <NavLinks badges={badges} onNavigate={() => setOpen(false)} allowed={allowed} isOwner={isOwner} />
            </nav>

            <div className="border-t border-border p-3">
              <ThemeToggle />
              <LanguageSwitch />
              <Link
                href="/profile"
                onClick={() => setOpen(false)}
                className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <UserRound className="h-4 w-4" /> {t("My profile")}
              </Link>
              <form action={logout}>
                <button
                  type="submit"
                  className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <LogOut className="h-4 w-4" /> {t("Log out")}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
