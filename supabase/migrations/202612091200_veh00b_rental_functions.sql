-- =============================================================================
-- 202612091200_veh00b_rental_functions.sql
-- Backlog: VEH-00 part b (PR 3.8) · Decisions: ADR-0005 (car status is calculated;
-- M1 slice point 4), ADR-0003 §1/§3 (permission checks in the database),
-- ADR-0002 (migration convention) · Plan: docs/engineering/plans/M1-step3-plan.md
-- row 3.8, D3-9, §4.1, §8 · Known issues: #39, #20 (and #87 for the public site)
-- Owner: Backend · Apply guide: docs/engineering/runbooks/2026-12-09-VEH-00b-migration.md
-- =============================================================================
--
-- PURPOSE
--   Move the three writes that a team member makes OUTSIDE the rental row itself
--   (or with a lost-update race) into permission-checked database functions, so
--   that SEC-01c can later remove the broad "members_access" rules without
--   locking agents out of handover / return (#39), and so a limited discount
--   code can never be used more often than allowed (#20):
--
--   1. public.record_handover(p_business uuid, p_rental uuid) returns uuid
--      What completeHandover() did: handed_over_at = now(), updated_at = now(),
--      RESERVED -> ACTIVE (ACTIVE stays ACTIVE). Only for an OPEN rental
--      (RESERVED or ACTIVE) - the app only offers the button for those.
--
--   2. public.record_return(p_business uuid, p_rental uuid, p_return_mileage integer default null) returns uuid
--      What markReturned() did: status COMPLETED, returned_at = now(),
--      return_mileage = the typed value (or null), updated_at = now(); for an
--      open-ended rental also return_at = now() and total_cents =
--      max(1, calendar days pickup -> now, UTC as the server computes today
--      (#13)) x daily_rate_cents + sum of the stored extras' amount_cents
--      (same as rentalDays()/extrasSum() in src/lib). Then the odometer of the
--      RENTAL'S OWN car (same business) is raised to the typed value - it never
--      goes DOWN (plan §4.1). Mileage outside 0..10,000,000 is refused, as in the app.
--      Only for an open rental (RESERVED or ACTIVE).
--
--   3. public.use_promo_code(p_business uuid, p_promo uuid) returns boolean
--      Counts one use of a discount code in ONE statement:
--        update ... set used_count = used_count + 1
--         where id = p_promo and business_id = p_business
--           and (max_uses is null or used_count < max_uses)
--      true = counted; false = the code is used up (nothing changed). Two
--      bookings at the same moment cannot both take the last use: the second
--      waits for the first one's row lock and then re-checks the condition on
--      the new value (Postgres READ COMMITTED re-check). Fixes #20.
--      Validity (active, dates, minimum) stays in the app (src/lib/promo.ts);
--      this function only guards the counter.
--
--   Fingerprint/rows: three functions; no table, column, index, constraint,
--   policy, trigger or setting is added or changed.
--
-- WHO MAY CALL (each check fails closed; refusals raise an error, nothing changes)
--   * Signed-in team member (role authenticated): public.has_perm(p_business,
--     'rentals') must be true (SEC-01a: same rule as the app's authorize("rentals")),
--     AND the rental / code must belong to p_business. has_perm is called with
--     constant arguments, once per call (not per row).
--   * use_promo_code only: the server's service key (database role service_role,
--     used by the public booking site /s/<slug>, which has already resolved the
--     business from the slug). It has no auth.uid(), so has_perm would always be
--     false; the function recognises it by the database role the API switched to
--     (current_setting('role') = 'service_role' - a signed-in user cannot switch
--     to that role) and still requires the code to belong to p_business. The
--     service key can already write promo_codes directly (it bypasses RLS), so
--     this grants nothing new; it only makes the public site race-free too.
--   * record_handover / record_return: EXECUTE for authenticated ONLY (revoked
--     from PUBLIC, anon and service_role). use_promo_code: authenticated and
--     service_role (revoked from PUBLIC and anon). Supabase's default privileges
--     grant new functions to anon and service_role directly, so those are revoked
--     explicitly (same as 202612081200).
--   Errors (SQLSTATE -> app message, src/lib/rental-functions.ts):
--     42501 not allowed            -> "forbidden" toast (same as the app's own check)
--     P0002 not in this business   -> "not_found" toast
--     55000 rental not open        -> "failed" toast ("That didn't work ...")
--     22023 bad argument (mileage) -> "failed" toast
--     23P01 (return of an open-ended rental would overlap the next booking) -> "failed"
--
-- DEPENDENCIES
--   * 202612081200_sec01a_has_perm.sql (public.has_perm) - applied 2026-12-09.
--   * public.rentals, public.vehicles, public.promo_codes (baseline 202612040000).
--   * Callers: src/app/(app)/rentals/[id]/handover/actions.ts (completeHandover),
--     src/app/(app)/rentals/actions.ts (markReturned, createRental),
--     src/app/s/[slug]/actions.ts (createOnlineReservation), via
--     src/lib/rental-functions.ts.
--
-- SECURITY
--   * No existing policy, grant on a table, trigger or function is changed or
--     dropped. Direct table writes keep working exactly as today until SEC-01c.
--   * SECURITY DEFINER (owner postgres): bypasses RLS on purpose so the writes
--     still work after SEC-01c narrows the table rules; every statement inside is
--     explicitly scoped by id AND business_id; the permission check comes BEFORE
--     any row is looked up (an outsider cannot probe which rental ids exist).
--   * search_path = '' : every name is schema-qualified; nothing can be shadowed.
--
-- IDEMPOTENT
--   Yes: `create or replace function`, revoke/grant re-run safely. All-or-nothing
--   (begin/commit). No lock on any business table while applying.
--
-- VERIFICATION (read-only - run after applying, in a NEW query)
--   Also saved as supabase/checks/202612091200_veh00b_rental_functions.verify.sql
--   select f.item,
--          to_regprocedure(f.sig) is not null as present,
--          has_function_privilege('authenticated', f.sig, 'execute') as authenticated_exec,
--          has_function_privilege('anon', f.sig, 'execute') as anon_exec,
--          has_function_privilege('service_role', f.sig, 'execute') as service_exec
--     from (values (1, 'record_handover', 'public.record_handover(uuid,uuid)'),
--                  (2, 'record_return',   'public.record_return(uuid,uuid,integer)'),
--                  (3, 'use_promo_code',  'public.use_promo_code(uuid,uuid)')) f(n, item, sig)
--    order by f.n;
--
--   EXPECTED: 3 rows; present = true and authenticated_exec = true on all three;
--   anon_exec = false on all three; service_exec = false, false, true.
--
-- FINGERPRINT (FND-01)
--   After applying, production's capture changes in exactly two queries:
--     F5 (functions)  + 3 rows record_handover, record_return, use_promo_code   rows 23 -> 26
--     F6 (privileges) + 3 rows the same three functions                         rows 35 -> 38
--   F1, F2, F3, F4, F7 unchanged (no column, constraint, index, policy, bucket or setting).
--   Until the founder applies it and re-captures F5/F6, db.yml reports these 6
--   rows as "only in rebuilt" - expected, and nothing else.
--
-- ORDER (plan §1 ordering rule, DAT-01 2b pattern)
--   Migration FIRST, app SECOND: the app change in the same PR calls these
--   functions and has no fallback, so it merges only after the founder has
--   applied this file (otherwise handover, return and bookings with a discount
--   code would fail with "That didn't work").
--
-- ROLLBACK NOTES (forward fix, per ADR-0002)
--   Additive. If the app must go back, revert the app commit: the functions stay
--   and are harmless (nothing else calls them). Dropping them is only safe while
--   no deployed app version calls them and before SEC-01c (which relies on them);
--   the statement is in the runbook. After that, fix forward with a new file.
-- =============================================================================

begin;

-- ---- 1. Handover ------------------------------------------------------------
create or replace function public.record_handover(p_business uuid, p_rental uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_status text;
begin
  if p_business is null or p_rental is null then
    raise exception using errcode = '22023', message = 'record_handover: business and rental are required';
  end if;
  -- Permission first (constant arguments: evaluated once).
  if not coalesce(public.has_perm(p_business, 'rentals'), false) then
    raise exception using errcode = '42501', message = 'record_handover: not allowed';
  end if;

  select r.status
    into v_status
    from public.rentals r
   where r.id = p_rental
     and r.business_id = p_business
     for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'record_handover: rental not found in this business';
  end if;
  if v_status is null or v_status not in ('RESERVED', 'ACTIVE') then
    raise exception using errcode = '55000', message = 'record_handover: rental is not open';
  end if;

  update public.rentals r
     set handed_over_at = now(),
         updated_at     = now(),
         status         = case when r.status = 'RESERVED' then 'ACTIVE' else r.status end
   where r.id = p_rental
     and r.business_id = p_business;

  return p_rental;
end
$fn$;

comment on function public.record_handover(uuid, uuid) is
  'VEH-00b (ADR-0005, #39): mark an open rental as handed to the client (RESERVED -> ACTIVE). Requires has_perm(p_business, ''rentals'') and the rental in p_business.';

-- ---- 2. Return --------------------------------------------------------------
create or replace function public.record_return(p_business uuid, p_rental uuid, p_return_mileage integer default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_now        timestamptz := now();
  v_status     text;
  v_open_ended boolean;
  v_pickup     timestamptz;
  v_rate       integer;
  v_extras     jsonb;
  v_vehicle    uuid;
  v_days       integer;
  v_extras_sum bigint;
  v_total      bigint;
begin
  if p_business is null or p_rental is null then
    raise exception using errcode = '22023', message = 'record_return: business and rental are required';
  end if;
  if p_return_mileage is not null and (p_return_mileage < 0 or p_return_mileage > 10000000) then
    raise exception using errcode = '22023', message = 'record_return: mileage out of range';
  end if;
  if not coalesce(public.has_perm(p_business, 'rentals'), false) then
    raise exception using errcode = '42501', message = 'record_return: not allowed';
  end if;

  select r.status, r.open_ended, r.pickup_at, r.daily_rate_cents, r.extras, r.vehicle_id
    into v_status, v_open_ended, v_pickup, v_rate, v_extras, v_vehicle
    from public.rentals r
   where r.id = p_rental
     and r.business_id = p_business
     for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'record_return: rental not found in this business';
  end if;
  if v_status is null or v_status not in ('RESERVED', 'ACTIVE') then
    raise exception using errcode = '55000', message = 'record_return: rental is not open';
  end if;

  if coalesce(v_open_ended, false) then
    -- rentalDays(): calendar days between pickup and now, at least 1. The app
    -- server runs in UTC (Vercel), so UTC days here too (#13 / ADR-0007 later).
    v_days := greatest(1, (v_now at time zone 'UTC')::date - (v_pickup at time zone 'UTC')::date);
    -- extrasSum(): sum of max(0, round(amount_cents)) over the stored snapshot.
    select coalesce(sum(greatest(0, round((e ->> 'amount_cents')::numeric))), 0)::bigint
      into v_extras_sum
      from jsonb_array_elements(case when jsonb_typeof(v_extras) = 'array' then v_extras else '[]'::jsonb end) e
     where jsonb_typeof(e -> 'amount_cents') = 'number';
    v_total := v_days::bigint * coalesce(v_rate, 0)::bigint + v_extras_sum;
    if v_total > 2147483647 then
      raise exception using errcode = '22003', message = 'record_return: total out of range';
    end if;
  end if;

  update public.rentals r
     set status         = 'COMPLETED',
         returned_at    = v_now,
         return_mileage = p_return_mileage,
         updated_at     = v_now,
         return_at      = case when coalesce(v_open_ended, false) then v_now else r.return_at end,
         total_cents    = case when coalesce(v_open_ended, false) then v_total::integer else r.total_cents end
   where r.id = p_rental
     and r.business_id = p_business;

  -- The odometer of the rental's own car, same business, only ever upwards.
  if p_return_mileage is not null and v_vehicle is not null then
    update public.vehicles v
       set mileage    = p_return_mileage,
           updated_at = v_now
     where v.id = v_vehicle
       and v.business_id = p_business
       and (v.mileage is null or v.mileage < p_return_mileage);
  end if;

  return p_rental;
end
$fn$;

comment on function public.record_return(uuid, uuid, integer) is
  'VEH-00b (ADR-0005, #39): complete an open rental (open-ended: final date and total computed here) and raise its own car''s odometer (never down). Requires has_perm(p_business, ''rentals'') and the rental in p_business.';

-- ---- 3. Discount-code counter -------------------------------------------------
create or replace function public.use_promo_code(p_business uuid, p_promo uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_id uuid;
begin
  if p_business is null or p_promo is null then
    raise exception using errcode = '22023', message = 'use_promo_code: business and code are required';
  end if;
  -- The server's service key (public booking site) or a team member with Rentals.
  if coalesce(current_setting('role', true), '') <> 'service_role'
     and not coalesce(public.has_perm(p_business, 'rentals'), false) then
    raise exception using errcode = '42501', message = 'use_promo_code: not allowed';
  end if;

  -- One statement: count it only while uses are left (#20).
  update public.promo_codes p
     set used_count = p.used_count + 1
   where p.id = p_promo
     and p.business_id = p_business
     and (p.max_uses is null or p.used_count < p.max_uses)
  returning p.id into v_id;
  if v_id is not null then
    return true;
  end if;

  perform 1 from public.promo_codes p where p.id = p_promo and p.business_id = p_business;
  if not found then
    raise exception using errcode = 'P0002', message = 'use_promo_code: code not found in this business';
  end if;
  return false;                         -- used up: nothing changed
end
$fn$;

comment on function public.use_promo_code(uuid, uuid) is
  'VEH-00b (#20, #39): count one use of a discount code atomically, never above max_uses. true = counted, false = used up. Requires has_perm(p_business, ''rentals'') (or the service key) and the code in p_business.';

-- ---- 4. Privileges ---------------------------------------------------------
revoke all on function public.record_handover(uuid, uuid) from public;
revoke all on function public.record_handover(uuid, uuid) from anon;
revoke all on function public.record_handover(uuid, uuid) from service_role;
grant execute on function public.record_handover(uuid, uuid) to authenticated;

revoke all on function public.record_return(uuid, uuid, integer) from public;
revoke all on function public.record_return(uuid, uuid, integer) from anon;
revoke all on function public.record_return(uuid, uuid, integer) from service_role;
grant execute on function public.record_return(uuid, uuid, integer) to authenticated;

revoke all on function public.use_promo_code(uuid, uuid) from public;
revoke all on function public.use_promo_code(uuid, uuid) from anon;
grant execute on function public.use_promo_code(uuid, uuid) to authenticated, service_role;

commit;

-- Tell the API (PostgREST) to pick up the new functions right away.
notify pgrst, 'reload schema';
