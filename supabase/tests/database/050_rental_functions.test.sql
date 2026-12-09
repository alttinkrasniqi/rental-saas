-- VEH-00b (PR 3.8) · ADR-0005 M1 slice 4 · ADR-0003 §1 · plan docs/engineering/plans/M1-step3-plan.md row 3.8, §4.1
-- public.record_handover / record_return / use_promo_code (migration 202612091200):
--   R0 seed preconditions (realistic role rows, QA SEC-01a D-1)
--   R1 record_handover   · R2 record_return   · R3 use_promo_code (max uses, counter logic)
--   R4 privileges and shape · R5 nothing else changed (no policy uses the new functions).
-- Every call is made AS the actor through tests.probe (role authenticated + the actor's
-- auth.uid(); 'anon' = not signed in) inside a sub-transaction that is rolled back, so
-- each probe starts from the seed. The p_check column is read as the same actor
-- (or as postgres when the probe actor is postgres) after the call.
-- Seed (supabase/tests-seed/30_data.sql), per business X in {a, b}:
--   X:rental:future RESERVED on X:vehicle:1 (mileage 50000), X:rental:closed COMPLETED,
--   X:promo:1 (max_uses 100, used 0), X:vehicle:2 (mileage 30000).
-- Real concurrency (two sessions) cannot run inside one pgTAP transaction; R3 proves the
-- single-statement guard (sequential calls past the limit, stale-count scenario). The
-- row-lock re-check is standard Postgres READ COMMITTED behaviour (UPDATE ... WHERE).
begin;
create extension if not exists pgtap with schema extensions;
select plan(67);

-- helpers (exist only inside this transaction) ---------------------------------
create function tests.handover_sql(p_biz text, p_rental text)
returns text language sql immutable as $$
  select format('select public.record_handover(%L::uuid, %L::uuid)', tests.biz(p_biz), tests.id(p_rental))
$$;
create function tests.return_sql(p_biz text, p_rental text, p_km int)
returns text language sql immutable as $$
  select format('select public.record_return(%L::uuid, %L::uuid, %s)', tests.biz(p_biz), tests.id(p_rental),
                coalesce(p_km::text, 'null'))
$$;
create function tests.promo_sql(p_biz text, p_promo text)
returns text language sql immutable as $$
  select format('select public.use_promo_code(%L::uuid, %L::uuid)', tests.biz(p_biz), tests.id(p_promo))
$$;
create function tests.rental_state(p_rental text)
returns text language sql immutable as $$
  select format('select status || ''|'' || (handed_over_at is not null)::text || ''|'' || (returned_at is not null)::text
                        || ''|'' || coalesce(return_mileage::text, ''-'') || ''|'' || total_cents::text
                   from public.rentals where id = %L', tests.id(p_rental))
$$;
create function tests.car_km(p_vehicle text)
returns text language sql immutable as $$
  select format('select coalesce(mileage::text, ''-'') from public.vehicles where id = %L', tests.id(p_vehicle))
$$;
-- Calls use_promo_code n times (each call is its own statement, so it sees the
-- previous calls' counts) -> 'true,true,false|<used_count after>'.
create function tests.use_n(p_biz text, p_promo text, p_n int)
returns text language plpgsql as $$
declare
  v_out text[] := '{}';
  v_used int;
begin
  for i in 1 .. p_n loop
    v_out := v_out || public.use_promo_code(tests.biz(p_biz), tests.id(p_promo))::text;
  end loop;
  select used_count into v_used from public.promo_codes where id = tests.id(p_promo);
  return array_to_string(v_out, ',') || '|' || v_used::text;
end $$;
create function tests.promo_used(p_promo text)
returns text language sql immutable as $$
  select format('select used_count::text from public.promo_codes where id = %L', tests.id(p_promo))
$$;

-- =============================================================================
-- R0 seed preconditions: managers and agents are NOT locked out (D-1). 4
-- =============================================================================
select is(r.val, 'true', 'R0 seeded agent-a has Rentals under has_perm [' || tests.fmt(r) || ']')
from tests.probe('agent-a', 'select 1', format('select public.has_perm(%L::uuid, ''rentals'')::text', tests.biz('a'))) r;
select is(r.val, 'false', 'R0 seeded agent-a has no Cars (built-in staff values) [' || tests.fmt(r) || ']')
from tests.probe('agent-a', 'select 1', format('select public.has_perm(%L::uuid, ''cars'')::text', tests.biz('a'))) r;
select is(r.val, 'true', 'R0 seeded manager-b has Finance [' || tests.fmt(r) || ']')
from tests.probe('manager-b', 'select 1', format('select public.has_perm(%L::uuid, ''finance'')::text', tests.biz('b'))) r;
select is((select count(*)::int from public.role_permissions
            where business_id in (tests.biz('a'), tests.biz('b'))
              and permissions ?& array['rentals', 'calendar', 'clients', 'cars', 'marketing', 'finance', 'website', 'settings',
                                       'payments.record', 'payments.refund', 'pricing.override', 'rentals.void',
                                       'requests.decide', 'finance.write']
              and not permissions ? 'rentals.create'),
  4, 'R0 all 4 seeded role rows carry the 8 section keys + 6 switches (no bogus keys)');

-- =============================================================================
-- R1 record_handover. 17
-- =============================================================================
select is(r.val, 'ACTIVE|true|false|-|9500', 'R1 owner-a hands over A''s reserved rental -> ACTIVE [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.handover_sql('a', 'a:rental:future'), tests.rental_state('a:rental:future')) r;
select is(r.val, 'ACTIVE|true|false|-|9500', 'R1 manager-a hands over [' || tests.fmt(r) || ']')
from tests.probe('manager-a', tests.handover_sql('a', 'a:rental:future'), tests.rental_state('a:rental:future')) r;
select is(r.val, 'ACTIVE|true|false|-|9500', 'R1 agent-a (staff, Rentals on) hands over [' || tests.fmt(r) || ']')
from tests.probe('agent-a', tests.handover_sql('a', 'a:rental:future'), tests.rental_state('a:rental:future')) r;
select is(r.val, 'ACTIVE|true|false|-|9500', 'R1 owner-b hands over B''s own rental [' || tests.fmt(r) || ']')
from tests.probe('owner-b', tests.handover_sql('b', 'b:rental:future'), tests.rental_state('b:rental:future')) r;
select ok(r.err is null and r.val = tests.id('a:rental:future')::text, 'R1 returns the rental id [' || tests.fmt(r) || ']')
from tests.probe('owner-a', 'select 1', tests.handover_sql('a', 'a:rental:future')) r;

-- Already ACTIVE stays ACTIVE (handover repeated / rental started now).
update public.rentals set status = 'ACTIVE' where id = tests.id('a:rental:future');
select is(r.val, 'ACTIVE|true|false|-|9500', 'R1 an ACTIVE rental stays ACTIVE [' || tests.fmt(r) || ']')
from tests.probe('agent-a', tests.handover_sql('a', 'a:rental:future'), tests.rental_state('a:rental:future')) r;
update public.rentals set status = 'RESERVED' where id = tests.id('a:rental:future');

-- Refusals: nothing changes.
select is(r.err, '42501', 'R1 outsider is refused [' || tests.fmt(r) || ']')
from tests.probe('outsider', tests.handover_sql('a', 'a:rental:future')) r;
select is(r.err, '42501', 'R1 anon cannot execute it [' || tests.fmt(r) || ']')
from tests.probe('anon', tests.handover_sql('a', 'a:rental:future')) r;
select is(r.err, '42501', 'R1 owner-b naming business A is refused (not a member of A) [' || tests.fmt(r) || ']')
from tests.probe('owner-b', tests.handover_sql('a', 'a:rental:future')) r;
select is(r.err, 'P0002', 'R1 owner-b with B''s id and A''s rental -> not found in B [' || tests.fmt(r) || ']')
from tests.probe('owner-b', format('select public.record_handover(%L::uuid, %L::uuid)', tests.biz('b'), tests.id('a:rental:future'))) r;
select is(r.err, '55000', 'R1 a COMPLETED rental cannot be handed over [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.handover_sql('a', 'a:rental:closed')) r;
update public.rentals set status = 'CANCELLED' where id = tests.id('a:rental:future');
select is(r.err, '55000', 'R1 a CANCELLED rental cannot be handed over [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.handover_sql('a', 'a:rental:future')) r;
update public.rentals set status = 'RESERVED' where id = tests.id('a:rental:future');
select is(r.err, '22023', 'R1 null rental -> 22023 [' || tests.fmt(r) || ']')
from tests.probe('owner-a', format('select public.record_handover(%L::uuid, null)', tests.biz('a'))) r;

-- Agent with Rentals switched off (per-person override) is refused.
update public.business_memberships set permissions = '{"rentals": false}' where id = tests.id('a:m:agent');
select is(r.err, '42501', 'R1 agent-a with Rentals off is refused [' || tests.fmt(r) || ']')
from tests.probe('agent-a', tests.handover_sql('a', 'a:rental:future')) r;
update public.business_memberships set permissions = null where id = tests.id('a:m:agent');

-- Signed in as authenticated but without a user id: refused.
select is(r.err, '42501', 'R1 authenticated without auth.uid() is refused [' || tests.fmt(r) || ']')
from tests.probe('postgres', 'select set_config(''role'', ''authenticated'', true)', tests.handover_sql('a', 'a:rental:future')) r;

-- Nothing above leaked out of its probe.
select is((select status || '|' || (handed_over_at is null)::text from public.rentals where id = tests.id('a:rental:future')),
  'RESERVED|true', 'R1 seed rental unchanged after the probes');
select is((select status from public.rentals where id = tests.id('b:rental:future')), 'RESERVED', 'R1 B''s rental unchanged');

-- =============================================================================
-- R2 record_return. 20
-- =============================================================================
select is(r.val, 'COMPLETED|false|true|50500|9500', 'R2 owner-a returns with 50500 km -> COMPLETED, km saved on the rental [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.return_sql('a', 'a:rental:future', 50500), tests.rental_state('a:rental:future')) r;
select is(r.val, '50500', 'R2 ... and the rental''s car odometer goes up to 50500 [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.return_sql('a', 'a:rental:future', 50500), tests.car_km('a:vehicle:1')) r;
select is(r.val, 'COMPLETED|false|true|50100|9500', 'R2 agent-a returns [' || tests.fmt(r) || ']')
from tests.probe('agent-a', tests.return_sql('a', 'a:rental:future', 50100), tests.rental_state('a:rental:future')) r;
select is(r.val, 'COMPLETED|false|true|50100|9500', 'R2 manager-a returns [' || tests.fmt(r) || ']')
from tests.probe('manager-a', tests.return_sql('a', 'a:rental:future', 50100), tests.rental_state('a:rental:future')) r;
select is(r.val, '50000', 'R2 a LOWER km is kept on the rental but never lowers the car (stays 50000) [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.return_sql('a', 'a:rental:future', 40000), tests.car_km('a:vehicle:1')) r;
select is(r.val, 'COMPLETED|false|true|40000|9500', 'R2 ... the typed 40000 is on the rental [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.return_sql('a', 'a:rental:future', 40000), tests.rental_state('a:rental:future')) r;
select is(r.val, '50000|-', 'R2 no km typed -> car odometer and updated_at untouched [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.return_sql('a', 'a:rental:future', null),
  format('select mileage::text || ''|'' || case when updated_at >= now() then ''touched'' else ''-'' end from public.vehicles where id = %L', tests.id('a:vehicle:1'))) r;
update public.vehicles set mileage = null where id = tests.id('a:vehicle:1');
select is(r.val, '0', 'R2 a car with no odometer yet takes the typed value (0 accepted) [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.return_sql('a', 'a:rental:future', 0), tests.car_km('a:vehicle:1')) r;
update public.vehicles set mileage = 50000 where id = tests.id('a:vehicle:1');
select is(r.val, '30000', 'R2 the other car of A is never touched [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.return_sql('a', 'a:rental:future', 60000), tests.car_km('a:vehicle:2')) r;

-- Bad mileage: refused before anything else (same limits as the app).
select is(r.err, '22023', 'R2 negative km refused [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.return_sql('a', 'a:rental:future', -1)) r;
select is(r.err, '22023', 'R2 km above 10,000,000 refused [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.return_sql('a', 'a:rental:future', 10000001)) r;

-- Wrong state / wrong tenant / not allowed.
select is(r.err, '55000', 'R2 a COMPLETED rental cannot be returned again [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.return_sql('a', 'a:rental:closed', 60000)) r;
select is(r.err, '42501', 'R2 outsider refused [' || tests.fmt(r) || ']')
from tests.probe('outsider', tests.return_sql('a', 'a:rental:future', 60000)) r;
select is(r.err, '42501', 'R2 anon cannot execute it [' || tests.fmt(r) || ']')
from tests.probe('anon', tests.return_sql('a', 'a:rental:future', 60000)) r;
select is(r.err, '42501', 'R2 manager-b naming business A refused [' || tests.fmt(r) || ']')
from tests.probe('manager-b', tests.return_sql('a', 'a:rental:future', 60000)) r;
select is(r.err, 'P0002', 'R2 agent-b with B''s id and A''s rental -> not found [' || tests.fmt(r) || ']')
from tests.probe('agent-b', format('select public.record_return(%L::uuid, %L::uuid, 60000)', tests.biz('b'), tests.id('a:rental:future'))) r;

-- A rental of A that (wrongly, #17: no composite FK yet) points at B's car: B's car is never written.
insert into public.rentals (id, business_id, vehicle_id, client_id, status, pickup_at, return_at, daily_rate_cents, total_cents)
values (tests.id('a:rental:foreign-car'), tests.biz('a'), tests.id('b:vehicle:2'), tests.id('a:client:1'), 'ACTIVE',
        now() - interval '1 day', now() + interval '1 day', 3000, 6000);
-- (owner-a cannot read B's car through RLS, so the call is made as owner-a and the car read as postgres.)
do $$
begin
  perform tests.act_as('owner-a');
  perform public.record_return(tests.biz('a'), tests.id('a:rental:foreign-car'), 99999);
  perform tests.reset();
end $$;
select is((select mileage from public.vehicles where id = tests.id('b:vehicle:2')), 30000,
  'R2 a car of another business is never written, even if the rental points at it');

-- Open-ended: final date = now, total = max(1, UTC days) x day price + stored extras.
insert into public.rentals (id, business_id, vehicle_id, client_id, status, open_ended, pickup_at, return_at,
                            daily_rate_cents, total_cents, extras)
values (tests.id('a:rental:open'), tests.biz('a'), tests.id('a:vehicle:2'), tests.id('a:client:2'), 'ACTIVE', true,
        now() - interval '3 days', now() - interval '3 days' + interval '1 hour', 3000, 0,
        '[{"name": "GPS", "amount_cents": 500}, {"name": "Seat", "amount_cents": 250.4}, {"name": "Bad", "amount_cents": -100}, {"name": "None"}]');
select is(r.val, 'COMPLETED|false|true|-|9750', 'R2 open-ended: 3 days x 30.00 + extras 7.50 = 97.50 [' || tests.fmt(r) || ']')
from tests.probe('agent-a', tests.return_sql('a', 'a:rental:open', null), tests.rental_state('a:rental:open')) r;
select is(r.val, 'true', 'R2 open-ended: the return date becomes the return moment [' || tests.fmt(r) || ']')
from tests.probe('agent-a', tests.return_sql('a', 'a:rental:open', null),
  format('select (return_at = returned_at and return_at = now())::text from public.rentals where id = %L', tests.id('a:rental:open'))) r;
update public.rentals set pickup_at = now() + interval '2 hours', return_at = now() + interval '3 hours' where id = tests.id('a:rental:open');
select is(r.val, 'COMPLETED|false|true|-|3750', 'R2 open-ended returned before pickup: minimum 1 day [' || tests.fmt(r) || ']')
from tests.probe('agent-a', tests.return_sql('a', 'a:rental:open', null), tests.rental_state('a:rental:open')) r;

-- =============================================================================
-- R3 use_promo_code. 16
-- =============================================================================
select is(r.val, '1', 'R3 owner-a counts one use of A''s code [' || tests.fmt(r) || ']')
from tests.probe('owner-a', tests.promo_sql('a', 'a:promo:1'), tests.promo_used('a:promo:1')) r;
select is(r.val, 'true', 'R3 ... and gets true back [' || tests.fmt(r) || ']')
from tests.probe('owner-a', 'select 1', tests.promo_sql('a', 'a:promo:1')) r;
select is(r.val, '1', 'R3 agent-a counts a use [' || tests.fmt(r) || ']')
from tests.probe('agent-a', tests.promo_sql('a', 'a:promo:1'), tests.promo_used('a:promo:1')) r;
select is(r.val, '1', 'R3 manager-a counts a use [' || tests.fmt(r) || ']')
from tests.probe('manager-a', tests.promo_sql('a', 'a:promo:1'), tests.promo_used('a:promo:1')) r;
select is(r.err, '42501', 'R3 outsider refused [' || tests.fmt(r) || ']')
from tests.probe('outsider', tests.promo_sql('a', 'a:promo:1')) r;
select is(r.err, '42501', 'R3 anon cannot execute it [' || tests.fmt(r) || ']')
from tests.probe('anon', tests.promo_sql('a', 'a:promo:1')) r;
select is(r.err, '42501', 'R3 owner-b naming business A refused [' || tests.fmt(r) || ']')
from tests.probe('owner-b', tests.promo_sql('a', 'a:promo:1')) r;
select is(r.err, 'P0002', 'R3 owner-b with B''s id and A''s code -> not found [' || tests.fmt(r) || ']')
from tests.probe('owner-b', format('select public.use_promo_code(%L::uuid, %L::uuid)', tests.biz('b'), tests.id('a:promo:1'))) r;
update public.business_memberships set permissions = '{"rentals": false}' where id = tests.id('a:m:agent');
select is(r.err, '42501', 'R3 agent-a with Rentals off refused [' || tests.fmt(r) || ']')
from tests.probe('agent-a', tests.promo_sql('a', 'a:promo:1')) r;
update public.business_memberships set permissions = null where id = tests.id('a:m:agent');

-- Max uses: the last use is taken once; then false and the counter stays at the limit.
update public.promo_codes set max_uses = 2, used_count = 1 where id = tests.id('a:promo:1');
select is(r.val, 'true,false|2', 'R3 at 1 of 2: first call true, second false, counter 2 [' || tests.fmt(r) || ']')
from tests.probe('agent-a', 'select 1', 'select tests.use_n(''a'', ''a:promo:1'', 2)') r;
-- Five bookings in a row against max 3 from zero: exactly 3 counted.
update public.promo_codes set max_uses = 3, used_count = 0 where id = tests.id('a:promo:1');
select is(r.val, 'true,true,true,false,false|3', 'R3 5 calls against max 3: exactly 3 true, counter 3 [' || tests.fmt(r) || ']')
from tests.probe('owner-a', 'select 1', 'select tests.use_n(''a'', ''a:promo:1'', 5)') r;
-- Stale count (#20): the app read used_count = 0 earlier; meanwhile another booking took the
-- last use. The function decides on the CURRENT value, not on what the app read.
update public.promo_codes set max_uses = 1, used_count = 1 where id = tests.id('a:promo:1');
select is(r.val, 'false', 'R3 used up meanwhile -> false, nothing counted [' || tests.fmt(r) || ']')
from tests.probe('owner-a', 'select 1', tests.promo_sql('a', 'a:promo:1')) r;
select is((select used_count from public.promo_codes where id = tests.id('a:promo:1')), 1, 'R3 ... counter still 1');
-- No limit: always counts.
update public.promo_codes set max_uses = null, used_count = 7 where id = tests.id('a:promo:1');
select is(r.val, '8', 'R3 no limit: 7 -> 8 [' || tests.fmt(r) || ']')
from tests.probe('agent-a', tests.promo_sql('a', 'a:promo:1'), tests.promo_used('a:promo:1')) r;
update public.promo_codes set max_uses = 100, used_count = 0 where id = tests.id('a:promo:1');

-- Service key (public booking site): allowed without a user, still only inside the business named.
select is(r.val, 'true', 'R3 service key counts A''s code for business A [' || tests.fmt(r) || ']')
from tests.probe('postgres', 'select set_config(''role'', ''service_role'', true)', tests.promo_sql('a', 'a:promo:1')) r;
select is(r.err, 'P0002', 'R3 service key cannot count A''s code under business B [' || tests.fmt(r) || ']')
from tests.probe('postgres', 'select set_config(''role'', ''service_role'', true)',
  format('select public.use_promo_code(%L::uuid, %L::uuid)::text', tests.biz('b'), tests.id('a:promo:1'))) r;

-- =============================================================================
-- R4 privileges and shape. 8
-- =============================================================================
select ok(not has_function_privilege('anon', 'public.record_handover(uuid, uuid)', 'execute'), 'R4 anon: no EXECUTE on record_handover');
select ok(not has_function_privilege('anon', 'public.record_return(uuid, uuid, integer)', 'execute'), 'R4 anon: no EXECUTE on record_return');
select ok(not has_function_privilege('anon', 'public.use_promo_code(uuid, uuid)', 'execute'), 'R4 anon: no EXECUTE on use_promo_code');
select ok(has_function_privilege('authenticated', 'public.record_handover(uuid, uuid)', 'execute')
      and has_function_privilege('authenticated', 'public.record_return(uuid, uuid, integer)', 'execute')
      and has_function_privilege('authenticated', 'public.use_promo_code(uuid, uuid)', 'execute'),
  'R4 authenticated: EXECUTE on all three');
select ok(not has_function_privilege('service_role', 'public.record_handover(uuid, uuid)', 'execute')
      and not has_function_privilege('service_role', 'public.record_return(uuid, uuid, integer)', 'execute'),
  'R4 service_role: no EXECUTE on record_handover / record_return (team members only)');
select ok(has_function_privilege('service_role', 'public.use_promo_code(uuid, uuid)', 'execute'),
  'R4 service_role: EXECUTE on use_promo_code (public booking site)');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) e
            where p.oid in ('public.record_handover(uuid, uuid)'::regprocedure, 'public.record_return(uuid, uuid, integer)'::regprocedure,
                            'public.use_promo_code(uuid, uuid)'::regprocedure)
              and e.grantee = 0),
  0, 'R4 PUBLIC: no EXECUTE on any of the three');
select is((select string_agg(format('%s:%s:%s:%s', p.proname, p.prosecdef::text, p.provolatile, array_to_string(p.proconfig, ',')), '; ' order by p.proname)
             from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('record_handover', 'record_return', 'use_promo_code')),
  'record_handover:true:v:search_path=""; record_return:true:v:search_path=""; use_promo_code:true:v:search_path=""',
  'R4 all three: SECURITY DEFINER, VOLATILE, search_path fixed to empty, exactly one overload each');

-- =============================================================================
-- R5 nothing else changed. 2
-- =============================================================================
set local search_path = "$user", public, extensions;
-- BKG-01a (202612091300) adds two NEW tables with their own SELECT policies (booking_requests,
-- blocked_phones; tested in 060/061): left out, so this still means "no existing policy changed".
select is((select count(*)::int from pg_policies where schemaname = 'public'
              and tablename not in ('booking_requests', 'blocked_phones')),
  44, 'R5 public still has 44 policies (outside the BKG-01a tables)');
select is((select count(*)::int from pg_policies
            where coalesce(qual, '') ~ '(record_handover|record_return|use_promo_code)'
               or coalesce(with_check, '') ~ '(record_handover|record_return|use_promo_code)'),
  0, 'R5 no policy uses the new functions');

select * from finish();
rollback;
