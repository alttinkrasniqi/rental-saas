-- BKG-03a (PR 3.10) · migration 202612101400_bkg03a_expected_return.sql · ADR-0005 · plan M1-step3-plan.md row 3.10, §4.4
-- rentals.expected_return_at + CHECK, and the two BKG-01a functions that treated every open-ended rental as "infinity".
--   E1 shape: column type, nullable, no default, check, validated, comment; old rows untouched
--   E2 the CHECK: expected return must be after pickup (or empty)
--   E3 booking_request_conflict: open-ended blocks until expected_return_at, or forever when empty;
--      back-to-back allowed; a closed/cancelled rental never blocks; a FIXED rental ignores a stale expected_return_at
--   E4 decline_online_request (walk-in path) uses the same window
--   E5 nothing else changed: attributes of the two functions, anon still cannot execute
-- The exclusion constraint rentals_no_overlap is NOT touched here (BKG-03b / 3.11).
-- Requires the seed: supabase/tests-seed/*.sql. Everything below is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

-- ---- helpers (exist only inside this transaction) ----------------------------
-- Run ONE statement as an actor and return its jsonb result or {"err": SQLSTATE}; p_keep = false rolls it back.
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

create function tests.quote(p_vehicle uuid, p_total int)
returns jsonb language sql immutable as $$
  select jsonb_build_object('version', 1, 'vehicle_id', p_vehicle, 'days', 2, 'daily_cents', 3000,
    'base_cents', p_total, 'discount_cents', 0, 'promo_code', null, 'extras', '[]'::jsonb,
    'extras_cents', 0, 'price_rule', null, 'total_cents', p_total)
$$;

create function tests.req(p_phone text, p_vehicle uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language sql as $$
  select tests.br_call('service_role', format(
    'select public.create_online_request(%L::uuid, %L::uuid, %L, %L, %L, %L::timestamptz, %L::timestamptz, %L::jsonb, %L, null)',
    tests.biz('a'), p_vehicle, 'Web Test', p_phone, 'web-test@example.test', p_from, p_to,
    tests.quote(p_vehicle, 6000), 'test-ip-hash'), true)
$$;

create table tests.br_ids (label text primary key, id uuid);
create function tests.keep(p_label text, j jsonb) returns jsonb language sql as $$
  insert into tests.br_ids values (p_label, (j ->> 'request_id')::uuid) on conflict (label) do nothing;
  select j $$;

create function tests.code(j jsonb) returns text language sql immutable as $$
  select coalesce(j ->> 'code', 'ERR ' || coalesce(j ->> 'err', '?') || ' ' || coalesce(j ->> 'msg', ''))
$$;

-- 'ok' if the statement succeeds (rolled back), else its SQLSTATE.
create function tests.bkg03_try(p_sql text) returns text language plpgsql as $$
declare v text := 'ok';
begin
  begin
    execute p_sql;
    raise exception using errcode = 'TPRB0', message = 'tests.bkg03_try rollback';
  exception
    when sqlstate 'TPRB0' then null;
    when others then v := sqlstate;
  end;
  return v;
end $$;

-- The reason the car is not free for [from, to) in business A, or 'free'.
create function tests.bkg03_c(p_from timestamptz, p_to timestamptz)
returns text language sql stable as $$
  select coalesce(public.booking_request_conflict(tests.biz('a'), tests.id('a:vehicle:2'), p_from, p_to, null), 'free')
$$;

-- The seed's role_permissions rows switch Rentals off for manager/agent; this file uses owner-a only,
-- but remove them anyway so has_perm uses the built-in defaults (rolled back).
delete from public.role_permissions where business_id in (tests.biz('a'), tests.biz('b'));

-- Cars: A2 = a:vehicle:2 has no rental in the seed; maintenance d+40..d+42.

-- =============================================================================
-- E1. Shape. 5
-- =============================================================================
select is((select format_type(a.atttypid, a.atttypmod) || '|' || (not a.attnotnull)::text || '|' || coalesce(pg_get_expr(d.adbin, d.adrelid), 'no default')
             from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
            where a.attrelid = 'public.rentals'::regclass and a.attname = 'expected_return_at' and not a.attisdropped),
  'timestamp with time zone|true|no default', 'E1 rentals.expected_return_at: timestamptz, nullable, no default');
select ok((select pg_get_constraintdef(k.oid) ilike '%expected_return_at IS NULL%expected_return_at > pickup_at%'
             from pg_constraint k where k.conrelid = 'public.rentals'::regclass and k.conname = 'rentals_expected_return_after_pickup'),
  'E1 rentals_expected_return_after_pickup: expected_return_at is null or > pickup_at');
select ok((select k.convalidated and k.contype = 'c'
             from pg_constraint k where k.conrelid = 'public.rentals'::regclass and k.conname = 'rentals_expected_return_after_pickup'),
  'E1 the check is validated');
select ok(col_description('public.rentals'::regclass,
            (select attnum from pg_attribute where attrelid = 'public.rentals'::regclass and attname = 'expected_return_at')::int) like 'BKG-03a%',
  'E1 the column has its BKG-03a comment');
select is((select count(*)::int from public.rentals where expected_return_at is not null), 0,
  'E1 existing rows are NULL (nothing back-filled)');

-- =============================================================================
-- E2. The CHECK. 4
-- =============================================================================
select is(tests.bkg03_try(format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, open_ended, pickup_at, return_at, expected_return_at) values (%L, %L, %L, ''RESERVED'', true, %L, %L, %L)',
  tests.biz('a'), tests.id('a:vehicle:2'), tests.id('a:client:2'), tests.at(1, '10:00'), tests.at(1, '10:00'), tests.at(1, '10:00'))),
  '23514', 'E2 expected return equal to pickup is refused (23514)');
select is(tests.bkg03_try(format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, open_ended, pickup_at, return_at, expected_return_at) values (%L, %L, %L, ''RESERVED'', true, %L, %L, %L)',
  tests.biz('a'), tests.id('a:vehicle:2'), tests.id('a:client:2'), tests.at(1, '10:00'), tests.at(1, '10:00'), tests.at(0, '10:00'))),
  '23514', 'E2 expected return before pickup is refused (23514)');
select is(tests.bkg03_try(format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, open_ended, pickup_at, return_at, expected_return_at) values (%L, %L, %L, ''RESERVED'', true, %L, %L, %L)',
  tests.biz('a'), tests.id('a:vehicle:2'), tests.id('a:client:2'), tests.at(1, '10:00'), tests.at(1, '10:00'), tests.at(5, '10:00'))),
  'ok', 'E2 expected return after pickup is accepted');
select is(tests.bkg03_try(format(
  'insert into public.rentals (business_id, vehicle_id, client_id, status, open_ended, pickup_at, return_at) values (%L, %L, %L, ''RESERVED'', true, %L, %L)',
  tests.biz('a'), tests.id('a:vehicle:2'), tests.id('a:client:2'), tests.at(1, '10:00'), tests.at(1, '10:00'))),
  'ok', 'E2 no expected return (NULL) is accepted');

-- =============================================================================
-- E3. booking_request_conflict. 10 (car A2, one test rental changed step by step)
-- =============================================================================
insert into public.rentals (id, business_id, vehicle_id, client_id, status, open_ended, pickup_at, return_at)
values (tests.id('a:rental:oe'), tests.biz('a'), tests.id('a:vehicle:2'), tests.id('a:client:2'), 'RESERVED', true,
        tests.at(1, '10:00'), tests.at(1, '10:00'));

select is(tests.bkg03_c(tests.at(100, '10:00'), tests.at(102, '10:00')), 'car_booked',
  'E3 open-ended without expected return blocks every later date (as before)');
select is(tests.bkg03_c(tests.at(-5, '10:00'), tests.at(1, '10:00')), 'free',
  'E3 a window ending exactly at its pickup (back-to-back) is free');

update public.rentals set expected_return_at = tests.at(5, '10:00') where id = tests.id('a:rental:oe');
select is(tests.bkg03_c(tests.at(3, '10:00'), tests.at(4, '10:00')), 'car_booked',
  'E3 with an expected return: dates before it are still blocked');
select is(tests.bkg03_c(tests.at(4, '10:00'), tests.at(6, '10:00')), 'car_booked',
  'E3 a window crossing the expected return is blocked');
select is(tests.bkg03_c(tests.at(5, '10:00'), tests.at(7, '10:00')), 'free',
  'E3 pickup exactly at the expected return (back-to-back) is free');
select is(tests.bkg03_c(tests.at(100, '10:00'), tests.at(102, '10:00')), 'free',
  'E3 after the expected return the car is free (it no longer blocks "forever")');

update public.rentals set status = 'COMPLETED', expected_return_at = null where id = tests.id('a:rental:oe');
select is(tests.bkg03_c(tests.at(100, '10:00'), tests.at(102, '10:00')), 'free',
  'E3 a returned (COMPLETED) open-ended rental never blocks');

-- A fixed rental ignores a leftover expected_return_at (only open-ended ones use it).
update public.rentals set status = 'ACTIVE', open_ended = false, return_at = tests.at(2, '10:00'),
       expected_return_at = tests.at(30, '10:00') where id = tests.id('a:rental:oe');
select is(tests.bkg03_c(tests.at(10, '10:00'), tests.at(12, '10:00')), 'free',
  'E3 a fixed rental blocks only until its return_at (a leftover expected_return_at is ignored)');
select is(tests.bkg03_c(tests.at(1, '12:00'), tests.at(2, '09:00')), 'car_booked',
  'E3 a fixed rental still blocks its own dates');

update public.rentals set status = 'CANCELLED' where id = tests.id('a:rental:oe');
select is(tests.bkg03_c(tests.at(40, '10:00'), tests.at(42, '10:00')), 'car_maintenance',
  'E3 maintenance is still reported (no rental in the way)');

-- =============================================================================
-- E4. decline_online_request, walk-in path. 5
-- =============================================================================
-- R9 holds car A2 on d+10..d+12 (created while the car is free).
select is(tests.code(tests.keep('R9', tests.req('+38300000301', tests.id('a:vehicle:2'), tests.at(10, '10:00'), tests.at(12, '10:00')))),
  'held', 'E4 a request holds car A2 on days 10-12');

insert into public.rentals (id, business_id, vehicle_id, client_id, status, open_ended, pickup_at, return_at, expected_return_at)
values (tests.id('a:rental:oe2'), tests.biz('a'), tests.id('a:vehicle:2'), tests.id('a:client:2'), 'RESERVED', true,
        tests.at(1, '09:00'), tests.at(1, '09:00'), tests.at(5, '09:00'));
select is(tests.code(tests.br_call('owner-a', format('select public.decline_online_request(%L, null, true)', (select id from tests.br_ids where label = 'R9')))),
  'no_walk_in_rental', 'E4 walk-in decline: an open-ended rental that ends (expected return) BEFORE the request does not overlap it');
update public.rentals set expected_return_at = tests.at(11, '09:00') where id = tests.id('a:rental:oe2');
select is(tests.code(tests.br_call('owner-a', format('select public.decline_online_request(%L, %L, true)', (select id from tests.br_ids where label = 'R9'), 'walk-in booked'), true)),
  'declined', 'E4 walk-in decline: the open-ended rental now reaches into the request -> declined as walk-in');
select is(tests.code(tests.keep('R10', tests.req('+38300000302', tests.id('a:vehicle:2'), tests.at(20, '10:00'), tests.at(22, '10:00')))),
  'held', 'E4 a later request (after the expected return) is accepted');
update public.rentals set expected_return_at = null where id = tests.id('a:rental:oe2');
select is(tests.code(tests.br_call('owner-a', format('select public.decline_online_request(%L, %L, true)',
            (select id from tests.br_ids where label = 'R10'), 'walk-in booked'), true)),
  'declined', 'E4 without an expected return the open-ended rental overlaps any later request (blocks until returned)');

-- =============================================================================
-- E5. Nothing else changed. 5
-- =============================================================================
select is((select prosecdef from pg_proc where oid = 'public.decline_online_request(uuid,text,boolean)'::regprocedure), true,
  'E5 decline_online_request is still SECURITY DEFINER');
select is((select prosecdef from pg_proc where oid = 'public.booking_request_conflict(uuid,uuid,timestamptz,timestamptz,uuid)'::regprocedure), false,
  'E5 booking_request_conflict is still SECURITY INVOKER (internal)');
select ok((select coalesce(proconfig, '{}') @> array['search_path=""'] from pg_proc where oid = 'public.decline_online_request(uuid,text,boolean)'::regprocedure)
      and (select coalesce(proconfig, '{}') @> array['search_path=""'] from pg_proc where oid = 'public.booking_request_conflict(uuid,uuid,timestamptz,timestamptz,uuid)'::regprocedure),
  'E5 both functions keep search_path = ''''');
select ok(not has_function_privilege('anon', 'public.decline_online_request(uuid,text,boolean)', 'execute')
      and not has_function_privilege('anon', 'public.booking_request_conflict(uuid,uuid,timestamptz,timestamptz,uuid)', 'execute'),
  'E5 anon still cannot execute either function');
select is((select count(*)::int from pg_constraint where conrelid = 'public.rentals'::regclass and conname = 'rentals_no_overlap'), 1,
  'E5 rentals_no_overlap is untouched (replaced only by BKG-03b / 3.11)');

select * from finish();
rollback;
