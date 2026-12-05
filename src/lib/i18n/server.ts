import { cookies, headers } from "next/headers";
import { LOCALE_COOKIE, DEFAULT_LOCALE, type Locale } from "./dict";
import { translate, pickLocale, SUPPORTED, type TFunc } from "./index";

// Order: explicit user choice (cookie) → viewer's location + browser language → default.
export async function getLocale(): Promise<Locale> {
  try {
    const c = (await cookies()).get(LOCALE_COOKIE)?.value;
    if (c && SUPPORTED.includes(c)) return c;
  } catch {}
  try {
    const h = await headers();
    return pickLocale(h.get("x-vercel-ip-country"), h.get("accept-language"));
  } catch {}
  return DEFAULT_LOCALE;
}

export async function getT(): Promise<TFunc> {
  const locale = await getLocale();
  return (key, vars) => translate(locale, key, vars);
}
