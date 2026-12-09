-- Read-only verification for supabase/migrations/202612081200_sec01a_has_perm.sql
-- (SEC-01a, ADR-0003, ADR-0002). Changes nothing. Run in the Supabase SQL editor after applying.
--
-- EXPECTED: exactly 5 rows; "present" = true on every row:
--   item                                       present  authenticated_exec  anon_exec
--   has_perm                                   true     true                false
--   role_default_perms                         true     true                false
--   index business_memberships_user_id_idx     true     (empty)             (empty)
--   staff defaults = rentals,clients,...       true     (empty)             (empty)
--   signed-out answer is no ...                true     (empty)             (empty)
select 'has_perm' as item,
       to_regprocedure('public.has_perm(uuid,text)') is not null as present,
       has_function_privilege('authenticated', 'public.has_perm(uuid,text)', 'execute') as authenticated_exec,
       has_function_privilege('anon', 'public.has_perm(uuid,text)', 'execute') as anon_exec
union all
select 'role_default_perms',
       to_regprocedure('public.role_default_perms(text)') is not null,
       has_function_privilege('authenticated', 'public.role_default_perms(text)', 'execute'),
       has_function_privilege('anon', 'public.role_default_perms(text)', 'execute')
union all
select 'index business_memberships_user_id_idx',
       to_regclass('public.business_memberships_user_id_idx') is not null, null, null
union all
select 'staff defaults = rentals,clients,payments.record,requests.decide',
       public.role_default_perms('staff')
         = array['rentals', 'clients', 'payments.record', 'requests.decide'], null, null
union all
select 'signed-out answer is no (SQL editor has no login)',
       public.has_perm((select b.id from public.businesses b order by b.id limit 1), 'rentals') = false, null, null;
