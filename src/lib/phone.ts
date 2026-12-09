// BKG-02 (PR 3.14, PDR-0007 abuse limits, known issues #57 #94): ONE phone rule
// for the whole product. The database function public.normalize_phone()
// (supabase/migrations/202612101200_bkg02_normalize_phone.sql) gives the SAME
// answers — parity test: src/lib/phone.test.ts + pgTAP 062, both reading the
// fixture list src/lib/phone.fixtures.json. Change both or neither.
//
// Result: "+<country><number>" (8–15 digits, first digit not 0), or null when
// the text is not a phone number. Kosovo-first, then Albania:
//
//   1. Leading/trailing SPACES are ignored (not tabs/new lines). Allowed
//      characters: digits, spaces and + ( ) . / -. A "+" only as the very
//      first character. Anything else (letters, "ext", a second "+") -> null.
//   2. "+..."   international, kept as typed.
//      "00..."  international, "00" dropped.
//   3. A single leading 0 = a number typed the local way (with the trunk 0):
//        10 digits starting "06"  -> Albanian mobile  -> +355 (0 dropped)
//        anything else            -> Kosovo          -> +383 (0 dropped)
//      (Kosovo numbers are 0 + 8 digits; Albanian mobiles are 06x + 7 digits.
//      Albanian LANDLINES typed locally, e.g. 04…, read as Kosovo — customers
//      from Albania type mobiles; a landline needs +355.)
//   4. No "+", no "00", no leading 0 (the trunk 0 was left out):
//        exactly 8 digits           -> Kosovo national number -> +383
//        9 digits starting with 6   -> Albanian mobile        -> +355
//        anything else              -> international without the "+" (e.g. "383 44 …", "49 151 …")
//   5. A trunk 0 typed after +383 / +355 ("+383 044 …") is dropped when a
//      non-zero digit follows.
//   6. Result must be 8–15 digits not starting with 0, else null.
//
// Idempotent: normalizePhone(normalizePhone(x)) === normalizePhone(x) (every
// result starts with "+", which only ever takes rule 2 and 5).
// Pure module: no Next or Supabase imports (usable in client components).

const ALLOWED = /^[0-9 +()./-]+$/;

export function normalizePhone(input: string | null | undefined): string | null {
  // Spaces only, like Postgres btrim(): a tab or line break is refused on both sides (parity).
  const v = String(input ?? "").replace(/^ +| +$/g, "");
  if (!v || !ALLOWED.test(v) || v.indexOf("+", 1) !== -1) return null;
  let d = v.replace(/[^0-9]/g, "");
  if (v.startsWith("+")) {
    // international, as typed
  } else if (d.startsWith("00")) {
    d = d.slice(2);
  } else if (d.startsWith("0")) {
    d = d.length === 10 && d[1] === "6" ? "355" + d.slice(1) : "383" + d.slice(1);
  } else if (d.length === 8) {
    d = "383" + d;
  } else if (d.length === 9 && d[0] === "6") {
    d = "355" + d;
  }
  if (/^(383|355)0[1-9]/.test(d)) d = d.slice(0, 3) + d.slice(4);
  if (!/^[1-9][0-9]{7,14}$/.test(d)) return null;
  return "+" + d;
}

/**
 * What the visitor typed or pasted, before any rule: invisible direction marks
 * (a number copied from a phone's contacts often arrives as "‪+383 …‬")
 * are removed and non-breaking / narrow spaces become normal spaces, then the
 * ends are trimmed. Not part of the normalizePhone ↔ normalize_phone parity: the
 * cleaned text is what the app checks AND sends to the database (QA BKG-01b/02 D-1).
 */
export function cleanTypedPhone(input: string | null | undefined): string {
  return String(input ?? "")
    .replace(/[   ]/g, " ")
    .replace(/[​-‏‪-‮⁠-⁩﻿]/g, "")
    .trim();
}

/** True when `input` is a phone number the product can store and compare. */
export function isValidPhone(input: string | null | undefined): boolean {
  return normalizePhone(input) !== null;
}

/**
 * Digits for a wa.me / tel: link ("38344…", no "+"), or null. Uses the same
 * rule as normalizePhone (fixes #57: "00383…" and Albanian "069…" numbers).
 * Older free-text phones (e.g. "tel. 044 …") are read leniently: if the strict
 * rule refuses the text, it is retried on its digits only (and a leading "+").
 */
export function waNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const strict = normalizePhone(phone);
  if (strict) return strict.slice(1);
  const s = String(phone).trim();
  const digits = s.replace(/[^0-9]/g, "");
  if (!digits) return null;
  const loose = normalizePhone((s.replace(/^[^0-9+]+/, "").startsWith("+") ? "+" : "") + digits);
  return loose ? loose.slice(1) : null;
}

/** "tel:+383…" link target, or null. */
export function telHref(phone: string | null | undefined): string | null {
  const n = waNumber(phone);
  return n ? `tel:+${n}` : null;
}

/** "https://wa.me/383…?text=…" link, or null when the phone is not usable. */
export function waLink(phone: string | null | undefined, text?: string | null): string | null {
  const n = waNumber(phone);
  if (!n) return null;
  return text ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : `https://wa.me/${n}`;
}
