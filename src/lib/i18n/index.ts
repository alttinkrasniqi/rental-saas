import { SQ, DEFAULT_LOCALE, RTL_LOCALES, type Locale } from "./dict";
import { ES } from "./locales/es";
import { FR } from "./locales/fr";
import { DE } from "./locales/de";
import { IT } from "./locales/it";
import { PT } from "./locales/pt";
import { NL } from "./locales/nl";
import { PL } from "./locales/pl";
import { RU } from "./locales/ru";
import { TR } from "./locales/tr";
import { AR } from "./locales/ar";
import { ZH } from "./locales/zh";
import { SR } from "./locales/sr";
import { MK } from "./locales/mk";

export type TFunc = (key: string, vars?: Record<string, string | number>) => string;

// Dictionaries keyed by locale. English is implicit (the keys are English),
// so it needs no entry here. Add a new language = add its file + one line here.
export const DICTS: Record<string, Record<string, string>> = {
  sq: SQ,
  es: ES, fr: FR, de: DE, it: IT, pt: PT, nl: NL, pl: PL, ru: RU,
  tr: TR, ar: AR, zh: ZH, sr: SR, mk: MK,
};

// Languages the app can currently display (English first, then every dict we have).
export const SUPPORTED: Locale[] = ["en", ...Object.keys(DICTS)];

export function translate(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  let s = DICTS[locale]?.[key] ?? key;
  if (vars) {
    for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(String(vars[k]));
  }
  return s;
}

export function isRTL(locale: Locale): boolean {
  return RTL_LOCALES.has(locale);
}

// Country (from IP geo) → preferred language. Extend freely as languages are added.
const COUNTRY_LANG: Record<string, string> = {
  XK: "sq", AL: "sq",
  ES: "es", MX: "es", AR: "es", CO: "es", CL: "es", PE: "es", VE: "es", EC: "es", GT: "es", CU: "es", BO: "es", DO: "es", HN: "es", PY: "es", SV: "es", NI: "es", CR: "es", PA: "es", UY: "es",
  FR: "fr", BE: "fr", LU: "fr", MC: "fr", CI: "fr", SN: "fr", CM: "fr",
  DE: "de", AT: "de", CH: "de", LI: "de",
  IT: "it", SM: "it", VA: "it",
  PT: "pt", BR: "pt", AO: "pt", MZ: "pt",
  NL: "nl",
  PL: "pl",
  RU: "ru", BY: "ru", KZ: "ru", KG: "ru",
  TR: "tr",
  SA: "ar", AE: "ar", EG: "ar", QA: "ar", KW: "ar", BH: "ar", OM: "ar", JO: "ar", LB: "ar", IQ: "ar", MA: "ar", DZ: "ar", TN: "ar", LY: "ar",
  CN: "zh", TW: "zh", HK: "zh", MO: "zh", SG: "zh",
  RS: "sr", ME: "sr", BA: "sr",
  MK: "mk",
  GB: "en", US: "en", IE: "en", AU: "en", CA: "en", NZ: "en", IN: "en", ZA: "en",
};

// Pick the language for a visitor who hasn't chosen one: their location (geo
// country) first, then their browser's language — always within SUPPORTED, else
// English for an identified country, else the home default.
export function pickLocale(country?: string | null, acceptLanguage?: string | null): Locale {
  const supported = new Set(SUPPORTED);
  const c = (country || "").toUpperCase();

  const byCountry = COUNTRY_LANG[c];
  if (byCountry && supported.has(byCountry)) return byCountry;

  const al = (acceptLanguage || "").toLowerCase();
  for (const part of al.split(",")) {
    const base = part.trim().split(";")[0].split("-")[0].trim();
    if (base && supported.has(base)) return base;
  }

  if (c && c.length === 2) return "en"; // known country, no supported match
  return DEFAULT_LOCALE;
}

export { LANG_NAMES, type Locale } from "./dict";
