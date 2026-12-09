-- QA gap tests for BKG-01a (PR 3.12) — written by QA, independent of 060_booking_requests.
-- Report: docs/quality/qa-reports/2026-12-09-BKG-01a-booking-requests.md
--   Q1 catalog hygiene (all 12 functions, FKs restrict, grants, lock order)
--   Q2 phone key: Kosovo/Albania formats, idempotence, and the pinned known issue QA-BKG01a-1
--   Q3 tenant guard on UPDATE (service role) + FK restrict in action
--   Q4 caller with two memberships, service role and other-business ids on every decision function
--   Q5 23P01 safety net: nothing from the approval is kept (client, rental, promo, audit)
--   Q6 approval re-checks the car (manual hold, archived), deleted linked client, bad price
--   Q7 business cap counts live HOLDS (not distinct cars) — pinned as the implemented reading
--   Q8 no personal data in the activity log rows the functions write
-- Fake phones only (the 38300000xxx range, scripts/db/check-test-seed.mjs); other number shapes are built
-- without a leading '+' or by concatenation so they are clearly synthetic.
begin;
create extension if not exists pgtap with schema extensions;
select plan(50);

create function tests.qa_call(p_actor text, p_sql text, p_keep boolean default false)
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
      raise exception using errcode = 'TPRB0', message = 'tests.qa_call rollback';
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

create function tests.qa_at(p_days int, p_time text)
returns timestamptz language sql stable as $$
  select (((now() at time zone 'Europe/Tirane')::date + p_days) + p_time::time) at time zone 'Europe/Tirane' $$;

create function tests.qa_req(p_phone text, p_vehicle uuid, p_from timestamptz, p_to timestamptz,
                             p_biz uuid default null, p_promo text default null)
returns jsonb language sql as $$
  select tests.qa_call('service_role', format(
    'select public.create_online_request(%L::uuid, %L::uuid, %L, %L, %L, %L::timestamptz, %L::timestamptz, %L::jsonb, null, null)',
    coalesce(p_biz, tests.biz('a')), p_vehicle, 'QA Web', p_phone, 'qa-web@example.test', p_from, p_to,
    jsonb_build_object('version', 1, 'vehicle_id', p_vehicle, 'daily_cents', 3000, 'discount_cents', 0,
                       'promo_code', p_promo, 'extras', '[]'::jsonb, 'total_cents', 6000)), true)
$$;

create function tests.qa_code(j jsonb) returns text language sql immutable as $$
  select coalesce(j ->> 'code', 'ERR ' || coalesce(j ->> 'err', '?') || ' ' || coalesce(j ->> 'msg', '')) $$;

-- Same as 060: test the PDR-0008 built-in role defaults, not the seed's illustrative rows.
delete from public.role_permissions where business_id in (tests.biz('a'), tests.biz('b'));

-- =============================================================================
-- Q1 catalog hygiene
-- =============================================================================
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('my_tenant_id', 'normalize_phone', 'booking_hold_until', 'lock_vehicle_for_booking',
                              'booking_request_conflict', 'booking_requests_tenant_guard', 'create_online_request',
                              'approve_online_request', 'decline_online_request', 'release_hold', 'block_phone', 'unblock_phone')
            and array_to_string(p.proconfig, ',') = 'search_path=""'),
  12, 'Q1 all 12 new functions (definer or not) pin search_path = ''''');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('my_tenant_id', 'normalize_phone', 'booking_hold_until', 'lock_vehicle_for_booking',
                              'booking_request_conflict', 'booking_requests_tenant_guard', 'create_online_request',
                              'approve_online_request', 'decline_online_request', 'release_hold', 'block_phone', 'unblock_phone')
            and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('public', p.oid, 'execute'))),
  0, 'Q1 no new function is executable by anon or PUBLIC');
select ok(not has_function_privilege('service_role', 'public.booking_requests_tenant_guard()', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_requests_tenant_guard()', 'execute')
          and not has_function_privilege('authenticated', 'public.booking_hold_until(timestamptz,integer,timestamptz)', 'execute'),
  'Q1 the trigger function and the hold helper are not callable by API roles');
select is((select string_agg(conname::text || ':' || confdeltype::text, ',' order by conname::text) from pg_constraint
            where conrelid in ('public.booking_requests'::regclass, 'public.blocked_phones'::regclass) and contype = 'f'),
  'blocked_phones_business_id_fkey:r,booking_requests_business_id_fkey:r,booking_requests_client_id_fkey:r,booking_requests_rental_id_fkey:r,booking_requests_vehicle_id_fkey:r',
  'Q1 every foreign key is ON DELETE RESTRICT (ADR-0006)');
select ok(position('booking-requests:business:' in pg_get_functiondef('public.create_online_request(uuid,uuid,text,text,text,timestamptz,timestamptz,jsonb,text,text)'::regprocedure))
          < position('lock_vehicle_for_booking(p_vehicle_id)' in pg_get_functiondef('public.create_online_request(uuid,uuid,text,text,text,timestamptz,timestamptz,jsonb,text,text)'::regprocedure))
          and position('booking-requests:business:' in pg_get_functiondef('public.block_phone(text,text)'::regprocedure)) > 0,
  'Q1 lock order: create takes the business lock before the car lock; block_phone takes the same business lock');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('create_online_request', 'approve_online_request', 'decline_online_request', 'release_hold',
                              'block_phone', 'unblock_phone', 'booking_request_conflict', 'booking_requests_tenant_guard')
            and (p.prosrc ~* '\mexecute\M' or p.prosrc ~* 'raise\s+(notice|log|info|warning)')),
  0, 'Q1 no dynamic SQL and no notices/log lines in the functions (no injection path, no phone in logs)');
select is((select count(*)::int from pg_policies where tablename in ('booking_requests', 'blocked_phones') and 'anon' = any (roles)),
  0, 'Q1 no policy names anon');

-- =============================================================================
-- Q2 phone key
-- =============================================================================
select is((select count(distinct public.normalize_phone(x))::int || '/' || count(*) filter (where public.normalize_phone(x) is null)::int
             from unnest(array['0999 000 001', '0999-000-001', '(0999) 000 001', '0999.000.001', '0999/000/001',
                               '00383 999 000 001', '00383 0999 000 001', '+' || '383 999 000 001',
                               '+' || '383 (0)999 000 001', '+' || '383-999-000-001', '  0999000001  ']) x),
  '1/0', 'Q2 eleven Kosovo spellings of one number give ONE key');
select is(public.normalize_phone('0999 000 001'), '+' || '383999000001', 'Q2 the key is +383 followed by the national number');
select is((select count(distinct public.normalize_phone(x))::int
             from unnest(array['00355 699 000 001', '00355 0699 000 001', '+' || '355 699 000 001', '+' || '355 0699 000 001']) x),
  1, 'Q2 Albanian international spellings (with and without trunk 0) give one key');
select is((select count(*)::int from unnest(array['0999 000 001', '00383 999 000 001', '00355 0699 000 001', '0049 999 000 001',
                                                   '+38300000301', '999 000 01', '0 699 000 0001', '00383 00 999 000 001']) x
            where public.normalize_phone(x) is not null
              and public.normalize_phone(public.normalize_phone(x)) is distinct from public.normalize_phone(x)),
  0, 'Q2 idempotent on a wider set (incl. a 00 after the country code)');
select ok(public.normalize_phone(null) is null and public.normalize_phone('+' || '0999000001') is null
          and public.normalize_phone('0999 000 001 999 999 9') is null and public.normalize_phone('0999 000 001 ext 2') is null
          and public.normalize_phone('++38300000301') is null,
  'Q2 null, +0…, more than 15 digits, letters and a double + are invalid');
-- KNOWN ISSUE QA-BKG01a-1 (P2, pinned): a national number typed WITHOUT its leading 0 is read as an
-- international number (8 digits "99 900 001" -> key 99900001 with a plus, not 383 99900001); an Albanian
-- mobile typed locally ("069…") is read as Kosovo (+383). When phone.ts/normalize_phone is fixed,
-- these two assertions flip and must be updated.
select is(public.normalize_phone('99 900 001'), '+' || '99900001',
  'Q2 KNOWN ISSUE QA-BKG01a-1: national number without its 0 -> not +383 (wrong key, wrong client phone)');
select is(public.normalize_phone('0699 000 001'), '+' || '383699000001',
  'Q2 KNOWN ISSUE QA-BKG01a-1: Albanian local 06… number -> +383 (documented Kosovo-first rule)');

-- =============================================================================
-- Q3 tenant guard on UPDATE, FK restrict
-- =============================================================================
select is(tests.qa_code(tests.qa_req('+38300000311', tests.id('a:vehicle:2'), tests.qa_at(3, '10:00'), tests.qa_at(5, '10:00'))),
  'held', 'Q3 setup: a held request in A (P11, car A2, days 3-5)');
select is(tests.qa_call('service_role', format('update public.booking_requests set vehicle_id = %L where phone_normalized = %L returning to_jsonb(id)',
            tests.id('b:vehicle:1'), '+38300000311')) ->> 'err', '23514',
  'Q3 service role cannot move an A request to B''s car (UPDATE guarded)');
select is(tests.qa_call('service_role', format('update public.booking_requests set client_id = %L where phone_normalized = %L returning to_jsonb(id)',
            tests.id('b:client:1'), '+38300000311')) ->> 'err', '23514',
  'Q3 service role cannot link B''s client to an A request');
select is(tests.qa_call('service_role', format('update public.booking_requests set rental_id = %L where phone_normalized = %L returning to_jsonb(id)',
            tests.id('b:rental:future'), '+38300000311')) ->> 'err', '23514',
  'Q3 service role cannot link B''s rental to an A request');
select is(tests.qa_call('service_role', format('update public.booking_requests set business_id = %L where phone_normalized = %L returning to_jsonb(id)',
            tests.biz('b'), '+38300000311')) ->> 'err', '23514',
  'Q3 service role cannot move an A request (with A''s car) to business B');
select is(tests.qa_call('postgres', format('delete from public.vehicles where id = %L returning to_jsonb(id)', tests.id('a:vehicle:2'))) ->> 'err',
  '23503', 'Q3 a car with a request cannot be deleted (FK restrict)');

-- =============================================================================
-- Q4 ambiguous caller, service role, other-business ids
-- =============================================================================
select is(tests.qa_call('service_role', format('select public.approve_online_request(id) from public.booking_requests where phone_normalized = %L', '+38300000311')) ->> 'code',
  'forbidden', 'Q4 the service role (no signed-in user) cannot approve');
select is(tests.qa_call('service_role', 'select public.block_phone(''+38300000312'')') ->> 'code',
  'forbidden', 'Q4 the service role cannot block a number');
insert into public.business_memberships (id, business_id, user_id, role, email, name)
values (tests.id('qa:m:manager-a-in-b'), tests.biz('b'), tests.uid('manager-a'), 'manager', tests.email('manager-a'), 'QA dual');
select is(tests.qa_call('manager-a', 'select to_jsonb(public.my_tenant_id())') #>> '{}', null,
  'Q4 a user in two businesses has no tenant (has_perm''s rule)');
select is(tests.qa_call('manager-a', 'select to_jsonb(count(*)) from public.booking_requests') #>> '{}', '0',
  'Q4 ... and reads no requests');
select is(tests.qa_call('manager-a', format('select public.approve_online_request(id) from public.booking_requests where phone_normalized = %L', '+38300000311')) ->> 'code',
  null, 'Q4 ... (cannot even see the id to approve)');
select is(tests.qa_call('manager-a', format('select public.approve_online_request(%L)',
            (select id from public.booking_requests where phone_normalized = '+38300000311'))) ->> 'code',
  'forbidden', 'Q4 ... and approving by id is forbidden');
delete from public.business_memberships where id = tests.id('qa:m:manager-a-in-b');
select is(tests.qa_call('owner-b', format('select public.decline_online_request(%L, null, true)',
            (select id from public.booking_requests where phone_normalized = '+38300000311'))) ->> 'code',
  'not_found', 'Q4 B cannot walk-in-decline A''s request (not_found)');
select is(tests.qa_call('owner-b', format('select public.decline_online_request(%L)',
            (select id from public.booking_requests where phone_normalized = '+38300000311'))) ->> 'code',
  'not_found', 'Q4 B cannot decline A''s request (not_found)');
select is(tests.qa_call('owner-a', 'select public.approve_online_request(null)') ->> 'code', 'not_found',
  'Q4 null id -> not_found, no error');
select is(tests.qa_call('owner-a', 'select public.release_hold(null)') ->> 'code', 'not_found',
  'Q4 release_hold(null) -> not_found');
select is(tests.qa_call('owner-a', 'select public.block_phone(''not a phone'')') ->> 'code', 'invalid_phone',
  'Q4 block_phone with garbage -> invalid_phone');

-- =============================================================================
-- Q5 23P01 safety net: simulate a concurrent overlap at the rental insert
-- =============================================================================
create function tests.qa_fake_overlap() returns trigger language plpgsql as $$
begin
  raise exception 'simulated rentals_no_overlap' using errcode = '23P01';
end $$;
create trigger qa_fake_overlap before insert on public.rentals for each row execute function tests.qa_fake_overlap();
select is(tests.qa_code(tests.qa_req('+38300000313', tests.id('a:vehicle:1'), tests.qa_at(30, '10:00'), tests.qa_at(32, '10:00'), null, 'TESTA')),
  'held', 'Q5 setup: request with code TESTA for P13 (new phone, no client yet)');
select is(tests.qa_call('owner-a', format('select public.approve_online_request(%L)',
            (select id from public.booking_requests where phone_normalized = '+38300000313')), true) ->> 'code',
  'car_booked', 'Q5 a 23P01 at the rental insert -> car_booked (friendly), no exception');
select is((select count(*)::int from public.clients where business_id = tests.biz('a') and phone = '+38300000313'), 0,
  'Q5 ... the client created in the same step is undone');
select is((select status || '/' || coalesce(rental_id::text, '-') from public.booking_requests where phone_normalized = '+38300000313'),
  'pending/-', 'Q5 ... the request stays pending with no rental');
select is((select used_count from public.promo_codes where id = tests.id('a:promo:1')), 0,
  'Q5 ... the discount code is not counted');
select is((select count(*)::int from public.audit_log where action = 'request_approved'), 0,
  'Q5 ... no approval is logged');
drop trigger qa_fake_overlap on public.rentals;

-- =============================================================================
-- Q6 approval re-checks
-- =============================================================================
update public.vehicles set status = 'UNAVAILABLE' where id = tests.id('a:vehicle:1');
select is(tests.qa_call('owner-a', format('select public.approve_online_request(%L)',
            (select id from public.booking_requests where phone_normalized = '+38300000313'))) ->> 'code',
  'car_on_hold', 'Q6 car put on a manual hold after the request -> car_on_hold');
update public.vehicles set status = 'AVAILABLE', archived = true where id = tests.id('a:vehicle:1');
select is(tests.qa_call('owner-a', format('select public.approve_online_request(%L)',
            (select id from public.booking_requests where phone_normalized = '+38300000313'))) ->> 'code',
  'car_unavailable', 'Q6 car archived after the request -> car_unavailable');
update public.vehicles set archived = false where id = tests.id('a:vehicle:1');
select is(tests.qa_call('owner-a', format('select public.approve_online_request(%L, -5, ''x'')',
            (select id from public.booking_requests where phone_normalized = '+38300000313'))) ->> 'code',
  'invalid_price', 'Q6 negative typed price -> invalid_price');
select is(tests.qa_call('owner-a', format('select public.approve_online_request(%L, 5000, %L)',
            (select id from public.booking_requests where phone_normalized = '+38300000313'), repeat('x', 501))) ->> 'code',
  'override_reason_required', 'Q6 an override reason over 500 characters is refused');
-- linked client deleted meanwhile -> re-resolved by phone (here: none left -> a new one)
select is(tests.qa_code(tests.qa_req('+38300000101', tests.id('a:vehicle:2'), tests.qa_at(60, '10:00'), tests.qa_at(62, '10:00'))),
  'held', 'Q6 setup: request from the phone of seeded client A1');
select is((select client_id from public.booking_requests where phone_normalized = '+38300000101'), tests.id('a:client:1'),
  'Q6 the existing client is linked at request time');
update public.clients set deleted = true where id = tests.id('a:client:1');
select ok((select (r ->> 'client_created')::boolean and (r ->> 'client_id')::uuid <> tests.id('a:client:1')
             from (select tests.qa_call('owner-a', format('select public.approve_online_request(%L)',
                     (select id from public.booking_requests where phone_normalized = '+38300000101'))) r) s),
  'Q6 a linked client deleted meanwhile is not reused (a new one is created)');
update public.clients set deleted = false where id = tests.id('a:client:1');

-- =============================================================================
-- Q7 business cap counts live holds, not distinct cars (implemented reading of F1 "3 cars")
-- =============================================================================
-- A already has 3 live holds? Count first, then fill to the cap on ONE car.
select is((select count(*)::int from public.booking_requests where business_id = tests.biz('a') and status = 'pending' and hold_until > now()),
  3, 'Q7 setup: A has 3 live holds (P11 car A2, P13 car A1, P101 car A2) = 2 distinct cars');
select is(tests.qa_req('+38300000314', tests.id('a:vehicle:1'), tests.qa_at(90, '10:00'), tests.qa_at(92, '10:00')) ->> 'no_hold_reason',
  'business_cap', 'Q7 cap 3 reached with only 2 cars held -> no hold (stricter than "3 cars"; see report)');

-- =============================================================================
-- Q8 no personal data in the activity log rows written by the functions
-- =============================================================================
select is(tests.qa_call('owner-a', format('select public.decline_online_request(%L, %L)',
            (select id from public.booking_requests where phone_normalized = '+38300000311'), 'QA reason'), true) ->> 'code',
  'declined', 'Q8 setup: decline one request');
select is(tests.qa_call('owner-a', 'select public.block_phone(''+38300000313'', ''QA'')', true) ->> 'code',
  'blocked', 'Q8 setup: block one number');
select is((select count(*)::int from public.audit_log
            where action in ('request_approved', 'request_declined', 'request_hold_released', 'phone_blocked', 'phone_unblocked', 'price_overridden')
              and (metadata::text ~ '38300000' or metadata::text ~* 'example\.test' or metadata::text ~ 'QA Web')),
  0, 'Q8 no phone, email or name in any activity-log row written by the functions');
select is((select count(*)::int from public.audit_log where action in ('request_declined', 'phone_blocked')), 2,
  'Q8 ... and the rows themselves exist');

select * from finish();
rollback;
