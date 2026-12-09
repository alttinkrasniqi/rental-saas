-- =============================================================================
-- 202612091300_bkg01a_booking_requests.sql
-- Backlog: BKG-01 part a (PR 3.12) · Decisions: PDR-0007 (online requests: a short
-- hold that expires by itself) INCLUDING the founder addendum 2026-12-08 (F1)
-- safeguards; ADR-0003 (authorization), ADR-0005 (calculated car status),
-- ADR-0006 (no permanent deletes), ADR-0002 (migration convention)
-- Plan: docs/engineering/plans/M1-step3-plan.md row 3.12, D3-5, D3-6, §4.3, §8
-- Owner: Backend · Apply guide: docs/engineering/runbooks/2026-12-09-BKG-01a-migration.md
-- =============================================================================
--
-- PURPOSE
--   The database side of online booking requests (PDR-0007 option B). ADDITIVE:
--   nothing in the app calls it yet (PR 3.13 switches the public site and the
--   Requests screen; PR 3.14 adds the abuse buttons). Users notice nothing.
--
--   Objects added:
--   1. businesses.request_hold_hours  int  default 6, CHECK in (2, 6, 12, 24)
--      businesses.request_hold_cap    int  default 3, CHECK 1..10   (F1 addendum:
--      at most N live holds by web requests at the same time, per business —
--      counted as holds, not distinct cars: stricter, QA 2026-12-09 Q7)
--   2. table booking_requests  — one row per web request; a request is its own
--      state (pending / approved / declined / expired / cancelled), never a
--      rental, never changes the car's status (D3-5). "Expired" is CALCULATED:
--      pending and hold_until <= now(); the stored value 'expired' is only for a
--      later tidy-up job and means the same. hold_until NULL = stored without a
--      hold (phone limit / business cap reached).
--   3. table blocked_phones    — business-scoped list of blocked numbers
--      (owner/manager); unblocking keeps the row (unblocked_at), never deleted.
--   4. functions (SECURITY DEFINER, search_path = '', every name qualified):
--      create_online_request()  — service_role only (the public site's server,
--                                 which resolved the business from the slug)
--      approve_online_request() — requests.decide; creates the rental atomically
--      decline_online_request() — requests.decide; or walk-in with `rentals`
--      release_hold()           — requests.decide; ends a hold, request stays
--      block_phone() / unblock_phone() — owner/manager ('manager' permission)
--      helpers: my_tenant_id(), normalize_phone(), booking_hold_until(),
--      lock_vehicle_for_booking(), booking_request_conflict(),
--      booking_requests_tenant_guard() (trigger)
--
-- KEY RULES (PDR-0007 + addendum)
--   * ONE LOCK PER CAR (D3-6): pg_advisory_xact_lock on the vehicle id, via
--     public.lock_vehicle_for_booking(). Create and approve take it; VEH-00b /
--     any later "create rental in the database" function must take the SAME one.
--     create_online_request also takes a per-business lock FIRST (business, then
--     car — never the other way round), so the per-phone limit and the
--     business-wide cap are exact even for two different cars at once.
--     GLOBAL LOCK ORDER (no deadlocks): business lock -> car lock -> row locks.
--     approve_online_request reads the request's car unlocked, takes the car
--     lock, THEN locks the request row (and re-checks the car is unchanged).
--     decline/release_hold lock only rows; block_phone: business -> rows.
--   * Availability (create and approve): open rentals (ACTIVE/RESERVED;
--     an open-ended one blocks from pickup until returned, ADR-0005), maintenance
--     blocks on Europe/Tirane local days (inclusive), other LIVE holds
--     (pending and hold_until > now()). Back-to-back is allowed everywhere
--     ([) ranges). Archived cars and cars on a manual MAINTENANCE/UNAVAILABLE
--     hold are refused.
--   * Date limits (Europe/Tirane until ADR-0007): pickup from tomorrow to
--     12 months ahead; at most 30 calendar days; return after pickup.
--   * Hold: created + request_hold_hours real hours; ending in the night
--     (after 21:00 or before 09:00 local) -> 10:00 local the next morning;
--     never after pickup. Max 2 live holds per normalised phone and at most
--     request_hold_cap live holds per business; beyond that the request is
--     stored WITHOUT a hold. A blocked phone is refused.
--   * Approval: requests.decide; same car lock; only pending/expired; re-check;
--     find-or-create the client by normalised phone; rental at the QUOTED price
--     (a different price needs pricing.override + reason); promo code counted
--     HERE (fixes #87 for this path; atomic +1, no read-modify-write race #20);
--     23P01 -> friendly code, nothing written; one approval only (#42).
--   * Per-IP rate limit (3/hour, 6/day, fail closed) stays in the app (3.13/3.14).
--
-- DEPENDENCIES
--   * 202612040000 baseline (businesses, vehicles, clients, rentals,
--     maintenance_blocks, promo_codes, audit_log, business_memberships),
--     202612041200 (rentals_no_overlap: final safety net), 202612041202
--     (clients.deleted), 202612081200 SEC-01a (public.has_perm).
--   * Independent of 202612091200 (VEH-00b, prepared in parallel): either order works.
--
-- SECURITY
--   * No existing policy, function or table is changed, except the two new
--     columns on businesses (with their CHECKs).
--   * booking_requests: RLS on; SELECT only, for members whose `rentals` section
--     is on (Requests lives in Rentals, permissions.ts). blocked_phones: RLS on;
--     SELECT for owner/manager only. No INSERT/UPDATE/DELETE policy on either:
--     every write goes through the functions. Table privileges: anon has none,
--     authenticated has SELECT only (RLS then filters), service_role unchanged.
--   * Policies compare business_id with the caller's ONE tenant (my_tenant_id())
--     and call has_perm with that constant -> evaluated once per query, not per
--     row (database.md, SEC-01a performance note).
--   * create_online_request: EXECUTE for service_role only (not anon, not
--     authenticated). It trusts the business id and the quote from our server
--     (which resolved the business from the slug and priced with
--     rental-price.server.ts, ADR-0004) and checks everything else itself.
--   * Decision functions: EXECUTE for authenticated (+ service_role); each one
--     resolves the caller's tenant, checks has_perm, and only touches rows of
--     that tenant. A request id of another business answers 'not_found'.
--   * No personal data is written to audit_log (ids and codes only).
--
-- IDEMPOTENT
--   Yes: add column if not exists, create table if not exists, create index if
--   not exists, create or replace function, policies/triggers created only if
--   missing, revoke/grant re-run safely. All-or-nothing (begin/commit). Instant:
--   two small columns with constant defaults on businesses (no rewrite), two new
--   empty tables.
--
-- VERIFICATION (read-only — run after applying, in a NEW query)
--   Saved as supabase/checks/202612091300_bkg01a_booking_requests.verify.sql
--   (13 checks on the catalog, two row counts and two pure helpers).
--   EXPECTED: exactly 13 rows, ok = true on every row.
--
-- FINGERPRINT (FND-01) — exactly +106 rows, relative to the capture in force
-- (measured: local PGlite rebuild with and without this file, 2026-12-09):
--   F1 +41  businesses +2 columns; booking_requests (table + 29 columns);
--           blocked_phones (table + 8 columns)            [2026-12-09: 288 -> 329]
--   F2 +29  2 CHECKs on businesses; booking_requests 23 (pk, 4 fk, 18 check);
--           blocked_phones 4 (pk, fk, 2 check)            [69 -> 98]
--   F3 +7   booking_requests 5 (pkey, business_idx, vehicle_pending_idx,
--           phone_pending_idx, rental_id_key); blocked_phones 2 (pkey, active_key) [55 -> 62]
--   F4 +2   booking_requests_select, blocked_phones_select [49 -> 51]
--   F5 +13  12 functions + 1 trigger                       [23 -> 36]
--   F6 +14  12 functions + 2 tables                        [35 -> 49]
--   F7  0
--   If VEH-00b (202612091200) is applied in the same sitting, ITS rows come on
--   top; this file's rows do not depend on it.
--
-- ROLLBACK NOTES (forward fix, per ADR-0002)
--   Additive and unused until PR 3.13: revert the app; the tables stay empty.
--   If it must be removed BEFORE 3.13 ships (booking_requests empty), the drop
--   statements are in the runbook. After 3.13, never drop: fix forward.
-- =============================================================================

begin;

-- ---- 1. Hold settings on businesses (owner sets them later on Settings) -------
alter table public.businesses
  add column if not exists request_hold_hours integer not null default 6
    constraint businesses_request_hold_hours_check check (request_hold_hours in (2, 6, 12, 24)),
  add column if not exists request_hold_cap integer not null default 3
    constraint businesses_request_hold_cap_check check (request_hold_cap between 1 and 10);

-- ---- 2. Tables ----------------------------------------------------------------
create table if not exists public.booking_requests (
  id                    uuid        not null default gen_random_uuid(),
  business_id           uuid        not null,
  vehicle_id            uuid        not null,
  status                text        not null default 'pending',
  source                text        not null default 'public_site',
  customer_name         text        not null,
  phone                 text        not null,
  phone_normalized      text        not null,
  email                 text,
  customer_note         text,
  client_id             uuid,
  pickup_at             timestamptz not null,
  return_at             timestamptz not null,
  quoted_total_cents    integer     not null,
  quote                 jsonb       not null,
  hold_until            timestamptz,
  no_hold_reason        text,
  hold_released_at      timestamptz,
  hold_released_by      uuid,
  decided_at            timestamptz,
  decided_by            uuid,
  decline_kind          text,
  decline_reason        text,
  rental_id             uuid,
  approved_total_cents  integer,
  price_override_reason text,
  client_ip_hash        text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint booking_requests_pkey primary key (id),
  constraint booking_requests_business_id_fkey foreign key (business_id)
    references public.businesses (id) on delete restrict,
  constraint booking_requests_vehicle_id_fkey foreign key (vehicle_id)
    references public.vehicles (id) on delete restrict,
  constraint booking_requests_client_id_fkey foreign key (client_id)
    references public.clients (id) on delete restrict,
  constraint booking_requests_rental_id_fkey foreign key (rental_id)
    references public.rentals (id) on delete restrict,
  constraint booking_requests_status_check
    check (status in ('pending', 'approved', 'declined', 'expired', 'cancelled')),
  constraint booking_requests_source_check check (source in ('public_site')),
  constraint booking_requests_dates_check check (return_at > pickup_at),
  constraint booking_requests_name_check check (char_length(btrim(customer_name)) between 1 and 200),
  constraint booking_requests_phone_check check (char_length(phone) between 1 and 40),
  constraint booking_requests_phone_normalized_check check (phone_normalized ~ '^\+[1-9][0-9]{7,14}$'),
  constraint booking_requests_email_check check (email is null or char_length(email) <= 320),
  constraint booking_requests_note_check check (customer_note is null or char_length(customer_note) <= 1000),
  constraint booking_requests_quote_check check (jsonb_typeof(quote) = 'object'),
  constraint booking_requests_quoted_total_check check (quoted_total_cents >= 0),
  constraint booking_requests_approved_total_check check (approved_total_cents is null or approved_total_cents >= 0),
  constraint booking_requests_no_hold_reason_check
    check (no_hold_reason is null or (no_hold_reason in ('phone_limit', 'business_cap') and hold_until is null)),
  constraint booking_requests_decline_kind_check
    check (decline_kind is null or decline_kind in ('owner', 'walk_in')),
  constraint booking_requests_decline_reason_check check (decline_reason is null or char_length(decline_reason) <= 500),
  constraint booking_requests_override_reason_check
    check (price_override_reason is null or char_length(price_override_reason) <= 500),
  constraint booking_requests_ip_hash_check check (client_ip_hash is null or char_length(client_ip_hash) <= 128),
  constraint booking_requests_approved_check
    check (status <> 'approved' or (rental_id is not null and decided_at is not null and approved_total_cents is not null)),
  constraint booking_requests_declined_check
    check (status <> 'declined' or (decided_at is not null and decline_kind is not null))
);

comment on table public.booking_requests is
  'BKG-01a (PDR-0007): online booking requests with a short hold. Written only by the *_online_request / release_hold / block_phone functions. Expired = pending and hold_until <= now(); hold_until null = stored without a hold.';

create table if not exists public.blocked_phones (
  id               uuid        not null default gen_random_uuid(),
  business_id      uuid        not null,
  phone_normalized text        not null,
  reason           text,
  blocked_by       uuid,
  blocked_at       timestamptz not null default now(),
  unblocked_by     uuid,
  unblocked_at     timestamptz,
  constraint blocked_phones_pkey primary key (id),
  constraint blocked_phones_business_id_fkey foreign key (business_id)
    references public.businesses (id) on delete restrict,
  constraint blocked_phones_phone_check check (phone_normalized ~ '^\+[1-9][0-9]{7,14}$'),
  constraint blocked_phones_reason_check check (reason is null or char_length(reason) <= 500)
);

comment on table public.blocked_phones is
  'BKG-01a (PDR-0007 F1 addendum): phone numbers whose web requests a business refuses. Unblock = unblocked_at set; rows are never deleted.';

-- ---- 3. Indexes ---------------------------------------------------------------
create index if not exists booking_requests_business_idx
  on public.booking_requests (business_id, created_at desc);
create index if not exists booking_requests_vehicle_pending_idx
  on public.booking_requests (vehicle_id, pickup_at, return_at) where status = 'pending';
create index if not exists booking_requests_phone_pending_idx
  on public.booking_requests (business_id, phone_normalized) where status = 'pending';
create unique index if not exists booking_requests_rental_id_key
  on public.booking_requests (rental_id) where rental_id is not null;
create unique index if not exists blocked_phones_active_key
  on public.blocked_phones (business_id, phone_normalized) where unblocked_at is null;

-- ---- 4. Helper functions --------------------------------------------------------

-- The caller's ONE business (same tenant rule as has_perm: every membership row;
-- more than one -> none; no membership -> owner_id fallback if exactly one).
-- Used by policies so has_perm is called with a constant (once per query).
create or replace function public.my_tenant_id()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
  v_n   bigint;
  v_t   uuid;
begin
  if v_uid is null then
    return null;
  end if;
  select count(*) over (), m.business_id into v_n, v_t
    from public.business_memberships m
   where m.user_id = v_uid
   limit 1;
  if coalesce(v_n, 0) > 1 then
    return null;
  elsif coalesce(v_n, 0) = 1 then
    return v_t;
  end if;
  select count(*) over (), b.id into v_n, v_t
    from public.businesses b
   where b.owner_id = v_uid
   limit 1;
  if coalesce(v_n, 0) = 1 then
    return v_t;
  end if;
  return null;
end
$fn$;

comment on function public.my_tenant_id() is
  'BKG-01a: the signed-in user''s single business (has_perm''s tenant rule), or null. For policies: business_id = (select my_tenant_id()) and (select has_perm(my_tenant_id(), ''x'')).';

-- Phone number -> comparison key "+<country><number>" (PDR-0007 abuse limits).
-- Rules (src/lib/phone.ts, PR 3.14, must give the SAME result — parity test):
--   only digits, spaces and + ( ) . / - allowed, '+' only first; "+..." kept;
--   "00..." -> "+..."; a single leading 0 = local Kosovo number -> +383;
--   a trunk 0 typed after +383 / +355 is dropped when a non-zero digit follows
--   (+383 044 -> +383 44); result must be 8-15 digits not starting with 0,
--   else NULL (invalid). Idempotent: normalize(normalize(x)) = normalize(x).
create or replace function public.normalize_phone(p_phone text)
returns text
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v text := pg_catalog.btrim(coalesce(p_phone, ''));
  d text;
begin
  if v = '' or v ~ '[^0-9 +()./-]' or pg_catalog.strpos(pg_catalog.substr(v, 2), '+') > 0 then
    return null;
  end if;
  d := pg_catalog.regexp_replace(v, '[^0-9]', '', 'g');
  if pg_catalog.left(v, 1) = '+' then
    null;
  elsif pg_catalog.left(d, 2) = '00' then
    d := pg_catalog.substr(d, 3);
  elsif pg_catalog.left(d, 1) = '0' then
    d := '383' || pg_catalog.substr(d, 2);
  end if;
  -- Trunk 0 typed after the country code (+383 044…): dropped only when a
  -- non-zero digit follows, so the result is stable when normalised again.
  if d ~ '^(383|355)0[1-9]' then
    d := pg_catalog.left(d, 3) || pg_catalog.substr(d, 5);
  end if;
  if d !~ '^[1-9][0-9]{7,14}$' then
    return null;
  end if;
  return '+' || d;
end
$fn$;

comment on function public.normalize_phone(text) is
  'BKG-01a: phone -> "+<digits>" comparison key, or null if invalid. src/lib/phone.ts (3.14) must match (parity test).';

-- When a new hold ends (PDR-0007 D10 + night rule), Europe/Tirane until ADR-0007:
-- created + N real hours; ending after 21:00 or before 09:00 local -> 10:00 local
-- the next morning; never after pickup.
create or replace function public.booking_hold_until(p_created timestamptz, p_hours integer, p_pickup timestamptz)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $fn$
declare
  v_end   timestamptz;
  v_local timestamp;
begin
  if p_created is null or p_hours is null or p_hours <= 0 or p_pickup is null then
    return null;
  end if;
  v_end := p_created + pg_catalog.make_interval(hours => p_hours);
  v_local := v_end at time zone 'Europe/Tirane';
  if v_local::time > time '21:00' then
    v_end := ((v_local::date + 1) + time '10:00') at time zone 'Europe/Tirane';
  elsif v_local::time < time '09:00' then
    v_end := (v_local::date + time '10:00') at time zone 'Europe/Tirane';
  end if;
  return least(v_end, p_pickup);
end
$fn$;

comment on function public.booking_hold_until(timestamptz, integer, timestamptz) is
  'BKG-01a (PDR-0007): end of a new hold = created + hours; night (after 21:00 / before 09:00 Europe/Tirane) -> 10:00 next morning; capped at pickup.';

-- THE per-car lock (D3-6). Every path that creates a hold, approves a request or
-- (later) creates a rental inside the database takes this same lock.
create or replace function public.lock_vehicle_for_booking(p_vehicle_id uuid)
returns void
language plpgsql
volatile
set search_path = ''
as $fn$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('menaxhorentin:vehicle:' || p_vehicle_id::text, 0));
end
$fn$;

comment on function public.lock_vehicle_for_booking(uuid) is
  'BKG-01a (D3-6): transaction-level advisory lock per car, shared by create_online_request, approve_online_request and any later database function that creates a rental.';

-- Why a car is not free for [p_pickup, p_return) (null = free). Shared by create
-- and approve. p_exclude_request: the request being approved (its own hold).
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
  -- Open rentals; an open-ended one blocks from its pickup until it is returned (ADR-0005).
  if exists (
    select 1 from public.rentals r
     where r.vehicle_id = p_vehicle_id
       and r.business_id = p_business_id
       and r.status in ('ACTIVE', 'RESERVED')
       and pg_catalog.tstzrange(r.pickup_at,
             case when r.open_ended then 'infinity'::timestamptz else greatest(r.return_at, r.pickup_at) end)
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
  'BKG-01a: null if the car is free for the range, else car_booked / car_maintenance / car_held. Internal (called by the request functions under the car lock).';

-- Tenant integrity (ADR-0003 §8) for any writer, incl. the service role:
-- the car, client and rental of a request belong to the request's business.
create or replace function public.booking_requests_tenant_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if not exists (select 1 from public.vehicles v where v.id = new.vehicle_id and v.business_id = new.business_id) then
    raise exception 'booking_requests: vehicle belongs to another business' using errcode = '23514';
  end if;
  if new.client_id is not null
     and not exists (select 1 from public.clients c where c.id = new.client_id and c.business_id = new.business_id) then
    raise exception 'booking_requests: client belongs to another business' using errcode = '23514';
  end if;
  if new.rental_id is not null
     and not exists (select 1 from public.rentals r where r.id = new.rental_id and r.business_id = new.business_id) then
    raise exception 'booking_requests: rental belongs to another business' using errcode = '23514';
  end if;
  return new;
end
$fn$;

-- ---- 5. create_online_request (public site's server, service role) ------------
create or replace function public.create_online_request(
  p_business_id    uuid,
  p_vehicle_id     uuid,
  p_customer_name  text,
  p_phone          text,
  p_email          text,
  p_pickup_at      timestamptz,
  p_return_at      timestamptz,
  p_quote          jsonb,
  p_client_ip_hash text default null,
  p_customer_note  text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_name       text := pg_catalog.btrim(coalesce(p_customer_name, ''));
  v_phone_raw  text := pg_catalog.btrim(coalesce(p_phone, ''));
  v_email      text := nullif(pg_catalog.btrim(coalesce(p_email, '')), '');
  v_note       text := nullif(pg_catalog.btrim(coalesce(p_customer_note, '')), '');
  v_phone      text;
  v_hours      integer;
  v_cap        integer;
  v_today      date := (now() at time zone 'Europe/Tirane')::date;
  v_from       date;
  v_to         date;
  v_total      numeric;
  v_veh        record;
  v_conflict   text;
  v_same_phone boolean;
  v_phone_live integer;
  v_biz_live   integer;
  v_hold       timestamptz;
  v_no_hold    text;
  v_client     uuid;
  v_id         uuid;
begin
  -- Input shape.
  if p_business_id is null or p_vehicle_id is null or p_pickup_at is null or p_return_at is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_input');
  end if;
  if char_length(v_name) not between 1 and 200 then
    return jsonb_build_object('ok', false, 'code', 'invalid_name');
  end if;
  if v_email is not null and (char_length(v_email) > 320 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$') then
    return jsonb_build_object('ok', false, 'code', 'invalid_email');
  end if;
  if v_note is not null and char_length(v_note) > 1000 then
    v_note := pg_catalog.left(v_note, 1000);
  end if;
  if p_client_ip_hash is not null and char_length(p_client_ip_hash) > 128 then
    return jsonb_build_object('ok', false, 'code', 'invalid_input');
  end if;
  v_phone := public.normalize_phone(v_phone_raw);
  if v_phone is null or char_length(v_phone_raw) > 40 then
    return jsonb_build_object('ok', false, 'code', 'invalid_phone');
  end if;

  -- Dates (Europe/Tirane local days until ADR-0007).
  if p_return_at <= p_pickup_at then
    return jsonb_build_object('ok', false, 'code', 'invalid_dates');
  end if;
  v_from := (p_pickup_at at time zone 'Europe/Tirane')::date;
  v_to   := (p_return_at at time zone 'Europe/Tirane')::date;
  if v_from < v_today + 1 then
    return jsonb_build_object('ok', false, 'code', 'too_soon');
  end if;
  if v_from > (v_today + interval '12 months')::date then
    return jsonb_build_object('ok', false, 'code', 'too_far');
  end if;
  if v_to - v_from > 30 then
    return jsonb_build_object('ok', false, 'code', 'too_long');
  end if;

  -- Quote snapshot from our server (rental-price.server.ts quoteRental): an
  -- object for this car with a whole, non-negative total in cents.
  if p_quote is null or jsonb_typeof(p_quote) <> 'object'
     or jsonb_typeof(p_quote -> 'total_cents') is distinct from 'number'
     or (p_quote ->> 'vehicle_id') is distinct from p_vehicle_id::text then
    return jsonb_build_object('ok', false, 'code', 'invalid_quote');
  end if;
  v_total := (p_quote ->> 'total_cents')::numeric;
  if v_total < 0 or v_total <> pg_catalog.trunc(v_total) or v_total > 2147483647 then
    return jsonb_build_object('ok', false, 'code', 'invalid_quote');
  end if;

  select b.request_hold_hours, b.request_hold_cap into v_hours, v_cap
    from public.businesses b where b.id = p_business_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'business_not_found');
  end if;

  -- Locks: business first (exact phone limit + cap), then the car (D3-6).
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menaxhorentin:booking-requests:business:' || p_business_id::text, 0));
  perform public.lock_vehicle_for_booking(p_vehicle_id);

  -- Blocked number: refused (the site answers politely).
  if exists (select 1 from public.blocked_phones bp
              where bp.business_id = p_business_id and bp.phone_normalized = v_phone and bp.unblocked_at is null) then
    return jsonb_build_object('ok', false, 'code', 'phone_blocked');
  end if;

  select v.business_id, v.archived, v.status into v_veh
    from public.vehicles v where v.id = p_vehicle_id;
  if not found or v_veh.business_id is distinct from p_business_id or v_veh.archived
     or v_veh.status in ('MAINTENANCE', 'UNAVAILABLE') then
    return jsonb_build_object('ok', false, 'code', 'car_unavailable');
  end if;

  v_conflict := public.booking_request_conflict(p_business_id, p_vehicle_id, p_pickup_at, p_return_at, null);
  if v_conflict is not null then
    v_same_phone := v_conflict = 'car_held' and exists (
      select 1 from public.booking_requests q
       where q.business_id = p_business_id and q.vehicle_id = p_vehicle_id
         and q.status = 'pending' and q.hold_until > now() and q.phone_normalized = v_phone
         and pg_catalog.tstzrange(q.pickup_at, q.return_at) && pg_catalog.tstzrange(p_pickup_at, p_return_at));
    return jsonb_build_object('ok', false, 'code', v_conflict, 'same_phone', coalesce(v_same_phone, false));
  end if;

  -- Abuse limits (F1 addendum): 2 live holds per phone, request_hold_cap per business.
  select count(*) filter (where q.phone_normalized = v_phone), count(*)
    into v_phone_live, v_biz_live
    from public.booking_requests q
   where q.business_id = p_business_id and q.status = 'pending' and q.hold_until > now();
  if v_phone_live >= 2 then
    v_no_hold := 'phone_limit';
  elsif v_biz_live >= v_cap then
    v_no_hold := 'business_cap';
  else
    v_hold := public.booking_hold_until(now(), v_hours, p_pickup_at);
  end if;

  -- Existing client with the same phone (informational; approval re-resolves).
  select c.id into v_client
    from public.clients c
   where c.business_id = p_business_id and not coalesce(c.deleted, false)
     and public.normalize_phone(c.phone) = v_phone
   order by c.created_at, c.id
   limit 1;

  insert into public.booking_requests (
    business_id, vehicle_id, status, customer_name, phone, phone_normalized, email, customer_note,
    client_id, pickup_at, return_at, quoted_total_cents, quote, hold_until, no_hold_reason, client_ip_hash)
  values (
    p_business_id, p_vehicle_id, 'pending', v_name, v_phone_raw, v_phone, v_email, v_note,
    v_client, p_pickup_at, p_return_at, v_total::integer, p_quote, v_hold, v_no_hold, p_client_ip_hash)
  returning id into v_id;

  return jsonb_build_object(
    'ok', true,
    'code', case when v_hold is null then 'stored_without_hold' else 'held' end,
    'request_id', v_id,
    'hold_until', v_hold,
    'no_hold_reason', v_no_hold,
    'existing_client', v_client is not null);
end
$fn$;

comment on function public.create_online_request(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, text, text) is
  'BKG-01a (PDR-0007): store a web request, with a hold when allowed. Service role only (public site server). Returns {ok, code, request_id, hold_until, no_hold_reason, existing_client}.';

-- ---- 6. approve_online_request (requests.decide) --------------------------------
create or replace function public.approve_online_request(
  p_request_id      uuid,
  p_total_cents     integer default null,
  p_override_reason text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_uid       uuid := auth.uid();
  v_biz       uuid := public.my_tenant_id();
  v_req       public.booking_requests;
  v_vehicle   uuid;
  v_veh       record;
  v_conflict  text;
  v_today     date := (now() at time zone 'Europe/Tirane')::date;
  v_reason    text := nullif(pg_catalog.btrim(coalesce(p_override_reason, '')), '');
  v_total     integer;
  v_override  boolean := false;
  v_client    uuid;
  v_new_cli   boolean := false;
  v_rental    uuid;
  v_q         jsonb;
  v_daily     integer;
  v_discount  integer;
  v_extras    jsonb;
  v_promo     text;
  v_promo_row record;
  v_promo_over boolean := false;
begin
  if v_uid is null or v_biz is null or not public.has_perm(v_biz, 'requests.decide') then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  if p_request_id is null then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  -- LOCK ORDER (global, every function): business -> car -> rows. So the car
  -- lock comes BEFORE the request's row lock: read the request's car without a
  -- lock, take the car lock, then lock the row and check its car is unchanged.
  -- A second approver waits on the car lock, then sees "already handled".
  select q.vehicle_id into v_vehicle from public.booking_requests q
   where q.id = p_request_id and q.business_id = v_biz;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  perform public.lock_vehicle_for_booking(v_vehicle);

  select * into v_req from public.booking_requests q
   where q.id = p_request_id and q.business_id = v_biz
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_req.vehicle_id is distinct from v_vehicle then
    return jsonb_build_object('ok', false, 'code', 'changed_retry');
  end if;
  if v_req.status not in ('pending', 'expired') then
    return jsonb_build_object('ok', false, 'code', 'already_handled', 'status', v_req.status);
  end if;

  -- Price: the quoted price, unless pricing.override + a reason (PDR-0007 rule 5).
  v_total := v_req.quoted_total_cents;
  if p_total_cents is not null and p_total_cents <> v_req.quoted_total_cents then
    if p_total_cents < 0 then
      return jsonb_build_object('ok', false, 'code', 'invalid_price');
    end if;
    if not public.has_perm(v_biz, 'pricing.override') then
      return jsonb_build_object('ok', false, 'code', 'override_forbidden');
    end if;
    if v_reason is null or char_length(v_reason) > 500 then
      return jsonb_build_object('ok', false, 'code', 'override_reason_required');
    end if;
    v_total := p_total_cents;
    v_override := true;
  end if;

  -- Re-check everything under the car lock.
  select v.business_id, v.archived, v.status into v_veh
    from public.vehicles v where v.id = v_req.vehicle_id;
  if not found or v_veh.business_id is distinct from v_biz or v_veh.archived then
    return jsonb_build_object('ok', false, 'code', 'car_unavailable');
  end if;
  if v_veh.status in ('MAINTENANCE', 'UNAVAILABLE') then
    return jsonb_build_object('ok', false, 'code', 'car_on_hold');
  end if;
  if (v_req.pickup_at at time zone 'Europe/Tirane')::date < v_today then
    return jsonb_build_object('ok', false, 'code', 'dates_past');
  end if;
  v_conflict := public.booking_request_conflict(v_biz, v_req.vehicle_id, v_req.pickup_at, v_req.return_at, v_req.id);
  if v_conflict is not null then
    return jsonb_build_object('ok', false, 'code', v_conflict);
  end if;

  -- Quote snapshot -> rental price columns.
  v_q := v_req.quote;
  v_daily := case when jsonb_typeof(v_q -> 'daily_cents') = 'number'
                   and (v_q ->> 'daily_cents')::numeric between 0 and 2147483647
                  then pg_catalog.trunc((v_q ->> 'daily_cents')::numeric)::integer else 0 end;
  v_discount := case when jsonb_typeof(v_q -> 'discount_cents') = 'number'
                      and (v_q ->> 'discount_cents')::numeric between 0 and 2147483647
                     then pg_catalog.trunc((v_q ->> 'discount_cents')::numeric)::integer else 0 end;
  v_extras := case when jsonb_typeof(v_q -> 'extras') = 'array' then v_q -> 'extras' else '[]'::jsonb end;
  v_promo := case when jsonb_typeof(v_q -> 'promo_code') = 'string'
                  then nullif(pg_catalog.btrim(v_q ->> 'promo_code'), '') end;

  begin
    -- Client: the one linked at request time if still valid, else find by
    -- normalised phone, else create (never a duplicate for the same phone).
    if v_req.client_id is not null then
      select c.id into v_client from public.clients c
       where c.id = v_req.client_id and c.business_id = v_biz and not coalesce(c.deleted, false);
    end if;
    if v_client is null then
      select c.id into v_client from public.clients c
       where c.business_id = v_biz and not coalesce(c.deleted, false)
         and public.normalize_phone(c.phone) = v_req.phone_normalized
       order by c.created_at, c.id
       limit 1;
    end if;
    if v_client is null then
      insert into public.clients (business_id, full_name, phone, email, notes)
      values (v_biz, v_req.customer_name, v_req.phone_normalized, v_req.email, 'Online request')
      returning id into v_client;
      v_new_cli := true;
    end if;

    insert into public.rentals (
      business_id, vehicle_id, client_id, status, source, approved, open_ended, pickup_at, return_at,
      daily_rate_cents, total_cents, discount_cents, promo_code, extras, deposit_cents, paid_cents, notes)
    values (
      v_biz, v_req.vehicle_id, v_client, 'RESERVED', 'online', true, false, v_req.pickup_at, v_req.return_at,
      v_daily, v_total, v_discount, v_promo, v_extras, 0, 0, 'Online request')
    returning id into v_rental;
  exception when exclusion_violation then
    -- rentals_no_overlap (final safety net): nothing from this block is kept.
    return jsonb_build_object('ok', false, 'code', 'car_booked');
  end;

  update public.booking_requests
     set status = 'approved', rental_id = v_rental, client_id = v_client,
         approved_total_cents = v_total, price_override_reason = case when v_override then v_reason end,
         decided_by = v_uid, decided_at = now(), updated_at = now()
   where id = v_req.id;

  -- Discount code counted on approval (#87), atomically (#20). The quoted price
  -- is honoured even if the code reached its limit meanwhile; that is reported.
  if v_promo is not null then
    update public.promo_codes p
       set used_count = p.used_count + 1
     where p.business_id = v_biz and p.code = v_promo
    returning p.used_count, p.max_uses into v_promo_row;
    if found and v_promo_row.max_uses is not null and v_promo_row.used_count > v_promo_row.max_uses then
      v_promo_over := true;
    end if;
  end if;

  insert into public.audit_log (business_id, user_id, action, entity, entity_id, metadata)
  values (v_biz, v_uid, 'request_approved', 'booking_request', v_req.id::text,
          jsonb_build_object('rental_id', v_rental, 'client_id', v_client, 'client_created', v_new_cli,
                             'quoted_total_cents', v_req.quoted_total_cents, 'total_cents', v_total,
                             'price_overridden', v_override, 'promo_over_limit', v_promo_over));
  if v_override then
    insert into public.audit_log (business_id, user_id, action, entity, entity_id, metadata)
    values (v_biz, v_uid, 'price_overridden', 'rental', v_rental::text,
            jsonb_build_object('at', 'approve_request', 'request_id', v_req.id,
                               'calculated_total_cents', v_req.quoted_total_cents,
                               'typed_total_cents', v_total, 'reason', v_reason));
  end if;

  return jsonb_build_object('ok', true, 'code', 'approved', 'rental_id', v_rental, 'client_id', v_client,
                            'client_created', v_new_cli, 'total_cents', v_total,
                            'price_overridden', v_override, 'promo_over_limit', v_promo_over);
end
$fn$;

comment on function public.approve_online_request(uuid, integer, text) is
  'BKG-01a (PDR-0007 approval rules): requests.decide; car lock; re-check; find-or-create client; rental at the quoted price (override needs pricing.override + reason); promo counted here; one approval only.';

-- ---- 7. decline_online_request ----------------------------------------------------
-- Owner decline: requests.decide. Walk-in (p_walk_in = true): anyone with the
-- `rentals` section, and only when an open rental now overlaps the request on the
-- same car (the walk-in booked in the office, PDR-0007 §2). Never deletes.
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
             case when r.open_ended then 'infinity'::timestamptz else greatest(r.return_at, r.pickup_at) end)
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
  'BKG-01a (PDR-0007 §2, rule 9): decline a pending/expired request (never deletes). Walk-in path: rentals section + an overlapping open rental must exist.';

-- ---- 8. release_hold (requests.decide) -----------------------------------------
create or replace function public.release_hold(p_request_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
  v_biz uuid := public.my_tenant_id();
  v_n   integer;
begin
  if v_uid is null or v_biz is null or not public.has_perm(v_biz, 'requests.decide') then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  if not exists (select 1 from public.booking_requests q where q.id = p_request_id and q.business_id = v_biz) then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  update public.booking_requests q
     set hold_until = now(), hold_released_at = now(), hold_released_by = v_uid, updated_at = now()
   where q.id = p_request_id and q.business_id = v_biz
     and q.status = 'pending' and q.hold_until > now();
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'code', 'no_live_hold');
  end if;
  insert into public.audit_log (business_id, user_id, action, entity, entity_id, metadata)
  values (v_biz, v_uid, 'request_hold_released', 'booking_request', p_request_id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'code', 'released');
end
$fn$;

comment on function public.release_hold(uuid) is
  'BKG-01a (F1 addendum): end a live hold now (request stays pending and visible). requests.decide.';

-- ---- 9. block_phone / unblock_phone (owner/manager) -----------------------------
create or replace function public.block_phone(p_phone text, p_reason text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_uid    uuid := auth.uid();
  v_biz    uuid := public.my_tenant_id();
  v_phone  text := public.normalize_phone(p_phone);
  v_reason text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  v_id     uuid;
  v_n      integer;
begin
  if v_uid is null or v_biz is null or not public.has_perm(v_biz, 'manager') then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  if v_phone is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_phone');
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    v_reason := pg_catalog.left(v_reason, 500);
  end if;
  -- Same business lock as create_online_request: no request slips in between.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('menaxhorentin:booking-requests:business:' || v_biz::text, 0));

  select bp.id into v_id from public.blocked_phones bp
   where bp.business_id = v_biz and bp.phone_normalized = v_phone and bp.unblocked_at is null;
  if found then
    return jsonb_build_object('ok', true, 'code', 'already_blocked', 'blocked_phone_id', v_id, 'holds_released', 0);
  end if;

  insert into public.blocked_phones (business_id, phone_normalized, reason, blocked_by)
  values (v_biz, v_phone, v_reason, v_uid)
  returning id into v_id;

  -- Its live holds end now; the requests stay visible (owner may still decide).
  update public.booking_requests q
     set hold_until = now(), hold_released_at = now(), hold_released_by = v_uid, updated_at = now()
   where q.business_id = v_biz and q.phone_normalized = v_phone
     and q.status = 'pending' and q.hold_until > now();
  get diagnostics v_n = row_count;

  insert into public.audit_log (business_id, user_id, action, entity, entity_id, metadata)
  values (v_biz, v_uid, 'phone_blocked', 'blocked_phone', v_id::text, jsonb_build_object('holds_released', v_n));

  return jsonb_build_object('ok', true, 'code', 'blocked', 'blocked_phone_id', v_id, 'holds_released', v_n);
end
$fn$;

comment on function public.block_phone(text, text) is
  'BKG-01a (F1 addendum): block a phone for this business (owner/manager); its live holds end now; activity-logged without the number.';

create or replace function public.unblock_phone(p_blocked_phone_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
  v_biz uuid := public.my_tenant_id();
  v_n   integer;
begin
  if v_uid is null or v_biz is null or not public.has_perm(v_biz, 'manager') then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  update public.blocked_phones bp
     set unblocked_at = now(), unblocked_by = v_uid
   where bp.id = p_blocked_phone_id and bp.business_id = v_biz and bp.unblocked_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  insert into public.audit_log (business_id, user_id, action, entity, entity_id, metadata)
  values (v_biz, v_uid, 'phone_unblocked', 'blocked_phone', p_blocked_phone_id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'code', 'unblocked');
end
$fn$;

comment on function public.unblock_phone(uuid) is
  'BKG-01a (F1 addendum): unblock (row kept, unblocked_at set). Owner/manager.';

-- ---- 10. Trigger, RLS, policies ------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_catalog.pg_trigger
                  where tgrelid = 'public.booking_requests'::regclass and tgname = 'booking_requests_tenant_guard') then
    create trigger booking_requests_tenant_guard
      before insert or update of business_id, vehicle_id, client_id, rental_id on public.booking_requests
      for each row execute function public.booking_requests_tenant_guard();
  end if;
end
$$;

alter table public.booking_requests enable row level security;
alter table public.blocked_phones   enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'booking_requests'
                  and policyname = 'booking_requests_select') then
    create policy "booking_requests_select" on public.booking_requests
      for select to authenticated
      using (business_id = (select public.my_tenant_id())
             and (select public.has_perm(public.my_tenant_id(), 'rentals')));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'blocked_phones'
                  and policyname = 'blocked_phones_select') then
    create policy "blocked_phones_select" on public.blocked_phones
      for select to authenticated
      using (business_id = (select public.my_tenant_id())
             and (select public.has_perm(public.my_tenant_id(), 'manager')));
  end if;
end
$$;

-- ---- 11. Privileges ----------------------------------------------------------
-- Tables: anon nothing; authenticated read only (RLS filters); service_role as default.
revoke all on table public.booking_requests from public, anon, authenticated;
grant select on table public.booking_requests to authenticated;
revoke all on table public.blocked_phones from public, anon, authenticated;
grant select on table public.blocked_phones to authenticated;

-- Functions: nothing for PUBLIC/anon (Supabase grants anon directly by default).
revoke all on function public.my_tenant_id() from public, anon;
grant execute on function public.my_tenant_id() to authenticated, service_role;

revoke all on function public.normalize_phone(text) from public, anon;
grant execute on function public.normalize_phone(text) to authenticated, service_role;

revoke all on function public.booking_hold_until(timestamptz, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.booking_hold_until(timestamptz, integer, timestamptz) to service_role;

revoke all on function public.lock_vehicle_for_booking(uuid) from public, anon, authenticated;
grant execute on function public.lock_vehicle_for_booking(uuid) to service_role;

revoke all on function public.booking_request_conflict(uuid, uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.booking_request_conflict(uuid, uuid, timestamptz, timestamptz, uuid) to service_role;

revoke all on function public.booking_requests_tenant_guard() from public, anon, authenticated, service_role;

revoke all on function public.create_online_request(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.create_online_request(uuid, uuid, text, text, text, timestamptz, timestamptz, jsonb, text, text) to service_role;

revoke all on function public.approve_online_request(uuid, integer, text) from public, anon;
grant execute on function public.approve_online_request(uuid, integer, text) to authenticated, service_role;

revoke all on function public.decline_online_request(uuid, text, boolean) from public, anon;
grant execute on function public.decline_online_request(uuid, text, boolean) to authenticated, service_role;

revoke all on function public.release_hold(uuid) from public, anon;
grant execute on function public.release_hold(uuid) to authenticated, service_role;

revoke all on function public.block_phone(text, text) from public, anon;
grant execute on function public.block_phone(text, text) to authenticated, service_role;

revoke all on function public.unblock_phone(uuid) from public, anon;
grant execute on function public.unblock_phone(uuid) to authenticated, service_role;

commit;

-- Tell the API (PostgREST) to pick up the new tables and functions right away.
notify pgrst, 'reload schema';
