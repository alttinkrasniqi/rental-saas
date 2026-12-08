# QA report: VEH-00a — calculated car status, maintenance check on every booking path

- **Date:** 2026-12-08 · **QA:** Teuta (qa-engineer) · **Branch:** `veh00a-calculated-status` @ `dd6ed02` (PR 3.4)
- **Known issues:** #9 (car-status part), #10 (maintenance part), #29, #41 (interim Europe/Tirane), #59; new #90–#92
- **Read:** ADR-0005 (incl. the PR 3.4 implementation notes), M1-step3-plan row 3.4 and §4.1, known issues #9 #10 #29 #41 #59,
  commit message (handoff), `git diff main...HEAD` (26 files).
- **Scope:** `src/lib/availability.ts` (`localDay`, `addDays`, `blocksOverlapDays`, `carsOutNow`, `carsReservedSoon`,
  `carsInMaintenanceToday`, `liveVehicleStatus`, `calculatedStatuses`, manual-status helpers), `src/lib/rental-guards.server.ts`
  (`maintenanceBlocksFor`, `bookingDay`), office create / edit / extend / handover / return / cancel, approve / decline,
  public request + public page, cars list, car page, car form, dashboard, i18n, the implementer's 2 new test files.
- **Verdict: Pass with known issues.** No P0–P2 defects. The overlap rule is unchanged (back-to-back allowed, 1 minute
  overlap refused — mutation-checked); every booking path refuses maintenance days and fails closed when blocks can't be
  read (3 failure modes × 5 paths); Tirane days hold across both DST changes and midnight. One P3 fixed by QA (#92), two
  P3 pre-existing gaps logged (#90, #91). Live database, build and running app not verified.

## Environment

Windows 10, Node, Vitest 4.1.12, worktree `.claude/worktrees/agent-a5029949069b47a68`, `TZ=UTC` (vitest config, like
CI/Vercel). No database, no running app, no credentials. Server actions and the public page were run for real against an
in-memory Supabase stand-in (real `eq`/`in`/`lt`/`gt`/`lte`/`gte` filters; QA's copy adds per-table read failure —
`error`, thrown, `null` data — and records each query's filters).

## Gates (run by QA)

| Gate | Command | Result |
|---|---|---|
| Unit tests (branch as delivered) | `npm test` ×3 | **43 files, 1292 passed, 7 expected fail** — 3 of 3 green |
| Unit tests (after QA file + fix) | `npm test` ×3 | **44 files, 1329 passed, 7 expected fail** — 3 of 3 green |
| Action guards | `node scripts/check-authorize.mjs --strict` | exit 0 — 97 entry points: ok 83, exempt 15, missing 0, mismatch 0, unmapped 0 |
| No financial delete | `node scripts/check-no-financial-delete.mjs` | exit 0 — OK (294 files) |
| Merge markers | `node scripts/check-merge-markers.mjs` | exit 0 — OK (488 text files) |
| Typecheck | `npx tsc --noEmit` | 16 errors on branch = 16 on `main` (15 duplicate keys `src/lib/i18n/dict.ts`, 1 `src/app/s/[slug]/layout.tsx`), same files/messages — **none new** |
| Build | `npm run build` | **Not verified** |

## Test cases

QA file: `src/lib/veh00a-calculated-status.qa.test.ts` (37 tests, all pass). "Impl" = implementer's `availability-status.test.ts` / `veh00a-actions.test.ts`.

| ID | Check | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| T1 | No booking path writes `vehicles.status` | no write on create, edit, extend, handover, return, cancel, web request, approve, decline | none; return writes only `mileage` to the rental's own car | Pass | Impl "no booking path writes vehicles.status" (10) + static guard; QA grep of every `.from("vehicles")` update/insert in `src/app`+`src/lib`: only `cars/actions.ts` (manual), `markReturned` (mileage), documents/photos/website details (no status). No SQL trigger writing status in `supabase/` (repo only) |
| T2 | Overlap rule unchanged | `pickup < otherReturn AND return > otherPickup`; back-to-back allowed | office: back-to-back before/after created; 1 min overlap at either end refused with the overlap (not maintenance) message; CANCELLED / COMPLETED on same dates don't block; public: overlap refused, adjacent accepted | Pass | QA "overlap rule unchanged" (6). Mutation `lt("pickup_at")`→`lte` makes "back-to-back before" fail. `findOverlaps` and the public clash query are byte-identical to `main` (diff) |
| T3 | Maintenance refused on every path | create, edit, extend, public, approve | refused on all five | Pass | Impl "maintenance is checked on every booking path" (12); QA public boundary tests |
| T4 | Fail closed when blocks can't be read | refused, nothing written | read `error` / thrown / `null` data → create, edit, extend, public (no client, no rental) and approve (stays pending) all refused; malformed or empty day → blocked without a query | Pass | QA "every booking path fails closed" (15) + "maintenanceBlocksFor fails closed" (4). Mutation "error → not blocked" makes 12 QA tests fail |
| T5 | Block query scoping | `business_id` + `vehicle_id` | both filters present; another business's block on the same car id never refuses (office helper and public path via admin client) | Pass | QA "query is filtered by business_id AND vehicle_id", "another business's block … does not refuse" |
| T6 | Inclusive day boundaries | block on return day refuses; day after block end allowed | public request ending on block's first day refused; starting the day after last day accepted. Same rule on the public calendar (`carBookedDates` / `bookedForDates`, code inspection) | Pass | QA "maintenance day boundaries" |
| T7 | Tirane days across DST / midnight | correct local day | Spring forward Sun 28 Mar 2027: at 00:30 CET Sunday, pickup 23:59 CEST Monday = soon, 00:00 Tuesday = not. Fall back Sun 25 Oct 2026: repeated hour stays Sunday; 23:59 CET Monday soon, 00:00 Tuesday not. Maintenance "today" flips exactly at Tirane midnight both sides on the DST day | Pass | QA "Tirane days across DST and midnight" (4); Impl summer/winter/year-end tests |
| T8 | "Soon" = next booking today/tomorrow (#59) | far booking alone → Available; plus one tomorrow → Reserved | as expected | Pass | QA "the NEXT booking decides" |
| T9 | Status priority | manual hold → Rented → Maintenance block → Reserved → Available; closed rentals never hold | as expected; RESERVED+`handed_over_at` with future pickup → not "out" (only ACTIVE counts), Reserved if tomorrow | Pass | Impl (15), QA (2) |
| T10 | Manual statuses still work | owner can set Automatic / Maintenance / Unavailable; Rented/Reserved refused; stale value saved as "no hold" | as expected; car form preselects Automatic for stale RENTED/RESERVED | Pass | Impl "manual car statuses only" (2); code inspection `car-form.tsx`, `car-status-actions.tsx`, `cars/actions.ts` |
| T11 | "Unavailable" manual hold blocks booking | ADR-0005 is silent; public site must not offer it | public request refused for MAINTENANCE and UNAVAILABLE; stale RENTED doesn't refuse. **Office create/edit/extend do not refuse** a car on a manual hold (pre-existing, unchanged by this PR) → #90 | Pass (public) / Known issue (office) | QA "manual MAINTENANCE / UNAVAILABLE hold refuses the public request"; code inspection `createRental` |
| T12 | Public page leaks nothing new | only car id + day range for blocks, this business only | no reason, no block id, no other business's car; each row has only `vehicle_id, pickup_at, return_at`; query filtered by `business_id`. Ended blocks not sent. **Found:** rentals and blocks of archived (hidden) cars were sent (ids + dates) → #92, **fixed by QA** | Pass after fix | QA "what the public page sends" (2) — the archived-car test fails on `dd6ed02`, passes after the fix |
| T13 | Dashboard / cars list / car page consistent | one calculation | all three use `calculatedStatuses` with open rentals (incl. `handed_over_at`) + today's blocks; dashboard counts and cars-list filter read the same map; both list non-archived cars | Pass (code inspection) | `cars/page.tsx`, `cars/[id]/page.tsx`, `dashboard/page.tsx` |
| T14 | i18n | natural Albanian, no English leaks | new office strings and public `carNotAvailableDates` present in SQ; reads naturally ("Na vjen keq — kjo makinë nuk është e lirë në ato data…", "Automatik (sipas rezervimeve)"). Minor: create says "e bllokuar për servis", approve says "për mirëmbajtje" — both fine | Pass | `dict.ts` L760-768, `s/[slug]/i18n.ts` |
| T15 | Design tokens / touch target | tokens only, 44px | status buttons `h-11`, `border-primary bg-primary/10`, `bg-card`, `text-muted-foreground`; no raw hex added | Pass (code inspection) | `car-status-actions.tsx` |

## Defects

| # | Sev | Finding | Repro | Owner | State |
|---|---|---|---|---|---|
| 90 | P3 | Office booking (create/edit/extend) doesn't refuse a car on a manual **Maintenance / Unavailable** hold, and the new-rental form lists it; the public site refuses. If booked anyway, the badge keeps showing the manual hold (manual wins) while the car is out. Pre-existing; ADR-0005 doesn't say what a manual hold means for office bookings | set car UNAVAILABLE → `createRental` on it → created | Product Manager (decide: refuse vs warn) → Backend/Frontend | Open |
| 91 | P3 | New-rental form doesn't mark maintenance days on the car picker; staff learn only on submit. Pre-existing | add block → new rental on those days → car shown free until submit | Frontend | Open |
| 92 | P3 | Public page sent open rentals and (new in this PR) maintenance blocks of **archived** cars: internal car ids + date ranges, no names/reasons | archived car with a booking/block → page props contain its id | Backend | **Fixed by QA** on this branch (filter to shown cars, same set as price rules #89) |

Residual already documented (not new): extend reads the stored pickup as a Tirane day; a late-night typed pickup stored by
a UTC server can fall on the next Tirane day (#41 residual, TIME-01 / ADR-0007). Open-ended rentals check maintenance on
the pickup day only (BKG-03, #28).

Observation (no defect): cars list, car page and dashboard read `maintenance_blocks` without a `business_id` filter and
rely on RLS (same pattern as their `vehicles`/`rentals` reads). Results are keyed by the caller's own car ids, so another
business's rows could not change a badge, but `maintenance_blocks` has **no SQL in the repo** — its RLS is unverified.

## Not verified

- **Live database:** `maintenance_blocks` RLS and columns, `rentals_no_overlap` exclusion constraint, absence of triggers
  writing `vehicles.status` (repo has no such SQL; live not checked). Needs live DB check.
- **Running app:** badges on cars list / car page / dashboard, public calendar greying maintenance days, 360px layout,
  dark mode, keyboard access. Needs running-app verification.
- **Build:** `npm run build` not run.
- Other time zones than `TZ=UTC` for the server-action tests (the implementer's suite pins UTC on purpose).

## Verdict and risks

**Pass with known issues.** Release risk is low: the change removes writes, adds refusals that fail closed, and leaves the
double-booking rule untouched. Residual risk is the office allowing bookings on a manually held car (#90, pre-existing) —
needs a product decision, not a blocker for this PR.
