"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { setLocale } from "@/app/actions";
import { useLocale } from "@/lib/i18n/provider";
import { SUPPORTED, LANG_NAMES } from "@/lib/i18n";

// Language picker — lists every language the app supports.
export function LanguageSwitch() {
  const router = useRouter();
  const locale = useLocale();
  const [pending, start] = useTransition();

  return (
    <select
      value={locale}
      disabled={pending}
      aria-label="Language"
      onChange={(e) => {
        const l = e.target.value;
        start(async () => {
          await setLocale(l);
          router.refresh();
        });
      }}
      className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm font-medium text-foreground transition disabled:opacity-60"
    >
      {SUPPORTED.map((l) => (
        <option key={l} value={l}>
          {LANG_NAMES[l] ?? l}
        </option>
      ))}
    </select>
  );
}
