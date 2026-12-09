-- Read-only verification for supabase/migrations/202612101200_bkg02_normalize_phone.sql
-- (BKG-02, PDR-0007, known issue #94). Changes nothing: reads the catalog, two row
-- counts and calls the pure function. Run in the Supabase SQL editor after applying.
--
-- EXPECTED: exactly 6 rows, and ok = true on EVERY row.
select '01 Kosovo number typed without its 0 now gets +383' as item,
       public.normalize_phone('99 900 001') = public.normalize_phone('099 900 001')
       and public.normalize_phone('099 900 001') = '+' || '38399900001' as ok
union all
select '02 Albanian mobile typed locally (06x) now gets +355',
       public.normalize_phone('0699 000 001') = '+' || '355699000001'
       and public.normalize_phone('699 000 001') = '+' || '355699000001'
union all
select '03 international spellings unchanged (+ / 00 / trunk 0)',
       public.normalize_phone('00383 0 99 900 001') = '+' || '38399900001'
       and public.normalize_phone('+355 0699 000 001') = '+' || '355699000001'
       and public.normalize_phone('abc') is null
union all
select '04 still only for team members and the website server (not anon)',
       has_function_privilege('authenticated', 'public.normalize_phone(text)', 'execute')
       and has_function_privilege('service_role', 'public.normalize_phone(text)', 'execute')
       and not has_function_privilege('anon', 'public.normalize_phone(text)', 'execute')
union all
select '05 stored request keys still match the rule (expected: no rows differ)',
       (select count(*) from public.booking_requests q
         where public.normalize_phone(q.phone) is distinct from q.phone_normalized) = 0
union all
select '06 stored blocked numbers still match the rule (expected: no rows differ)',
       (select count(*) from public.blocked_phones bp
         where public.normalize_phone(bp.phone_normalized) is distinct from bp.phone_normalized) = 0;
