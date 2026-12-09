# QA report: VEH-00b — record_handover / record_return / use_promo_code + app switched to rpc

- **Date:** 2026-12-09 · **QA:** Teuta (qa-engineer) · **Branch:** `veh00b-rental-functions` @ `24099f6` (PR 3.8), base `origin/main` `b9d9ac5`
- **Known issues:** #20, #39, #87 (unchanged), #13 / #54 (unchanged); new #93
- **Read:** M1-step3-plan row 3.8 / §4.1 / D3-9, ADR-0003, ADR-0005, `docs/engineering/database.md`, runbook
  `docs/engineering/runbooks/2026-12-09-VEH-00b-migration.md`, commit message (handoff), `git diff origin/main...HEAD` (23 files).
- **Verdict: Pass with known issues.** Gate: **the app part must not merge/deploy before the founder applies
  `202612091200`** (runbook says so clearly). One P2 found and fixed by QA (D-1), one P3 accepted and logged (#93).
  pgTAP 050 / 040 and the API test were **not run by QA** (no Docker / Supabase CLI) — CI `db.yml` must be green
  before merge.

## Environment

Windows 10, Node, Vitest 4.1.12, worktree `.claude/worktrees/agent-ac78697613ee4e010`, `TZ=UTC`. Docker Desktop
not running (`docker ps` → "failed to connect to the docker API"), no `supabase` / `psql` on PATH → no local
database. No running app, no credentials, no production access.

## Gates (run by QA)

| Gate | Command | Result |
|---|---|---|
| Unit tests (as delivered) | `npm test` | 46 files, **1393 passed, 7 expected fail** |
| Unit tests (after QA test + fix) | `npm test` | 46 files, **1394 passed, 7 expected fail** |
| Action guards | `node scripts/check-authorize.mjs --strict` | exit 0 — 97 entry points: ok 83, exempt 15, missing 0, mismatch 0 |
| No financial delete | `node scripts/check-no-financial-delete.mjs` | exit 0 — OK (298 files) |
| Merge markers | `node scripts/check-merge-markers.mjs` | exit 0 — OK (513 files) |
| Test seed | `node scripts/db/check-test-seed.mjs` | exit 0 — OK, synthetic data only |
| pgTAP (040, 050), API test | `npm run db:test`, `npm run test:db-api` | **Not run** — no local database |

## Test cases

| ID | Check | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| T1 | Functions: SECURITY DEFINER, `search_path=''`, has_perm first, every statement filters id AND business_id | as claimed | All 3 functions: permission check before any row read; each `select … for update` / `update` has `id = … and business_id = p_business`; vehicle update pinned to the rental's own `vehicle_id` + `business_id` | Pass | code inspection of migration |
| T2 | Privileges | handover/return: authenticated only; promo: authenticated + service_role; anon/PUBLIC none | Explicit revokes from public, anon (and service_role for 1–2) + grants match; pgTAP R4 asserts it | Pass (inspection) / pgTAP not run | migration §4, 050 R4 |
| T3 | `current_setting('role')='service_role'` bypass — can a signed-in user reach it? | no | The `role` GUC is set only by `SET ROLE`/`set_config('role')` (PostgREST from the JWT `role` claim, signed with the project secret). `authenticated` is not a member of `service_role`, so it cannot `SET ROLE` to it; `set_config` is not exposed via the API; SECURITY DEFINER changes `current_user`, not the `role` GUC. A user's JWT cannot claim `service_role` without the secret. | Pass | code inspection; pgTAP R3 covers service-role-in-business and cross-business P0002 (not run) |
| T4 | Public path claiming another business's code | impossible | `promoRow` comes from `loadPromo(db, biz.id, code)` (`.eq("business_id", businessId)`), biz from slug; the function also filters `business_id = p_business` → another business's code id gives P0002 → "error" → request refused | Pass | `rental-price.server.ts:69`, migration, 050 R3 |
| T5 | Open-ended return total (money) equals the old app | identical | Old app: `rentalDays(pickup, now) × (daily_rate_cents ?? 0) + extrasSum(extras)`; `rentalDays` = `max(1, differenceInCalendarDays)` in server TZ (UTC). SQL: `max(1, UTC date diff) × coalesce(rate,0) + Σ max(0, round(amount_cents))`. Same formula; same as the rental page's live "so far" total (`rentals/[id]/page.tsx:83-85`). Week/month prices: **not** used for open-ended before (create stores `std.dailyCents` with days=0; return and display use the day price) — SQL matches; no disagreement with `rental-price.server.ts` introduced by this PR. Rounding: JS `Math.round` vs PG `round(numeric)` differ only on negative .5, clamped to 0 by both. Only divergence: an `amount_cents` stored as a JSON **string** counts in JS, is ignored in SQL — `sanitizeExtras` always stores numbers, so not reachable from the app. | Pass | code inspection; implementer's unit + pgTAP R2 cases (9750 / 3750) |
| T6 | km only goes up; out-of-range refused | as claimed | `where v.mileage is null or v.mileage < p_return_mileage`; range 0..10,000,000 checked in app and SQL | Pass (inspection) | migration; unit "lower km … car keeps its higher km" passes |
| T7 | Closed rental cannot be handed over / returned twice | 55000 → "failed" | status check `in ('RESERVED','ACTIVE')` under row lock; behaviour change vs before (old return could re-close a COMPLETED rental and overwrite its total) — an improvement | Pass | migration; unit tests pass |
| T8 | Promo claim before save; form error after claim | no use consumed by a validation error | **Failed as delivered**: new client with empty name → `use_promo_code` called, counter +1, then "Enter the new client's name." | **Fixed by QA (D-1)** | new test `QA D-1: a form error (new client without a name) does not use up the code` — failed before fix, passes after |
| T9 | Promo exhausted meanwhile | booking saved without discount, counter never above max | back office: `discountCents = 0, promoCode = null`; public: re-quoted without code | Pass | unit tests "used up between the check and the save" (both paths) pass |
| T10 | Deployed before migration (no fallback) | nothing written incorrectly | handover/return: rpc error (PGRST202/42883) → "failed", no table write; booking with a code: claim → "error" → returns before client/rental insert; booking without code unaffected | Pass | code inspection; unit tests "database error PGRST202 … nothing written", "the function fails (e.g. not yet applied): no rental, no client" pass |
| T11 | Runbook states order clearly | yes | "ORDER (important): 1. First apply … 2. Then we merge and deploy", lists the affected buttons; verify query + expected table match the migration | Pass | runbook |
| T12 | No direct rental-flow writes to `vehicles` / `promo_codes` left (#39) | none | Remaining writes are cars/website/marketing actions only | Pass | `grep` of `from("vehicles")` / `from("promo_codes")` in `src/app` |
| T13 | Test seed D-1 fix realistic; 040 still valid | yes | Seeded rows = PDR-0008 built-in values (staff: rentals, clients, payments.record, requests.decide; + legacy `calendar`) in the stored shape; 040 S2b re-inserts the old switch-only shape itself, so its cases stay meaningful | Pass (inspection) / pgTAP not run | `30_data.sql`, `040_has_perm.test.sql:92-97` |
| T14 | CI fingerprint prediction: exactly 6 rows (F5 +3, F6 +3) | consistent | F5 = one row per `public` function (no overloads added); F6 = one row per object with grantees aggregated (e.g. `has_perm` row: `authenticated=EXECUTE; postgres=EXECUTE; service_role=EXECUTE`) → +3 each; current files 25/37 lines = 23/35 rows + header + END | Pass (inspection) / CI not observed | `fingerprint.sql`, `expected/2026-12-09/F5.csv`, `F6.csv` |

## Defects

| ID | Sev | Description | Repro | Owner | Status |
|---|---|---|---|---|---|
| D-1 | P2 | Back-office create took a discount-code use before the "new client needs a name" form check → each retry of that form burned one use of a limited code | `createRental` with `client_id=__new__`, empty `new_client_name`, valid code → counter 0→1, error shown | Backend | **Fixed by QA** in `src/app/(app)/rentals/actions.ts` (name check moved before the claim) + regression test |
| D-2 (#93) | P3 | Use stays counted when the save fails after the claim (client insert error, 23P01 race, insert error; back office and public). Never more discounts than allowed; no rental money wrong; code runs out one booking early in rare failures | force rental insert error after a successful claim | Backend | Open — accepted for this PR; fix later with a release function or BKG-01a |

Observations (not defects of this PR): open-ended rentals are charged day price × days with no week/month price
(same before and after — product question for PRC follow-up); UTC day counting near local midnight (#13, #54)
unchanged; `use_promo_code` concurrency is reasoned (single `update … where used_count < max_uses`, READ COMMITTED
re-check) and sequentially tested in pgTAP, but no true two-session race test exists.

## Not verified

- pgTAP `050_rental_functions` (67 checks) and `040_has_perm` after the seed change — no local database. Needs CI `db.yml`.
- `tests/db/rental-functions-api.test.ts` (real API, service key path) — needs local Supabase.
- CI fingerprint diff (6 rows) — predicted from the query shape only.
- Production state, the migration applied on production, the running app (handover/return buttons, toasts), build.
- Vercel server TZ = UTC `[assumption]` (both old app and SQL depend on it).

## Verdict and risks

**Pass with known issues**, conditional on (1) CI `db.yml` green (pgTAP 050/040 + 6-row fingerprint diff only) and
(2) the founder applying `202612091200` **before** the app merges. Main risk if the order is broken: handover, return
and coded bookings fail with "That didn't work" — nothing is written incorrectly.
