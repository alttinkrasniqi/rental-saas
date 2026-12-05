-- =============================================================================
-- 202612040000_baseline.sql
-- Backlog: FND-01 · ADR-0001 (+ Amendment 2026-12-05) · ADR-0002
-- Plan: docs/engineering/plans/M1-step2-plan.md §2 (decisions D-1, D-2)
-- Owner: Backend (S2) · Reviewed against: supabase/checks/expected/2026-12-05/F1..F7.csv
-- =============================================================================
--
-- !!! THIS FILE DESCRIBES WHAT IS ALREADY LIVE. THE FOUNDER DOES NOT APPLY IT. !!!
--   It is recorded as "already applied in production" (docs/engineering/database.md,
--   applied-migrations log). It is executed ONLY on empty databases: the local
--   Supabase in CI (.github/workflows/db.yml) and, later, scratch/test copies.
--   Never paste it into the production SQL editor. If it were run there by
--   mistake it changes nothing: every statement below is create-if-missing and
--   never alters, drops or re-grants an object that already exists (see
--   IDEMPOTENT). That property is tested in the local harness (run twice).
--
-- PURPOSE
--   The starting point of the database's history: the complete structure of the
--   `public` schema plus our storage buckets and storage guard rules, exactly as
--   production was on 2026-12-04 BEFORE the three M1 step-1 files. No data, no
--   user accounts, no secrets.
--
-- HOW IT RELATES TO THE STEP-1 FILES (decision D-2)
--   Timestamp 202612040000 sorts BEFORE 202612041200/1201/1202, which were
--   applied to production on 2026-12-05. So this file is production *before*
--   step 1, and the step-1 files replay on top of it unchanged:
--     * 202612041200 adds rentals_no_overlap      -> NOT in this file
--     * 202612041201 revokes rate_limit_hit from
--       PUBLIC/anon/authenticated                 -> this file grants it as it
--                                                    was before (anon, authenticated,
--                                                    service_role)
--     * 202612041202 adds clients.deleted and
--       recreates view client_stats               -> NOT in this file; the view
--                                                    here is the pre-step-1 one
--   Proof: CI applies this file + the three step-1 files to an empty Postgres 17
--   and compares supabase/checks/fingerprint.sql output with production's capture
--   taken AFTER step 1 (supabase/checks/expected/2026-12-05/). Accepted only when
--   equal, or every difference is on supabase/checks/fingerprint-allowlist.json.
--
-- SOURCES
--   Repo SQL where it matched the live capture (schema.sql, client_stats_view.sql,
--   migrations/staff_memberships.sql, role_permissions.sql, rate_limits.sql,
--   member_profile.sql, audit_log.sql, ...). The live capture (F1-F7) where the
--   repo had nothing or differed: tables price_rules, promo_codes,
--   maintenance_blocks, rental_conditions; columns added outside the repo
--   (businesses loyalty/marketing columns, vehicles price tiers and document
--   dates, rentals promo/discount, ...); exact column ORDER of every table
--   (columns were added over time; the order here is production's order).
--
-- WHAT IS DELIBERATELY NOT HERE (belongs to the Supabase platform)
--   Roles anon/authenticated/service_role, schemas auth/storage/extensions/...,
--   auth.users, auth.uid(), storage tables/functions/triggers, event triggers,
--   platform extensions (pgcrypto, uuid-ossp, pg_stat_statements, vault),
--   privileges on schema public, and the DEFAULT PRIVILEGES that give
--   anon/authenticated/service_role full table rights and EXECUTE on new
--   functions. Table/view privileges in production equal those defaults, so no
--   explicit table GRANT is written here (plan §2.3 step 4: "grants that differ
--   from Supabase defaults"). Only function privileges differ and are explicit.
--
-- KNOWN SECURITY/DRIFT ITEMS FAITHFULLY REPRODUCED (not fixed here — a baseline
-- must describe production; fixes are separate, numbered, reviewed migrations):
--   * Legacy "own <table>" owner policies (role PUBLIC) coexist with
--     members_access (role authenticated) on most tables.
--   * role_permissions policy role_perms_read targets PUBLIC (incl. anon).
--   * email_log members_access is FOR ALL (members can update/delete the log).
--   * anon holds full table privileges via platform defaults; RLS is the only
--     barrier. Private buckets client-docs / vehicle-docs have no policies
--     (service-role only by design).
--   See docs/engineering/database.md "Baseline and drift".
--
-- DEPENDENCIES
--   Supabase Postgres 17 platform objects: roles anon, authenticated,
--   service_role; auth.users(id), auth.uid(); storage.buckets, storage.objects
--   (RLS enabled by the platform), storage.foldername(text). Extension btree_gist
--   is created here in schema public (that is where production has it, v1.7).
--
-- IDEMPOTENT
--   Yes, and stronger: on a database that already has an object, the statement
--   for it does nothing. Tables: create ... if not exists. Constraints, policies,
--   function, view: guarded DO blocks that check the catalog by exact name first.
--   Function privileges are set ONLY in the block that creates the function, so a
--   re-run can never re-open rate_limit_hit (SEC-08). Buckets: on conflict do
--   nothing. `enable row level security` is a no-op when already enabled.
--
-- SECTIONS (fixed order, plan §2.3 step 4)
--   1 extensions · 2 tables (no FKs) · 3 foreign keys · 4 indexes · 5 functions
--   · 6 view · 7 RLS enable + policies · 8 function privileges · 9 storage
--   buckets · 10 storage policies
--   (Functions come before the view/policies because policies call
--   my_business_ids(); there are no custom types in public.)
--
-- VERIFICATION (read-only)
--   CI: .github/workflows/db.yml runs supabase/checks/fingerprint.sql and
--   node scripts/db/compare-fingerprint.mjs against expected/2026-12-05.
--   Quick manual check on a scratch copy after all migrations:
--     select count(*) filter (where c.relkind = 'r') as tables,       -- expect 23
--            (select count(*) from pg_policies
--              where schemaname = 'public')        as public_policies, -- expect 44
--            (select count(*) from pg_policies
--              where schemaname = 'storage')       as storage_policies -- expect 5
--     from pg_class c join pg_namespace n on n.oid = c.relnamespace
--     where n.nspname = 'public'
--       and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e');
--
-- ROLLBACK NOTES (forward fix, per ADR-0002)
--   Nothing is ever applied to production, so there is nothing to roll back
--   there. If this file is found to differ from production, fix THIS file only
--   until it is accepted (fingerprint green); after acceptance it is frozen like
--   any applied migration and differences are fixed by new numbered files.
-- =============================================================================


-- =============================================================================
-- 1. Extensions
-- =============================================================================
-- Production has btree_gist 1.7 in schema public (F7). Needed by
-- rentals_no_overlap (added later by 202612041200).
create extension if not exists btree_gist with schema public;


-- =============================================================================
-- 2. Tables (column order = production order; PK/UNIQUE/CHECK inline, FKs in §3)
-- =============================================================================

create table if not exists public.businesses (
  id                           uuid        not null default gen_random_uuid(),
  owner_id                     uuid        not null,
  slug                         text,
  name                         text        not null,
  phone                        text,
  email                        text,
  address                      text,
  currency                     text        not null default 'EUR',
  timezone                     text        not null default 'Europe/Tirane',
  created_at                   timestamptz not null default now(),
  welcome_seen                 boolean     not null default false,
  fiscal_number                text,
  business_no                  text,
  vat_number                   text,
  bank_name                    text,
  bank_iban                    text,
  vat_rate                     integer     not null default 0,
  deposits_enabled             boolean     not null default false,
  monthly_revenue_target_cents integer     not null default 0,
  google_review_url            text,
  loyalty_min_rentals          integer     not null default 3,
  winback_days                 integer     not null default 60,
  loyalty_discount_pct         integer     not null default 10,
  mk_pricing_on                boolean     not null default false,
  mk_discounts_on              boolean     not null default false,
  mk_loyalty_on                boolean     not null default false,
  constraint businesses_pkey     primary key (id),
  constraint businesses_slug_key unique (slug)
);

create table if not exists public.business_memberships (
  id          uuid        not null default gen_random_uuid(),
  business_id uuid        not null,
  user_id     uuid        not null,
  role        text        not null default 'staff',
  email       text,
  name        text,
  created_at  timestamptz not null default now(),
  permissions jsonb,
  phone       text,
  position    text,
  avatar_url  text,
  constraint business_memberships_pkey                 primary key (id),
  constraint business_memberships_business_id_user_id_key unique (business_id, user_id),
  constraint business_memberships_role_check           check (role in ('owner', 'manager', 'staff'))
);

create table if not exists public.role_permissions (
  id          uuid        not null default gen_random_uuid(),
  business_id uuid        not null,
  role        text        not null,
  permissions jsonb       not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  constraint role_permissions_pkey                 primary key (id),
  constraint role_permissions_business_id_role_key unique (business_id, role),
  constraint role_permissions_role_check           check (role in ('manager', 'staff'))
);

create table if not exists public.vehicles (
  id                  uuid        not null default gen_random_uuid(),
  business_id         uuid        not null,
  make                text        not null,
  model               text        not null,
  year                integer,
  plate               text        not null,
  color               text,
  fuel_type           text,
  transmission        text,
  mileage             integer,
  seats               integer,
  doors               integer,
  daily_price_cents   integer     not null default 0,
  status              text        not null default 'AVAILABLE',
  description         text,
  photos              jsonb       not null default '[]'::jsonb,
  notes               text,
  archived            boolean     not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  cover_position      text,
  weekly_price_cents  integer,
  monthly_price_cents integer,
  insurance_expiry    date,
  registration_expiry date,
  inspection_expiry   date,
  service_due         date,
  documents           jsonb       not null default '[]'::jsonb,
  vin                 text,
  service_interval_km integer,
  last_service_km     integer,
  constraint vehicles_pkey primary key (id)
);

-- Pre-step-1 shape: no `deleted` column (added by 202612041202).
create table if not exists public.clients (
  id             uuid        not null default gen_random_uuid(),
  business_id    uuid        not null,
  full_name      text        not null,
  phone          text,
  email          text,
  address        text,
  country        text,
  id_number      text,
  license_number text,
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  documents      jsonb       not null default '[]'::jsonb,
  constraint clients_pkey primary key (id)
);

-- Pre-step-1 shape: no rentals_no_overlap (added by 202612041200).
create table if not exists public.rentals (
  id                  uuid        not null default gen_random_uuid(),
  business_id         uuid        not null,
  vehicle_id          uuid        not null,
  client_id           uuid        not null,
  status              text        not null default 'ACTIVE',
  source              text        not null default 'manual',
  approved            boolean     not null default true,
  open_ended          boolean     not null default false,
  pickup_at           timestamptz not null,
  return_at           timestamptz not null,
  daily_rate_cents    integer     not null default 0,
  total_cents         integer     not null default 0,
  deposit_cents       integer     not null default 0,
  paid_cents          integer     not null default 0,
  payment_method      text,
  returned_at         timestamptz,
  return_mileage      integer,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  invoice_no          integer,
  invoice_issued_at   timestamptz,
  promo_code          text,
  discount_cents      integer     not null default 0,
  pickup_reminded_at  timestamptz,
  return_reminded_at  timestamptz,
  overdue_reminded_at timestamptz,
  handed_over_at      timestamptz,
  extras              jsonb       not null default '[]'::jsonb,
  signature           text,
  signed_at           timestamptz,
  signer_name         text,
  constraint rentals_pkey primary key (id)
);

create table if not exists public.payments (
  id           uuid        not null default gen_random_uuid(),
  business_id  uuid        not null,
  rental_id    uuid        not null,
  amount_cents integer     not null,
  method       text,
  paid_at      timestamptz not null default now(),
  note         text,
  kind         text        not null default 'payment',
  constraint payments_pkey primary key (id)
);

create table if not exists public.deposit_transactions (
  id           uuid        not null default gen_random_uuid(),
  business_id  uuid        not null,
  rental_id    uuid        not null,
  kind         text        not null,
  amount_cents integer     not null,
  reason       text,
  created_at   timestamptz not null default now(),
  constraint deposit_transactions_pkey primary key (id)
);

create table if not exists public.expenses (
  id           uuid        not null default gen_random_uuid(),
  business_id  uuid        not null,
  vehicle_id   uuid,
  category     text        not null default 'other',
  amount_cents integer     not null default 0,
  expense_date date        not null,
  method       text,
  vendor       text,
  notes        text,
  created_at   timestamptz not null default now(),
  constraint expenses_pkey primary key (id)
);

create table if not exists public.traffic_fines (
  id           uuid        not null default gen_random_uuid(),
  business_id  uuid        not null,
  vehicle_id   uuid,
  rental_id    uuid,
  client_id    uuid,
  fine_date    date        not null,
  amount_cents integer     not null default 0,
  reference    text,
  location     text,
  notes        text,
  status       text        not null default 'new',
  created_at   timestamptz not null default now(),
  constraint traffic_fines_pkey primary key (id)
);

-- No SQL in the repo before this file (live capture F1/F2/F3).
create table if not exists public.price_rules (
  id           uuid        not null default gen_random_uuid(),
  business_id  uuid        not null,
  vehicle_id   uuid,
  label        text,
  start_date   date        not null,
  end_date     date,
  adjust_type  text        not null,
  adjust_value integer     not null,
  created_at   timestamptz not null default now(),
  constraint price_rules_pkey             primary key (id),
  constraint price_rules_adjust_type_check check (adjust_type in ('percent', 'fixed_daily'))
);

-- No SQL in the repo before this file (live capture).
create table if not exists public.promo_codes (
  id              uuid        not null default gen_random_uuid(),
  business_id     uuid        not null,
  code            text        not null,
  discount_type   text        not null,
  discount_value  integer     not null,
  min_total_cents integer,
  valid_from      date,
  valid_to        date,
  max_uses        integer,
  used_count      integer     not null default 0,
  active          boolean     not null default true,
  created_at      timestamptz not null default now(),
  constraint promo_codes_pkey                  primary key (id),
  constraint promo_codes_business_id_code_key  unique (business_id, code),
  constraint promo_codes_discount_type_check   check (discount_type in ('percent', 'fixed'))
);

-- No SQL in the repo before this file (live capture).
create table if not exists public.maintenance_blocks (
  id          uuid        not null default gen_random_uuid(),
  vehicle_id  uuid        not null,
  business_id uuid        not null,
  start_date  date        not null,
  end_date    date        not null,
  reason      text,
  created_at  timestamptz not null default now(),
  constraint maintenance_blocks_pkey primary key (id)
);

-- No SQL in the repo before this file (live capture).
create table if not exists public.rental_conditions (
  id          uuid        not null default gen_random_uuid(),
  rental_id   uuid        not null,
  business_id uuid        not null,
  phase       text        not null,
  fuel        smallint,
  odometer    integer,
  notes       text,
  photos      jsonb       not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint rental_conditions_pkey                primary key (id),
  constraint rental_conditions_rental_id_phase_key unique (rental_id, phase),
  constraint rental_conditions_phase_check         check (phase in ('pickup', 'return'))
);

create table if not exists public.rental_extras (
  id          uuid        not null default gen_random_uuid(),
  business_id uuid        not null,
  name        text        not null,
  kind        text        not null default 'flat',
  unit_cents  integer     not null default 0,
  active      boolean     not null default true,
  sort        integer     not null default 0,
  created_at  timestamptz not null default now(),
  constraint rental_extras_pkey primary key (id)
);

create table if not exists public.site_settings (
  business_id uuid        not null,
  data        jsonb       not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  constraint site_settings_pkey primary key (business_id)
);

create table if not exists public.leads (
  id          uuid        not null default gen_random_uuid(),
  business_id uuid        not null,
  name        text        not null,
  phone       text,
  email       text,
  pickup_date date,
  return_date date,
  car_type    text,
  note        text,
  status      text        not null default 'new',
  source      text        not null default 'public',
  created_at  timestamptz not null default now(),
  constraint leads_pkey primary key (id)
);

create table if not exists public.reviews (
  id          uuid        not null default gen_random_uuid(),
  business_id uuid        not null,
  rating      integer,
  comment     text,
  name        text,
  created_at  timestamptz not null default now(),
  constraint reviews_pkey primary key (id)
);

create table if not exists public.audit_log (
  id          uuid        not null default gen_random_uuid(),
  business_id uuid,
  user_id     uuid,
  action      text        not null,
  entity      text,
  entity_id   text,
  metadata    jsonb,
  ip          text,
  created_at  timestamptz not null default now(),
  constraint audit_log_pkey primary key (id)
);

-- user_id has NO foreign key in production (same as repo schema.sql).
create table if not exists public.email_log (
  id          uuid        not null default gen_random_uuid(),
  business_id uuid,
  user_id     uuid,
  kind        text        not null,
  recipient   text,
  subject     text,
  status      text        not null,
  provider_id text,
  error       text,
  attempts    integer     not null default 1,
  created_at  timestamptz not null default now(),
  constraint email_log_pkey primary key (id)
);

create table if not exists public.rate_limits (
  key          text        not null,
  count        integer     not null default 0,
  window_start timestamptz not null default now(),
  constraint rate_limits_pkey primary key (key)
);

create table if not exists public.trusted_devices (
  id         uuid        not null default gen_random_uuid(),
  user_id    uuid        not null,
  token_hash text        not null,
  label      text,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  constraint trusted_devices_pkey primary key (id)
);

create table if not exists public.login_locations (
  user_id    uuid        not null,
  country    text        not null,
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  constraint login_locations_pkey primary key (user_id, country)
);


-- =============================================================================
-- 3. Foreign keys (exact names and ON DELETE rules from F2; added only if missing)
-- =============================================================================
do $$
begin
  -- references auth.users
  if not exists (select 1 from pg_constraint where conrelid = 'public.businesses'::regclass and conname = 'businesses_owner_id_fkey') then
    alter table public.businesses add constraint businesses_owner_id_fkey
      foreign key (owner_id) references auth.users (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.business_memberships'::regclass and conname = 'business_memberships_user_id_fkey') then
    alter table public.business_memberships add constraint business_memberships_user_id_fkey
      foreign key (user_id) references auth.users (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.audit_log'::regclass and conname = 'audit_log_user_id_fkey') then
    alter table public.audit_log add constraint audit_log_user_id_fkey
      foreign key (user_id) references auth.users (id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.trusted_devices'::regclass and conname = 'trusted_devices_user_id_fkey') then
    alter table public.trusted_devices add constraint trusted_devices_user_id_fkey
      foreign key (user_id) references auth.users (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.login_locations'::regclass and conname = 'login_locations_user_id_fkey') then
    alter table public.login_locations add constraint login_locations_user_id_fkey
      foreign key (user_id) references auth.users (id) on delete cascade;
  end if;

  -- references businesses
  if not exists (select 1 from pg_constraint where conrelid = 'public.business_memberships'::regclass and conname = 'business_memberships_business_id_fkey') then
    alter table public.business_memberships add constraint business_memberships_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.role_permissions'::regclass and conname = 'role_permissions_business_id_fkey') then
    alter table public.role_permissions add constraint role_permissions_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.vehicles'::regclass and conname = 'vehicles_business_id_fkey') then
    alter table public.vehicles add constraint vehicles_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.clients'::regclass and conname = 'clients_business_id_fkey') then
    alter table public.clients add constraint clients_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.rentals'::regclass and conname = 'rentals_business_id_fkey') then
    alter table public.rentals add constraint rentals_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.payments'::regclass and conname = 'payments_business_id_fkey') then
    alter table public.payments add constraint payments_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.deposit_transactions'::regclass and conname = 'deposit_transactions_business_id_fkey') then
    alter table public.deposit_transactions add constraint deposit_transactions_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.expenses'::regclass and conname = 'expenses_business_id_fkey') then
    alter table public.expenses add constraint expenses_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.traffic_fines'::regclass and conname = 'traffic_fines_business_id_fkey') then
    alter table public.traffic_fines add constraint traffic_fines_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.price_rules'::regclass and conname = 'price_rules_business_id_fkey') then
    alter table public.price_rules add constraint price_rules_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.promo_codes'::regclass and conname = 'promo_codes_business_id_fkey') then
    alter table public.promo_codes add constraint promo_codes_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.maintenance_blocks'::regclass and conname = 'maintenance_blocks_business_id_fkey') then
    alter table public.maintenance_blocks add constraint maintenance_blocks_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.rental_conditions'::regclass and conname = 'rental_conditions_business_id_fkey') then
    alter table public.rental_conditions add constraint rental_conditions_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.rental_extras'::regclass and conname = 'rental_extras_business_id_fkey') then
    alter table public.rental_extras add constraint rental_extras_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.site_settings'::regclass and conname = 'site_settings_business_id_fkey') then
    alter table public.site_settings add constraint site_settings_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.leads'::regclass and conname = 'leads_business_id_fkey') then
    alter table public.leads add constraint leads_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.reviews'::regclass and conname = 'reviews_business_id_fkey') then
    alter table public.reviews add constraint reviews_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.audit_log'::regclass and conname = 'audit_log_business_id_fkey') then
    alter table public.audit_log add constraint audit_log_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.email_log'::regclass and conname = 'email_log_business_id_fkey') then
    alter table public.email_log add constraint email_log_business_id_fkey
      foreign key (business_id) references public.businesses (id) on delete set null;
  end if;

  -- references vehicles
  if not exists (select 1 from pg_constraint where conrelid = 'public.rentals'::regclass and conname = 'rentals_vehicle_id_fkey') then
    alter table public.rentals add constraint rentals_vehicle_id_fkey
      foreign key (vehicle_id) references public.vehicles (id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.expenses'::regclass and conname = 'expenses_vehicle_id_fkey') then
    alter table public.expenses add constraint expenses_vehicle_id_fkey
      foreign key (vehicle_id) references public.vehicles (id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.traffic_fines'::regclass and conname = 'traffic_fines_vehicle_id_fkey') then
    alter table public.traffic_fines add constraint traffic_fines_vehicle_id_fkey
      foreign key (vehicle_id) references public.vehicles (id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.price_rules'::regclass and conname = 'price_rules_vehicle_id_fkey') then
    alter table public.price_rules add constraint price_rules_vehicle_id_fkey
      foreign key (vehicle_id) references public.vehicles (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.maintenance_blocks'::regclass and conname = 'maintenance_blocks_vehicle_id_fkey') then
    alter table public.maintenance_blocks add constraint maintenance_blocks_vehicle_id_fkey
      foreign key (vehicle_id) references public.vehicles (id) on delete cascade;
  end if;

  -- references clients
  if not exists (select 1 from pg_constraint where conrelid = 'public.rentals'::regclass and conname = 'rentals_client_id_fkey') then
    alter table public.rentals add constraint rentals_client_id_fkey
      foreign key (client_id) references public.clients (id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.traffic_fines'::regclass and conname = 'traffic_fines_client_id_fkey') then
    alter table public.traffic_fines add constraint traffic_fines_client_id_fkey
      foreign key (client_id) references public.clients (id) on delete set null;
  end if;

  -- references rentals
  if not exists (select 1 from pg_constraint where conrelid = 'public.payments'::regclass and conname = 'payments_rental_id_fkey') then
    alter table public.payments add constraint payments_rental_id_fkey
      foreign key (rental_id) references public.rentals (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.deposit_transactions'::regclass and conname = 'deposit_transactions_rental_id_fkey') then
    alter table public.deposit_transactions add constraint deposit_transactions_rental_id_fkey
      foreign key (rental_id) references public.rentals (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.traffic_fines'::regclass and conname = 'traffic_fines_rental_id_fkey') then
    alter table public.traffic_fines add constraint traffic_fines_rental_id_fkey
      foreign key (rental_id) references public.rentals (id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.rental_conditions'::regclass and conname = 'rental_conditions_rental_id_fkey') then
    alter table public.rental_conditions add constraint rental_conditions_rental_id_fkey
      foreign key (rental_id) references public.rentals (id) on delete cascade;
  end if;
end
$$;


-- =============================================================================
-- 4. Indexes (those not created by a PK/UNIQUE constraint; F3)
-- =============================================================================
create index if not exists audit_log_business_idx         on public.audit_log (business_id, created_at desc);
create index if not exists idx_businesses_slug            on public.businesses (slug);
create index if not exists idx_clients_business           on public.clients (business_id);
create index if not exists idx_deposit_tx_business        on public.deposit_transactions (business_id);
create index if not exists idx_deposit_tx_rental          on public.deposit_transactions (rental_id);
create index if not exists idx_email_log_business         on public.email_log (business_id, created_at desc);
create index if not exists idx_expenses_business          on public.expenses (business_id, expense_date desc);
create index if not exists idx_expenses_vehicle           on public.expenses (vehicle_id);
create index if not exists leads_business_status_idx      on public.leads (business_id, status);
create index if not exists idx_maint_blocks_business      on public.maintenance_blocks (business_id);
create index if not exists idx_maint_blocks_range         on public.maintenance_blocks (vehicle_id, start_date, end_date);
create index if not exists idx_maint_blocks_vehicle       on public.maintenance_blocks (vehicle_id);
create index if not exists idx_payments_rental            on public.payments (rental_id);
create index if not exists idx_price_rules_business       on public.price_rules (business_id);
create index if not exists idx_price_rules_vehicle        on public.price_rules (vehicle_id);
create index if not exists idx_promo_codes_business       on public.promo_codes (business_id);
create index if not exists idx_rental_conditions_business on public.rental_conditions (business_id);
create index if not exists idx_rental_conditions_rental   on public.rental_conditions (rental_id);
create index if not exists idx_rentals_business           on public.rentals (business_id);
create index if not exists idx_rentals_vehicle            on public.rentals (vehicle_id, pickup_at, return_at);
create index if not exists reviews_business_idx           on public.reviews (business_id, created_at desc);
create index if not exists idx_traffic_fines_business     on public.traffic_fines (business_id, created_at desc);
create index if not exists idx_traffic_fines_client       on public.traffic_fines (client_id);
create index if not exists trusted_devices_user_idx       on public.trusted_devices (user_id);
create index if not exists idx_vehicles_business          on public.vehicles (business_id);


-- =============================================================================
-- 5. Functions (exact live definitions, F5) + their privileges (§8 inline)
--    Privileges are set only when the function is created HERE, so re-running
--    this file on a database that has them (production) changes nothing.
-- =============================================================================
do $do$
begin
  -- The business ids the current user belongs to. SECURITY DEFINER so policies
  -- can call it without RLS recursion; returns only auth.uid()'s memberships.
  if to_regprocedure('public.my_business_ids()') is null then
    create function public.my_business_ids()
    returns setof uuid
    language sql
    stable
    security definer
    set search_path = public
    as $fn$
  select business_id from public.business_memberships where user_id = auth.uid()
$fn$;
    -- Live (F6): anon, authenticated, postgres, service_role; NOT PUBLIC.
    revoke all on function public.my_business_ids() from public;
    grant execute on function public.my_business_ids() to anon, authenticated, service_role;
  end if;

  -- Login/booking rate limiter (called only via the service-role client).
  if to_regprocedure('public.rate_limit_hit(text, integer, integer)') is null then
    create function public.rate_limit_hit(p_key text, p_max integer, p_window integer)
    returns table(allowed boolean, retry_after integer)
    language plpgsql
    security definer
    set search_path = public
    as $fn$
declare
  rec public.rate_limits;
  now_ts timestamptz := now();
begin
  insert into public.rate_limits(key, count, window_start)
    values (p_key, 1, now_ts)
  on conflict (key) do update
    set count = case
          when public.rate_limits.window_start < now_ts - make_interval(secs => p_window)
          then 1 else public.rate_limits.count + 1 end,
        window_start = case
          when public.rate_limits.window_start < now_ts - make_interval(secs => p_window)
          then now_ts else public.rate_limits.window_start end
  returning * into rec;

  if rec.count > p_max then
    return query select false,
      greatest(0, ceil(extract(epoch from (rec.window_start + make_interval(secs => p_window) - now_ts))))::int;
  else
    return query select true, 0;
  end if;
end;
$fn$;
    -- PRE-STEP-1 state (D-2), as granted by legacy migrations/rate_limits.sql:
    -- executable by anon/authenticated. 202612041201 (SEC-08) revokes this.
    grant execute on function public.rate_limit_hit(text, integer, integer) to anon, authenticated, service_role;
  end if;
end
$do$;


-- =============================================================================
-- 6. View client_stats — PRE-STEP-1 definition (= supabase/client_stats_view.sql).
--    `c.*` is expanded at creation time, so this view has no `deleted` column;
--    202612041202 adds clients.deleted and recreates the view.
--    Created only if missing (never replaced: on production it already has
--    `deleted`, and create-or-replace cannot remove a view column).
-- =============================================================================
do $do$
begin
  if to_regclass('public.client_stats') is null then
    create view public.client_stats
    with (security_invoker = on) as
    select
      c.*,
      coalesce(s.rentals_count, 0)      as rentals_count,
      coalesce(s.spent_cents, 0)        as spent_cents,
      coalesce(s.outstanding_cents, 0)  as outstanding_cents,
      s.last_pickup                     as last_pickup,
      coalesce(o.out_now, false)        as out_now
    from public.clients c
    left join lateral (
      select
        count(*)                                   as rentals_count,
        sum(coalesce(r.paid_cents, 0))             as spent_cents,
        sum(
          case when not (r.status = 'RESERVED' and r.pickup_at > now())
               then greatest(0, coalesce(r.total_cents, 0) - coalesce(r.paid_cents, 0))
               else 0 end
        )                                          as outstanding_cents,
        max(r.pickup_at)                           as last_pickup
      from public.rentals r
      where r.client_id = c.id and r.status <> 'CANCELLED'
    ) s on true
    left join lateral (
      select true as out_now
      from public.rentals r
      where r.client_id = c.id
        and r.status in ('ACTIVE', 'RESERVED')
        and r.pickup_at <= now()
        and (r.open_ended or r.return_at >= now())
      limit 1
    ) o on true;

    grant select on public.client_stats to authenticated;
  end if;
end
$do$;


-- =============================================================================
-- 7. Row-level security: enabled on every table (F1), policies exactly as live (F4)
--    Roles: "own <table>" policies have no TO clause (= PUBLIC) as in production;
--    members_* policies are TO authenticated.
-- =============================================================================
alter table public.audit_log            enable row level security;
alter table public.business_memberships enable row level security;
alter table public.businesses           enable row level security;
alter table public.clients              enable row level security;
alter table public.deposit_transactions enable row level security;
alter table public.email_log            enable row level security;
alter table public.expenses             enable row level security;
alter table public.leads                enable row level security;
alter table public.login_locations      enable row level security;
alter table public.maintenance_blocks   enable row level security;
alter table public.payments             enable row level security;
alter table public.price_rules          enable row level security;
alter table public.promo_codes          enable row level security;
alter table public.rate_limits          enable row level security;
alter table public.rental_conditions    enable row level security;
alter table public.rental_extras        enable row level security;
alter table public.rentals              enable row level security;
alter table public.reviews              enable row level security;
alter table public.role_permissions     enable row level security;
alter table public.site_settings        enable row level security;
alter table public.traffic_fines        enable row level security;
alter table public.trusted_devices      enable row level security;
alter table public.vehicles             enable row level security;
-- rate_limits: RLS on, no policies (only the SECURITY DEFINER function touches it).

-- ---- 7a. Membership-based access ("members_*", TO authenticated) ------------
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'audit_log' and policyname = 'members_read_audit') then
    create policy "members_read_audit" on public.audit_log
      for select to authenticated
      using (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'business_memberships' and policyname = 'members_read_team') then
    create policy "members_read_team" on public.business_memberships
      for select to authenticated
      using (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'businesses' and policyname = 'members_read_business') then
    create policy "members_read_business" on public.businesses
      for select to authenticated
      using (id in (select public.my_business_ids()));
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'clients' and policyname = 'members_access') then
    create policy "members_access" on public.clients for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'deposit_transactions' and policyname = 'members_access') then
    create policy "members_access" on public.deposit_transactions for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'email_log' and policyname = 'members_access') then
    create policy "members_access" on public.email_log for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'expenses' and policyname = 'members_access') then
    create policy "members_access" on public.expenses for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'leads' and policyname = 'members_access') then
    create policy "members_access" on public.leads for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'maintenance_blocks' and policyname = 'members_access') then
    create policy "members_access" on public.maintenance_blocks for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'payments' and policyname = 'members_access') then
    create policy "members_access" on public.payments for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'price_rules' and policyname = 'members_access') then
    create policy "members_access" on public.price_rules for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'promo_codes' and policyname = 'members_access') then
    create policy "members_access" on public.promo_codes for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'rental_conditions' and policyname = 'members_access') then
    create policy "members_access" on public.rental_conditions for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'rental_extras' and policyname = 'members_access') then
    create policy "members_access" on public.rental_extras for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'rentals' and policyname = 'members_access') then
    create policy "members_access" on public.rentals for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'reviews' and policyname = 'members_access') then
    create policy "members_access" on public.reviews for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'site_settings' and policyname = 'members_access') then
    create policy "members_access" on public.site_settings for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'traffic_fines' and policyname = 'members_access') then
    create policy "members_access" on public.traffic_fines for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'vehicles' and policyname = 'members_access') then
    create policy "members_access" on public.vehicles for all to authenticated
      using (business_id in (select public.my_business_ids()))
      with check (business_id in (select public.my_business_ids()));
  end if;

  -- role_permissions: read for members; NO `to` clause in production (= PUBLIC).
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'role_permissions' and policyname = 'role_perms_read') then
    create policy "role_perms_read" on public.role_permissions
      for select
      using (business_id in (select public.my_business_ids()));
  end if;
end
$$;

-- ---- 7b. Legacy owner policies ("own <table>", role PUBLIC) ---------------
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'businesses' and policyname = 'own businesses') then
    create policy "own businesses" on public.businesses
      for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'audit_log' and policyname = 'own audit select') then
    create policy "own audit select" on public.audit_log
      for select
      using (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'email_log' and policyname = 'own email_log') then
    create policy "own email_log" on public.email_log
      for select
      using (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'clients' and policyname = 'own clients') then
    create policy "own clients" on public.clients for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'deposit_transactions' and policyname = 'own deposit_transactions') then
    create policy "own deposit_transactions" on public.deposit_transactions for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'expenses' and policyname = 'own expenses') then
    create policy "own expenses" on public.expenses for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'leads' and policyname = 'own leads') then
    create policy "own leads" on public.leads for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'maintenance_blocks' and policyname = 'own maintenance_blocks') then
    create policy "own maintenance_blocks" on public.maintenance_blocks for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'payments' and policyname = 'own payments') then
    create policy "own payments" on public.payments for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'price_rules' and policyname = 'own price_rules') then
    create policy "own price_rules" on public.price_rules for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'promo_codes' and policyname = 'own promo_codes') then
    create policy "own promo_codes" on public.promo_codes for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'rental_conditions' and policyname = 'own rental_conditions') then
    create policy "own rental_conditions" on public.rental_conditions for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'rental_extras' and policyname = 'own rental_extras') then
    create policy "own rental_extras" on public.rental_extras for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'rentals' and policyname = 'own rentals') then
    create policy "own rentals" on public.rentals for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'reviews' and policyname = 'own reviews') then
    create policy "own reviews" on public.reviews for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'site_settings' and policyname = 'own site_settings') then
    create policy "own site_settings" on public.site_settings for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'traffic_fines' and policyname = 'own traffic_fines') then
    create policy "own traffic_fines" on public.traffic_fines for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'vehicles' and policyname = 'own vehicles') then
    create policy "own vehicles" on public.vehicles for all
      using (business_id in (select id from public.businesses where owner_id = auth.uid()))
      with check (business_id in (select id from public.businesses where owner_id = auth.uid()));
  end if;
end
$$;

-- ---- 7c. Per-user tables (role PUBLIC, as live) ------------------------------
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'trusted_devices' and policyname = 'own devices select') then
    create policy "own devices select" on public.trusted_devices
      for select using (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'trusted_devices' and policyname = 'own devices insert') then
    create policy "own devices insert" on public.trusted_devices
      for insert with check (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'trusted_devices' and policyname = 'own devices delete') then
    create policy "own devices delete" on public.trusted_devices
      for delete using (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'login_locations' and policyname = 'own locations select') then
    create policy "own locations select" on public.login_locations
      for select using (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'login_locations' and policyname = 'own locations insert') then
    create policy "own locations insert" on public.login_locations
      for insert with check (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'login_locations' and policyname = 'own locations update') then
    create policy "own locations update" on public.login_locations
      for update using (user_id = auth.uid()) with check (user_id = auth.uid());
  end if;
end
$$;


-- =============================================================================
-- 8. Privileges
--    Function privileges: set in §5 together with each function (live values).
--    Table and view privileges: production equals the Supabase platform default
--    privileges for objects created by `postgres` in schema public
--    (anon/authenticated/service_role: all), so nothing is written here. The
--    view's extra `grant select ... to authenticated` (repo) is in §6.
-- =============================================================================


-- =============================================================================
-- 9. Storage buckets (F7: no size limit, no MIME restriction on any bucket)
-- =============================================================================
insert into storage.buckets (id, name, public)
values ('site',         'site',         true),   -- logos, car photos (public)
       ('avatars',      'avatars',      true),   -- team member photos (public)
       ('client-docs',  'client-docs',  false),  -- client ID/licence scans (private; service role + signed URLs)
       ('vehicle-docs', 'vehicle-docs', false)   -- vehicle papers (private; service role + signed URLs)
on conflict (id) do nothing;


-- =============================================================================
-- 10. Storage policies on storage.objects (F4; no policies for the private buckets)
-- =============================================================================
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'public read site') then
    create policy "public read site" on storage.objects
      for select using (bucket_id = 'site');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'avatars_read') then
    create policy "avatars_read" on storage.objects
      for select using (bucket_id = 'avatars');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'avatars_insert') then
    create policy "avatars_insert" on storage.objects
      for insert to authenticated
      with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'avatars_update') then
    create policy "avatars_update" on storage.objects
      for update to authenticated
      using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'avatars_delete') then
    create policy "avatars_delete" on storage.objects
      for delete to authenticated
      using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
end
$$;

-- End of baseline. Next files: 202612041200, 202612041201, 202612041202 (step 1).
