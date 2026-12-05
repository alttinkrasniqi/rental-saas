# Database

Supabase Postgres with Row-Level Security. **The live database has never been inspected by the AI
team.** Everything here comes from the SQL in the repo and from how the code uses tables; items
marked `[needs live DB check]` must be confirmed by the founder (read-only scripts) before anyone
relies on them.

## Where the schema lives today

| Location | Content | Problem |
|---|---|---|
| `supabase/schema.sql` | businesses, vehicles, clients, rentals, payments, deposit_transactions, expenses, traffic_fines, email_log, site_settings, rental_extras, leads, reviews, trusted_devices, login_locations, RLS owner policies, `site` bucket, no-overlap constraint | Alters `rentals` (lines ~40–41) **before** creating it (~83) → fails on an empty DB |
| `supabase/*.sql` (root) | client docs bucket, client documents, `client_stats` view, cover position, rental reminder columns | Loose, unordered |
| `supabase/migrations/*.sql` | 26 files: audit_log, staff_memberships, role_permissions, rate_limits, … | Alphabetical names, no order; hidden dependencies (e.g. `member_profile.sql` needs `staff_memberships.sql`; `role_permissions.sql` needs `my_business_ids()`) |
| **Nowhere in the repo** | `price_rules`, `promo_codes` (only in `Claude outputs/promo_codes.sql`), `maintenance_blocks`, `rental_conditions`; columns `discount_cents`, `promo_code`, `weekly_price_cents`, `monthly_price_cents`, `service_due*` | Exist only in production (presumably) → schema not reproducible |

## Core tables (from repo SQL + code)

| Table | Purpose | Key columns / notes |
|---|---|---|
| `businesses` | Tenant | `owner_id`, `slug` (unique, public URL), `currency` (EUR), `timezone` (default Europe/Tirane, **unused in logic**), deposits/marketing toggles, fiscal fields, `google_review_url`, revenue goal |
| `business_memberships` | User ↔ business with role | `role` owner/manager/staff, `permissions` jsonb overrides, profile fields; unique (business_id, user_id) |
| `role_permissions` | Per-business defaults for manager/staff | jsonb permissions |
| `vehicles` | Fleet | prices in cents (daily + tiers), `status` (stored; mutated as a side effect), `photos` jsonb (public URLs), `documents` jsonb (private paths), `archived` |
| `clients` | Renters | identity/licence numbers, `documents`, notes. No delete/flag |
| `rentals` | Reservation → rental | `status` RESERVED/ACTIVE/COMPLETED/CANCELLED, `source` manual/online, `approved`, `open_ended`, `pickup_at`/`return_at` timestamptz, `daily_rate_cents`, `total_cents`, `paid_cents` (cached), `deposit_cents`, `extras` jsonb snapshot, handover/return fields, reminder stamps, invoice no. |
| `payments` | Money ledger | `kind` payment/refund/adjustment, `amount_cents`, `method`, FK rental **on delete cascade** |
| `deposit_transactions` | Deposit returns/deductions | FK rental on delete cascade |
| `price_rules`, `promo_codes`, `rental_extras` | Pricing & marketing | first two have no SQL in repo |
| `maintenance_blocks` | Car unavailable for service | no SQL in repo; **not** part of the overlap constraint |
| `rental_conditions` | Pickup/return condition reports | no SQL in repo |
| `expenses`, `traffic_fines`, `leads`, `reviews` | Finance & growth | |
| `audit_log`, `email_log`, `rate_limits`, `trusted_devices`, `login_locations` | Platform | |
| view `client_stats` | Per-client aggregates | `security_invoker = on` |

**Invariants intended by the design:**
- `rentals_no_overlap`: exclusion constraint on (vehicle, `tstzrange(pickup, return)`) where status
  in (ACTIVE, RESERVED) `[needs live DB check]`. Back-to-back allowed (`[)` range).
- Money in integer cents. Balance = `total_cents − paid_cents` (derived in app).

## Storage

`site` bucket — public (logos, car photos); writes only via service role. Private buckets for
vehicle and client documents (signed URLs). `avatars` bucket used by profile.
`[needs live DB check]` for bucket policies.

## Migration process (current → target)

**Current:** SQL pasted manually into the Supabase SQL editor by the founder; no record of what ran.

**Target (proposed ADR-0001/0002):**
1. Founder exports a schema-only dump of production (policies, functions, grants; **no data**).
2. Commit it as the baseline migration; move legacy SQL to `supabase/archive/`.
3. Prove it by replaying on a scratch Supabase project and diffing against production.
4. New migrations: `supabase/migrations/YYYYMMDDHHMM_description.sql`, forward-only, idempotent,
   one change per file, header with purpose / dependencies / verification query / rollback notes.
   Each new table ships with its own RLS policies (no catalog loops).
5. Verification scripts (read-only, `begin … rollback`) live in `supabase/checks/`.
6. The founder applies migrations; agents never run SQL against production.

## Applied migrations log

One line per migration file applied to **production** (ADR-0002: SQL editor + a log line per file,
until the founder opts for the CLI). "Verification result" = the outcome of the read-only query in
the file's header. Apply guide for the first batch:
[runbook 2026-12-04](runbooks/2026-12-04-m1-step1-urgent-fixes.md).

| File | Applied on | By | Verification result |
|---|---|---|---|
| `supabase/migrations/202612041200_add_rentals_no_overlap.sql` (BKG-00) | 2026-12-05 | founder (SQL editor) | founder reported all three runs and checks successful |
| `supabase/migrations/202612041201_lock_rate_limit_hit.sql` (SEC-08) | 2026-12-05 | founder (SQL editor) | founder reported all three runs and checks successful |
| `supabase/migrations/202612041202_add_clients_deleted.sql` (DAT-02) | 2026-12-05 | founder (SQL editor) | founder reported all three runs and checks successful |

## Live-database verification checklist (for the founder, read-only)

> **Superseded** by the founder-ready queries Q0–Q21 in
> [decision pack §5](../decisions/founder-decisions-m1.md); run on 2026-12-04 — results in §5.6 there
> and per issue in `docs/quality/known-issues.md`. The list below is kept for history.

1. `select tablename, rowsecurity from pg_tables where schemaname='public';`
2. `select tablename, policyname, cmd, roles from pg_policies where schemaname='public' order by 1,2;`
   — especially: which tables have `members_access`, and does `role_permissions` have it?
3. `select conname, confdeltype, conrelid::regclass from pg_constraint where contype='f';`
   (cascade behaviour of payments/rentals)
4. `select conname from pg_constraint where conname='rentals_no_overlap';`
5. Columns of `price_rules`, `promo_codes`, `maintenance_blocks`, `rental_conditions`.
6. Run `supabase/migrations/rls_verify.sql` and `staff_rls_verify.sql` with real test users.
7. Check `paid_cents` vs `sum(payments)` per rental for drift.

Record results (no personal data) in `docs/quality/known-issues.md`.

_Owner: Technical Lead (with Backend Engineer) · Last reviewed: 2026-12-03_
