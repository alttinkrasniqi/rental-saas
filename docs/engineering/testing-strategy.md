# Testing strategy

**Current state (verified 2026-12-03):** no test runner, no test files, no CI (`.github/` absent),
`next.config.mjs` ignores TypeScript and ESLint errors at build. The local `node_modules` is
incomplete (no `.bin`), so nothing can be run locally until `npm ci` is done. Note: running `tsc`
rewrites the tracked `tsconfig.tsbuildinfo` — untrack it or restore it after local checks.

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
| T11 | Isolation (pgTAP) | User A select/update/delete B's rentals, payments, clients | 0 rows / denied |
| T12 | Staff RLS (pgTAP) | Staff without finance reads payments / deletes vehicle | Denied (**fails today**) |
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

_Owner: QA Engineer · Last reviewed: 2026-12-03_
