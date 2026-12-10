-- =============================================================================
-- 202612101500_bkg03b_open_ended_guard.sql          BKG-03b (step 3.11)
-- ADR-0005 (an open-ended rental blocks its car until returned), ADR-0002.
-- Follows 202612101400_bkg03a_expected_return.sql (expected_return_at exists).
--
-- WHAT: replaces the double-booking guard `rentals_no_overlap` so the DATABASE also
--   sees open-ended rentals. Today it reads tstzrange(pickup_at, return_at); an
--   open-ended rental is stored with return_at = pickup_at (zero length), so it
--   blocks nothing. New window:
--     open-ended  -> pickup .. expected_return_at, or forever when that is empty
--     otherwise   -> pickup .. return_at (unchanged; back-to-back stays allowed)
--   Same rows covered: status in ('ACTIVE','RESERVED').
--
-- SAFETY: pre-checks stop with a count and change NOTHING if an existing row would
--   break the new guard. Drop + re-add run in one transaction (the table is only
--   briefly locked). Idempotent: does nothing if the guard already knows open_ended.
--   Founder's count on 2026-12-10 was 0 clashes.
--
-- ROLLBACK (forward fix, per ADR-0002): never remove the guard to unblock a booking.
--   If the new definition proves wrong, ship a corrected migration. The previous
--   definition is in 202612041200_add_rentals_no_overlap.sql.
-- =============================================================================

begin;

create extension if not exists btree_gist;

do $$
declare
  v_def      text;
  v_inverted int;
  v_clashes  int;
begin
  select pg_get_constraintdef(k.oid) into v_def
  from pg_constraint k
  where k.conrelid = 'public.rentals'::regclass and k.conname = 'rentals_no_overlap';

  if v_def is not null and v_def like '%open_ended%' then
    raise notice 'rentals_no_overlap already understands open-ended rentals - nothing to do.';
    return;
  end if;

  -- Pre-check 1: a fixed open rental whose return is before its pickup would make
  -- tstzrange() fail. (greatest() below also protects, but we want to hear about it.) Counts only.
  select count(*) into v_inverted
  from public.rentals
  where status in ('ACTIVE', 'RESERVED') and not open_ended and return_at < pickup_at;
  if v_inverted > 0 then
    raise exception 'STOPPED: % open rental(s) have a return date before the pickup date. Nothing was changed. Send this message to the team.', v_inverted;
  end if;

  -- Pre-check 2: pairs of open rentals of one car that clash under the NEW window. Counts only.
  select count(*) into v_clashes
  from public.rentals a
  join public.rentals b
    on a.vehicle_id = b.vehicle_id and a.id < b.id
   and a.status in ('ACTIVE', 'RESERVED') and b.status in ('ACTIVE', 'RESERVED')
   and tstzrange(a.pickup_at, case when a.open_ended then coalesce(a.expected_return_at, 'infinity'::timestamptz)
                                   else greatest(a.return_at, a.pickup_at) end)
    && tstzrange(b.pickup_at, case when b.open_ended then coalesce(b.expected_return_at, 'infinity'::timestamptz)
                                   else greatest(b.return_at, b.pickup_at) end);
  if v_clashes > 0 then
    raise exception 'STOPPED: % pair(s) of open rentals clash for the same car (an open-ended rental with a booking behind it). Nothing was changed. Send this message to the team.', v_clashes;
  end if;

  alter table public.rentals drop constraint if exists rentals_no_overlap;

  alter table public.rentals add constraint rentals_no_overlap
    exclude using gist (
      vehicle_id with =,
      tstzrange(
        pickup_at,
        case when open_ended then coalesce(expected_return_at, 'infinity'::timestamptz)
             else greatest(return_at, pickup_at) end
      ) with &&
    ) where (status in ('ACTIVE', 'RESERVED'));

  raise notice 'rentals_no_overlap replaced (BKG-03b).';
end
$$;

comment on constraint rentals_no_overlap on public.rentals is
  'BKG-03b / ADR-0005: one car cannot have two open rentals overlapping; an open-ended rental blocks from pickup until its expected return, or until returned when none is set. Back-to-back is allowed.';

commit;
