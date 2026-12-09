-- Read-only verification for supabase/migrations/202612091200_veh00b_rental_functions.sql
-- (VEH-00b, ADR-0005, ADR-0003, ADR-0002). Changes nothing. Run in the Supabase SQL editor after applying.
--
-- EXPECTED: exactly 3 rows; present = true and authenticated_exec = true on every row;
-- anon_exec = false on every row; service_exec = false, false, true:
--   item              present  authenticated_exec  anon_exec  service_exec
--   record_handover   true     true                false      false
--   record_return     true     true                false      false
--   use_promo_code    true     true                false      true
select f.item,
       to_regprocedure(f.sig) is not null as present,
       has_function_privilege('authenticated', f.sig, 'execute') as authenticated_exec,
       has_function_privilege('anon', f.sig, 'execute') as anon_exec,
       has_function_privilege('service_role', f.sig, 'execute') as service_exec
  from (values (1, 'record_handover', 'public.record_handover(uuid,uuid)'),
               (2, 'record_return',   'public.record_return(uuid,uuid,integer)'),
               (3, 'use_promo_code',  'public.use_promo_code(uuid,uuid)')) f(n, item, sig)
 order by f.n;
