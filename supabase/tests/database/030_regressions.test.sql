-- FND-02 phase 2 (PR 3.1) · plan docs/engineering/plans/M1-step3-plan.md §2.1
-- Regressions for things already shipped: double-booking constraint (BKG-00),
-- rate limiter lock-down (SEC-08), step-1/DAT-01 columns, my_business_ids().
-- Requires the seed: supabase/tests-seed/*.sql. All probes are rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

-- ---- BKG-00: rentals_no_overlap (202612041200) -------------------------------
select ok(exists (select 1 from pg_constraint
                   where conrelid = 'public.rentals'::regclass and conname = 'rentals_no_overlap' and contype = 'x'),
  'rentals_no_overlap exclusion constraint exists');

-- seeded future rental of A: car a:vehicle:1, pickup d+10 10:00, return d+13 10:00
select ok(r.err = '23P01', 'overlapping open rental on the same car is rejected with 23P01 (as owner-a, through RLS) [' || tests.fmt(r) || ']')
from tests.probe('owner-a', format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, pickup_at, return_at)
   select business_id, vehicle_id, client_id, %L, pickup_at + interval ''1 day'', return_at + interval ''1 day''
     from public.rentals where id = %L', 'RESERVED', tests.id('a:rental:future'))) r;

select ok(r.err = '23P01', 'an ACTIVE rental inside a RESERVED one is rejected with 23P01 [' || tests.fmt(r) || ']')
from tests.probe('postgres', format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, pickup_at, return_at)
   select business_id, vehicle_id, client_id, %L, pickup_at + interval ''1 hour'', return_at - interval ''1 hour''
     from public.rentals where id = %L', 'ACTIVE', tests.id('a:rental:future'))) r;

select ok(r.err is null and r.n = 1, 'back-to-back is allowed: next pickup = previous return [' || tests.fmt(r) || ']')
from tests.probe('owner-a', format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, pickup_at, return_at)
   select business_id, vehicle_id, client_id, %L, return_at, return_at + interval ''2 days''
     from public.rentals where id = %L', 'RESERVED', tests.id('a:rental:future'))) r;

select ok(r.err is null and r.n = 1, 'a CANCELLED rental on the same dates does not block [' || tests.fmt(r) || ']')
from tests.probe('owner-a', format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, pickup_at, return_at)
   select business_id, vehicle_id, client_id, %L, pickup_at, return_at from public.rentals where id = %L',
  'CANCELLED', tests.id('a:rental:future'))) r;

select ok(r.err is null and r.n = 1, 'a COMPLETED rental on the same dates does not block [' || tests.fmt(r) || ']')
from tests.probe('owner-a', format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, pickup_at, return_at)
   select business_id, vehicle_id, client_id, %L, pickup_at, return_at from public.rentals where id = %L',
  'COMPLETED', tests.id('a:rental:future'))) r;

select ok(r.err is null and r.n = 1, 'the same dates on ANOTHER car are allowed [' || tests.fmt(r) || ']')
from tests.probe('owner-a', format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, pickup_at, return_at)
   select business_id, %L, client_id, %L, pickup_at, return_at from public.rentals where id = %L',
  tests.id('a:vehicle:2'), 'RESERVED', tests.id('a:rental:future'))) r;

-- ---- SEC-08: rate_limit_hit is service-role only (202612041201) ---------------
select ok(not has_function_privilege('anon', 'public.rate_limit_hit(text, integer, integer)', 'execute'),
  'anon cannot execute rate_limit_hit');
select ok(not has_function_privilege('authenticated', 'public.rate_limit_hit(text, integer, integer)', 'execute'),
  'authenticated cannot execute rate_limit_hit');
select ok(has_function_privilege('service_role', 'public.rate_limit_hit(text, integer, integer)', 'execute'),
  'service_role can execute rate_limit_hit');
select ok(r.err = '42501', 'calling rate_limit_hit as agent-a fails with 42501 [' || tests.fmt(r) || ']')
from tests.probe('agent-a', 'select * from public.rate_limit_hit(''tests:probe'', 1, 60)') r;

-- ---- columns added by DAT-02 (202612041202) and DAT-01 2b (202612061200) -------
select is(
  (select array_agg(column_name::text order by column_name) from information_schema.columns
    where table_schema = 'public' and table_name = 'rentals' and column_name in ('cancel_reason', 'cancelled_by', 'cancelled_at')),
  array['cancel_reason', 'cancelled_at', 'cancelled_by'], 'rentals has the cancel metadata columns');
select is(
  (select array_agg(column_name::text order by column_name) from information_schema.columns
    where table_schema = 'public' and table_name = 'expenses' and column_name in ('voided_at', 'voided_by', 'void_reason')),
  array['void_reason', 'voided_at', 'voided_by'], 'expenses has the void columns');
select is(
  (select array_agg(column_name::text order by column_name) from information_schema.columns
    where table_schema = 'public' and table_name = 'traffic_fines' and column_name in ('voided_at', 'voided_by', 'void_reason')),
  array['void_reason', 'voided_at', 'voided_by'], 'traffic_fines has the void columns');
select ok(exists (select 1 from information_schema.columns
                   where table_schema = 'public' and table_name = 'client_stats' and column_name = 'deleted'),
  'clients.deleted exists and client_stats exposes it');

-- ---- my_business_ids() returns only the caller's business -----------------------
select ok(r.err is null and r.val = tests.biz('a')::text, 'my_business_ids() as agent-a = {A} [' || tests.fmt(r) || ']')
from tests.probe('agent-a', 'select 1', 'select string_agg(x::text, '','' order by x) from public.my_business_ids() x') r;
select ok(r.err is null and r.val = tests.biz('b')::text, 'my_business_ids() as manager-b = {B} [' || tests.fmt(r) || ']')
from tests.probe('manager-b', 'select 1', 'select string_agg(x::text, '','' order by x) from public.my_business_ids() x') r;
select ok(r.err is null and r.val is null, 'my_business_ids() as outsider = {} [' || tests.fmt(r) || ']')
from tests.probe('outsider', 'select 1', 'select string_agg(x::text, '','' order by x) from public.my_business_ids() x') r;
select ok(r.err is null and r.val is null, 'my_business_ids() as anon = {} [' || tests.fmt(r) || ']')
from tests.probe('anon', 'select 1', 'select string_agg(x::text, '','' order by x) from public.my_business_ids() x') r;

select * from finish();
rollback;
