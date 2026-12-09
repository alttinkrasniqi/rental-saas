# QA report: BKG-03a (PR 3.10), open-ended rentals block their car; optional expected return

**Date:** 2026-12-10 · **QA:** Teuta · **Branch:** `bkg03-open-ended-blocks` (uncommitted tree vs `origin/main`) · **Verdict:** **Pass with known issues**

## Scope
Migration `202612101400_bkg03a_expected_return.sql`, verify query, pgTAP `080`, `availability.ts`, `rental-guards.server.ts`, Server Actions (create / edit / extend / maintenance block), public site `s/[slug]/page.tsx`, rental form + list + detail, i18n, edited `dat01-2a-qa` test. Source: `docs/engineering/plans/BKG-03-brief.md`.

## Environment
Windows 10, Vitest 4.1.12. **No** Docker / Supabase CLI / PGlite harness run: pgTAP 080 and the migration were NOT executed (reviewed by reading; CI `db.yml` must run 080). No running app. No SQL against any real database.

## Gates (run by QA)
| Gate | Result |
|---|---|
| `npm test` | 54 files, **1661 passed, 7 expected fail** (before my file: 53 files, 1655) |
| `check-authorize.mjs` | 103 entry points: ok 89, exempt 15, missing 0, mismatch 0 |
| `check-merge-markers`, `check-no-financial-delete` | OK |
| `eslint rentals-list.tsx` | 4 errors, 3 warnings (baseline `origin/main` file: 2 errors, 2 warnings) |

## Test cases
| ID | Check | Result | Evidence |
|---|---|---|---|
| TC-01 | Migration additive: nullable column no default, CHECK added NOT VALID then validated (guarded, idempotent, one transaction), no policy/grant/drop | Pass | read |
| TC-02 | Both functions vs BKG-01a (`...091300` lines 392 and 841): only the rentals window changed; attributes kept (`stable`/`security definer`, `search_path=''`) | Pass | diff by reading |
| TC-03 | Nested CASE correct: open-ended, NULL expected -> infinity; set -> `greatest(exp, pickup)`; fixed unchanged | Pass | read; QA test "nested CASE" |
| TC-04 | pgTAP 080 `plan(29)` equals real count (E1 5, E2 4, E3 10, E4 5, E5 5); assertions match their descriptions, incl. back-to-back, COMPLETED, stale expected on fixed rental, walk-in path | Pass by reading, **not executed** | file |
| TC-05 | JS rule equals SQL rule (back-to-back allowed, exclusive end, open statuses only, fixed ignores expected) | Pass | `bkg03a-open-ended.test.ts` + 6 new QA tests, all green |
| TC-06 | Create / edit / extend run the same overlap + maintenance check; edit and extend exclude themselves; read error fails closed | Pass | diff; `checkCarWindow` |
| TC-07 | Authorization on touched actions unchanged (authorize calls untouched; guard script 0 missing); maintenance block now also sees open-ended rentals | Pass | guard script, diff |
| TC-08 | Public site: only `vehicle_id` + dates exposed (no client, no expected-return value, only the derived window); no new columns sent to the browser | Pass | diff |
| TC-09 | Missing column (app deployed before migration): reads retry without it; writes omit it unless entered | Pass by reading | `selectWithExpectedReturn` |
| TC-10 | i18n: 8 new keys, natural Albanian; UI uses existing tokens (`text-muted-foreground`, `Label`, `DateField`, `Input`), no raw colours | Pass | diff |
| TC-11 | Edited `dat01-2a-qa` list: overlap read moved into `rental-guards.server.ts`, which contains the ACTIVE/RESERVED filter | Pass (legitimate; pattern-only test) | diff |

## Defects / risks
| ID | Sev | Description | Owner |
|---|---|---|---|
| QA-BKG03a-1 | P3 | Two NEW React-compiler lint errors in `rentals-list.tsx` (lines 146, 167: "Existing memoization could not be preserved", `now`). Lint is report-only in CI and ignored in build, so not blocking. Please fix or accept | Frontend |
| QA-BKG03a-2 | P3 (risk, item 6) | Open-ended with no expected return checks maintenance on the **pickup day only**. A maintenance block planned in the future is not refused when the open-ended rental is created, so the car can be "out" through a workshop slot. The reverse order is refused (maintenance form checks open-ended rentals), and the public site/online requests still show the car as blocked. Acceptable for 3.10 as it matches pre-BKG-03a behaviour; recommend a non-blocking warning ("workshop booked on ...") in 3.11 or later | Backend / Designer |
| QA-BKG03a-3 | P3 | A legacy open-ended rental that already has a later RESERVED booking behind it (possible before this change) will now be refused on edit with "already booked". Intended, but the founder's count (brief §5) should be run before 3.10 reaches users, and the message should point at the clash | Backend |
| QA-BKG03a-4 | Note | Office race remains until 3.11 (DB constraint still cannot see open-ended rentals); online requests are protected in the DB | Tech Lead |
| QA-BKG03a-5 | Note | Open-ended with no expected return is never "overdue" (by design) | PM |

## Not verified
Migration and pgTAP 080 execution (needs CI), fingerprint F1/F2/F5 capture, running UI (360px, dark mode, keyboard), live open-ended count, DST edges of `parseExpectedReturn` (browser-local `new Date(date T time)` on the server, same pattern as existing `combine`).

## Verdict
**Pass with known issues.** No blocking defect. Release condition: CI pgTAP 080 green, migration applied before the app deploy, founder's count run before 3.11.
New QA tests: `src/lib/bkg03a-qa.test.ts` (6 tests).
