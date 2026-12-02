import { cookies, headers } from "next/headers";
import { LOCALE_COOKIE, DEFAULT_LOCALE, type Locale } from "./dict";
import { translate, pickLocale, SUPPORTED, type TFunc } from "./index";

// Order: explicit user choice (cookie) → viewer's location + browser language → default.
export function getLocale(): Locale {
  try {
    const c = cookies().get(LOCALE_COOKIE)?.value;
    if (c && SUPPORTED.includes(c)) return c;
  } catch {}
  try {
    const h = headers();
    return pickLocale(h.get("x-vercel-ip-country"), h.get("accept-language"));
  } catch {}
  return DEFAULT_LOCALE;
}

export function getT(): TFunc {
  const locale = getLocale();
  return (key, vars) => translate(locale, key, vars);
}
