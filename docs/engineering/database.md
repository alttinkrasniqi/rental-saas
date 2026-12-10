# Database

Supabase Postgres with Row-Level Security. **Source of truth for the structure (since FND-01):**
`supabase/migrations/202612040000_baseline.sql` + the numbered files after it, proven against
production's read-only catalog capture of **2026-12-05** (`supabase/checks/expected/2026-12-05/`,
see "Baseline and drift" below). Facts about live *data* still come only from the founder's read-only
checks (Q0–Q21, decision pack §5.6); items marked `[needs live DB check]` remain unconfirmed.

## Where the schema lives

| Location | Content | Status |
|---|---|---|
| `supabase/migrations/202612040000_baseline.sql` | Complete `public` schema (23 tables, constraints, indexes, RLS + 44 policies, `my_business_ids`, `rate_limit_hit`, view `client_stats`), btree_gist, 4 storage buckets + 5 storage policies — production **as it was before M1 step 1** | **Baseline.** Describes what is live; never applied to production (see below) |
| `supabase/migrations/2026120412xx_*.sql` | M1 step 1 (no-overlap guard, `rate_limit_hit` lock, `clients.deleted`) | Applied to production 2026-12-05 (log below) |
| `supabase/migrations/202612061200_financial_cancel_void_metadata.sql` (DAT-01 2b) | Nine nullable columns: `rentals.cancel_reason/cancelled_by/cancelled_at`; `expenses` and `traffic_fines` `.voided_at/voided_by/void_reason`. Verify: `supabase/checks/202612061200_financial_cancel_void_metadata.verify.sql` | Applied to production 2026-12-06 (log below) |
| `supabase/migrations/202612081200_sec01a_has_perm.sql` (SEC-01a, PR 3.7) | Functions `has_perm(p_business uuid, p_perm text)` (the permission rule of `src/lib/authz.ts` inside the database: stable, security definer, `search_path = ''`, execute for `authenticated`/`service_role` only) and `role_default_perms(p_role text)` (built-in PDR-0008 role defaults; parity-tested against `permissions.ts`); index `business_memberships_user_id_idx` (#67). No policy uses them yet. Verify: `supabase/checks/202612081200_sec01a_has_perm.verify.sql` · Tests: `supabase/tests/database/040_has_perm.test.sql`, `src/lib/sec01a-parity.test.ts` | Applied to production 2026-12-09 (log below) |
| `supabase/migrations/202612091300_bkg01a_booking_requests.sql` (BKG-01a, PR 3.12) | Tables `booking_requests` (online requests with a short hold, PDR-0007) and `blocked_phones`; columns `businesses.request_hold_hours` (default 6, CHECK 2/6/12/24) and `request_hold_cap` (default 3, CHECK 1–10); functions `create_online_request` (service role only), `approve_online_request`, `decline_online_request`, `release_hold`, `block_phone`, `unblock_phone`, helpers `my_tenant_id`, `normalize_phone`, `booking_hold_until`, `lock_vehicle_for_booking`, `booking_request_conflict`, trigger `booking_requests_tenant_guard`. Used by the app from PR 3.13/3.14 (`bkg01b-requests-server`). Verify: `supabase/checks/202612091300_bkg01a_booking_requests.verify.sql` · Tests: `supabase/tests/database/060_booking_requests.test.sql`, `061_…_qa` · [runbook](runbooks/2026-12-09-BKG-01a-migration.md) | Applied to production 2026-12-09 (log below) |
| `supabase/migrations/202612101200_bkg02_normalize_phone.sql` (BKG-02, PR 3.13/3.14) | `create or replace function normalize_phone` only — the phone rule of `src/lib/phone.ts` (fixes #94: national numbers without their 0 → +383, Albanian `06x` mobiles → +355). No table, policy or grant change. Verify: `supabase/checks/202612101200_bkg02_normalize_phone.verify.sql` (6 rows) · Tests: `supabase/tests/database/062_normalize_phone.test.sql` + `src/lib/phone.test.ts` (same fixture `src/lib/phone.fixtures.json`) · [runbook](runbooks/2026-12-10-BKG-02-normalize-phone.md) | Applied to production 2026-12-09 (log below) |
| `supabase/migrations/202612101300_pay02_recorded_by.sql` (PAY-02, PR 3.9) | Columns `payments.created_by` and `deposit_transactions.created_by` (uuid, nullable, default `auth.uid()`, FK `auth.users(id) on delete set null`). Old rows stay NULL ("unknown"). No policy/function/index change. Verify: `supabase/checks/202612101300_pay02_recorded_by.verify.sql` · Tests: `supabase/tests/database/070_pay02_recorded_by.test.sql`, `src/lib/pay02-recorded-by.test.ts`, `money-actions.test.ts` › PAY-02 · [runbook](runbooks/2026-12-10-PAY-02-migration.md) | Applied to production 2026-12-09 (log below) |
| `supabase/migrations/202612101400_bkg03a_expected_return.sql` (BKG-03a, PR 3.10) | Column `rentals.expected_return_at` (timestamptz, nullable; only used while `open_ended`; NULL = the car stays blocked until returned) + CHECK `rentals_expected_return_after_pickup` (null or > `pickup_at`; added NOT VALID, then validated). `create or replace` of `booking_request_conflict` and `decline_online_request` so an open-ended rental blocks until its expected return instead of always `infinity` (nested CASE: `greatest(NULL,x)` is `x`). **`rentals_no_overlap` is not touched** (BKG-03b / 3.11 replaces it later, only after the founder's count is 0). Apply BEFORE deploying the BKG-03a app. Fingerprint vs `2026-12-09c`: F1 +1, F2 +1, F5 two definitions change. Verify: `supabase/checks/202612101400_bkg03a_expected_return.verify.sql` · Tests: `supabase/tests/database/080_bkg03a_expected_return.test.sql`, `src/lib/bkg03a-open-ended.test.ts`, `veh00a-actions.test.ts` › BKG-03a · [runbook](runbooks/2026-12-10-BKG-03a-migration.md) | **Not applied** (founder applies; pgTAP 080 written, not run here) |
| `supabase/checks/fingerprint.sql` + `expected/2026-12-10/F1–F7.csv` (all re-captured 2026-12-10 after BKG-03a; earlier: F1, F2, F5 2026-12-09 after BKG-02 + PAY-02; F3, F4, F6 from 2026-12-09b; F7 unchanged since 2026-12-05) | Read-only catalog fingerprint and production's result | The yardstick CI compares against |
| `supabase/checks/fingerprint-allowlist.json` | Reviewed list of Supabase-platform differences the comparison ignores (each with a reason) | Changes need TL + Backend review |
| `supabase/schema.sql`, `supabase/*.sql` (root), un-timestamped `supabase/migrations/*.sql` (26 files) | Legacy SQL (fails on an empty DB, unordered, hidden dependencies) | **Superseded by the baseline — do not run.** Kept as history until the founder approves moving them to `supabase/archive/` (ADR-0001 §6). The Supabase CLI skips them (file names have no timestamp) `[assumption — confirmed by the first db.yml run]` |

## Core tables (from repo SQL + code)

| Table | Purpose | Key columns / notes |
|---|---|---|
| `businesses` | Tenant | `owner_id`, `slug` (unique, public URL), `currency` (EUR), `timezone` (default Europe/Tirane, **unused in logic**), deposits/marketing toggles, fiscal fields, `google_review_url`, revenue goal |
| `business_memberships` | User ↔ business with role | `role` owner/manager/staff, `permissions` jsonb overrides, profile fields; unique (business_id, user_id) |
| `role_permissions` | Per-business defaults for manager/staff | jsonb permissions |
| `vehicles` | Fleet | prices in cents (daily + tiers), `status` (stored; mutated as a side effect), `photos` jsonb (public URLs), `documents` jsonb (private paths), `archived` |
| `clients` | Renters | identity/licence numbers, `documents`, notes, `deleted` (soft-delete flag, since 2026-12-05) |
| `rentals` | Reservation → rental | `status` RESERVED/ACTIVE/COMPLETED/CANCELLED, `source` manual/online, `approved`, `open_ended`, `pickup_at`/`return_at` timestamptz, `cancel_reason`/`cancelled_by`/`cancelled_at` (DAT-01 2b), `daily_rate_cents`, `total_cents`, `paid_cents` (cached), `deposit_cents`, `extras` jsonb snapshot, handover/return fields, reminder stamps, invoice no. |
| `payments` | Money ledger | `kind` payment/refund/adjustment, `amount_cents`, `method`, `paid_at` (date the money changed hands; user may back-date), `created_by` (PAY-02: who recorded it, filled by the DB default `auth.uid()`; NULL = unknown; time of entry is in `audit_log`), FK rental **on delete cascade** |
| `deposit_transactions` | Deposit returns/deductions | `created_by` (PAY-02, as on `payments`), FK rental on delete cascade |
| `price_rules`, `promo_codes`, `rental_extras` | Pricing & marketing | `price_rules`/`promo_codes` SQL first written in the baseline (from the live capture) |
| `maintenance_blocks` | Car unavailable for service | SQL first written in the baseline; **not** part of the overlap constraint |
| `rental_conditions` | Pickup/return condition reports | SQL first written in the baseline; unique (rental_id, phase) |
| `expenses`, `traffic_fines`, `leads`, `reviews` | Finance & growth | `expenses`/`traffic_fines`: never deleted — voided (`voided_at`, `voided_by`, `void_reason`, DAT-01 2b); every total/list sum excludes voided rows (`src/lib/void.ts`); the export keeps them |
| `audit_log`, `email_log`, `rate_limits`, `trusted_devices`, `login_locations` | Platform | |
| view `client_stats` | Per-client aggregates | `security_invoker = on` |
| `booking_requests` (BKG-01a, applied 2026-12-09) | Online requests (PDR-0007): its own state, never a rental | `status` pending/approved/declined/expired/cancelled (expired is **calculated**: pending and `hold_until <= now()`), `hold_until` (null = stored without a hold, `no_hold_reason` phone_limit/business_cap), `quote` jsonb snapshot (incl. `price_rule`) + `quoted_total_cents`, `phone_normalized`, `client_id` (set if the phone matched; re-resolved on approval), `rental_id` (after approval, unique), `decided_by/at`, `decline_kind` owner/walk_in, `client_ip_hash`. FKs `on delete restrict`. Read: members with Rentals; no write policy (functions only); anon no privilege |
| `blocked_phones` (BKG-01a, applied 2026-12-09) | Numbers whose web requests a business refuses | `phone_normalized`, `blocked_by/at`, `unblocked_by/at` (unblock keeps the row). Read: owner/manager; writes via `block_phone`/`unblock_phone` |

**Invariants intended by the design:**
- `rentals_no_overlap`: exclusion constraint on (vehicle, `tstzrange(pickup, return)`) where status
  in (ACTIVE, RESERVED) — **live since 2026-12-05** (202612041200; fingerprint F2). Back-to-back allowed
  (`[)` range). Open-ended rentals (empty range) are not yet covered (BKG-03).
- Money in integer cents. Balance = `total_cents − paid_cents` (derived in app).

## Storage

Buckets (live, F7; none has a size limit or MIME restriction):

| Bucket | Public | Policies on `storage.objects` (F4) | Access path |
|---|---|---|---|
| `site` | yes | `public read site` (SELECT, PUBLIC) | logos, car photos; writes via service role |
| `avatars` | yes | `avatars_read` (SELECT, PUBLIC); `avatars_insert/update/delete` (authenticated, own folder `<uid>/…`) | team member photos |
| `client-docs` | no | none | service role only (server actions + signed URLs) |
| `vehicle-docs` | no | none | service role only (server actions + signed URLs) |

## Migration process

1. New migrations: `supabase/migrations/YYYYMMDDHHMM_description.sql`, forward-only, idempotent,
   one change per file, header with purpose / dependencies / verification query / rollback notes
   (ADR-0002). Each new table ships with RLS enabled and its own explicit policies (no catalog loops).
2. CI (`.github/workflows/db.yml`) rebuilds an empty local Supabase (Postgres 17) from all timestamped
   files and compares the fingerprint with production's capture. A PR that changes the structure must
   either keep the comparison green or come with a **new expected capture** after the founder has
   applied it (re-run `fingerprint.sql`, new folder `expected/<date>/`, update `EXPECTED_DIR` in db.yml).
3. Read-only verification scripts live in `supabase/checks/`.
4. The founder applies migrations to production (SQL editor + a log line below); agents never run SQL
   against production.

## Baseline and drift (FND-01)

**What the baseline is.** `202612040000_baseline.sql` reconstructs production's structure on
2026-12-04 **before** the three step-1 files (plan decision D-2). It was written from the repo SQL
where that matched production and from the live catalog capture where the repo had nothing. Because
its timestamp sorts before `202612041200…1202`, those three files replay on top of it unchanged, and
**baseline + step 1 = production after step 1**.

**How it was proven.** The founder ran the seven read-only fingerprint queries on production on
2026-12-05, after step 1 (`supabase/checks/expected/2026-12-05/F1–F7.csv`). Locally (PGlite,
Postgres 17.5, with stand-ins for Supabase's roles, `auth`, `storage` and default privileges) the
baseline + step-1 files reproduce F1–F4 exactly (279 table/column rows, 69 constraints, 54 indexes,
49 policies incl. storage) and every row for our own objects in F5–F7 (functions, view, privileges,
btree_gist, buckets). The remaining differences are Supabase-platform objects on the allow-list. The
CI run against the real Supabase CLI image is the acceptance gate (`db.yml`, report-only until green).

**It is never applied to production.** It is recorded below as "already applied (describes
production)". If it were run there by mistake it would change nothing: every statement is
create-if-missing, and the pre-step-1 `rate_limit_hit` grants are only issued when the function is
created by the file itself (checked locally by applying everything twice).

**Expected fingerprint:** `supabase/checks/expected/2026-12-05/` (captured after step 1). Refresh it
whenever production's structure changes.

**Pending migrations and db.yml (how we handle the gap).** A new migration is rebuilt by CI before the
founder has applied it, so the comparison shows its objects as "only in rebuilt". We do **not**
allow-list our own objects and do **not** edit the expected files by hand (they must stay a real
production capture). Instead: (1) the PR's db.yml run is expected to show *exactly* the new
migration's rows and nothing else — that run is the rehearsal (it proves the file applies on an empty
database on top of everything else); (2) the founder applies the file and re-captures only the queries that change (usually F1);
(3) the capture goes into `expected/<date>/` and `EXPECTED_DIR` moves to it, after which db.yml is
green again. Example: `202612061200` adds exactly 9 F1 rows (3 columns × 3 tables, appended after
each table's last column); no F2–F7 change is expected (no constraint, index, policy, function,
grant or bucket). `202612081200` (SEC-01a) adds exactly 5 rows: F3 +1 (`business_memberships_user_id_idx`,
rows 54→55), F5 +2 and F6 +2 (`has_perm`, `role_default_perms`; rows 21→23 and 33→35); F1, F2, F4,
F7 unchanged (local PGlite rebuild 2026-12-08, applied twice; CI run on the PR is the gate). Until
the founder applies it and re-captures F3/F5/F6, db.yml's comparison on that PR shows these 5 rows
and nothing else (TODO next to `EXPECTED_DIR` in db.yml). `202612091200` (VEH-00b) adds exactly 6
rows: F5 +3 and F6 +3 (`record_handover`, `record_return`, `use_promo_code`; rows 23→26 and 35→38);
F1, F2, F3, F4, F7 unchanged (local PGlite rebuild 2026-12-09 against `expected/2026-12-09`, applied
twice: exactly these 6 unexplained rows). Until the founder applies it and re-captures F5/F6, db.yml
shows these 6 rows and nothing else.

`202612091300` (BKG-01a) adds exactly **106 rows**, all "only in rebuilt": F1 +41 (2 `businesses`
columns; `booking_requests` table + 29 columns; `blocked_phones` table + 8 columns), F2 +29, F3 +7,
F4 +2, F5 +13 (12 functions + 1 trigger), F6 +14 (12 functions + 2 tables); F7 unchanged (local
PGlite rebuild with/without the file, 2026-12-09, applied twice). Counts are relative: if VEH-00b
(`202612091200`) is applied in the same sitting, its rows add on top. `EXPECTED_DIR` stays at
`2026-12-09` until the founder applies and re-captures F1–F6.
**One sitting, one PR (decision 2026-12-09):** VEH-00b and BKG-01a ship together on
`veh00b-rental-functions`; the founder applies VEH-00b then BKG-01a and re-captures F1–F6 once
([combined guide](runbooks/2026-12-09-VEH-00b-BKG-01a-sitting.md)). Combined: **+112 rows** —
F1 +41 (288→329), F2 +29 (69→98), F3 +7 (55→62), F4 +2 (49→51), F5 +16 (23→39), F6 +17 (35→52), F7
unchanged (local PGlite rebuild with both files, 2026-12-09). The PR merges only after both are
applied and the new `expected/<date>/` is committed with `EXPECTED_DIR` moved.

`202612101300` (PAY-02) adds exactly **4 rows**, all "only in rebuilt", relative to `2026-12-09b`:
F1 +2 (`deposit_transactions.created_by` item 8, `payments.created_by` item 9; rows 329→331 if applied
alone), F2 +2 (`deposit_transactions_created_by_fkey`, `payments_created_by_fkey`; rows 98→100);
F3–F7 unchanged (local PGlite rebuild with/without the file against `expected/2026-12-09b`, applied
twice, 2026-12-10: exactly these 4 rows). If `202612101200` (BKG-02) is applied in the same sitting,
its rows add on top. The app does not depend on the order (missing column → "—").

### Who recorded a money line (PAY-02)
- `payments.created_by` / `deposit_transactions.created_by` are filled by the **column default**
  `auth.uid()`. Every insert today is in `src/app/(app)/rentals/actions.ts` (createRental, recordPayment,
  recordRefund, moveDeposit) with the session client — pinned by a static scan and behaviour tests. A
  service-role insert would store NULL unless it passes `created_by` explicitly (review rule).
- **Known limit (#95):** a default is not a guarantee; a member calling the API directly can send another
  member's id. Close in SEC-01b/01c: INSERT policy `with check (created_by = (select auth.uid()))` on
  both tables (pgTAP 070 P6 pins today's behaviour; flip it then).
- FK `on delete set null` (plan row 3.9): deleting a login keeps the money line and makes it "unknown".
  The app never deletes a login with history (removing a member deletes only the membership row; the
  page then shows "a former team member"). DAT-01 2b's `cancelled_by`/`voided_by` have no FK — a
  deliberate difference.

### Online requests in the database (BKG-01a, PDR-0007)
- **One lock per car** (D3-6): `public.lock_vehicle_for_booking(vehicle_id)` =
  `pg_advisory_xact_lock(hashtextextended('menaxhorentin:vehicle:' || id, 0))`. Taken by
  `create_online_request` and `approve_online_request`; **any later database function that creates a
  rental (VEH-00b, 3.11) must take the same one.** `create_online_request` (and `block_phone`) first
  take a per-business lock (`'menaxhorentin:booking-requests:business:' || id`) so the per-phone limit
  and the business cap are exact.
- **Global lock order (every database function, now and later): business lock → car lock → row
  locks** (`select … for update` / updates). Never the other way round, so no two functions can deadlock.
  `approve_online_request` therefore reads the request's car without a lock, takes the car lock, then
  locks the request row and checks its car is unchanged (QA R-1). `decline_online_request` /
  `release_hold` lock rows only; `block_phone` takes the business lock, then updates rows.
- **Availability rule** (`booking_request_conflict`): open rentals (ACTIVE/RESERVED; open-ended =
  from pickup to infinity, ADR-0005), maintenance blocks on Europe/Tirane local days (inclusive),
  other **live** holds (`status = 'pending' and hold_until > now()`). `[)` ranges: back-to-back allowed.
  Holds are **not** in `rentals_no_overlap`: the office can always book over a hold (PDR-0007 §2).
- **Policies without per-row `has_perm`:** `business_id = (select my_tenant_id()) and (select
  has_perm(my_tenant_id(), 'x'))`. `my_tenant_id()` = has_perm's tenant rule (one membership, or the
  `owner_id` fallback; two memberships → null). SEC-01b can reuse this pattern.
- **Phone key** `normalize_phone()` (rule replaced by BKG-02, `202612101200`): `+<digits>`; `+…` kept;
  `00` → `+`; a single leading `0`: 10 digits starting `06` → `+355` (Albanian mobile), otherwise
  `+383`; no `+`/`00`/`0`: exactly 8 digits → `+383` (Kosovo number without its 0, #94), 9 digits
  starting `6` → `+355`, otherwise international as typed; a trunk `0` after 383/355 is dropped only
  before a non-zero digit; result 8–15 digits (idempotent). Spaces around are trimmed, tabs are not.
  `src/lib/phone.ts` gives identical results — parity: `src/lib/phone.fixtures.json` read by
  `phone.test.ts` and embedded in pgTAP `062` (vitest fails if the copy drifts). Known limit:
  Albanian **landlines** typed locally (`04…`) read as Kosovo; such customers type `+355`.
- **App side (PR 3.13/3.14, `bkg01b-requests-server`):** the public site calls
  `create_online_request` with the service key (business from the slug, PRC-00 quote unchanged,
  pickup 09:00 / return 18:00 on the Tirane clock, `p_client_ip_hash` = HMAC-SHA256 of the IP) and
  never creates rentals/clients or counts the code. The public page shows live holds (car + dates
  only). Back office: `approveOnlineRequest` / `declineOnlineRequest` / `releaseRequestHold`
  (`requests.decide`), `blockRequestPhone` / `unblockPhone` (`manager`), all through the functions
  above; office `createRental` warns on a live hold and then calls `decline_online_request(…, true)`
  in a separate call (separate transaction: no lock cycle with approval). Hold settings
  (`updateRequestHoldSettings`, owner/manager) write the two `businesses` columns with the master
  key scoped to the caller's business, because `businesses` UPDATE RLS is owner-only (#61).
- **Promo codes** are counted in `approve_online_request` (atomic `used_count + 1`; #87 and the race
  #20 for this path); if the code ran out meanwhile, the quoted price is honoured and
  `promo_over_limit: true` is returned.
- All decision functions return `jsonb {ok, code, …}` instead of raising, so the app can show the
  PDR-0007 messages; an id of another business answers `not_found`.

### Rental write functions (VEH-00b, applied 2026-12-09)
- `public.record_handover(business, rental)`, `public.record_return(business, rental, km)`,
  `public.use_promo_code(business, code)` — `security definer`, `search_path = ''`. Each first checks
  `has_perm(<business argument>, 'rentals')` (constant arguments: once per call), then that the
  rental/code belongs to that business (`id` AND `business_id` in every statement). Handover/return
  only for an open rental (RESERVED/ACTIVE; else 55000). Return: open-ended total = max(1, UTC
  calendar days) × day price + stored extras (same as `rentalDays`/`extrasSum`); the rental's own
  car km only goes **up**. Promo: one `update … where used_count < max_uses` (no lost update, never
  above the limit, #20); `false` = used up.
- EXECUTE: `authenticated` only for handover/return; `use_promo_code` also `service_role` (public
  booking site; recognised inside by `current_setting('role') = 'service_role'`, which PostgREST
  sets from the verified key — a signed-in user cannot switch to that role). Revoked from PUBLIC/anon.
- App: `src/lib/rental-functions.ts` (SQLSTATE → toast/message). **No fallback** to direct writes:
  the app change merges only after the migration is applied (runbook 2026-12-09-VEH-00b-migration.md).
- The code is counted **before** the booking is saved (claim first): if the save then fails, that one
  use stays counted (the counter can be one too high, never too low; never more discounts than allowed).

### Permission rule in the database (SEC-01a)
- `public.has_perm(business, perm)` mirrors `decide()` in `src/lib/authz.ts` cell for cell: tenant =
  every membership row of `auth.uid()` (two businesses → no), `owner_id` fallback only without a
  membership; owner → every known item; `owner`/`manager` by role only (overrides never read);
  sections: override → the business's `role_permissions` row (complete list, missing = off) →
  built-in; switches: parent section first, then override → row (missing key falls through) →
  built-in; malformed data → no; unknown permission (incl. `calendar`, `self`) → no.
- Built-in defaults live in `public.role_default_perms()` (an immutable function, not a table: they
  change only through a reviewed migration, nobody can edit them through the API, and there is no
  table needing its own RLS). Per-business changes stay in `role_permissions`.
- Changing the rule means changing **both** `authz.ts`/`permissions.ts` and a new migration; the
  Vitest parity test and the pgTAP matrix fail otherwise.
- **For SEC-01b (performance note):** `(select public.has_perm(<constant>, 'x'))` is evaluated once
  per query (InitPlan). With a row column as argument, e.g. `(select has_perm(business_id, 'x'))`,
  the sub-select is correlated and runs **once per row** (two small indexed look-ups each). 01b
  should compare against the caller's single tenant instead (e.g. `business_id in (select
  my_business_ids())` plus a business-free form of the check) and keep the explain test from plan §5.

### Drift: production had it, the repo did not → **kept** (now in the baseline)
| Item | Decision |
|---|---|
| Tables `price_rules`, `promo_codes`, `maintenance_blocks`, `rental_conditions` (columns, PK/UNIQUE/CHECK, FKs, 8 indexes, `own …` + `members_access` policies) | Keep — written from the capture |
| Columns `rentals.promo_code`, `rentals.discount_cents`; `vehicles.weekly_price_cents`, `monthly_price_cents`, `insurance_expiry`, `registration_expiry`, `inspection_expiry`, `service_due` | Keep |
| Column order of every table (production's order, from columns added over time) | Keep (baseline uses production's order) |
| `my_business_ids()` executable by `anon` (repo granted `authenticated` only; platform default privileges added `anon`/`service_role`) | Keep for now; harmless (returns nothing without a login); tighten with SEC-01 |
| Table/view privileges: `anon`, `authenticated`, `service_role` have all privileges on every table and the view (platform defaults) | Keep (RLS is the barrier); privilege review with SEC-01 |

### Drift: the repo had it, production did not
| Item | Decision |
|---|---|
| `rentals_no_overlap` (schema.sql, `no_overlap_guard.sql`) | Fixed forward by `202612041200` (live 2026-12-05) |
| `clients.deleted` used by the app, no SQL | Fixed forward by `202612041202` |
| Nothing else: every other object in the legacy SQL exists live with the same definition | — |

### Security and integrity findings seen in the capture (fix in follow-up migrations, not in the baseline)
Tracked for `known-issues.md` by the orchestrator; summary: duplicate legacy owner policies (role
PUBLIC) next to `members_access`; `members_access` is FOR ALL on money tables and on `email_log`;
`own businesses` FOR ALL lets an owner delete the business through the API, cascading to all
rentals/payments; `ON DELETE CASCADE` from rentals to payments/deposits/conditions; `role_perms_read`
targets PUBLIC; anon has full table privileges by default (incl. TRUNCATE); public buckets have
list-all SELECT policies; no size/MIME limits on any bucket; missing indexes (`rentals.client_id`,
`business_memberships.user_id`, `rental_extras.business_id`, `payments.business_id`,
`traffic_fines.rental_id/vehicle_id`); duplicate index `idx_businesses_slug`; no CHECK constraints on
status/kind/amount columns; no `updated_at` triggers.

## Applied migrations log

One line per migration file applied to **production** (ADR-0002: SQL editor + a log line per file,
until the founder opts for the CLI). "Verification result" = the outcome of the read-only query in
the file's header. Apply guide for the first batch:
[runbook 2026-12-04](runbooks/2026-12-04-m1-step1-urgent-fixes.md).

| File | Applied on | By | Verification result |
|---|---|---|---|
| `supabase/migrations/202612040000_baseline.sql` (FND-01) | — **not applied**: describes production as of 2026-12-04 (before step 1); recorded as already applied | n/a | Fingerprint vs `expected/2026-12-05`: local PGlite harness matches (allow-listed platform rows only); CI `db.yml` run pending |
| `supabase/migrations/202612041200_add_rentals_no_overlap.sql` (BKG-00) | 2026-12-05 | founder (SQL editor) | founder reported all three runs and checks successful |
| `supabase/migrations/202612041201_lock_rate_limit_hit.sql` (SEC-08) | 2026-12-05 | founder (SQL editor) | founder reported all three runs and checks successful |
| `supabase/migrations/202612041202_add_clients_deleted.sql` (DAT-02) | 2026-12-05 | founder (SQL editor) | founder reported all three runs and checks successful |
| `supabase/migrations/202612061200_financial_cancel_void_metadata.sql` (DAT-01 2b) | 2026-12-06 | founder (SQL editor) | founder reported apply and verification (9 rows) successful; F1 re-captured: rows=288, exactly the 9 new columns added ([runbook](runbooks/2026-12-06-DAT-01-2b-migration.md)) |
| `supabase/migrations/202612081200_sec01a_has_perm.sql` (SEC-01a) | 2026-12-09 | founder (SQL editor) | founder reported apply and verification (5 rows, all present, anon_exec false) successful; F3 rows=55, F5 rows=23, F6 rows=35 — exactly the 5 new objects added ([runbook](runbooks/2026-12-08-SEC-01a-migration.md)) |
| `supabase/migrations/202612091200_veh00b_rental_functions.sql` (VEH-00b) | 2026-12-09 | founder (SQL editor), one sitting with BKG-01a, before the app PR merged | founder reported apply and verification (3 rows as expected) successful; see the BKG-01a row for the combined re-capture |
| `supabase/migrations/202612091300_bkg01a_booking_requests.sql` (BKG-01a) | 2026-12-09 | founder (SQL editor), after VEH-00b | founder reported apply and verification (13 rows, all ok) successful; F1–F6 re-captured once: F1 329, F2 98, F3 62, F4 51, F5 39, F6 52 — exactly the 112 new rows, nothing else changed (`expected/2026-12-09b`) |
| `supabase/migrations/202612101200_bkg02_normalize_phone.sql` (BKG-02) | 2026-12-09 | founder (SQL editor), one sitting with PAY-02, before the app PR merged | founder reported done ([one-sitting guide](runbooks/2026-12-10-BKG-02-PAY-02-one-sitting.md)); F5 rows=39, exactly one row (`normalize_phone`) changed |
| `supabase/migrations/202612101300_pay02_recorded_by.sql` (PAY-02) | 2026-12-09 | founder (SQL editor), after BKG-02 | founder reported done; F1 rows=331 and F2 rows=100 — exactly the 2 new columns and 2 new foreign keys, nothing else changed (`expected/2026-12-09c`) |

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

_Owner: Technical Lead (with Backend Engineer) · Last reviewed: 2026-12-05 (FND-01 baseline)_
