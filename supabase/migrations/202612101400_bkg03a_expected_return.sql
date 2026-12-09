-- =============================================================================
-- 202612101400_bkg03a_expected_return.sql
-- Backlog: BKG-03a (PR 3.10) · Decisions: ADR-0005 (derived vehicle status: an
-- open-ended rental blocks its car until it is returned), ADR-0002 (migration
-- convention), PDR-0007 (online requests)
-- Plan: docs/engineering/plans/M1-step3-plan.md row 3.10, §4.4 ·
--       docs/engineering/plans/BKG-03-brief.md
-- Owner: Backend · Prerequisite: 202612091300 (BKG-01a) applied.
-- =============================================================================
--
-- PURPOSE
--   An "open-ended" rental has no return date. Staff may now OPTIONALLY say when
--   they expect the car back. Until then (or forever, if they say nothing) the car
--   is blocked. One additive column and two function updates; nothing is removed
--   or rewritten:
--
--     * public.rentals.expected_return_at  timestamptz, NULL = "no expected return"
--     * CHECK rentals_expected_return_after_pickup:
--         expected_return_at is null or expected_return_at > pickup_at
--       (added NOT VALID then VALIDATEd in this transaction: every existing row
--       is NULL, so it passes; the two steps keep the table lock short)
--     * public.booking_request_conflict(...)  - "car_booked" check
--     * public.decline_online_request(...)    - walk-in overlap check
--       Both treated every open-ended rental as blocking until 'infinity'. They
--       now use   open_ended -> coalesce(expected_return_at, 'infinity')
--       (a rental with an expected return stops blocking there; one without it
--       still blocks until it is returned, exactly as before). Everything else in
--       both functions is the BKG-01a text, unchanged. NOTE: the nested CASE is
--       deliberate - greatest(NULL, x) returns x in Postgres, so a plain
--       greatest() would turn "no expected return" into "pickup" (a zero-minute
--       block) instead of "forever".
--
--   WHAT THIS DOES NOT DO (3.11 / BKG-03b, later, separate file, only after
--   this is live and the founder's count is 0): replace the exclusion constraint
--   rentals_no_overlap. It still compares tstzrange(pickup_at, return_at), so the
--   database still cannot see an open-ended rental. Until 3.11 the "is the car
--   free?" checks for office bookings are done by the app (src/lib/availability.ts
--   + the Server Actions) and can race for one second like today; online requests
--   are fully protected by the functions above under the per-car lock.
--
--   Existing open-ended rentals keep expected_return_at NULL = still block
--   forever. Nothing is guessed or back-filled.
--
-- DEPENDENCIES
--   * public.rentals (baseline), public.booking_request_conflict,
--     public.decline_online_request, public.my_tenant_id, public.has_perm
--     (BKG-01a / SEC-01a).
--   * App: reads expected_return_at defensively - a missing column reads as
--     "no expected return" - but the Server Actions that WRITE it need the column.
--     APPLY THIS FILE BEFORE DEPLOYING THE APP THAT IS PART OF BKG-03a.
--
-- SECURITY
--   * No RLS, policy or grant change: `create or replace` keeps the existing
--     owner, ACL and search_path of both functions (they are re-declared with the
--     same attributes: SECURITY DEFINER / set search_path = '' where they had it).
--     The new column inherits the rentals policies.
--   * booking_request_conflict remains internal (called under the car lock by
--     create_online_request / approve_online_request); EXECUTE grants unchanged.
--
-- IDEMPOTENT
--   Yes. `add column if not exists`; the constraint is added only if its name is
--   missing and validated only if not yet validated; `create or replace function`.
--   All-or-nothing (begin/commit). Short lock on rentals (nullable column, no
--   default, no rewrite) - instant at our size.
--
-- VERIFICATION (read-only - run after applying, in a NEW query)
--   Also saved as supabase/checks/202612101400_bkg03a_expected_return.verify.sql
--   (3 rows, all `ok`).
--
-- FINGERPRINT (FND-01) - relative to expected/2026-12-09c
--   F1 (columns)     + 1 row   rentals.expected_return_at (timestamptz, nullable, no default)
--   F2 (constraints) + 1 row   rentals_expected_return_after_pickup (check, validated)
--   F5 (functions)   2 rows CHANGE definition (booking_request_conflict,
--                    decline_online_request); no row added or removed.
--   F3, F4, F6, F7 unchanged.
--   New capture goes to expected/<date>/ and EXPECTED_DIR moves, as for earlier files.
--
-- ROLLBACK NOTES (forward fix, per ADR-0002)
--   Additive. Reverting the app is enough; the column and the check can stay (NULL
--   everywhere = today's behaviour). If the two functions must go back, re-run the
--   two `create or replace function` statements from 202612091300 (sections 3 and
--   7). Do not drop the column once staff have entered expected returns: it would
--   erase dates people typed.
-- =============================================================================

begin;

-- ---- 1. rentals.expected_return_at + sanity rule ---------------------------
alter table public.rentals add column if not exists expected_return_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.rentals'::regclass and conname = 'rentals_expected_return_after_pickup') then
    alter table public.rentals add constraint rentals_expected_return_after_pickup
      check (expected_return_at is null or expected_return_at > pickup_at) not valid;
  end if;
  if exists (select 1 from pg_constraint
              where conrelid = 'public.rentals'::regclass and conname = 'rentals_expected_return_after_pickup'
                and not convalidated) then
    alter table public.rentals validate constraint rentals_expected_return_after_pickup;
  end if;
end
$$;

comment on column public.rentals.expected_return_at is
  'BKG-03a (ADR-0005): optional, only meaningful while open_ended. When set the car is blocked until then (must be after pickup_at); NULL = blocked until it is returned.';

-- ---- 2. booking_request_conflict: honour expected_return_at ----------------
-- Identical to 202612091300 section 3 except the rentals window (see PURPOSE).
create or replace function public.booking_request_conflict(
  p_business_id uuid, p_vehicle_id uuid, p_pickup timestamptz, p_return timestamptz, p_exclude_request uuid)
returns text
language plpgsql
stable
set search_path = ''
as $fn$
declare
  v_from date := (p_pickup at time zone 'Europe/Tirane')::date;
  v_to   date := (p_return at time zone 'Europe/Tirane')::date;
begin
  -- Open rentals; an open-ended one blocks from its pickup until it is returned,
  -- or until its expected return when staff entered one (ADR-0005).
  if exists (
    select 1 from public.rentals r
     where r.vehicle_id = p_vehicle_id
       and r.business_id = p_business_id
       and r.status in ('ACTIVE', 'RESERVED')
       and pg_catalog.tstzrange(r.pickup_at,
             case when r.open_ended
                  then case when r.expected_return_at is null then 'infinity'::timestamptz
                            else greatest(r.expected_return_at, r.pickup_at) end
                  else greatest(r.return_at, r.pickup_at) end)
           && pg_catalog.tstzrange(p_pickup, p_return)
  ) then
    return 'car_booked';
  end if;
  -- Maintenance blocks on local days, inclusive (same rule as availability.ts).
  if exists (
    select 1 from public.maintenance_blocks mb
     where mb.vehicle_id = p_vehicle_id
       and mb.business_id = p_business_id
       and mb.start_date <= v_to
       and mb.end_date >= v_from
  ) then
    return 'car_maintenance';
  end if;
  -- Other customers' LIVE holds (expiry needs no job: compared with now()).
  if exists (
    select 1 from public.booking_requests q
     where q.vehicle_id = p_vehicle_id
       and q.business_id = p_business_id
       and q.status = 'pending'
       and q.hold_until > now()
       and q.id is distinct from p_exclude_request
       and pg_catalog.tstzrange(q.pickup_at, q.return_at) && pg_catalog.tstzrange(p_pickup, p_return)
  ) then
    return 'car_held';
  end if;
  return null;
end
$fn$;

comment on function public.booking_request_conflict(uuid, uuid, timestamptz, timestamptz, uuid) is
  'BKG-01a / BKG-03a: null if the car is free for the range, else car_booked / car_maintenance / car_held. An open-ended rental blocks until its expected_return_at, or until returned when none. Internal (called by the request functions under the car lock).';

-- ---- 3. decline_online_request: honour expected_return_at ------------------
-- Identical to 202612091300 section 7 except the walk-in overlap window.
create or replace function public.decline_online_request(
  p_request_id uuid,
  p_reason     text default null,
  p_walk_in    boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_uid    uuid := auth.uid();
  v_biz    uuid := public.my_tenant_id();
  v_req    public.booking_requests;
  v_reason text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  v_walkin uuid;
begin
  if v_uid is null or v_biz is null
     or not public.has_perm(v_biz, case when coalesce(p_walk_in, false) then 'rentals' else 'requests.decide' end) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    v_reason := pg_catalog.left(v_reason, 500);
  end if;

  select * into v_req from public.booking_requests q
   where q.id = p_request_id and q.business_id = v_biz
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_req.status not in ('pending', 'expired') then
    return jsonb_build_object('ok', false, 'code', 'already_handled', 'status', v_req.status);
  end if;

  if coalesce(p_walk_in, false) then
    select r.id into v_walkin from public.rentals r
     where r.business_id = v_biz and r.vehicle_id = v_req.vehicle_id
       and r.status in ('ACTIVE', 'RESERVED')
       and pg_catalog.tstzrange(r.pickup_at,
             case when r.open_ended
                  then case when r.expected_return_at is null then 'infinity'::timestamptz
                            else greatest(r.expected_return_at, r.pickup_at) end
                  else greatest(r.return_at, r.pickup_at) end)
           && pg_catalog.tstzrange(v_req.pickup_at, v_req.return_at)
     order by r.created_at desc
     limit 1;
    if v_walkin is null then
      return jsonb_build_object('ok', false, 'code', 'no_walk_in_rental');
    end if;
  end if;

  update public.booking_requests
     set status = 'declined',
         decline_kind = case when coalesce(p_walk_in, false) then 'walk_in' else 'owner' end,
         decline_reason = v_reason,
         decided_by = v_uid, decided_at = now(), updated_at = now()
   where id = v_req.id;

  insert into public.audit_log (business_id, user_id, action, entity, entity_id, metadata)
  values (v_biz, v_uid, 'request_declined', 'booking_request', v_req.id::text,
          jsonb_build_object('kind', case when coalesce(p_walk_in, false) then 'walk_in' else 'owner' end,
                             'walk_in_rental_id', v_walkin, 'had_live_hold', coalesce(v_req.hold_until > now(), false)));

  return jsonb_build_object('ok', true, 'code', 'declined',
                            'kind', case when coalesce(p_walk_in, false) then 'walk_in' else 'owner' end);
end
$fn$;

comment on function public.decline_online_request(uuid, text, boolean) is
  'BKG-01a (PDR-0007 §2, rule 9) / BKG-03a: decline a pending/expired request (never deletes). Walk-in path: rentals section + an overlapping open rental (open-ended: until its expected return, or until returned) must exist.';

commit;

-- Tell the API (PostgREST) to pick up the new column right away.
notify pgrst, 'reload schema';
