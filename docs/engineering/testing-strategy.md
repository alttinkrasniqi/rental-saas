# Testing strategy

**Current state (2026-12-08):** Vitest unit tests for `src/lib` and repository guards run in
`.github/workflows/ci.yml` (FND-02 phase 1). `.github/workflows/db.yml` rebuilds the schema from
`supabase/migrations/` and compares it with production (FND-01, blocking), then runs the **database
tests** below (FND-02 phase 2, PR 3.1), and a second job `rls-api` runs the **real-login tests**
(PR 3.2). Both are **blocking** since PR 3.2 (pgTAP was report-only in 3.1). No end-to-end tests
yet. (History: on 2026-12-03 there were no tests and no CI.)

## Database tests (FND-02 phase 2) — how they work

- **Seed** `supabase/tests-seed/` (never a migration, never production): `00_guard` refuses to run if
  any business slug is not `test-…` or any auth user is not `@example.test`; `10_helpers` creates
  schema `tests` (impersonation `tests.act_as()`, `tests.probe()` = run one statement as an actor and
  roll it back, `tests.isolation_matrix()`); `20_users` = 7 minimal `auth.users` rows (cannot log in);
  `30_data` = businesses `test-a`/`test-b` with a row in every business table.
- **Tests** `supabase/tests/database/*.test.sql` (pgTAP, each file rolls back):
  `001` RLS on every table (#65) · `010` tenant isolation A↔B, outsider, anon, with a positive
  control per actor (972 assertions) · `020` what an agent/owner can do **today** — lines starting
  `KNOWN ISSUE` pass while the gap exists and **must be flipped by the fixing PR** (SEC-01, DAT-01,
  3.18), plus the pinned policy list per table · `030` regressions (no-overlap 23P01, back-to-back,
  rate limiter locked, step-1/DAT-01 columns, `my_business_ids()`).
- **Personal-data guard** `scripts/db/check-test-seed.mjs` (blocking; tested by
  `src/lib/test-seed-guard.test.ts`).
- **Run locally** (Docker + Supabase CLI): `supabase db start` then `npm run db:test`.
- **Finding pinned in `010`:** foreign-key checks ignore RLS, so a member of A who knows an id of B's
  car/client/rental can attach A's rows to it today (known issue #17; flips with 3.18 composite FKs).

## Real-login tests (FND-02 phase 2b, PR 3.2)

pgTAP simulates a signed-in user with `set_config`; these tests use the **real path**: password
sign-in through Auth → access token → PostgREST with the anon key → `auth.uid()` → RLS.

- **Users** `scripts/db/seed-auth-users.mjs` creates the same 7 `@example.test` users (fixed UUIDs of
  `tests.fixed_uid`) through the local Auth admin API, with a random password generated per CI run
  (masked, never printed or stored). Refuses any non-localhost URL. Run it **before** the seed SQL.
- **Tests** `tests/db/rls-api.test.ts` (Vitest, own config `vitest.db.config.mts`; `npm test` does not
  pick them up): owner-a / owner-b see only their own rentals and clients (positive control) and
  nothing of the other business, even by id; outsider and a signed-out client read 0 rows in every
  business table; agent-a records a payment (stays allowed) and deletes it — **`KNOWN ISSUE P0-1 (#1)`,
  flipped by SEC-01**, same label as pgTAP `020`; agent-a cannot write a payment into B (42501);
  expired, garbage, wrong-secret and tampered tokens get 401 (with positive controls).
- **CI** job `rls-api` in `db.yml`: `supabase start` with only db + auth + rest (+ gateway, storage);
  the `-x` names are taken from the CLI's own `--help`. Blocking.
- **Run locally** (Docker + Supabase CLI): `supabase start`; set `SUPABASE_API_URL`,
  `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY`, `SUPABASE_JWT_SECRET` from `supabase status` (local demo
  values) and any `TEST_USER_PASSWORD` (12+ chars); `node scripts/db/seed-auth-users.mjs`; apply
  `supabase/tests-seed/*.sql` with psql (as in `npm run db:test`); `npm run test:db-api`.

## Pyramid (proposed by QA, accepted as direction; ADR-0008 pending)

| Level | Tool | Scope |
|---|---|---|
| Unit | **Vitest** | `src/lib` pure logic: pricing, availability, promo, extras, loyalty, permissions, format, time |
| Database / RLS | **Supabase CLI local stack + pgTAP** (`supabase test db`), reusing the impersonation pattern from `staff_rls_verify.sql` | tenant isolation, role permissions, constraints (no overlap), ledger functions |
| Integration | Vitest against extracted server logic (not mocking Next) | server-side pricing/booking/payment functions |
| End-to-end | **Playwright** on `next build && next start` + local Supabase with seed (owner, staff, business A/B) | smoke of core journeys |

Precondition for DB and E2E tests: **reproducible schema** (baseline migration, backlog P0).

## First 15 test cases (QA proposal)

| ID | Area | Scenario | Expected |
|---|---|---|---|
| T01 | Availability | Return 10:00 = next pickup 10:00 | Allowed |
| T02 | Availability | Concurrent overlapping inserts | 23P01 caught → friendly error |
| T03 | Availability | Cancelled/completed rental on same dates | Does not block |
| T04 | Availability | Public booking over a maintenance block | Rejected |
| T05 | Pricing | `bestPrice` at 6/7/8/29/30/31 days with tiers | Cheapest combination, integer cents |
| T06 | Pricing | Same car+dates, back office vs public site | Identical total |
| T07 | Pricing | Staff posts tampered total | Recomputed or rejected |
| T08 | Payments | Two concurrent €50 payments | `paid_cents` = Σ payments = €100 |
| T09 | Payments | Refund > paid; delete rental with payments | Rejected / history kept |
| T10 | Time | 2026-03-29 09:00 (DST), server UTC, business Europe/Belgrade | Stored 07:00Z |
| T11 | Isolation (pgTAP) | User A select/update/delete B's rentals, payments, clients | 0 rows / denied — `supabase/tests/database/010_tenant_isolation.test.sql` |
| T12 | Staff RLS (pgTAP) | Staff without finance reads payments / deletes vehicle | Denied (**fails today**; today's behaviour pinned as `KNOWN ISSUE P0-1` in `020_current_staff_powers.test.sql`) |
| T13 | Staff actions | Staff calls finance/cars Server Action directly | FORBIDDEN |
| T14 | Export | Staff GET `/export` and CSV payments | 403 / redirect |
| T15 | Online booking | Same phone books twice; unapproved request | One client; car status unchanged |

Domain edge cases always considered: open-ended rentals, partial payments, deposits on/off,
DST (last Sunday of March/October), midnight boundaries, SQ copy present, 360px width.

## CI pipeline (GitHub Actions, on PR — proposal)

1. checkout · setup-node (cache) · `npm ci`
2. `npx tsc --noEmit` (report-only → blocking once at zero)
3. `npm run lint`
4. `npx vitest run`
5. Supabase CLI: `supabase start`, apply migrations in order, `supabase test db`
6. `next build`
7. Playwright smoke vs `next start` (upload traces)
8. Guard: fail on merge markers / `.env` files

Cost note: GitHub Actions minutes and a scratch Supabase project — founder decision.

## Before turning off `ignoreBuildErrors`

`tsc --noEmit` at zero errors (each investigated, not silenced with `any`); Supabase types
generated from the reproducible schema; lint passing or baselined; CI blocking on tsc, lint, tests.

## QA evidence rules

Only executed checks count. QA reports (`docs/quality/qa-reports/`) list what was run, output,
and what was **not verified** (no DB, no running app) — never "passed" by inspection.

_Owner: QA Engineer · Last reviewed: 2026-12-08_
