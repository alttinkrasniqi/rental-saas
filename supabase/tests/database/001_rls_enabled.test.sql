-- FND-02 phase 2 (PR 3.1) · plan docs/engineering/plans/M1-step3-plan.md §2.1
-- Guard for known issue #65: anon/authenticated hold full table privileges (Supabase
-- defaults), so RLS is the ONLY barrier. A public table without RLS, or with RLS but
-- no policy where one is expected, must turn this file red.
-- Catalog-only; needs no seed. Runs in a transaction that is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(3);

select is(
  (select coalesce(array_agg(c.relname::text order by c.relname), '{}')
     from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')),
  '{}'::text[],
  'every table in public has row-level security enabled (#65)');

-- rate_limits: RLS on, no policies on purpose (only the SECURITY DEFINER
-- function rate_limit_hit, executable by service_role only, touches it).
select is(
  (select coalesce(array_agg(c.relname::text order by c.relname), '{}')
     from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r', 'p')
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
      and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)),
  array['rate_limits'],
  'only rate_limits has no policies (allow-listed: service-role function only)');

-- Views in public must not bypass RLS: every view runs with the caller's rights.
select is(
  (select coalesce(array_agg(c.relname::text order by c.relname), '{}')
     from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind = 'v'
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
      and not coalesce('security_invoker=on' = any (c.reloptions) or 'security_invoker=true' = any (c.reloptions), false)),
  '{}'::text[],
  'every view in public is security_invoker (RLS of the caller applies)');

select * from finish();
rollback;
