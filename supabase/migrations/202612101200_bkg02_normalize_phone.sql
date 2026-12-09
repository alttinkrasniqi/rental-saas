-- =============================================================================
-- 202612101200_bkg02_normalize_phone.sql
-- Backlog: BKG-02 (PR 3.14, with 3.13 BKG-01b) · Decisions: PDR-0007 (abuse
-- limits: phones normalised before comparing) · Fixes known issue #94
-- (QA-BKG01a-1); app side #57 (src/lib/phone.ts)
-- Owner: Backend · Apply guide: docs/engineering/runbooks/2026-12-10-BKG-02-normalize-phone.md
-- =============================================================================
--
-- PURPOSE
--   Replaces ONE function, public.normalize_phone(text), so it reads numbers the
--   way people in Kosovo and Albania actually type them. Same rules as
--   src/lib/phone.ts (parity test: src/lib/phone.test.ts + pgTAP 062, both on
--   src/lib/phone.fixtures.json):
--     1. spaces around are ignored; only digits, spaces and + ( ) . / - allowed;
--        "+" only first; else NULL (invalid)
--     2. "+..." kept; "00..." -> "+..."
--     3. leading single 0 (local format): 10 digits starting "06" -> +355
--        (Albanian mobile); anything else -> +383 (Kosovo)
--     4. no +, no 00, no 0: exactly 8 digits -> +383 (Kosovo number typed
--        without its 0, #94); 9 digits starting 6 -> +355 (Albanian mobile
--        without its 0); otherwise international without the "+"
--     5. trunk 0 after +383 / +355 dropped when a non-zero digit follows
--     6. result 8-15 digits not starting with 0, else NULL
--   Idempotent: normalize_phone(normalize_phone(x)) = normalize_phone(x).
--
--   What changes compared with BKG-01a (202612091300):
--     "99 900 001"   was +99900001      now +38399900001
--     "0699 000 001" was +383699000001  now +355699000001
--     "699 000 001"  was +699000001     now +355699000001
--   Every "+..." and "00..." input, and every other "0..." input, gives the same
--   key as before.
--
-- EXISTING DATA
--   booking_requests and blocked_phones store keys made by the OLD rule. Both
--   were unused by the app until this PR (create_online_request is service-role
--   only and the public site did not call it), so they are expected to be EMPTY.
--   The verify script counts rows whose stored key differs from the new rule;
--   expected 0. clients.phone is NOT stored normalised: approval compares
--   normalize_phone(clients.phone) live, so existing clients typed "069…" or
--   without the 0 are now matched correctly (no data is rewritten).
--
-- SECURITY
--   No table, policy or grant changes. CREATE OR REPLACE keeps the existing
--   privileges (EXECUTE: authenticated, service_role; not anon/PUBLIC) — the
--   revoke/grant below re-state them so the file is safe to run on its own.
--   Same signature, IMMUTABLE, search_path = '', every call qualified.
--
-- IDEMPOTENT
--   Yes (create or replace + revoke/grant). Instant. All-or-nothing.
--
-- VERIFICATION (read-only, in a NEW query)
--   supabase/checks/202612101200_bkg02_normalize_phone.verify.sql
--   EXPECTED: exactly 6 rows, ok = true on every row.
--
-- FINGERPRINT (FND-01) — row counts unchanged; exactly ONE row changes:
--   F5 public.normalize_phone (its definition text). F1-F4, F6, F7 identical.
--
-- ROLLBACK NOTES (forward fix, ADR-0002)
--   Re-run section 4 "normalize_phone" of 202612091300_bkg01a_booking_requests.sql
--   (the old body). Only if no web request was stored with the new rule;
--   otherwise fix forward.
-- =============================================================================

begin;

create or replace function public.normalize_phone(p_phone text)
returns text
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v text := pg_catalog.btrim(coalesce(p_phone, ''));
  d text;
begin
  if v = '' or v ~ '[^0-9 +()./-]' or pg_catalog.strpos(pg_catalog.substr(v, 2), '+') > 0 then
    return null;
  end if;
  d := pg_catalog.regexp_replace(v, '[^0-9]', '', 'g');
  if pg_catalog.left(v, 1) = '+' then
    null;                                            -- international, as typed
  elsif pg_catalog.left(d, 2) = '00' then
    d := pg_catalog.substr(d, 3);                    -- international via 00
  elsif pg_catalog.left(d, 1) = '0' then
    if pg_catalog.char_length(d) = 10 and pg_catalog.substr(d, 2, 1) = '6' then
      d := '355' || pg_catalog.substr(d, 2);         -- Albanian mobile 06x xxx xxxx
    else
      d := '383' || pg_catalog.substr(d, 2);         -- Kosovo local 0xx xxx xxx
    end if;
  elsif pg_catalog.char_length(d) = 8 then
    d := '383' || d;                                 -- Kosovo number without its 0 (#94)
  elsif pg_catalog.char_length(d) = 9 and pg_catalog.left(d, 1) = '6' then
    d := '355' || d;                                 -- Albanian mobile without its 0
  end if;
  -- Trunk 0 typed after the country code (+383 044…): dropped only when a
  -- non-zero digit follows, so the result is stable when normalised again.
  if d ~ '^(383|355)0[1-9]' then
    d := pg_catalog.left(d, 3) || pg_catalog.substr(d, 5);
  end if;
  if d !~ '^[1-9][0-9]{7,14}$' then
    return null;
  end if;
  return '+' || d;
end
$fn$;

comment on function public.normalize_phone(text) is
  'BKG-02: phone -> "+<digits>" comparison key, or null if invalid. Kosovo (+383) first, Albanian mobiles 06x (+355); national numbers without their 0 accepted. Same rule as src/lib/phone.ts (parity test on src/lib/phone.fixtures.json).';

revoke all on function public.normalize_phone(text) from public, anon;
grant execute on function public.normalize_phone(text) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
