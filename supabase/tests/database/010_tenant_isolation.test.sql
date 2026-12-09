-- FND-02 phase 2 (PR 3.1) · plan docs/engineering/plans/M1-step3-plan.md §2.4
-- Tenant isolation under the CURRENT policies: a member of business A never reads,
-- changes, deletes or creates business B's rows (and vice versa); a signed-in user
-- without membership ("outsider") and anon see and write nothing.
-- Every actor first proves it DOES see its own seeded rows (positive control), so a
-- broken seed or a policy that hides everything cannot pass by accident.
-- Requires the seed: supabase/tests-seed/*.sql. All probes are rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(972);

-- 0. coverage: every public table/view is in this file. A NEW table turns this red
--    until it is added below (and to supabase/tests-seed/30_data.sql).
select is(
  (select array_agg(c.relname::text order by c.relname)
     from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r', 'p', 'v')
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')),
  array['audit_log', 'blocked_phones', 'booking_requests', 'business_memberships', 'businesses', 'client_stats', 'clients',
        'deposit_transactions', 'email_log', 'expenses', 'leads', 'login_locations',
        'maintenance_blocks', 'payments', 'price_rules', 'promo_codes', 'rate_limits',
        'rental_conditions', 'rental_extras', 'rentals', 'reviews', 'role_permissions',
        'site_settings', 'traffic_fines', 'trusted_devices', 'vehicles'],
  'coverage: the public tables/views are exactly the ones tested here (rate_limits: no policies, see 001; booking_requests and blocked_phones: 050)');

-- booking_requests / blocked_phones (BKG-01a) are NOT in the matrix below on purpose: they have
-- no write privilege for authenticated and none at all for anon (writes only through functions),
-- so the matrix's "update/delete -> 0 rows" cells would read 42501. Their isolation and role
-- tests are in 050_booking_requests.test.sql (S8).

select is((select count(*) from public.businesses where slug in ('test-a', 'test-b')), 2::bigint,
  'seed present: businesses test-a and test-b');

-- 1. business tables: 44 assertions each (6 members x 6 + outsider/anon x 4)
select * from tests.isolation_matrix('businesses', 'id');
select * from tests.isolation_matrix('business_memberships');
select * from tests.isolation_matrix('role_permissions');
select * from tests.isolation_matrix('audit_log');
select * from tests.isolation_matrix('clients');
select * from tests.isolation_matrix('deposit_transactions');
select * from tests.isolation_matrix('email_log');
select * from tests.isolation_matrix('expenses');
select * from tests.isolation_matrix('leads');
select * from tests.isolation_matrix('maintenance_blocks');
select * from tests.isolation_matrix('payments');
select * from tests.isolation_matrix('price_rules');
select * from tests.isolation_matrix('promo_codes');
select * from tests.isolation_matrix('rental_conditions');
select * from tests.isolation_matrix('rental_extras');
select * from tests.isolation_matrix('rentals');
select * from tests.isolation_matrix('reviews');
select * from tests.isolation_matrix('site_settings');
select * from tests.isolation_matrix('traffic_fines');
select * from tests.isolation_matrix('vehicles');

-- 2. the client_stats view (security_invoker): read checks only, 14 assertions
select * from tests.isolation_matrix('client_stats', 'business_id', true);

-- 3. per-user tables: 37 assertions each
select * from tests.user_isolation('trusted_devices');
select * from tests.user_isolation('login_locations');

-- 4. cross-tenant REFERENCES (#17). Foreign-key checks run with the table owner's
--    rights and ignore RLS, so a member of A who knows the id of B's car/client/rental
--    can attach A's rows to it. Today nothing in the database stops this (ids are not
--    listable through RLS, but they are not secret either). Pinned as today's
--    behaviour; composite tenant FKs (3.18, ADR-0006) must flip these to errors.
select ok(r.err is null and r.n = 1,
  'KNOWN ISSUE #17 — 3.18 flips this: owner-a can create an A rental on B''s car and B''s client [' || tests.fmt(r) || ']')
from tests.probe('owner-a', format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, pickup_at, return_at)
   values (%L, %L, %L, %L, now() + interval ''200 days'', now() + interval ''202 days'')',
  tests.biz('a'), tests.id('b:vehicle:2'), tests.id('b:client:2'), 'RESERVED')) r;

select ok(r.err is null and r.n = 1,
  'KNOWN ISSUE #17 — 3.18 flips this: agent-a can record an A payment against B''s rental [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format(
  'insert into public.payments (business_id, rental_id, amount_cents, kind) values (%L, %L, 100, %L)',
  tests.biz('a'), tests.id('b:rental:closed'), 'payment')) r;

select * from finish();
rollback;
