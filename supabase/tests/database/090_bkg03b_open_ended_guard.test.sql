-- BKG-03b (step 3.11) · migration 202612101500_bkg03b_open_ended_guard.sql · ADR-0005
-- The database guard rentals_no_overlap now sees open-ended rentals.
-- Requires the seed: supabase/tests-seed/*.sql. Everything below is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- 'ok' if the statement(s) succeed (rolled back), else the SQLSTATE of the failure.
create function tests.g_try(p_sql text) returns text language plpgsql as $$
declare v text := 'ok';
begin
  begin
    execute p_sql;
    raise exception using errcode = 'TPRB0', message = 'tests.g_try rollback';
  exception
    when sqlstate 'TPRB0' then null;
    when others then v := sqlstate;
  end;
  return v;
end $$;

create function tests.at(p_days int, p_time text)
returns timestamptz language sql stable as $$
  select (((now() at time zone 'Europe/Tirane')::date + p_days) + p_time::time) at time zone 'Europe/Tirane'
$$;

-- One insert on car A2 (the seed gives it no rentals).
create function tests.ins(p_status text, p_oe boolean, p_from timestamptz, p_ret timestamptz, p_exp timestamptz default null)
returns text language sql stable as $$
  select format(
    'insert into public.rentals (business_id, vehicle_id, client_id, status, open_ended, pickup_at, return_at, expected_return_at) values (%L, %L, %L, %L, %L, %L, %L, %L)',
    tests.biz('a'), tests.id('a:vehicle:2'), tests.id('a:client:2'), p_status, p_oe, p_from, p_ret, p_exp)
$$;

-- G1. The guard itself. 3
select is((select contype::text from pg_constraint where conrelid = 'public.rentals'::regclass and conname = 'rentals_no_overlap'),
  'x', 'G1 rentals_no_overlap is an exclusion constraint');
select ok((select pg_get_constraintdef(oid) like '%open_ended%' and pg_get_constraintdef(oid) like '%expected_return_at%'
             from pg_constraint where conrelid = 'public.rentals'::regclass and conname = 'rentals_no_overlap'),
  'G1 its definition knows open_ended and expected_return_at');
select ok((select pg_get_indexdef(i.indexrelid) like '%open_ended%' from pg_index i join pg_class c on c.oid = i.indexrelid where c.relname = 'rentals_no_overlap'),
  'G1 its index uses the new window');

-- G2. Open-ended without expected return blocks the car from pickup, forever. 4
select is(tests.g_try(tests.ins('RESERVED', true, tests.at(1,'10:00'), tests.at(1,'10:00')) || '; ' ||
                      tests.ins('RESERVED', false, tests.at(100,'10:00'), tests.at(102,'10:00'))),
  '23P01', 'G2 a later fixed booking on a car out open-ended is refused (23P01)');
select is(tests.g_try(tests.ins('RESERVED', true, tests.at(1,'10:00'), tests.at(1,'10:00')) || '; ' ||
                      tests.ins('RESERVED', false, tests.at(-5,'10:00'), tests.at(1,'10:00'))),
  'ok', 'G2 back-to-back: a booking ending exactly at the open-ended pickup is allowed');
select is(tests.g_try(tests.ins('RESERVED', true, tests.at(1,'10:00'), tests.at(1,'10:00')) || '; ' ||
                      tests.ins('RESERVED', false, tests.at(-9,'10:00'), tests.at(-5,'10:00'))),
  'ok', 'G2 a booking entirely before the open-ended pickup is allowed');
select is(tests.g_try(tests.ins('RESERVED', true, tests.at(1,'10:00'), tests.at(1,'10:00')) || '; ' ||
                      tests.ins('RESERVED', true, tests.at(50,'10:00'), tests.at(50,'10:00'))),
  '23P01', 'G2 two open-ended rentals of one car cannot both be open');

-- G3. An expected return limits the block. 3
select is(tests.g_try(tests.ins('RESERVED', true, tests.at(1,'10:00'), tests.at(1,'10:00'), tests.at(5,'10:00')) || '; ' ||
                      tests.ins('RESERVED', false, tests.at(5,'10:00'), tests.at(7,'10:00'))),
  'ok', 'G3 a booking starting exactly at the expected return is allowed');
select is(tests.g_try(tests.ins('RESERVED', true, tests.at(1,'10:00'), tests.at(1,'10:00'), tests.at(5,'10:00')) || '; ' ||
                      tests.ins('RESERVED', false, tests.at(4,'10:00'), tests.at(7,'10:00'))),
  '23P01', 'G3 a booking starting before the expected return is refused');
select is(tests.g_try(tests.ins('RESERVED', true, tests.at(1,'10:00'), tests.at(1,'10:00'), tests.at(3,'10:00')) || '; ' ||
                      tests.ins('RESERVED', true, tests.at(3,'10:00'), tests.at(3,'10:00'), tests.at(5,'10:00'))),
  'ok', 'G3 two open-ended rentals with back-to-back expected windows are allowed');

-- G4. Rentals that are not open do not block. 3
select is(tests.g_try(tests.ins('COMPLETED', true, tests.at(1,'10:00'), tests.at(1,'10:00')) || '; ' ||
                      tests.ins('RESERVED', false, tests.at(10,'10:00'), tests.at(12,'10:00'))),
  'ok', 'G4 a completed open-ended rental does not block');
select is(tests.g_try(tests.ins('CANCELLED', true, tests.at(1,'10:00'), tests.at(1,'10:00')) || '; ' ||
                      tests.ins('RESERVED', false, tests.at(10,'10:00'), tests.at(12,'10:00'))),
  'ok', 'G4 a cancelled open-ended rental does not block');
select is(tests.g_try(tests.ins('ACTIVE', true, tests.at(1,'10:00'), tests.at(1,'10:00')) || '; ' ||
                      format('update public.rentals set status = %L, return_at = %L where vehicle_id = %L and open_ended', 'COMPLETED', tests.at(3,'10:00'), tests.id('a:vehicle:2')) || '; ' ||
                      tests.ins('RESERVED', false, tests.at(10,'10:00'), tests.at(12,'10:00'))),
  'ok', 'G4 returning the car (completed) frees it for later bookings');

-- G5. Fixed rentals behave exactly as before. 3
select is(tests.g_try(tests.ins('RESERVED', false, tests.at(20,'10:00'), tests.at(24,'10:00')) || '; ' ||
                      tests.ins('RESERVED', false, tests.at(22,'10:00'), tests.at(26,'10:00'))),
  '23P01', 'G5 two overlapping fixed bookings are still refused');
select is(tests.g_try(tests.ins('RESERVED', false, tests.at(20,'10:00'), tests.at(24,'10:00')) || '; ' ||
                      tests.ins('RESERVED', false, tests.at(24,'10:00'), tests.at(26,'10:00'))),
  'ok', 'G5 back-to-back fixed bookings are still allowed');
select is(tests.g_try(format('insert into public.rentals (business_id, vehicle_id, client_id, status, open_ended, pickup_at, return_at) values (%L, %L, %L, %L, true, %L, %L)',
                      tests.biz('a'), tests.id('a:vehicle:1'), tests.id('a:client:2'), 'RESERVED', tests.at(200,'10:00'), tests.at(200,'10:00')) || '; ' ||
                      tests.ins('RESERVED', false, tests.at(201,'10:00'), tests.at(203,'10:00'))),
  'ok', 'G5 an open-ended rental on one car does not block another car');

select * from finish();
rollback;
