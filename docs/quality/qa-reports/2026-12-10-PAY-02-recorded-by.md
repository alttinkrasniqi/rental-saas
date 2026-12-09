# QA report: PAY-02 (PR 3.9), "Regjistruar nga …" (who recorded a money line)

**Date:** 2026-12-10 · **QA:** Teuta (QA Automation) · **Branch:** `pay02-recorded-by`, commit `60063ca`
(reviewed as `git diff origin/main...HEAD`, base `dee719c`) · **Verdict:** **Pass with known issues**

## Scope

Migration `202612101300_pay02_recorded_by.sql` (`payments.created_by`, `deposit_transactions.created_by`,
uuid, default `auth.uid()`, FK `auth.users(id) on delete set null`), verify query, rental page
"Regjistruar nga …", `src/lib/recorded-by.ts`, i18n, pgTAP `070`, Vitest tests, runbook, `database.md`,
known issues #40/#55/#56/#95. Read: plan row 3.9 / §4.5, ADR-0006, `database.md`, runbook.

## Environment

Windows 10, Node, Vitest 4.1.12. PGlite 0.3 (Postgres 17) stand-in with Supabase stubs and a minimal
pgTAP shim (`scratchpad/pglite/pay02-harness.mjs`, `pay02-fp.mjs`). **No** Docker daemon / Supabase CLI
(real pgTAP not runnable), no running app, no credentials. Production never touched. Nothing pushed.

## Gates (run by QA)

| Gate | Command | Result |
|---|---|---|
| Unit tests | `npm test` | 48 files, **1435 passed, 7 expected fail** (incl. 15 new QA tests) |
| Action guards | `node scripts/check-authorize.mjs` | exit 0 — 97 entry points, ok 83, exempt 15, missing 0, mismatch 0 |
| Merge markers | `node scripts/check-merge-markers.mjs` | exit 0 |
| No financial delete | `node scripts/check-no-financial-delete.mjs` | exit 0 (300 files) |
| Test seed | `node scripts/db/check-test-seed.mjs` | exit 0 (synthetic data only) |
| Typecheck | `npx tsc --noEmit` | 16 errors, **all pre-existing** (15 duplicate keys in `dict.ts` at other lines, 1 in `s/[slug]/layout.tsx`); none in changed files |
| DB tests (stand-in) | `node pay02-harness.mjs <worktree>` | all 9 files PASS: 001 3, 010 972, 020 45, 030 19, 040 735, 050 67, 060 163, 061 50, **070 39/39** |
| Fingerprint (stand-in) | `pay02-fp.mjs --twice` + `compare-fingerprint.mjs --expected expected/2026-12-09b` | **F1 +2, F2 +2 only** (329→331, 98→100); F3–F7 OK. Matches the prediction |

## Test cases

| ID | Check | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| TC-01 | Migration purely additive | 2 add column, 2 set default, 2 FK, comments; no policy/grant/function/trigger/drop/update | as expected | Pass | inspection; `pay02-recorded-by.test.ts` "additive only" |
| TC-02 | Old rows stay NULL even if applied by a signed-in session | 0 non-null | Dropped columns, set `request.jwt.claim.sub` = owner-a, applied migration **twice**: `old rows non-null: 0 of 6` | Pass | PGlite ad-hoc run (harness `--sql`) |
| TC-03 | Idempotent + verify query | 2 rows uuid/YES/auth.uid()/FK set null | exactly that after 2nd apply | Pass | same run, `supabase/checks/202612101300_…verify.sql` |
| TC-04 | Safe to paste in SQL editor | begin/commit, no destructive op, `notify pgrst` after commit | as expected; no table rewrite (nullable, no default at add) | Pass | inspection |
| TC-05 | FK on delete set null never removes money | delete login → line stays, created_by NULL | pgTAP 070 P5 (7 checks) pass | Pass (stand-in) | harness 070 |
| TC-06 | Every app insert into money tables uses the session client | only `rentals/actions.ts` (createRental, recordPayment, recordRefund, moveDeposit), `createClient()` | confirmed; no `createAdminClient` in that file; no upsert/update of money tables anywhere in `src/` | Pass | grep of `src/`; implementer static scan + `money-actions.test.ts` › PAY-02 |
| TC-07 | No DB function inserts money lines (incl. `approve_online_request`) | none | no `insert into payments/deposit_transactions` in any numbered migration (approve inserts `rentals` only) | Pass | grep; **new QA test** pins it per migration file |
| TC-08 | Team-name read leaks nothing cross-business | session client, own business only, minimal columns | `business_memberships` read with RLS (`members_read_team` = `my_business_ids()`), `.eq("business_id", r.business_id)` (rental already RLS-scoped), `select("user_id, name, email")` | Pass | inspection; **new QA test** |
| TC-09 | Page safe if column missing | "—" | `created_by` undefined → `unknown` → "Regjistruar nga —"; failed team read → "—" (never "former") | Pass | `recorded-by.ts`; QA edge test (undefined/null/non-string) |
| TC-10 | Albanian copy | natural | "Regjistruar nga {name}", "pronari", "një ish-anëtar i ekipit" — natural | Pass | `dict.ts:1126-1128` |
| TC-11 | Tokens / 360px | tokens only, no overflow | `text-muted-foreground`, `min-w-0`, `break-words`, `shrink-0`; no raw colours added | Pass (inspection) | diff of `rentals/[id]/page.tsx` |
| TC-12 | #95 (spoofable created_by) logged correctly | open, owner SEC-01b/01c, pinned | known-issues #95, `database.md`, migration header, pgTAP P6 pin | Pass | docs + 070 P6 |
| TC-13 | pgTAP P5 temp `auth.users` insert/delete on real Supabase | robust | Same column set as `tests-seed/20_users.sql` (already proven in CI); no trigger on `auth.users` in repo SQL; temp user referenced by nothing else; all inside the rolled-back transaction. Left unchanged | Pass (inspection) / real run pending CI | 070 lines 115-120 vs 20_users.sql |
| TC-14 | Runbook accuracy | claims match evidence | "Tested on a local test database" — it was the PGlite stand-in (QA reproduced the 39 + 2,054 numbers there) | **Fixed by QA** (wording) | runbook "Why it is safe" |

## Defects

| ID | Sev | Description | Owner | Status |
|---|---|---|---|---|
| QA-PAY02-1 | P3 | Runbook said "tested on a local test database" without saying it was a stand-in, not real Supabase | Backend | **Fixed by QA** — wording now says PGlite stand-in and that CI `db.yml` must be green |
| QA-PAY02-2 | P3 | A member saved without a name is shown by **e-mail** on every rental line, to every member incl. agents (who cannot open `/team`). Same business only, and already readable through the API (`members_read_team`), so no new access — but a new on-screen exposure | PM / Designer | Open — recommend: name only; no name → "një anëtar i ekipit" (or require a name on invite) |
| QA-PAY02-3 | P3 (note) | All money lines from before the migration will show "Regjistruar nga —" forever | Designer | Open — consider hiding the line when unknown |
| Risk | — | `on delete set null` is an UPDATE on a money row. If SEC-01c / DAT-01 later adds an "immutable ledger" trigger on `payments`/`deposit_transactions`, deleting a login would start failing. Not a defect today (no trigger, 070 P7) | Technical Lead | For SEC-01c / DAT-01 design |

## Not verified

- **Real pgTAP on local Supabase** (`supabase test db`) and the real-login API tests: no Docker/Supabase CLI here. The stand-in uses a pgTAP shim and a simplified `auth.users`, and runs as superuser, so privilege differences (e.g. `DELETE on auth.users` by `postgres` in P5) are **needs CI `db.yml` verification**.
- **Running app**: real rendering, 360px, dark mode, PostgREST picking up the column after `notify pgrst`.
- **Production**: apply and fingerprint re-capture (founder, per runbook).

## Verdict

**Pass with known issues** — conditional on CI `db.yml` green (pgTAP incl. 070, fingerprint diff = exactly the
4 predicted rows until production is re-captured). No P0–P2. QA added
`src/lib/pay02-recorded-by.qa.test.ts` (15 tests) and fixed the runbook wording.


**Update 2026-12-10 (orchestrator, team decision):** QA-PAY02-2 fixed — money lines show the member's saved name only, never an e-mail ("një anëtar i ekipit" when no name). QA-PAY02-3 fixed — the "Regjistruar nga" line is hidden when the person is unknown (old lines, unreadable team list). Full suite 48 files, 1435 passed.
