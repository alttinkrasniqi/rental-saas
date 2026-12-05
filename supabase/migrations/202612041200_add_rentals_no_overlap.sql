-- =============================================================================
-- 202612041200_add_rentals_no_overlap.sql
-- Backlog: BKG-00 · Known issue: #45 (P0) · Owner: Backend · Approved: M1 go-ahead 2026-12-04
-- =============================================================================
--
-- PURPOSE
--   Add the database-level double-booking guard `rentals_no_overlap`, which the
--   live check Q9 (2026-12-04) proved is MISSING in production. After this file,
--   two OPEN rentals (status ACTIVE or RESERVED) of the SAME car can never have
--   overlapping time ranges, however the write arrives (office, public site, two
--   people pressing "save" at the same moment). The app keeps its own friendly
--   pre-check; this is the safety net underneath it. Postgres reports a blocked
--   write with SQLSTATE 23P01, which the app maps to a friendly message
--   (src/lib/db-errors.ts isOverlapViolation).
--
--   Definition is identical to supabase/migrations/no_overlap_guard.sql (legacy,
--   never applied live) and supabase/schema.sql.
--
--   Range semantics: tstzrange(pickup_at, return_at) is half-open [pickup, return),
--   so back-to-back bookings (one returns 10:00, next picks up 10:00) are allowed —
--   same rule as the app: pickup < newReturn AND return > newPickup.
--
-- KNOWN LIMITS (deliberate, tracked)
--   * Open-ended rentals are stored with return_at = pickup_at (an EMPTY range),
--     and an empty range overlaps nothing — so open-ended rentals are NOT yet
--     protected by this constraint. That is BKG-03 (later in M1).
--   * Pending online requests are stored today as status RESERVED (approved =
--     false), so they ARE covered. This matches the app's current pre-check,
--     which also treats ACTIVE/RESERVED as blocking.
--   * Maintenance blocks are a separate table and are not covered (app check only).
--
-- DEPENDENCIES
--   * public.rentals with columns vehicle_id, pickup_at, return_at, status (text).
--   * Extension btree_gist (installed live, v1.7 — `create extension if not
--     exists` below is a no-op there).
--   * Data must be clean. Live checks 2026-12-04: 0 overlapping open rentals
--     (Q10), 0 open-ended, 0 empty ranges. The pre-check below re-verifies at
--     apply time and stops with a clear message (counts only, no personal data).
--
-- IDEMPOTENT
--   Yes. Re-running is a no-op once the constraint exists.
--
-- LOCKING
--   Adding the constraint briefly locks `rentals` while it builds a small index
--   (9 rows live) — effectively instant.
--
-- VERIFICATION (read-only — run after applying)
--   select conname, pg_get_constraintdef(oid) as definition
--   from pg_constraint
--   where conrelid = 'public.rentals'::regclass
--     and conname  = 'rentals_no_overlap';
--
--   EXPECTED: exactly 1 row. definition reads
--     EXCLUDE USING gist (vehicle_id WITH =, tstzrange(pickup_at, return_at) WITH &&)
--     WHERE ((status = ANY (ARRAY['ACTIVE'::text, 'RESERVED'::text])))
--   (0 rows = not applied.)
--
-- ROLLBACK NOTES (forward fix, per ADR-0002)
--   Never remove this constraint to "fix" a blocked booking — the block is the
--   point. If the constraint itself proves wrong (e.g. a legitimate case it
--   blocks), write a new migration that replaces it with a corrected definition
--   (BKG-03 will do exactly that for open-ended rentals). Emergency removal only
--   with Technical Lead sign-off, via a separate reviewed statement (see
--   docs/engineering/runbooks/2026-12-04-m1-step1-urgent-fixes.md); the app's
--   pre-check keeps working without it.
-- =============================================================================

create extension if not exists btree_gist;

do $$
declare
  v_overlaps int;
  v_inverted int;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.rentals'::regclass
      and conname  = 'rentals_no_overlap'
  ) then
    raise notice 'rentals_no_overlap already exists - nothing to do.';
    return;
  end if;

  -- Pre-check 1: an open rental whose return is BEFORE its pickup would make
  -- tstzrange() fail while the constraint is built. Counts only.
  select count(*) into v_inverted
  from public.rentals
  where status in ('ACTIVE', 'RESERVED')
    and return_at < pickup_at;

  if v_inverted > 0 then
    raise exception 'STOPPED: % open rental(s) have a return date before the pickup date. Nothing was changed. Send this message to the team.', v_inverted;
  end if;

  -- Pre-check 2: existing overlapping open rentals of the same car. Counts only.
  select count(*) into v_overlaps
  from public.rentals a
  join public.rentals b
    on a.vehicle_id = b.vehicle_id
   and a.id < b.id
   and a.status in ('ACTIVE', 'RESERVED')
   and b.status in ('ACTIVE', 'RESERVED')
   and tstzrange(a.pickup_at, a.return_at) && tstzrange(b.pickup_at, b.return_at);

  if v_overlaps > 0 then
    raise exception 'STOPPED: % pair(s) of open rentals overlap for the same car. Nothing was changed. Send this message to the team.', v_overlaps;
  end if;

  alter table public.rentals add constraint rentals_no_overlap
    exclude using gist (
      vehicle_id with =,
      tstzrange(pickup_at, return_at) with &&
    ) where (status in ('ACTIVE', 'RESERVED'));

  raise notice 'rentals_no_overlap added.';
end
$$;
