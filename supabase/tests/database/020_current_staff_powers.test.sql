-- FND-02 phase 2 (PR 3.1) · plan docs/engineering/plans/M1-step3-plan.md §2.5
-- CHARACTERISATION of what an agent (database role `staff`) and an owner can do
-- TODAY. These assertions describe current behaviour, including known security
-- gaps — they are NOT the target. Every line starting "KNOWN ISSUE" must be flipped
-- by the PR that fixes it (SEC-01 = 3.16 for P0-1/#61/#64; VEH-00 for #39), so a
-- change in database behaviour can never go unnoticed.
-- Requires the seed: supabase/tests-seed/*.sql. All probes are rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(45);

-- ---- agent-a reads money tables (P0-1) --------------------------------------
select ok(r.err is null and r.n > 0, 'KNOWN ISSUE P0-1 (#1) — SEC-01 flips this: agent-a reads payments [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('select 1 from public.payments where business_id = %L', tests.biz('a'))) r;
select ok(r.err is null and r.n > 0, 'KNOWN ISSUE P0-1 (#1) — SEC-01 flips this: agent-a reads expenses [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('select 1 from public.expenses where business_id = %L', tests.biz('a'))) r;
select ok(r.err is null and r.n > 0, 'KNOWN ISSUE P0-1 (#1) — SEC-01 flips this: agent-a reads traffic_fines [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('select 1 from public.traffic_fines where business_id = %L', tests.biz('a'))) r;
select ok(r.err is null and r.n > 0, 'KNOWN ISSUE P0-1 (#1) — SEC-01 flips this: agent-a reads deposit_transactions [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('select 1 from public.deposit_transactions where business_id = %L', tests.biz('a'))) r;

-- ---- agent-a writes money (P0-1, #63) ---------------------------------------
select ok(r.err is null and r.n = 1, 'agent-a can record a payment (stays allowed after SEC-01: payments.record) [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format(
  'insert into public.payments (business_id, rental_id, amount_cents, kind) values (%L, %L, 500, %L)',
  tests.biz('a'), tests.id('a:rental:future'), 'payment')) r;
select ok(r.err is null and r.n = 1, 'KNOWN ISSUE P0-1 (#1) — SEC-01 flips this: agent-a changes a payment amount [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('update public.payments set amount_cents = 1 where id = %L', tests.id('a:pay:1'))) r;
select ok(r.err is null and r.n = 1, 'KNOWN ISSUE P0-1 (#1) — SEC-01 flips this: agent-a deletes a payment [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('delete from public.payments where id = %L', tests.id('a:pay:1'))) r;
select ok(r.err is null and r.n = 1 and r.val = '0',
  'KNOWN ISSUE P0-1 (#1) + #63 — SEC-01/DAT-01 flip this: agent-a deletes a closed rental and its payments go with it [' || tests.fmt(r) || ']')
from tests.probe('agent-a',
  format('delete from public.rentals where id = %L', tests.id('a:rental:closed')),
  format('select count(*) from public.payments where rental_id = %L', tests.id('a:rental:closed'))) r;
select ok(r.err is null and r.n = 1, 'KNOWN ISSUE P0-1 (#1) — SEC-01 flips this: agent-a sets rentals.total_cents directly [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('update public.rentals set total_cents = 1 where id = %L', tests.id('a:rental:future'))) r;

-- ---- agent-a writes cars/promo counters directly (#39) ----------------------
select ok(r.err is null and r.n = 1, 'KNOWN ISSUE P0-1 (#1)/#39 — SEC-01 flips this: agent-a updates vehicles status and mileage [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('update public.vehicles set status = %L, mileage = 1 where id = %L', 'MAINTENANCE', tests.id('a:vehicle:1'))) r;
select ok(r.err is null and r.n = 1, 'KNOWN ISSUE P0-1 (#1)/#39 — SEC-01 flips this: agent-a updates promo_codes.used_count [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('update public.promo_codes set used_count = used_count + 1 where id = %L', tests.id('a:promo:1'))) r;

-- ---- agent-a writes the email log (#64) -------------------------------------
select ok(r.err is null and r.n = 1, 'KNOWN ISSUE P0-1 (#1)/#64 — SEC-01 flips this: agent-a inserts into email_log [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format(
  'insert into public.email_log (business_id, kind, status) values (%L, %L, %L)', tests.biz('a'), 'test', 'sent')) r;
select ok(r.err is null and r.n = 1, 'KNOWN ISSUE P0-1 (#1)/#64 — SEC-01 flips this: agent-a deletes from email_log [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('delete from public.email_log where id = %L', tests.id('a:email:1'))) r;

-- ---- agent-a writes settings sections that are off for agents ---------------
select ok(r.err is null and r.n = 1, 'KNOWN ISSUE P0-1 (#1) — SEC-01 flips this: agent-a inserts a price rule [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format(
  'insert into public.price_rules (business_id, start_date, adjust_type, adjust_value) values (%L, current_date, %L, 5)',
  tests.biz('a'), 'percent')) r;
select ok(r.err is null and r.n = 1, 'KNOWN ISSUE P0-1 (#1) — SEC-01 flips this: agent-a updates a price rule [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('update public.price_rules set adjust_value = 50 where id = %L', tests.id('a:price:1'))) r;
select ok(r.err is null and r.n = 1, 'KNOWN ISSUE P0-1 (#1) — SEC-01 flips this: agent-a updates site_settings [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('update public.site_settings set data = %L::jsonb where business_id = %L', '{}', tests.biz('a'))) r;

-- ---- role_permissions: already correct today ---------------------------------
select ok(r.err is null and r.n = 0, 'agent-a cannot update role_permissions (0 rows; correct today, stays) [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('update public.role_permissions set permissions = %L::jsonb where business_id = %L', '{}', tests.biz('a'))) r;
select ok(r.err is null and r.n = 0, 'owner-a cannot update role_permissions directly either (no write policy today; 3.16 adds owner-write) [' || tests.fmt(r) || ']')
from tests.probe('owner-a', format('update public.role_permissions set permissions = %L::jsonb where business_id = %L', '{}', tests.biz('a'))) r;

-- ---- businesses row (#61) ----------------------------------------------------
select ok(r.err is null and r.n = 1 and r.val = '0',
  'KNOWN ISSUE #61 — SEC-01/DAT-01 flip this: owner-a deletes the business row and every payment of A goes with it (cascade) [' || tests.fmt(r) || ']')
from tests.probe('owner-a',
  format('delete from public.businesses where id = %L', tests.biz('a')),
  format('select count(*) from public.payments where business_id = %L', tests.biz('a'))) r;
select ok(r.err is null and r.n = 0, 'manager-a cannot delete the business row (0 rows) [' || tests.fmt(r) || ']')
from tests.probe('manager-a', format('delete from public.businesses where id = %L', tests.biz('a'))) r;
select ok(r.err is null and r.n = 0, 'agent-a cannot delete the business row (0 rows) [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format('delete from public.businesses where id = %L', tests.biz('a'))) r;
select ok(r.err is null and r.n = 1,
  'KNOWN ISSUE #61 — SEC-01 flips this: outsider inserts a business it owns directly, bypassing onboarding [' || tests.fmt(r) || ']')
from tests.probe('outsider', format(
  'insert into public.businesses (owner_id, slug, name) values (%L, %L, %L)',
  tests.uid('outsider'), 'test-outsider', 'Test Outsider Business')) r;

-- ---- today's policy set, one line per table ----------------------------------
-- A policy appearing, disappearing or changing command/role turns this red until
-- the expected line is updated ON PURPOSE in the PR that changes it.
-- Format: name:command:roles; ... (from pg_policies)
select is(tests.policies('audit_log'), 'members_read_audit:SELECT:authenticated; own audit select:SELECT:public', 'policies on audit_log (pinned)');
select is(tests.policies('business_memberships'), 'members_read_team:SELECT:authenticated', 'policies on business_memberships (pinned)');
select is(tests.policies('businesses'), 'members_read_business:SELECT:authenticated; own businesses:ALL:public', 'policies on businesses (pinned)');
select is(tests.policies('clients'), 'members_access:ALL:authenticated; own clients:ALL:public', 'policies on clients (pinned)');
select is(tests.policies('deposit_transactions'), 'members_access:ALL:authenticated; own deposit_transactions:ALL:public', 'policies on deposit_transactions (pinned)');
select is(tests.policies('email_log'), 'members_access:ALL:authenticated; own email_log:SELECT:public', 'policies on email_log (pinned)');
select is(tests.policies('expenses'), 'members_access:ALL:authenticated; own expenses:ALL:public', 'policies on expenses (pinned)');
select is(tests.policies('leads'), 'members_access:ALL:authenticated; own leads:ALL:public', 'policies on leads (pinned)');
select is(tests.policies('login_locations'), 'own locations insert:INSERT:public; own locations select:SELECT:public; own locations update:UPDATE:public', 'policies on login_locations (pinned)');
select is(tests.policies('maintenance_blocks'), 'members_access:ALL:authenticated; own maintenance_blocks:ALL:public', 'policies on maintenance_blocks (pinned)');
select is(tests.policies('payments'), 'members_access:ALL:authenticated; own payments:ALL:public', 'policies on payments (pinned)');
select is(tests.policies('price_rules'), 'members_access:ALL:authenticated; own price_rules:ALL:public', 'policies on price_rules (pinned)');
select is(tests.policies('promo_codes'), 'members_access:ALL:authenticated; own promo_codes:ALL:public', 'policies on promo_codes (pinned)');
select is(tests.policies('rate_limits'), '(none)', 'policies on rate_limits (pinned)');
select is(tests.policies('rental_conditions'), 'members_access:ALL:authenticated; own rental_conditions:ALL:public', 'policies on rental_conditions (pinned)');
select is(tests.policies('rental_extras'), 'members_access:ALL:authenticated; own rental_extras:ALL:public', 'policies on rental_extras (pinned)');
select is(tests.policies('rentals'), 'members_access:ALL:authenticated; own rentals:ALL:public', 'policies on rentals (pinned)');
select is(tests.policies('reviews'), 'members_access:ALL:authenticated; own reviews:ALL:public', 'policies on reviews (pinned)');
select is(tests.policies('role_permissions'), 'role_perms_read:SELECT:public', 'policies on role_permissions (pinned)');
select is(tests.policies('site_settings'), 'members_access:ALL:authenticated; own site_settings:ALL:public', 'policies on site_settings (pinned)');
select is(tests.policies('traffic_fines'), 'members_access:ALL:authenticated; own traffic_fines:ALL:public', 'policies on traffic_fines (pinned)');
select is(tests.policies('trusted_devices'), 'own devices delete:DELETE:public; own devices insert:INSERT:public; own devices select:SELECT:public', 'policies on trusted_devices (pinned)');
select is(tests.policies('vehicles'), 'members_access:ALL:authenticated; own vehicles:ALL:public', 'policies on vehicles (pinned)');

select * from finish();
rollback;
