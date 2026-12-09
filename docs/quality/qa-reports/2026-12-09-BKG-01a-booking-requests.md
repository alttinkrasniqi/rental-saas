# QA report: BKG-01a — online booking requests with a short hold (database part)

- **Date:** 2026-12-09 · **QA:** Teuta (qa-engineer) · **Branch:** `bkg01a-booking-requests` @ `f2462bb` (PR 3.12), QA commits on top
- **Read:** PDR-0007 incl. "Founder addendum (2026-12-08, F1)", M1-step3-plan rows 3.12–3.15, D3-5, D3-6, §4.3,
  ADR-0003/0005/0006, `database.md`, runbook `docs/engineering/runbooks/2026-12-09-BKG-01a-migration.md`, the
  commit message (handoff), `git diff origin/main...HEAD` (9 files), VEH-00b branch (`veh00b-rental-functions`) for interaction.
- **Scope:** migration `202612091300_bkg01a_booking_requests.sql` (2 tables, 2 `businesses` columns, 12 functions,
  1 trigger, 2 policies, grants), verify script, pgTAP file, the edits to `010`/`040`, runbook, docs.
- **Verdict: Pass with known issues.** No P0/P1. One P2 data-quality defect in the phone key (logged #94, fix in 3.14
  before the app uses it), one P2 merge-order item (VEH-00b's `050` test pins 44 policies — fails once this PR is in;
  whichever PR merges second must update it), two P3 doc/wording items fixed by QA. Tenant isolation, roles, founder
  safeguards, locking order, approval re-check, 23P01 handling, grants and `search_path` hygiene all confirmed by test.
  Live database, real pgTAP and truly concurrent sessions **not verified**.

## Environment

Windows 10, Node, Vitest 4.1.12, PGlite 0.3.16 (Postgres 17 in-process) with Supabase stand-ins (roles anon /
authenticated / service_role, `auth.uid()` from JWT claims, storage stubs) and a **minimal pgTAP shim** (`plan`, `ok`,
`is`, `finish`) — the same scratch harness the implementer used (`scratchpad/pglite/bkg01a-harness.mjs`, not committed).
No Docker daemon, no Supabase CLI, no `psql`, no live database, no running app. Single connection only.

## Gates (run by QA)

| Gate | Command | Result |
|---|---|---|
| Unit tests | `vitest run` (repo's `npm test`) | 45 files, **1363 passed, 7 expected fail** |
| Action guards | `node scripts/check-authorize.mjs --strict` | exit 0 — 97 entry points, missing 0, mismatch 0 |
| No financial delete | `node scripts/check-no-financial-delete.mjs` | exit 0 |
| Merge markers | `node scripts/check-merge-markers.mjs` | exit 0 |
| Test-seed personal data | `node scripts/db/check-test-seed.mjs` | exit 0 — 13 files, synthetic only (after QA file) |
| DB tests, this branch | harness, all files | 001: 3/3 · 010: 972/972 · 020: 45/45 · 030: 19/19 · 040: 735/735 · **060: 163/163** · **061 (QA): 50/50** |
| Verify script | harness `--sql` with `supabase/checks/202612091300_…verify.sql` | **13 rows, all `ok = true`** |
| Fingerprint delta | `bkg01a-fp.mjs` with vs without `202612091300`, `--twice` | F1 +41, F2 +29, F3 +7, F4 +2, F5 +13, F6 +14, F7 0 = **+106** (plus each `~END` trailer); applied twice without error |
| Trial merge with VEH-00b | `git merge-tree HEAD veh00b-rental-functions` → harness | code merges cleanly (doc conflicts only in `database.md`, `known-issues.md`); 060 163/163, 061 50/50; **050 (VEH-00b) 66/67 — R5 "public still has 44 policies" have 46** (D-2) |
| Mutation check | weakening edits to a scratch copy of the migration: (a) policy has_perm → `true` + phone limit 3; (b) tenant trigger on INSERT only + no 23P01 handler | (a) 060 fails (S5, S6, S8 "Rentals off", S9 among others); (b) 061 fails Q3 ×4 and Q5 |

## Test cases

`060` = implementer's file (163, renamed from `050`); `061` = QA gap file (50). Status = confirmed by test unless noted.

| ID | Area | Check | Evidence | Status |
|---|---|---|---|---|
| T1 | RLS | Both tables RLS on; exactly one SELECT policy each, for `authenticated`; no write policy; no policy names anon | 060 S0; 061 Q1-7 | Pass |
| T2 | RLS pattern | Policy = `business_id = (select my_tenant_id()) and (select has_perm(my_tenant_id(), 'x'))` — constant args, initplan (once per query) | 060 S0 qual text; code inspection | Pass (plan shape not EXPLAINed — needs live DB) |
| T3 | Tenant rule | `my_tenant_id()` = has_perm's rule; user in two businesses → null, reads 0 rows, approve `forbidden` | 061 Q4 | Pass |
| T4 | Isolation | Owner/manager/agent of B see none of A's requests/blocked phones; outsider 0; anon 42501; Rentals off → 0; blocked phones only owner/manager | 060 S8 | Pass |
| T5 | Writes | authenticated cannot INSERT/UPDATE/DELETE either table (42501); anon has no privilege | 060 S0/S8 | Pass |
| T6 | Tenant guard | Even service role: B's car on insert; B's car/client/rental/business on **update** → 23514 | 060 S8; 061 Q3 | Pass |
| T7 | FKs | All 5 FKs `on delete restrict`; deleting a car with a request → 23503 | 061 Q1-4, Q3 | Pass |
| T8 | Other-business ids | approve / decline / walk-in decline / release / unblock with A's id as B → `not_found`; null ids → `not_found` | 060 S6/S9; 061 Q4 | Pass |
| T9 | Grants | `create_online_request` service_role only; decision fns authenticated (+service_role), not anon/PUBLIC; helpers and trigger fn not callable by API roles; all 12 fns `search_path=''` | 060 S0; 061 Q1-1..3 | Pass |
| T10 | Injection / logs | No dynamic SQL (`EXECUTE`) and no `RAISE NOTICE/LOG` in any function; activity-log rows contain no phone, email or name | 061 Q1-6, Q8; 060 S6 | Pass |
| T11 | Service role | Can't approve or block (no signed-in user) | 061 Q4 | Pass |
| T12 | Phone limit | 3rd live hold for the same normalised phone (other spelling) → stored without hold, `phone_limit` | 060 S5 | Pass |
| T13 | Business cap | Default 3, CHECK 1–10; 4th → `business_cap`, slot stays bookable; raising cap works; per business | 060 S0/S5 | Pass |
| T14 | Cap = holds or cars? | Counts live **holds**; cap reached with 2 distinct cars | 061 Q7 | Pass — judged acceptable (see D-3) |
| T15 | Blocked phone | Refused (`phone_blocked`), live holds end now, request stays pending, per business, unblock keeps row, agent forbidden | 060 S6 | Pass |
| T16 | Release hold | requests.decide; ends a hold now; no hold → `no_live_hold`; B → `not_found` | 060 S6/S9 | Pass |
| T17 | Hold length / night / pickup | 2/6/12/24 CHECK; AC13 (14:00→20:00, 20:00→10:00, pickup 09:00 caps); 21:00 / 09:00 edges; both DST changes | 060 S0/S2 | Pass |
| T18 | Expiry | Ends exactly at now → free; 1 s before → blocks; no job | 060 S7 | Pass |
| T19 | Date limits | today → `too_soon`; tomorrow 00:00 ok; 12 months ok / +1 day `too_far`; 30 days ok / 31 `too_long`; return = pickup invalid | 060 S3 | Pass |
| T20 | Availability | Live hold, confirmed rental, open-ended rental (to infinity), maintenance (local days inclusive) block; back-to-back allowed both sides | 060 S4 | Pass |
| T21 | AC1 | Request never writes car status nor creates a rental | 060 S4/S11 | Pass |
| T22 | Approval | requests.decide; re-checks maintenance, rentals, other live holds, past pickup, manual hold (`car_on_hold`), archived; quoted price kept; override needs pricing.override + reason (≤500) + logged; negative → `invalid_price` | 060 S9; 061 Q6 | Pass |
| T23 | One approval (#42) | Second approval / decline after approval → `already_handled`, one rental | 060 S9 | Pass (sequential only — concurrency not verified) |
| T24 | 23P01 | Simulated `rentals_no_overlap` at insert → `car_booked`; client insert undone, request pending, promo not counted, nothing logged | 061 Q5 | Pass |
| T25 | Promo (#87) | Not counted on request; counted atomically on approval; over-limit honoured + reported | 060 S4/S9 | Pass |
| T26 | Client | Existing client reused by normalised phone; deleted linked client not reused | 060 S9; 061 Q6 | Pass |
| T27 | Decline | Never deletes; owner vs walk-in; walk-in needs only Rentals + an overlapping open rental; logged with actor | 060 S10 | Pass |
| T28 | Phone key | 11 Kosovo spellings → one key; Albanian `00355`/`+355` with and without trunk 0 → one key; idempotent; invalid inputs null | 061 Q2 | Pass |
| T29 | Phone key gaps | National number without its 0; Albanian local `06…` | 061 Q2 (pinned) | **Defect D-1** |
| T30 | Locks | create: business lock **before** car lock; block_phone same business key; per-car lock held to commit | 061 Q1-5; 060 S11 | Pass (deadlock analysis by inspection below) |
| T31 | Existing behaviour | 44 existing policies md5 unchanged; only `businesses` gets 2 columns; 010/040 edits only exclude the two new tables (they're tested in 060/061) | 040 S7; code inspection | Pass — edits legitimate, not weakening |

### Locking / deadlock analysis (code inspection)

Orders: create = business → car; block_phone = business → request rows; approve = request row (`FOR UPDATE`) → car;
decline / release = request row only. No path takes the car lock and then a request row, so no cycle today. A second
approver waits on the row lock and then reads the committed status (`already_handled`). Every check after a lock is a new
statement in a VOLATILE function, so it sees rows committed by the transaction it waited for. **Risk R-1 (P3, for
3.11/3.13):** a future DB function that takes the car lock and then declines/locks request rows (e.g. walk-in
auto-decline inside a "create rental" function) would form a cycle with approve (row → car); Postgres would abort one
with 40P01. Recommend: approve reads `vehicle_id` first and takes the car lock **before** `FOR UPDATE` (car → row
everywhere), or keep the walk-in decline in its own transaction as plan §4.3 describes.

## Defects

| ID | Sev | Finding | Repro / evidence | Owner | Status |
|---|---|---|---|---|---|
| D-1 (#94) | P2 | `normalize_phone()` reads a national number typed without its leading 0 (8-digit Kosovo mobile) as international (`+` + 8 digits, wrong country); Albanian local `06…` becomes +383 (same family as #57). Once used: per-phone limit and client matching miss such a customer, and approval creates the client with a wrong-country phone | `select normalize_phone('99 900 001')` → `+99900001`; 061 Q2 (pinned, flips when fixed) | Backend | Open — fix with `phone.ts` parity in 3.14, before 3.13 creates clients from it (not used by the app yet) |
| D-2 | P2 (merge) | VEH-00b's `050_rental_functions.test.sql` R5 pins "public still has 44 policies"; with this PR merged it reads 46 → DB CI red on whichever PR merges second | trial merge (`git merge-tree`) + harness: 050 66/67 | Backend (second PR to merge — per runbook order, this one) | Open — on rebase, exclude `booking_requests`/`blocked_phones` in that pin as 040 S7 does; also resolve doc conflicts in `database.md`, `known-issues.md` |
| D-3 | P3 | Business cap counts live **holds**, founder text says "3 **cars**"; runbook told the founder "3 cars" | 061 Q7 | QA | **Fixed (docs)** — judged correct to keep (stricter: same car on two date ranges counts twice, which limits abuse better); runbook and migration header now say "3 holds, so at most 3 cars". 3.13's settings copy should say holds |
| D-4 | P3 | Test file `050_booking_requests` collided in number with VEH-00b's `050_rental_functions` | — | QA | **Fixed** — renamed to `060_booking_requests.test.sql`, references in 010, 040, `database.md`, backlog updated |

## Not verified

- **Live database** (Supabase Postgres, real default privileges, PostgREST): apply, verify script, fingerprint +106 — needs the founder's run and the CI `db.yml` run.
- **Real pgTAP** (`supabase test db`): run only with a shim (plan/ok/is/finish); CI is the gate. Docker daemon not running.
- **True concurrency** (two simultaneous requests → one hold, AC4; two approvers at once): needs two connections (Vitest DB suite, plan §7). Covered here only by lock-order inspection and the lock-held check.
- **Policy plan shape** (has_perm evaluated once per query) — not EXPLAINed on a real planner.
- Supabase SQL editor "destructive operation" prompt behaviour for this file — needs live check.
- App behaviour (3.13/3.14 not built): rate limit, copy, emails, countdown.

## Verdict and risks

**Pass with known issues.** Safe to apply as additive once CI is green, after VEH-00b, provided D-2 is fixed when this
branch is rebased on VEH-00b. D-1 must be fixed before 3.13 starts creating clients from web requests. R-1 is a design
note for the next DB function that creates rentals.
