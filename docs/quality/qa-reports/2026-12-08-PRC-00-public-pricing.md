# QA report: PRC-00 — public booking site priced by the back office's server calculation

- **Date:** 2026-12-08 · **QA:** Teuta (qa-engineer) · **Branch:** `prc00-public-pricing` @ `e98e715` (PR 3.3)
- **Known issues:** #11 (public pricing), #52 (extras from the form, public part), #60 (flat extra qty), #87 (new: code counted on unapproved requests)
- **Read:** ADR-0004 (server-authoritative pricing), M1-step3-plan §4.2, commit message (handoff), `git diff main...HEAD`.
- **Scope:** `src/lib/rental-price.server.ts` (`loadPromo`, `priceAddOns`, `quoteRental`), `src/lib/rental-price.ts`
  (`normalizePromoCode`, `applyPromo`), `src/lib/extras.ts` (`parseExtrasField`), `src/app/(app)/rentals/actions.ts`
  (`createRental`), `src/app/s/[slug]/actions.ts` (`createOnlineReservation`), `src/app/s/[slug]/page.tsx`,
  `booking-app.tsx`, `i18n.ts`, the implementer's 33 tests.
- **Verdict: Pass with known issues.** No P0–P2 defects. Back-office create gives the same stored price as before for
  existing inputs; public and office store identical prices for the same inputs (14 cases); no tenant mixing; no
  fail-open. Two new P3 notes (#88, #89) plus the implementer's #87. Live database, build and running app not verified.

## Environment

Windows 10, Node, Vitest 4.1.12, worktree `.claude/worktrees/agent-a66aa918d8e0517ea`. No database, no running app, no
credentials. Server actions and the public page were exercised for real against the in-memory Supabase stand-in (real
`eq`/`in`/`lt`/`gt` filters, selects can be made to fail). Column existence checked against the live schema capture
`supabase/checks/expected/2026-12-05/F1.csv` / `F2.csv` (code inspection, not a live query).

## Gates (run by QA)

| Gate | Command | Result |
|---|---|---|
| Unit tests | `npm test` (`vitest run`) | **40 files, 1224 passed, 8 expected fail** (before QA's file: 39 files, 1213 passed, 7 expected fail) |
| Repeat runs (flaky hunt) | 5× sequential + 1× after clearing `node_modules/.vite/vitest` + 4 rounds of 3 concurrent runs, 3 of them cold | **15 of 15 runs green, 1213 passed each** — no failure reproduced |
| Action guards | `node scripts/check-authorize.mjs --strict` | exit 0 — 97 entry points: ok 83, exempt 15, missing 0, mismatch 0, unmapped 0 |
| No financial delete | `node scripts/check-no-financial-delete.mjs` | exit 0 — OK (286 files) |
| Merge markers | `node scripts/check-merge-markers.mjs` | exit 0 — OK (478 text files) |
| Test seed | `node scripts/db/check-test-seed.mjs` | OK (synthetic data only) |
| Typecheck | `npx tsc --noEmit -p .` | **16 errors**, all pre-existing (15 `src/lib/i18n/dict.ts`, 1 `src/app/s/[slug]/layout.tsx`; neither file touched by this branch); **none in changed or new files** |
| Build | `npm run build` | **Not verified** (worktree has no own `next` install, as in PR 3.5) |

## Test cases

| ID | Check | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| T1 | Same inputs → same stored price in back office and public (`daily_rate_cents`, `total_cents`, `discount_cents`, `promo_code`, `extras`) | identical | identical in 14 cases: 1/3/6/10 days, 31 days with month price, summer % rule, car-only fixed rule beating business rule, 10% code, fixed code below/above minimum, switched-off code, other business's code, per-day + flat extras, rule + code + extras | Pass | `prc00-public-pricing.test.ts` "public site and back office give the same price" (14) |
| T2 | Back office unchanged for existing inputs | same price, discount, counter as before PR | lower-case code with spaces applies (TEN, 1350 off, counted once); open-ended + code → total 0, no discount, not counted, extras still snapshotted; no `extras_json` field → no extras | Pass | QA `prc00-public-pricing.qa.test.ts` "back office unchanged" (4); existing `sec02-e2-pricing.test.ts`, `sections-actions.test.ts` still green. Code inspection: old/new logic equivalent except (a) promo lookup now also filtered by `business_id` (stricter; live has `UNIQUE (business_id, code)`, F2.csv), (b) `extras_json: "null"` / whitespace now = no extras instead of refused (harmless, adds no money) |
| T3 | Browser-sent prices ignored | stored price from server only | `daily_rate`, `total`, `*_cents`, `price`, `discount_cents` fields ignored; extra name/kind/unit/amount from browser ignored | Pass | implementer tests "typed day price / total fields are ignored", "extra name / kind / price…" |
| T4 | Unknown / switched-off / other business's / duplicate / id-less / non-list extras | refused, nothing created (no client row, no rental) | `extrasChanged`, client and rental counts unchanged | Pass | implementer "refused extras" (8) |
| T5 | Fail closed | refuse, never store €0 | price rules unreadable, extras catalog unreadable, car without day price, foreign car → refused, nothing created | Pass | implementer tests; `quoteRental` "a car of another business cannot be quoted" |
| T6 | Discount code table unreadable | full price (no discount), never 0 | saved at 135.00, `discount_cents` 0, `promo_code` null — same behaviour as back office before | Pass | QA "code table unreadable → FULL price" |
| T7 | Fixed code larger than the car price | discount capped; extras still charged; total ≥ 0 | discount 135.00, total 15.00 (extras) | Pass | QA "fixed code bigger than the car price" |
| T8 | Used-up code (max_uses reached) | no discount, counter unchanged | as expected | Pass | QA "used-up code" |
| T9 | Tenant isolation: other business's price rule (incl. one aimed at THIS business's car id), code with the same name, extras, car | never applied / never counted | −90 % rule and fixed €0.01 rule of the other business ignored; same-name code: own 10 % used, only own counter moves | Pass | implementer "another business's price rule…", "same code name…"; QA "another business's rule aimed at THIS business's car id" |
| T10 | Admin (master key) use on the public path has explicit business checks | every read/write filtered by the slug's business | code inspection: car `business_id === biz.id` check (existing); `loadRentalPricing` `.eq("business_id")` on car and rules; `loadPromo` and `loadExtrasCatalog` `.eq("business_id")`; counter update `.eq("id").eq("business_id")` | Pass | code inspection + T9 tests |
| T11 | Nothing leaks in the action's answer | no quote, rule, code row, ids, amounts | keys exactly `carName, from, ok, to, waPhone, waText`; no `p-ten`, `rule-`, extra id, `1350`, `TEN` | Pass | QA "the public action returns no price details" |
| T12 | What the page sends to the browser | rules of this business only, no label / real id / business id | 2 rules (other business's not sent); keys `adjust_type, adjust_value, end_date, id, label, start_date, vehicle_id`; `label` null; `id` "0","1" | Pass (see #89) | QA "price rules: only this business's…" (page rendered with `BookingApp` mocked) |
| T13 | Page estimate = server price | same function, same inputs | implementer test runs `standardRentalPrice` with the page-shaped rules for the 7 car-only cases → equals stored total; code inspection: both use the `YYYY-MM-DD` pickup string and calendar-day count | Pass (see #88) | implementer "the estimate on the page uses the same calculation" |
| T14 | Columns written by the public insert exist live | `discount_cents`, `promo_code`, `extras` on `rentals`; `business_id`, `used_count` on `promo_codes`; `weekly/monthly_price_cents` on `vehicles`; `price_rules` columns | all present in the 2026-12-05 capture | Pass (capture, not live) | `F1.csv` rows `rentals,23/24/29`, `promo_codes,2/10`, `vehicles,22/23`, `price_rules,1–8` |
| T15 | Approval honours the stored price (plan §4.2) | approval does not recalculate | `approveRequest` only sets `approved: true`; email reads stored `total_cents` | Pass | code inspection `src/app/(app)/requests/actions.ts:50,64-80` |
| T16 | Albanian copy | natural, through the site dict | SQ: "Nuk arritëm ta llogarisim çmimin. Provoni sërish ose na kontaktoni." / "Shtesat kanë ndryshuar. Ju lutem rifreskoni faqen." — natural Kosovo Albanian; shown via `errorKey` → `t[...]`, falls back to English text | Pass | `i18n.ts`; QA "refused price → error shown through the site dict key" |
| T17 | #60 / `sanitizeExtras` no longer used by any action | — | only its definition remains in `src/lib/extras.ts` | Pass | `grep -rn sanitizeExtras src` (non-test) |

## Flaky test (implementer's note: one failure on the first run)

Not reproduced: 15 of 15 full runs green, including cold-cache runs and 3 runs in parallel. Slowest tests under that
load (JSON reporter): the CI-guard tests that start a child `node` process — `dat01-2a-qa.test.ts` (2.4 s),
`no-financial-delete-guard.test.ts` (2.3 s), `test-seed-guard.test.ts` (2.0 s) — and
`sec04-06-fail-closed.test.ts` "SEC-06 /activity… owner and manager get the page" (1.3 s; imports the whole page inside
the test). With Vitest's 5 s default, a first run on a busy Windows machine (antivirus scanning fresh transforms) can
plausibly push one of these over the limit; the failure was most likely a **timeout, not a logic flake** (no test with
shared state or timing logic was found). **Fixed (test infra):** `vitest.config.mts` `testTimeout: 20_000`. If it recurs,
please capture the test name.

## Defects

| ID | Sev | Finding | Repro / evidence | Owner | Status |
|---|---|---|---|---|---|
| QA-PRC00-1 (#88) | P3 | Two rules of the same scope starting the same day: `applicablePriceRule` has no tie-break; the winner depends on DB row order. Page and server read rules in separate unordered queries, so the estimate and stored price could in theory differ (also affects the back office) | `it.fails` "same rules in a different row order give the same rule" in `prc00-public-pricing.qa.test.ts` | Backend (PRC-01) | Open |
| QA-PRC00-2 (#89) | P3 | Page sends all rules, including ended ones and rules for archived cars (dates + % / day price; no names) — shows past pricing to anyone. If that read fails, the estimate silently ignores rules (server still correct or refuses) | code inspection `src/app/s/[slug]/page.tsx` price_rules select (no date filter, error ignored) | Backend | Open |
| #87 (implementer) | P3 | Code counted when an unapproved request is created | confirmed by implementer test "its counter only is counted" | BKG-01a | Open |
| Note | — | Back office: `extras_json` `"null"` or whitespace now = no extras (before: refused). No money impact | QA test `extras_json "null"…` | — | Accepted |

QA did not change application code (role rule: report, owner fixes). No P0–P2 found, so nothing needed fixing before merge.

## Not verified

- **Live database:** real RLS/master-key behaviour, the `rentals_no_overlap` constraint, and that the columns in T14 are
  still as captured on 2026-12-05 `[needs live DB check]`.
- **Running app:** public page estimate in a real browser (SQ/EN, 360 px, dark world), error message display, and that
  the estimate matches the stored price end-to-end `[needs running-app verification]`.
- **Build** (`npm run build`): not run — worktree has no own Next install.
- **Time zone:** tests run with `TZ=UTC`; days and "today" for the code still use server time (#13, #54, unchanged by this PR).
- The implementer's flaky failure itself (not reproduced; see above).

## Verdict and risks

**Pass with known issues.** The money change is sound: one calculation for both sides, fails closed, scoped by business
everywhere the master key is used, nothing price-related trusted from the browser or returned to it. Residual risks are
P3 (#87–#89) and the unchanged day-count/time-zone issues (#13, #54). Recommend merge after the founder's normal
release go-ahead; live check of T14 columns is low risk (back-office create already writes them).

QA files: `src/lib/prc00-public-pricing.qa.test.ts` (11 tests + 1 `it.fails`), `vitest.config.mts` (timeout).


**Update 2026-12-08 (orchestrator):** #88 fixed (content-only tie-break in `applicablePriceRule`; pinned test flipped and passes). #89 fixed (public page publishes only not-ended rules for shown cars / all cars). Full suite: 40 files, 1225 passed, 7 expected fail.
