-- Read-only verification for supabase/migrations/202612091300_bkg01a_booking_requests.sql
-- (BKG-01a, PDR-0007, ADR-0003, ADR-0002). Changes nothing; reads only the catalog, two
-- row COUNTS and pure helper functions. Run in the Supabase SQL editor after applying.
--
-- EXPECTED: exactly 13 rows, and ok = true on EVERY row.
select '01 table booking_requests exists, guard rules (RLS) on' as item,
       coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.booking_requests')), false) as ok
union all
select '02 table blocked_phones exists, guard rules (RLS) on',
       coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.blocked_phones')), false)
union all
select '03 businesses has request_hold_hours and request_hold_cap',
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'businesses'
           and column_name in ('request_hold_hours', 'request_hold_cap')) = 2
union all
select '04 every business got the defaults (6 hours, cap 3)',
       (select count(*) from public.businesses where request_hold_hours <> 6 or request_hold_cap <> 3) = 0
union all
select '05 exactly one read-only guard rule per new table',
       (select string_agg(tablename || ':' || cmd, ',' order by tablename) from pg_policies
         where schemaname = 'public' and tablename in ('booking_requests', 'blocked_phones'))
       = 'blocked_phones:SELECT,booking_requests:SELECT'
union all
select '06 not-logged-in visitors (anon) cannot touch either table',
       not has_table_privilege('anon', 'public.booking_requests', 'select,insert,update,delete')
       and not has_table_privilege('anon', 'public.blocked_phones', 'select,insert,update,delete')
union all
select '07 team members can only read (writes go through the checked functions)',
       has_table_privilege('authenticated', 'public.booking_requests', 'select')
       and not has_table_privilege('authenticated', 'public.booking_requests', 'insert,update,delete')
       and not has_table_privilege('authenticated', 'public.blocked_phones', 'insert,update,delete')
union all
select '08 create_online_request: only the website server (service_role) may call it',
       has_function_privilege('service_role', 'public.create_online_request(uuid,uuid,text,text,text,timestamptz,timestamptz,jsonb,text,text)', 'execute')
       and not has_function_privilege('anon', 'public.create_online_request(uuid,uuid,text,text,text,timestamptz,timestamptz,jsonb,text,text)', 'execute')
       and not has_function_privilege('authenticated', 'public.create_online_request(uuid,uuid,text,text,text,timestamptz,timestamptz,jsonb,text,text)', 'execute')
union all
select '09 approve/decline/release/block/unblock: team members yes, anon no',
       has_function_privilege('authenticated', 'public.approve_online_request(uuid,integer,text)', 'execute')
       and has_function_privilege('authenticated', 'public.decline_online_request(uuid,text,boolean)', 'execute')
       and has_function_privilege('authenticated', 'public.release_hold(uuid)', 'execute')
       and has_function_privilege('authenticated', 'public.block_phone(text,text)', 'execute')
       and has_function_privilege('authenticated', 'public.unblock_phone(uuid)', 'execute')
       and not has_function_privilege('anon', 'public.approve_online_request(uuid,integer,text)', 'execute')
       and not has_function_privilege('anon', 'public.decline_online_request(uuid,text,boolean)', 'execute')
       and not has_function_privilege('anon', 'public.release_hold(uuid)', 'execute')
       and not has_function_privilege('anon', 'public.block_phone(text,text)', 'execute')
       and not has_function_privilege('anon', 'public.unblock_phone(uuid)', 'execute')
union all
select '10 tenant guard trigger on booking_requests',
       exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.booking_requests')
                 and t.tgname = 'booking_requests_tenant_guard' and not t.tgisinternal)
union all
select '11 hold rule: created 20:00 -> ends 10:00 next morning (Europe/Tirane)',
       public.booking_hold_until('2027-06-10 20:00 Europe/Tirane', 6, '2027-06-20 10:00 Europe/Tirane')
         = '2027-06-11 10:00 Europe/Tirane'::timestamptz
union all
select '12 signed-out answer is "no business" (SQL editor has no login)',
       public.my_tenant_id() is null
union all
select '13 both new tables are empty (nothing uses them yet)',
       (select count(*) from public.booking_requests) = 0 and (select count(*) from public.blocked_phones) = 0;
