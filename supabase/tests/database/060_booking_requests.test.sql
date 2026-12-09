-- BKG-01a (PR 3.12) · PDR-0007 + founder addendum F1 · ADR-0003 · plan M1-step3-plan.md row 3.12, §4.3
-- Online booking requests in the database (202612091300_bkg01a_booking_requests.sql):
--   S0 structure, privileges, policies   · S1 phone normalisation   · S2 hold end (night rule, DST)
--   S3 create: date limits, input, car    · S4 hold vs hold / rental / maintenance, back-to-back
--   S5 per-phone limit, business cap      · S6 blocked phone, release   · S7 expiry at the exact second
--   S8 tenant isolation + roles (read)    · S9 approval (re-check, price, promo #87, one approval #42)
--   S10 decline (never deletes), walk-in over a hold · S11 the car lock
-- Two truly SIMULTANEOUS requests need two connections; pgTAP runs in one. Here: the second
-- request for a held slot is refused, and the per-car advisory lock is proven to be taken and held
-- until commit (S11). The parallel-connection test belongs to the Vitest DB suite (plan §7).
-- Requires the seed: supabase/tests-seed/*.sql. Everything happens inside this transaction
-- (now() is fixed for the whole file) and is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(163);

-- ---- helpers (exist only inside this transaction) ----------------------------
-- Run ONE statement as an actor ('postgres', 'service_role', 'anon' or a test label) and
-- return its jsonb result, or {"err": SQLSTATE, "msg": ...}. p_keep = false rolls it back.
create function tests.br_call(p_actor text, p_sql text, p_keep boolean default false)
returns jsonb language plpgsql as $$
declare v jsonb;
begin
  begin
    if p_actor = 'service_role' then
      perform set_config('role', 'service_role', true);
    elsif p_actor = 'anon' then
      perform tests.act_as_anon();
    elsif p_actor <> 'postgres' then
      perform tests.act_as(p_actor);
    end if;
    execute p_sql into v;
    if not p_keep then
      raise exception using errcode = 'TPRB0', message = 'tests.br_call rollback';
    end if;
  exception
    when sqlstate 'TPRB0' then null;
    when others then v := jsonb_build_object('err', sqlstate, 'msg', sqlerrm);
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  return v;
end $$;

-- A local (Europe/Tirane) moment: today + n days at hh:mm.
create function tests.at(p_days int, p_time text)
returns timestamptz language sql stable as $$
  select (((now() at time zone 'Europe/Tirane')::date + p_days) + p_time::time) at time zone 'Europe/Tirane'
$$;

-- A quote snapshot as rental-price.server.ts quoteRental() returns it (fields used here).
create function tests.quote(p_vehicle uuid, p_total int, p_promo text default null)
returns jsonb language sql immutable as $$
  select jsonb_build_object('version', 1, 'vehicle_id', p_vehicle, 'days', 2, 'daily_cents', 3000,
    'base_cents', p_total, 'discount_cents', 0, 'promo_code', p_promo, 'extras', '[]'::jsonb,
    'extras_cents', 0, 'price_rule', null, 'total_cents', p_total)
$$;

-- create_online_request as the public site's server (service_role).
create function tests.req(p_keep boolean, p_phone text, p_vehicle uuid, p_from timestamptz, p_to timestamptz,
                          p_quote jsonb default null, p_biz uuid default null, p_name text default 'Web Test')
returns jsonb language sql as $$
  select tests.br_call('service_role', format(
    'select public.create_online_request(%L::uuid, %L::uuid, %L, %L, %L, %L::timestamptz, %L::timestamptz, %L::jsonb, %L, null)',
    coalesce(p_biz, tests.biz('a')), p_vehicle, p_name, p_phone, 'web-test@example.test', p_from, p_to,
    coalesce(p_quote, tests.quote(p_vehicle, 6000)), 'test-ip-hash'), p_keep)
$$;

-- Decision functions as an actor.
create function tests.decide(p_actor text, p_sql text, p_keep boolean default true)
returns jsonb language sql as $$ select tests.br_call(p_actor, p_sql, p_keep) $$;

create function tests.code(j jsonb) returns text language sql immutable as $$
  select coalesce(j ->> 'code', 'ERR ' || coalesce(j ->> 'err', '?') || ' ' || coalesce(j ->> 'msg', ''))
$$;

create table tests.br (label text primary key, id uuid);
create function tests.br_id(p_label text) returns uuid language sql stable as $$
  select id from tests.br where label = p_label $$;
create function tests.keep(p_label text, j jsonb) returns jsonb language sql as $$
  insert into tests.br values (p_label, (j ->> 'request_id')::uuid) on conflict (label) do nothing;
  select j $$;

-- The seed's role_permissions rows are illustrative and (under has_perm's rule "a customised row
-- is a complete list of sections") switch Rentals OFF for manager and agent. This file tests the
-- PDR-0008 built-in defaults instead: remove the rows inside this transaction (rolled back).
delete from public.role_permissions where business_id in (tests.biz('a'), tests.biz('b'));

-- Fake phones only (the 38300000xxx range, scripts/db/check-test-seed.mjs).
--   P1 +38300000301  P2 +38300000302  P3 +38300000303  P4 +38300000304  P5 +38300000305  P6 +38300000306
-- Cars: A1 = a:vehicle:1 (seeded RESERVED rental d+10..d+13), A2 = a:vehicle:2 (maintenance d+40..d+42)

-- =============================================================================
-- S0. Structure, privileges, policies
-- =============================================================================
select is((select array_agg(c.relname::text order by c.relname) from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relname in ('booking_requests', 'blocked_phones')
              and c.relrowsecurity),
  array['blocked_phones', 'booking_requests'], 'S0 both tables exist with RLS on');
select is(tests.policies('booking_requests'), 'booking_requests_select:SELECT:authenticated',
  'S0 booking_requests: one SELECT policy for authenticated, no write policy');
select is(tests.policies('blocked_phones'), 'blocked_phones_select:SELECT:authenticated',
  'S0 blocked_phones: one SELECT policy for authenticated, no write policy');
select ok((select qual from pg_policies where tablename = 'booking_requests' and policyname = 'booking_requests_select')
            like '%( SELECT has_perm(my_tenant_id(), ''rentals''::text)%',
  'S0 booking_requests policy calls has_perm with a constant (once per query, not per row)');
select ok(not has_table_privilege('anon', 'public.booking_requests', 'select')
          and not has_table_privilege('anon', 'public.booking_requests', 'insert')
          and not has_table_privilege('anon', 'public.blocked_phones', 'select'),
  'S0 anon has no privilege on either table');
select ok(has_table_privilege('authenticated', 'public.booking_requests', 'select')
          and not has_table_privilege('authenticated', 'public.booking_requests', 'insert')
          and not has_table_privilege('authenticated', 'public.booking_requests', 'update')
          and not has_table_privilege('authenticated', 'public.booking_requests', 'delete')
          and not has_table_privilege('authenticated', 'public.blocked_phones', 'insert')
          and not has_table_privilege('authenticated', 'public.blocked_phones', 'delete'),
  'S0 authenticated: SELECT only (writes only through the functions)');
select ok(has_function_privilege('service_role', 'public.create_online_request(uuid,uuid,text,text,text,timestamptz,timestamptz,jsonb,text,text)', 'execute')
          and not has_function_privilege('anon', 'public.create_online_request(uuid,uuid,text,text,text,timestamptz,timestamptz,jsonb,text,text)', 'execute')
          and not has_function_privilege('authenticated', 'public.create_online_request(uuid,uuid,text,text,text,timestamptz,timestamptz,jsonb,text,text)', 'execute'),
  'S0 create_online_request: service_role only');
select ok(not has_function_privilege('anon', 'public.approve_online_request(uuid,integer,text)', 'execute')
          and not has_function_privilege('anon', 'public.decline_online_request(uuid,text,boolean)', 'execute')
          and not has_function_privilege('anon', 'public.release_hold(uuid)', 'execute')
          and not has_function_privilege('anon', 'public.block_phone(text,text)', 'execute')
          and not has_function_privilege('anon', 'public.unblock_phone(uuid)', 'execute')
          and not has_function_privilege('anon', 'public.my_tenant_id()', 'execute'),
  'S0 anon cannot execute any decision function');
select ok(has_function_privilege('authenticated', 'public.approve_online_request(uuid,integer,text)', 'execute')
          and has_function_privilege('authenticated', 'public.decline_online_request(uuid,text,boolean)', 'execute')
          and has_function_privilege('authenticated', 'public.release_hold(uuid)', 'execute')
          and has_function_privilege('authenticated', 'public.block_phone(text,text)', 'execute')
          and not has_function_privilege('authenticated', 'public.lock_vehicle_for_booking(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_request_conflict(uuid,uuid,timestamptz,timestamptz,uuid)', 'execute'),
  'S0 authenticated may call the decision functions, not the internal helpers');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('my_tenant_id', 'create_online_request', 'approve_online_request', 'decline_online_request',
                              'release_hold', 'block_phone', 'unblock_phone', 'booking_requests_tenant_guard')
            and p.prosecdef and array_to_string(p.proconfig, ',') = 'search_path=""'),
  8, 'S0 the 8 SECURITY DEFINER functions all have search_path = ''''');
select ok(r.err = '23514', 'S0 businesses.request_hold_hours accepts only 2/6/12/24 [' || tests.fmt(r) || ']')
from tests.probe('postgres', format('update public.businesses set request_hold_hours = 5 where id = %L', tests.biz('a'))) r;
select ok(r.err = '23514', 'S0 businesses.request_hold_cap accepts only 1..10 [' || tests.fmt(r) || ']')
from tests.probe('postgres', format('update public.businesses set request_hold_cap = 11 where id = %L', tests.biz('a'))) r;
select is((select request_hold_hours::text || '/' || request_hold_cap::text from public.businesses where id = tests.biz('a')),
  '6/3', 'S0 defaults: 6-hour hold, cap 3');
select is(tests.br_call('owner-a', 'select to_jsonb(public.my_tenant_id())') #>> '{}', tests.biz('a')::text,
  'S0 my_tenant_id() as owner-a = A');
select is(tests.br_call('outsider', 'select to_jsonb(public.my_tenant_id())') #>> '{}', null,
  'S0 my_tenant_id() as outsider = null');

-- =============================================================================
-- S1. Phone normalisation (src/lib/phone.ts in 3.14 must give the same answers)
-- =============================================================================
select is(public.normalize_phone('00383 00000 301'), public.normalize_phone('+38300000301'), 'S1 00383… = +383…');
select is(public.normalize_phone('+383 00000-301'), public.normalize_phone('+38300000301'), 'S1 spaces and dashes ignored');
select is(public.normalize_phone('0 999 000 001'), '+' || '383' || '999000001', 'S1 a local 0… number gets +383');
select is(public.normalize_phone('00383 0 999 000 001'), '+' || '383' || '999000001', 'S1 trunk 0 after 383 is dropped');
select is(public.normalize_phone('abc 123 456 78'), null, 'S1 letters -> invalid');
select is(public.normalize_phone('123'), null, 'S1 too short -> invalid');
select is(public.normalize_phone('38 + 300000301'), null, 'S1 + not in first place -> invalid');
select is(public.normalize_phone('   '), null, 'S1 blank -> invalid');
select is((select count(*)::int from unnest(array['+38300000301', '00383 00000 301', '0 999 000 001', '00383 0 999 000 001',
                                                   '00355 0 999 000 001', '0049 999 000 001']) x
            where public.normalize_phone(public.normalize_phone(x)) is distinct from public.normalize_phone(x)),
  0, 'S1 idempotent: normalising a stored (normalised) number changes nothing');

-- =============================================================================
-- S2. When a hold ends (PDR-0007 AC13 + night rule + clock changes), pure function
-- =============================================================================
select is(public.booking_hold_until('2027-06-10 14:00 Europe/Tirane', 6, '2027-06-20 10:00 Europe/Tirane'),
  '2027-06-10 20:00 Europe/Tirane'::timestamptz, 'S2 AC13: created 14:00 -> ends 20:00');
select is(public.booking_hold_until('2027-06-10 20:00 Europe/Tirane', 6, '2027-06-20 10:00 Europe/Tirane'),
  '2027-06-11 10:00 Europe/Tirane'::timestamptz, 'S2 AC13: created 20:00 -> ends 10:00 next morning');
select is(public.booking_hold_until('2027-06-10 20:00 Europe/Tirane', 6, '2027-06-11 09:00 Europe/Tirane'),
  '2027-06-11 09:00 Europe/Tirane'::timestamptz, 'S2 AC13: pickup 09:00 tomorrow -> ends 09:00 (never after pickup)');
select is(public.booking_hold_until('2027-06-10 15:00 Europe/Tirane', 6, '2027-06-20 10:00 Europe/Tirane'),
  '2027-06-10 21:00 Europe/Tirane'::timestamptz, 'S2 ending exactly 21:00 is not extended');
select is(public.booking_hold_until('2027-06-10 15:00:01 Europe/Tirane', 6, '2027-06-20 10:00 Europe/Tirane'),
  '2027-06-11 10:00 Europe/Tirane'::timestamptz, 'S2 ending 21:00:01 -> 10:00 next morning');
select is(public.booking_hold_until('2027-06-10 03:00 Europe/Tirane', 6, '2027-06-20 10:00 Europe/Tirane'),
  '2027-06-10 09:00 Europe/Tirane'::timestamptz, 'S2 ending exactly 09:00 is not extended');
select is(public.booking_hold_until('2027-06-10 02:59 Europe/Tirane', 6, '2027-06-20 10:00 Europe/Tirane'),
  '2027-06-10 10:00 Europe/Tirane'::timestamptz, 'S2 ending 08:59 -> 10:00 the same morning');
select is(public.booking_hold_until('2027-03-27 12:00 Europe/Tirane', 24, '2027-04-10 10:00 Europe/Tirane'),
  '2027-03-28 11:00+00'::timestamptz, 'S2 March clock change: 24 real hours (13:00 local)');
select is(public.booking_hold_until('2027-03-27 20:00 Europe/Tirane', 6, '2027-04-10 10:00 Europe/Tirane'),
  '2027-03-28 08:00+00'::timestamptz, 'S2 March clock change: night -> 10:00 summer time');
select is(public.booking_hold_until('2027-10-30 20:00 Europe/Tirane', 6, '2027-11-10 10:00 Europe/Tirane'),
  '2027-10-31 09:00+00'::timestamptz, 'S2 October clock change: night -> 10:00 winter time');
select is(public.booking_hold_until('2027-06-10 14:00 Europe/Tirane', 2, '2027-06-20 10:00 Europe/Tirane'),
  '2027-06-10 16:00 Europe/Tirane'::timestamptz, 'S2 2-hour setting');

-- =============================================================================
-- S3. create_online_request: who may call it, input, date limits, the car
-- =============================================================================
select is(tests.br_call('anon', format('select public.create_online_request(%L::uuid, %L::uuid, %L, %L, null, %L::timestamptz, %L::timestamptz, %L::jsonb)',
            tests.biz('a'), tests.id('a:vehicle:2'), 'X', '+38300000301', tests.at(3, '10:00'), tests.at(5, '10:00'),
            tests.quote(tests.id('a:vehicle:2'), 6000))) ->> 'err', '42501', 'S3 anon cannot call create_online_request');
select is(tests.br_call('owner-a', format('select public.create_online_request(%L::uuid, %L::uuid, %L, %L, null, %L::timestamptz, %L::timestamptz, %L::jsonb)',
            tests.biz('a'), tests.id('a:vehicle:2'), 'X', '+38300000301', tests.at(3, '10:00'), tests.at(5, '10:00'),
            tests.quote(tests.id('a:vehicle:2'), 6000))) ->> 'err', '42501', 'S3 a signed-in member cannot call it either');

select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(0, '18:00'), tests.at(2, '10:00'))),
  'too_soon', 'S3 pickup today -> too_soon (same day: "call us")');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(1, '00:00'), tests.at(2, '10:00'))),
  'held', 'S3 pickup tomorrow 00:00 local -> accepted');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'),
            (((now() at time zone 'Europe/Tirane')::date + interval '12 months')::date + time '10:00') at time zone 'Europe/Tirane',
            (((now() at time zone 'Europe/Tirane')::date + interval '12 months')::date + time '10:00') at time zone 'Europe/Tirane' + interval '2 days')),
  'held', 'S3 pickup exactly 12 months ahead -> accepted');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'),
            (((now() at time zone 'Europe/Tirane')::date + interval '12 months')::date + 1 + time '10:00') at time zone 'Europe/Tirane',
            (((now() at time zone 'Europe/Tirane')::date + interval '12 months')::date + 1 + time '10:00') at time zone 'Europe/Tirane' + interval '2 days')),
  'too_far', 'S3 pickup 12 months + 1 day ahead -> too_far');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(60, '10:00'), tests.at(90, '18:00'))),
  'held', 'S3 30 local days -> accepted');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(60, '10:00'), tests.at(91, '09:00'))),
  'too_long', 'S3 31 local days -> too_long');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(5, '10:00'), tests.at(5, '10:00'))),
  'invalid_dates', 'S3 return = pickup -> invalid_dates');
select is(tests.code(tests.req(false, 'call me', tests.id('a:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'))),
  'invalid_phone', 'S3 unusable phone -> invalid_phone');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'), null, null, '  ')),
  'invalid_name', 'S3 blank name -> invalid_name');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'),
            tests.quote(tests.id('a:vehicle:1'), 6000))),
  'invalid_quote', 'S3 quote for another car -> invalid_quote');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'),
            tests.quote(tests.id('a:vehicle:2'), -1))),
  'invalid_quote', 'S3 negative total -> invalid_quote');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'),
            jsonb_set(tests.quote(tests.id('a:vehicle:2'), 6000), '{total_cents}', '60.5'))),
  'invalid_quote', 'S3 fractional cents -> invalid_quote');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'),
            null, tests.id('no-such-business'))),
  'business_not_found', 'S3 unknown business -> business_not_found');
select is(tests.code(tests.req(false, '+38300000301', tests.id('b:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'),
            tests.quote(tests.id('b:vehicle:2'), 6000))),
  'car_unavailable', 'S3 a car of business B requested on A''s site -> car_unavailable');
update public.vehicles set archived = true where id = tests.id('a:vehicle:2');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'))),
  'car_unavailable', 'S3 archived car -> car_unavailable');
update public.vehicles set archived = false, status = 'MAINTENANCE' where id = tests.id('a:vehicle:2');
select is(tests.code(tests.req(false, '+38300000301', tests.id('a:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'))),
  'car_unavailable', 'S3 car on a manual MAINTENANCE hold -> car_unavailable');
update public.vehicles set status = 'AVAILABLE' where id = tests.id('a:vehicle:2');
select is((select count(*)::int from public.booking_requests), 0, 'S3 nothing above was kept (all rolled back)');

-- =============================================================================
-- S4. Hold vs hold, rental, maintenance; back-to-back
-- =============================================================================
-- R1: P1, car A2, day 3 10:00 -> day 5 10:00 (KEPT)
select is(tests.code(tests.keep('R1', tests.req(true, '+38300000301', tests.id('a:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'),
            tests.quote(tests.id('a:vehicle:2'), 6000, 'TESTA')))),
  'held', 'S4 R1 (P1, car A2, days 3-5) is held');
select is((select hold_until from public.booking_requests where id = tests.br_id('R1')),
  public.booking_hold_until(now(), 6, tests.at(3, '10:00')), 'S4 R1 hold ends at created + 6 h (night rule, capped at pickup)');
select is((select status || '/' || quoted_total_cents || '/' || phone_normalized from public.booking_requests where id = tests.br_id('R1')),
  'pending/6000/' || public.normalize_phone('+38300000301'), 'S4 R1 stored pending with the quoted total and the normalised phone');
select is((select status from public.vehicles where id = tests.id('a:vehicle:2')), 'AVAILABLE',
  'S4 AC1: a request never changes the car''s status');
select is((select count(*)::int from public.rentals where business_id = tests.biz('a')), 2,
  'S4 AC1: a request creates no rental (A still has its 2 seeded rentals)');
select is((select used_count from public.promo_codes where id = tests.id('a:promo:1')), 0,
  'S4 #87: the discount code is NOT counted when the request arrives');

select is(tests.code(tests.req(false, '+38300000302', tests.id('a:vehicle:2'), tests.at(4, '10:00'), tests.at(6, '10:00'))),
  'car_held', 'S4 AC2/5: a second request into the held slot is refused (car_held)');
select is(tests.req(false, '00383 00000 301', tests.id('a:vehicle:2'), tests.at(4, '10:00'), tests.at(6, '10:00')) ->> 'same_phone',
  'true', 'S4 the same customer again (other phone format) -> car_held, same_phone = true');
select is(tests.code(tests.req(false, '+38300000302', tests.id('a:vehicle:2'), tests.at(1, '10:00'), tests.at(3, '10:00'))),
  'held', 'S4 back-to-back before the hold (return = its pickup) is allowed');
select is(tests.code(tests.req(false, '+38300000302', tests.id('a:vehicle:2'), tests.at(5, '10:00'), tests.at(7, '10:00'))),
  'held', 'S4 back-to-back after the hold (pickup = its return) is allowed');
select is(tests.code(tests.req(false, '+38300000302', tests.id('a:vehicle:1'), tests.at(3, '10:00'), tests.at(5, '10:00'),
            tests.quote(tests.id('a:vehicle:1'), 6000))),
  'held', 'S4 the same dates on another car are allowed');

select is(tests.code(tests.req(false, '+38300000302', tests.id('a:vehicle:1'),
            (select pickup_at + interval '1 day' from public.rentals where id = tests.id('a:rental:future')),
            (select return_at + interval '1 day' from public.rentals where id = tests.id('a:rental:future')),
            tests.quote(tests.id('a:vehicle:1'), 6000))),
  'car_booked', 'S4 overlapping a confirmed rental -> car_booked');
select is(tests.code(tests.req(false, '+38300000302', tests.id('a:vehicle:1'),
            (select return_at from public.rentals where id = tests.id('a:rental:future')),
            (select return_at + interval '2 days' from public.rentals where id = tests.id('a:rental:future')),
            tests.quote(tests.id('a:vehicle:1'), 6000))),
  'held', 'S4 pickup exactly at a rental''s return (back-to-back) is allowed');
update public.rentals set open_ended = true, return_at = pickup_at where id = tests.id('a:rental:future');
select is(tests.code(tests.req(false, '+38300000302', tests.id('a:vehicle:1'),
            (select pickup_at + interval '100 days' from public.rentals where id = tests.id('a:rental:future')),
            (select pickup_at + interval '102 days' from public.rentals where id = tests.id('a:rental:future')),
            tests.quote(tests.id('a:vehicle:1'), 6000))),
  'car_booked', 'S4 ADR-0005: an open-ended rental blocks every later date until it is returned');
update public.rentals set open_ended = false, return_at = pickup_at + interval '3 days' where id = tests.id('a:rental:future');

select is(tests.code(tests.req(false, '+38300000302', tests.id('a:vehicle:2'),
            ((select start_date - 2 from public.maintenance_blocks where id = tests.id('a:maint:1')) + time '10:00') at time zone 'Europe/Tirane',
            ((select start_date from public.maintenance_blocks where id = tests.id('a:maint:1')) + time '09:00') at time zone 'Europe/Tirane')),
  'car_maintenance', 'S4 returning on the first maintenance day (local) -> car_maintenance');
select is(tests.code(tests.req(false, '+38300000302', tests.id('a:vehicle:2'),
            ((select start_date - 3 from public.maintenance_blocks where id = tests.id('a:maint:1')) + time '10:00') at time zone 'Europe/Tirane',
            ((select start_date - 1 from public.maintenance_blocks where id = tests.id('a:maint:1')) + time '23:00') at time zone 'Europe/Tirane')),
  'held', 'S4 returning the local day before maintenance is allowed');

-- =============================================================================
-- S5. Max 2 live holds per phone; business-wide cap (default 3)
-- =============================================================================
select is(tests.code(tests.keep('R2', tests.req(true, '+38300000301', tests.id('a:vehicle:1'), tests.at(20, '10:00'), tests.at(22, '10:00'),
            tests.quote(tests.id('a:vehicle:1'), 7000)))),
  'held', 'S5 R2: P1''s second request is held');
select is(tests.keep('R3', tests.req(true, '+383 00000 301', tests.id('a:vehicle:2'), tests.at(25, '10:00'), tests.at(27, '10:00'))) - 'request_id' - 'existing_client',
  jsonb_build_object('ok', true, 'code', 'stored_without_hold', 'hold_until', null, 'no_hold_reason', 'phone_limit'),
  'S5 R3: P1''s third request (other format) is stored WITHOUT a hold (phone_limit)');
select is(tests.code(tests.keep('R4', tests.req(true, '+38300000303', tests.id('a:vehicle:2'), tests.at(30, '10:00'), tests.at(32, '10:00')))),
  'held', 'S5 R4: third live hold in business A (P3) is held');
select is(tests.keep('R5', tests.req(true, '+38300000304', tests.id('a:vehicle:2'), tests.at(50, '10:00'), tests.at(52, '10:00'))) ->> 'no_hold_reason',
  'business_cap', 'S5 R5: a fourth live hold is over the cap -> stored without a hold (business_cap)');
select is((select hold_until from public.booking_requests where id = tests.br_id('R5')), null,
  'S5 R5 has no hold, so the car stays bookable');
select is(tests.code(tests.req(false, '+38300000304', tests.id('a:vehicle:2'), tests.at(51, '10:00'), tests.at(53, '10:00'))),
  'stored_without_hold', 'S5 a request without a hold does not block the slot for others');
update public.businesses set request_hold_cap = 4 where id = tests.biz('a');
select is(tests.code(tests.req(false, '+38300000305', tests.id('a:vehicle:2'), tests.at(55, '10:00'), tests.at(57, '10:00'))),
  'held', 'S5 owner raises the cap to 4 -> the next request is held');
update public.businesses set request_hold_cap = 3 where id = tests.biz('a');
select is(tests.code(tests.req(false, '+38300000305', tests.id('b:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'),
            tests.quote(tests.id('b:vehicle:2'), 6000), tests.biz('b'))),
  'held', 'S5 business B''s cap is its own (A''s full cap does not affect B)');
select is((select count(*)::int from public.booking_requests where business_id = tests.biz('a') and status = 'pending' and hold_until > now()),
  3, 'S5 business A has exactly 3 live holds');

-- =============================================================================
-- S6. Blocked phone, release hold
-- =============================================================================
select is(tests.code(tests.decide('agent-a', 'select public.block_phone(''+38300000303'', ''test'')', false)),
  'forbidden', 'S6 an agent cannot block a number');
select is(tests.code(tests.decide('manager-a', 'select public.block_phone(''+38300000303'', ''test'')', false)),
  'blocked', 'S6 a manager can block a number');
select is(tests.decide('owner-a', 'select public.block_phone(''00383 00000 303'', ''test'')') - 'blocked_phone_id',
  jsonb_build_object('ok', true, 'code', 'blocked', 'holds_released', 1),
  'S6 owner blocks P3: its live hold (R4) ends now');
select is((select (hold_until = now())::text || '/' || status || '/' || (hold_released_by = tests.uid('owner-a'))::text
             from public.booking_requests where id = tests.br_id('R4')),
  'true/pending/true', 'S6 R4 stays visible (pending), hold ended and recorded');
select is(tests.code(tests.req(false, '+38300000303', tests.id('a:vehicle:1'), tests.at(60, '10:00'), tests.at(62, '10:00'),
            tests.quote(tests.id('a:vehicle:1'), 6000))),
  'phone_blocked', 'S6 a blocked number''s new request is refused');
select is(tests.code(tests.req(false, '+38300000303', tests.id('b:vehicle:1'), tests.at(60, '10:00'), tests.at(62, '10:00'),
            tests.quote(tests.id('b:vehicle:1'), 6000), tests.biz('b'))),
  'held', 'S6 the block is per business (B still accepts that number)');
select is(tests.code(tests.decide('owner-a', 'select public.block_phone(''+38300000303'', null)', false)),
  'already_blocked', 'S6 blocking twice -> already_blocked');
select is((select count(*)::int from public.audit_log where business_id = tests.biz('a') and action = 'phone_blocked'
             and metadata::text not like '%00000303%'), 1,
  'S6 the block is in the activity log, without the number');
select is(tests.code(tests.decide('owner-b', format('select public.unblock_phone(%L)',
            (select id from public.blocked_phones where business_id = tests.biz('a'))), false)),
  'not_found', 'S6 business B cannot unblock A''s number');
select is(tests.code(tests.decide('agent-a', format('select public.unblock_phone(%L)',
            (select id from public.blocked_phones where business_id = tests.biz('a'))), false)),
  'forbidden', 'S6 an agent cannot unblock');
select is(tests.code(tests.decide('owner-a', format('select public.unblock_phone(%L)',
            (select id from public.blocked_phones where business_id = tests.biz('a'))))),
  'unblocked', 'S6 owner unblocks');
select is((select count(*)::int || '/' || count(*) filter (where unblocked_at is not null)::int
             from public.blocked_phones where business_id = tests.biz('a')),
  '1/1', 'S6 unblocking keeps the row (never deleted)');
select is(tests.code(tests.req(false, '+38300000303', tests.id('a:vehicle:1'), tests.at(60, '10:00'), tests.at(62, '10:00'),
            tests.quote(tests.id('a:vehicle:1'), 6000))),
  'held', 'S6 after unblocking, the number''s request is held again');

select is(tests.code(tests.decide('outsider', format('select public.release_hold(%L)', tests.br_id('R2')), false)),
  'forbidden', 'S6 outsider cannot release a hold');
select is(tests.code(tests.decide('owner-b', format('select public.release_hold(%L)', tests.br_id('R2')), false)),
  'not_found', 'S6 business B cannot release A''s hold');
select is(tests.code(tests.decide('agent-a', format('select public.release_hold(%L)', tests.br_id('R2')), false)),
  'released', 'S6 an agent with requests.decide can release a hold');
select is(tests.code(tests.decide('owner-a', format('select public.release_hold(%L)', tests.br_id('R3')), false)),
  'no_live_hold', 'S6 releasing a request without a hold -> no_live_hold');

-- =============================================================================
-- S7. Expiry needs no job: compared with now() at the exact moment (AC3)
-- =============================================================================
update public.booking_requests set hold_until = now() where id = tests.br_id('R1');
select is(tests.code(tests.req(false, '+38300000302', tests.id('a:vehicle:2'), tests.at(4, '10:00'), tests.at(6, '10:00'))),
  'held', 'S7 a hold ending exactly now no longer blocks');
update public.booking_requests set hold_until = now() + interval '1 second' where id = tests.br_id('R1');
select is(tests.code(tests.req(false, '+38300000302', tests.id('a:vehicle:2'), tests.at(4, '10:00'), tests.at(6, '10:00'))),
  'car_held', 'S7 one second before its end, the hold still blocks');
update public.booking_requests set hold_until = public.booking_hold_until(now(), 6, tests.at(3, '10:00')) where id = tests.br_id('R1');

-- =============================================================================
-- S8. Tenant isolation and roles (reads; writes only through functions)
-- =============================================================================
select is(tests.code(tests.keep('RB', tests.req(true, '+38300000301', tests.id('b:vehicle:2'), tests.at(3, '10:00'), tests.at(5, '10:00'),
         tests.quote(tests.id('b:vehicle:2'), 6000), tests.biz('b')))), 'held', 'S8 RB: business B has its own request (P1, car B2)');

select is(tests.br_call('owner-a', 'select to_jsonb(count(*)) from public.booking_requests') #>> '{}', '5', 'S8 owner-a sees A''s 5 requests');
select is(tests.br_call('manager-a', 'select to_jsonb(count(*)) from public.booking_requests') #>> '{}', '5', 'S8 manager-a sees A''s 5 requests');
select is(tests.br_call('agent-a', 'select to_jsonb(count(*)) from public.booking_requests') #>> '{}', '5', 'S8 agent-a (Rentals on) sees A''s 5 requests');
select is(tests.br_call('agent-a', format('select to_jsonb(count(*)) from public.booking_requests where business_id = %L', tests.biz('b'))) #>> '{}',
  '0', 'S8 agent-a sees none of B''s');
select is(tests.br_call('owner-b', format('select to_jsonb(count(*)) from public.booking_requests where business_id = %L', tests.biz('a'))) #>> '{}',
  '0', 'S8 owner-b sees none of A''s');
select is(tests.br_call('manager-b', 'select to_jsonb(count(*)) from public.booking_requests') #>> '{}', '1', 'S8 manager-b sees only B''s request');
select is(tests.br_call('outsider', 'select to_jsonb(count(*)) from public.booking_requests') #>> '{}', '0', 'S8 outsider sees nothing');
select is(tests.br_call('anon', 'select to_jsonb(count(*)) from public.booking_requests') ->> 'err', '42501', 'S8 anon: no access at all (42501)');
update public.business_memberships set permissions = '{"rentals": false}'::jsonb where id = tests.id('a:m:agent');
select is(tests.br_call('agent-a', 'select to_jsonb(count(*)) from public.booking_requests') #>> '{}', '0', 'S8 agent-a with Rentals switched off sees nothing');
update public.business_memberships set permissions = null where id = tests.id('a:m:agent');

select is(tests.br_call('owner-a', 'select to_jsonb(count(*)) from public.blocked_phones') #>> '{}', '1', 'S8 owner-a sees A''s blocked numbers');
select is(tests.br_call('manager-a', 'select to_jsonb(count(*)) from public.blocked_phones') #>> '{}', '1', 'S8 manager-a sees A''s blocked numbers');
select is(tests.br_call('agent-a', 'select to_jsonb(count(*)) from public.blocked_phones') #>> '{}', '0', 'S8 agent-a does not see blocked numbers');
select is(tests.br_call('owner-b', 'select to_jsonb(count(*)) from public.blocked_phones') #>> '{}', '0', 'S8 owner-b sees none of A''s blocked numbers');
select is(tests.br_call('anon', 'select to_jsonb(count(*)) from public.blocked_phones') ->> 'err', '42501', 'S8 anon: no access to blocked numbers');

select is(tests.br_call('owner-a', format('update public.booking_requests set status = %L where id = %L returning to_jsonb(id)', 'approved', tests.br_id('R1'))) ->> 'err',
  '42501', 'S8 owner-a cannot update a request directly');
select is(tests.br_call('owner-a', format('delete from public.booking_requests where id = %L returning to_jsonb(id)', tests.br_id('R1'))) ->> 'err',
  '42501', 'S8 owner-a cannot delete a request (no deletes, ADR-0006)');
select is(tests.br_call('owner-a', format('insert into public.booking_requests (business_id, vehicle_id, customer_name, phone, phone_normalized, pickup_at, return_at, quoted_total_cents, quote) values (%L, %L, %L, %L, %L, now() + interval ''3 days'', now() + interval ''4 days'', 0, ''{}'') returning to_jsonb(id)',
            tests.biz('a'), tests.id('a:vehicle:2'), 'X', '+38300000309', public.normalize_phone('+38300000309'))) ->> 'err',
  '42501', 'S8 owner-a cannot insert a request directly (only through the site)');
select is(tests.br_call('owner-a', format('insert into public.blocked_phones (business_id, phone_normalized) values (%L, %L) returning to_jsonb(id)',
            tests.biz('a'), public.normalize_phone('+38300000309'))) ->> 'err',
  '42501', 'S8 owner-a cannot insert into blocked_phones directly (only block_phone)');
select is(tests.br_call('service_role', format('insert into public.booking_requests (business_id, vehicle_id, customer_name, phone, phone_normalized, pickup_at, return_at, quoted_total_cents, quote) values (%L, %L, %L, %L, %L, now() + interval ''3 days'', now() + interval ''4 days'', 0, ''{}'') returning to_jsonb(id)',
            tests.biz('a'), tests.id('b:vehicle:2'), 'X', '+38300000309', public.normalize_phone('+38300000309'))) ->> 'err',
  '23514', 'S8 tenant guard: even the service role cannot attach B''s car to an A request');

-- =============================================================================
-- S9. Approval
-- =============================================================================
select is(tests.br_call('anon', format('select public.approve_online_request(%L)', tests.br_id('R1'))) ->> 'err', '42501',
  'S9 anon cannot approve');
select is(tests.code(tests.decide('outsider', format('select public.approve_online_request(%L)', tests.br_id('R1')), false)),
  'forbidden', 'S9 outsider -> forbidden');
select is(tests.code(tests.decide('owner-b', format('select public.approve_online_request(%L)', tests.br_id('R1')), false)),
  'not_found', 'S9 owner of B -> not_found for A''s request (no cross-tenant answer)');
update public.business_memberships set permissions = '{"requests.decide": false}'::jsonb where id = tests.id('a:m:agent');
select is(tests.code(tests.decide('agent-a', format('select public.approve_online_request(%L)', tests.br_id('R1')), false)),
  'forbidden', 'S9 agent without requests.decide -> forbidden');
update public.business_memberships set permissions = null where id = tests.id('a:m:agent');

-- re-check under the lock: maintenance added after the request came in
insert into public.maintenance_blocks (id, vehicle_id, business_id, start_date, end_date, reason)
values (tests.id('a:maint:test-r1'), tests.id('a:vehicle:2'), tests.biz('a'),
        (tests.at(4, '12:00') at time zone 'Europe/Tirane')::date, (tests.at(4, '12:00') at time zone 'Europe/Tirane')::date, 'test');
select is(tests.code(tests.decide('owner-a', format('select public.approve_online_request(%L)', tests.br_id('R1')), false)),
  'car_maintenance', 'S9 approval re-checks maintenance (added later) -> car_maintenance');
delete from public.maintenance_blocks where id = tests.id('a:maint:test-r1');

-- re-check: a confirmed rental booked meanwhile (e.g. a walk-in)
insert into public.rentals (id, business_id, vehicle_id, client_id, status, pickup_at, return_at)
values (tests.id('a:rental:test-over-r2'), tests.biz('a'), tests.id('a:vehicle:1'), tests.id('a:client:1'), 'RESERVED',
        tests.at(21, '10:00'), tests.at(23, '10:00'));
select is(tests.code(tests.decide('owner-a', format('select public.approve_online_request(%L)', tests.br_id('R2')), false)),
  'car_booked', 'S9 approval re-checks confirmed rentals -> car_booked');
update public.rentals set status = 'CANCELLED' where id = tests.id('a:rental:test-over-r2');

-- re-check: another customer's live hold over a request stored without a hold (R3, days 25-27)
select is(tests.code(tests.keep('R6', tests.req(true, '+38300000306', tests.id('a:vehicle:2'), tests.at(26, '10:00'), tests.at(28, '10:00')))),
  'held', 'S9 R6: another customer holds days 26-28 on car A2');
select is(tests.code(tests.decide('owner-a', format('select public.approve_online_request(%L)', tests.br_id('R3')), false)),
  'car_held', 'S9 approval re-checks OTHER customers'' live holds -> car_held');
select is(tests.code(tests.decide('agent-a', format('select public.release_hold(%L)', tests.br_id('R6')))),
  'released', 'S9 R6''s hold is released');

-- dates in the past
update public.booking_requests set pickup_at = tests.at(-1, '10:00') where id = tests.br_id('R5');
select is(tests.code(tests.decide('owner-a', format('select public.approve_online_request(%L)', tests.br_id('R5')), false)),
  'dates_past', 'S9 a request whose pickup day has passed cannot be approved');
update public.booking_requests set pickup_at = tests.at(50, '10:00') where id = tests.br_id('R5');

-- price override
select is(tests.code(tests.decide('agent-a', format('select public.approve_online_request(%L, 5000, %L)', tests.br_id('R1'), 'regular'), false)),
  'override_forbidden', 'S9 AC12: a different price needs pricing.override (agent has none)');
select is(tests.code(tests.decide('manager-a', format('select public.approve_online_request(%L, 5000, null)', tests.br_id('R1')), false)),
  'override_reason_required', 'S9 AC12: a different price needs a reason');
select is(tests.code(tests.decide('agent-a', format('select public.approve_online_request(%L, 6000, null)', tests.br_id('R1')), false)),
  'approved', 'S9 passing the quoted price itself is not an override');

-- the real approval of R1 (P1, quote 6000 with code TESTA) by the agent
select is((tests.decide('agent-a', format('select public.approve_online_request(%L)', tests.br_id('R1')))) - 'rental_id' - 'client_id',
  jsonb_build_object('ok', true, 'code', 'approved', 'client_created', true, 'total_cents', 6000,
                     'price_overridden', false, 'promo_over_limit', false),
  'S9 agent-a (requests.decide by default) approves R1 at the quoted price');
select is((select r.status || '/' || r.source || '/' || r.approved || '/' || r.total_cents || '/' || r.daily_rate_cents || '/' || coalesce(r.promo_code, '-')
             from public.rentals r join public.booking_requests q on q.rental_id = r.id where q.id = tests.br_id('R1')),
  'RESERVED/online/true/6000/3000/TESTA', 'S9 the rental is created from the quote snapshot');
select is((select q.status || '/' || (q.decided_by = tests.uid('agent-a'))::text || '/' || q.approved_total_cents
             from public.booking_requests q where q.id = tests.br_id('R1')),
  'approved/true/6000', 'S9 the request is approved, with who decided');
select is((select used_count from public.promo_codes where id = tests.id('a:promo:1')), 1,
  'S9 #87: the discount code is counted on approval');
select is((select count(*)::int from public.audit_log where business_id = tests.biz('a') and action = 'request_approved'
             and entity_id = tests.br_id('R1')::text and user_id = tests.uid('agent-a')), 1,
  'S9 AC6: the approval is in the activity log');
select is((select count(*)::int from public.clients c join public.booking_requests q on q.client_id = c.id
            where q.id = tests.br_id('R1') and c.business_id = tests.biz('a') and c.phone = public.normalize_phone('+38300000301')), 1,
  'S9 a new client is created with the normalised phone');
select is(tests.code(tests.decide('manager-a', format('select public.approve_online_request(%L)', tests.br_id('R1')), false)),
  'already_handled', 'S9 #42: a second approval is refused (no second rental, no second email)');
select is((select count(*)::int from public.rentals where business_id = tests.biz('a') and source = 'online'), 1,
  'S9 exactly one rental exists for R1');
select is(tests.code(tests.decide('owner-a', format('select public.decline_online_request(%L)', tests.br_id('R1')), false)),
  'already_handled', 'S9 rule 9: an approved request cannot be declined from Requests');

-- R2 (P1 again) approved by the manager WITH an override; the client is reused
select is(tests.decide('manager-a', format('select public.approve_online_request(%L, 6500, %L)', tests.br_id('R2'), 'regular customer')) ->> 'price_overridden',
  'true', 'S9 manager approves R2 at a different price with a reason');
select is((select r.total_cents from public.rentals r join public.booking_requests q on q.rental_id = r.id where q.id = tests.br_id('R2')),
  6500, 'S9 the rental carries the overridden price');
select is((select count(*)::int from public.audit_log where business_id = tests.biz('a') and action = 'price_overridden'
             and metadata ->> 'reason' = 'regular customer'), 1,
  'S9 the price override is logged with its reason');
select is((select count(distinct client_id)::int from public.booking_requests where id in (tests.br_id('R1'), tests.br_id('R2'))), 1,
  'S9 the same phone reuses the same client (no duplicate)');

-- R4 (P3, hold ended by the block) and an expired request can still be approved if free
select is(tests.code(tests.decide('owner-a', format('select public.approve_online_request(%L)', tests.br_id('R4')), false)),
  'approved', 'S9 a request whose hold ended can still be approved while the car is free');
update public.booking_requests set status = 'expired', hold_until = now() - interval '1 hour' where id = tests.br_id('R6');
select is(tests.code(tests.decide('owner-a', format('select public.approve_online_request(%L)', tests.br_id('R6')), false)),
  'approved', 'S9 a stored ''expired'' request can still be approved while the car is free');
update public.booking_requests set status = 'pending' where id = tests.br_id('R6');

-- promo code over its limit meanwhile: the quoted price is honoured and the overrun reported
select is(tests.code(tests.keep('R7', tests.req(true, '+38300000305', tests.id('a:vehicle:1'), tests.at(70, '10:00'), tests.at(72, '10:00'),
         tests.quote(tests.id('a:vehicle:1'), 5400, 'TESTA')))), 'held', 'S9 R7: a request with code TESTA (P5, car A1, days 70-72)');
update public.promo_codes set used_count = max_uses where id = tests.id('a:promo:1');
select is(tests.decide('owner-a', format('select public.approve_online_request(%L)', tests.br_id('R7'))) ->> 'promo_over_limit',
  'true', 'S9 a code that ran out meanwhile: approved at the quoted price, overrun reported');

-- =============================================================================
-- S10. Decline (never deletes) and walk-in over a hold
-- =============================================================================
select is(tests.code(tests.decide('agent-a', format('select public.decline_online_request(%L, %L)', tests.br_id('R5'), 'no car'))),
  'declined', 'S10 agent-a (requests.decide) declines R5');
select is((select status || '/' || decline_kind || '/' || decline_reason from public.booking_requests where id = tests.br_id('R5')),
  'declined/owner/no car', 'S10 AC7: the declined request still exists, with kind and reason');
select is(tests.code(tests.decide('agent-a', format('select public.decline_online_request(%L)', tests.br_id('R5')), false)),
  'already_handled', 'S10 declining twice -> already_handled');
select is((select count(*)::int from public.audit_log where business_id = tests.biz('a') and action = 'request_declined'), 1,
  'S10 the decline is in the activity log');

-- walk-in: R8 holds car A1 days 40-42; the office books a walk-in over it
select is(tests.code(tests.keep('R8', tests.req(true, '+38300000306', tests.id('a:vehicle:1'), tests.at(40, '10:00'), tests.at(42, '10:00'),
            tests.quote(tests.id('a:vehicle:1'), 6000)))),
  'held', 'S10 R8 holds car A1, days 40-42');
update public.business_memberships set permissions = '{"requests.decide": false}'::jsonb where id = tests.id('a:m:agent');
select is(tests.code(tests.decide('agent-a', format('select public.decline_online_request(%L, null, true)', tests.br_id('R8')), false)),
  'no_walk_in_rental', 'S10 walk-in decline without an overlapping rental is refused');
select is(tests.code(tests.decide('agent-a', format('select public.decline_online_request(%L, null, false)', tests.br_id('R8')), false)),
  'forbidden', 'S10 the same agent cannot decline normally (requests.decide off)');
select ok(r.err is null and r.n = 1, 'S10 AC5: the office CAN book a walk-in over a live hold (holds never block the office) [' || tests.fmt(r) || ']')
from tests.probe('agent-a', format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, pickup_at, return_at) values (%L, %L, %L, %L, %L, %L)',
  tests.biz('a'), tests.id('a:vehicle:1'), tests.id('a:client:2'), 'RESERVED', tests.at(41, '09:00'), tests.at(43, '09:00'))) r;
insert into public.rentals (id, business_id, vehicle_id, client_id, status, pickup_at, return_at)
values (tests.id('a:rental:test-walkin'), tests.biz('a'), tests.id('a:vehicle:1'), tests.id('a:client:2'), 'RESERVED',
        tests.at(41, '09:00'), tests.at(43, '09:00'));
select is(tests.code(tests.decide('agent-a', format('select public.decline_online_request(%L, %L, true)', tests.br_id('R8'), 'walk-in booked'))),
  'declined', 'S10 AC5: an agent without requests.decide auto-declines the request after the walk-in');
select is((select status || '/' || decline_kind || '/' || (decided_by = tests.uid('agent-a'))::text from public.booking_requests where id = tests.br_id('R8')),
  'declined/walk_in/true', 'S10 recorded as walk-in, with the acting user');
select is((select metadata ->> 'walk_in_rental_id' from public.audit_log where action = 'request_declined' and entity_id = tests.br_id('R8')::text),
  tests.id('a:rental:test-walkin')::text, 'S10 the activity log names the walk-in rental');
update public.business_memberships set permissions = null where id = tests.id('a:m:agent');
select is((select count(*)::int from public.booking_requests where business_id = tests.biz('a')), 8,
  'S10 nothing was ever deleted (8 requests kept in A)');

-- =============================================================================
-- S11. The per-car lock (D3-6)
-- =============================================================================
select ok(pg_get_functiondef('public.create_online_request(uuid,uuid,text,text,text,timestamptz,timestamptz,jsonb,text,text)'::regprocedure) like '%public.lock_vehicle_for_booking(p_vehicle_id)%'
          and pg_get_functiondef('public.approve_online_request(uuid,integer,text)'::regprocedure) like '%public.lock_vehicle_for_booking(v_vehicle)%'
          and pg_get_functiondef('public.approve_online_request(uuid,integer,text)'::regprocedure) ~ 'lock_vehicle_for_booking\(v_vehicle\);.*for update',
  'S11 create and approve both take the same per-car lock (approve: car lock BEFORE the row lock, QA R-1)');
select ok(exists (select 1 from pg_locks l
                   where l.locktype = 'advisory' and coalesce(l.pid, pg_backend_pid()) = pg_backend_pid() /* PGlite: no pid */ and l.objsubid = 1 and l.granted
                     and ((l.classid::bigint << 32) | l.objid::bigint)
                         = hashtextextended('menaxhorentin:vehicle:' || tests.id('a:vehicle:1')::text, 0)),
  'S11 the car lock taken by a kept request is still held (released only at commit)');
select is((select status from public.vehicles where id = tests.id('a:vehicle:1')) || '/' || (select status from public.vehicles where id = tests.id('a:vehicle:2')),
  'AVAILABLE/AVAILABLE', 'S11 no request or decision ever wrote the car''s status');

select * from finish();
rollback;
