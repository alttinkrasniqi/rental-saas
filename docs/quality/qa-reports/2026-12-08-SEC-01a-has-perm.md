# QA report: SEC-01a (PR 3.7): `has_perm()`, `role_default_perms()`, membership index

- **Date:** 2026-12-08 (finished 2026-12-09) · **QA:** Teuta (QA Automation) · **Branch:** `sec01a-has-perm`, commit `f232443`
- **Reviewed:** `git diff main...HEAD` (8 files: migration, verify SQL, pgTAP `040_has_perm`, Vitest `sec01a-parity`, db.yml TODO, runbook, database.md, backlog)
- **Read first:** ADR-0003, PDR-0008, M1-step3-plan §5, `src/lib/authz.ts`, `src/lib/permissions.ts`, `src/lib/authorize.ts`, `src/lib/tenant.ts`, `src/lib/team-rules.ts`, `settings/staff-actions.ts`, `docs/engineering/database.md`, runbook `2026-12-08-SEC-01a-migration.md`

## Verdict: **Pass with known issues** (conditional on CI)

The migration is additive, safe to paste in one go and well hardened. By code inspection I found
**no case where `has_perm` and `decide()` answer differently**. The parity test catches drift (5 of 5
mutations failed it). The implementer's concern (point 3) is **not a live defect**: the current app
cannot write a `role_permissions` row without section keys.

**Condition:** I could not run the database tests (Docker is not running on this machine). The
pgTAP matrix (735 checks), the "applied twice" claim and the fingerprint row counts were **not
verified by QA**. The PR's `db.yml` run must show pgTAP **PASS** and a fingerprint difference of
**exactly the 5 predicted rows** before the founder gets the runbook.

## Environment

| Available | Not available |
|---|---|
| Worktree on Windows 10, Node, `node_modules`, Vitest 4.1.12, `tsc`, repo guard scripts | Docker (`docker info` → "failed to connect to the docker API … dockerDesktopLinuxEngine"), so no `supabase start` / `supabase test db`, no live or scratch database, no running app |

## Test cases

| ID | What | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| T1 | `npm test` | all green | 45 files, 1363 passed, 7 expected-fail, 0 failed | Pass | `npm test` output |
| T2 | `node scripts/check-no-financial-delete.mjs` | OK | `OK (295 files scanned)` | Pass | command output |
| T3 | `node scripts/db/check-test-seed.mjs` | OK | `OK (11 file(s) scanned, synthetic data only)` | Pass | command output |
| T4 | `node scripts/check-authorize.mjs` | 0 missing/mismatch | `97 entry points … ok 83, exempt 15, missing 0, mismatch 0, … stale 0` | Pass | command output |
| T5 | `node scripts/check-merge-markers.mjs` | OK | `OK (497 text files scanned)` | Pass | command output |
| T6 | `tsc --noEmit` | no new errors | 16 errors, all in files this PR does not touch (`i18n/dict.ts` duplicate keys, `s/[slug]/layout.tsx`). Already there before this PR; the build ignores them | Pass (no new) | command output |
| T7 | Parity test alone | green | 34/34 passed | Pass | `npx vitest run src/lib/sec01a-parity.test.ts` |
| T8 | Mutation M1: staff switch default + `payments.refund` in `permissions.ts` | parity red | 5 failed (A staff, A pgTAP literal, D S1 staff, …) | Pass | vitest output, then reverted |
| T9 | Mutation M2: staff sections + `cars` | red | 6 failed | Pass | same |
| T10 | Mutation M3: `finance.write` parent → `rentals` | red | 3 failed (B parents, D S2/S3 manager) | Pass | same |
| T11 | Mutation M4: SQL-only change, staff default + `cars` in the migration | red | 1 failed (A staff) | Pass | same |
| T12 | Mutation M5: manager switches lose `rentals.void` | red | 4 failed | Pass | same; `git status` clean afterwards |
| T13 | Additive-only (code inspection + parity part C regex) | no policy/table/column/table-grant change | Only `create or replace function` ×2, `comment on function` ×2, revoke/grant on the two **new** functions, `create index if not exists`. No drop/alter/policy/RLS statement | Pass | migration text; parity C tests green |
| T14 | `has_perm` ↔ `decide()` disagreement hunt | none | none found (table below) | Pass (inspection) | code inspection |
| T15 | Point 3: can the app write switch-only role rows? | — | No (see Finding F-3) | Not a live defect | code + git history |
| T16 | Runbook | plain, verify query with expected, rollback, F3/F5/F6 only | Yes; F3 54→55, F5 21→23, F6 33→35 consistent with `expected/2026-12-06` end rows (`rows=54/21/33`) and the F5/F6 query shape (one row per function) | Pass (inspection) | runbook; `tail -1` of F3/F5/F6.csv; `fingerprint.sql` |
| T17 | pgTAP `040_has_perm` (735) and existing DB suites | pass | **not run** | Not verified | no Docker |

### T13 details: migration hygiene

- **Transaction:** `begin; … commit;` then `notify pgrst` outside it. A failure inside rolls back everything. The runbook tells the founder to send `rollback;` after a red error, which is harmless.
- **Idempotent:** `create or replace` keeps the function's privileges, and the revoke/grant lines run again without errors. `create index if not exists` works the same way. Running it twice makes no change (by inspection; the "applied twice" claim was not re-run by QA).
- **`create index` without `concurrently`: correct.** `concurrently` cannot run inside a transaction block, and the Supabase SQL editor sends the script as one batch. A plain build holds a SHARE lock that pauses writes to `business_memberships` only. That table has a few rows per business, so the build takes milliseconds. Writes there happen only on Team-screen edits. `concurrently` would add risk (a failed concurrent build leaves an INVALID index behind) and gain nothing.
- **SECURITY DEFINER hygiene:** `set search_path = ''`; every object is schema-qualified (`public.business_memberships`, `public.businesses`, `public.role_permissions`, `public.role_default_perms`, `auth.uid()`). The jsonb operators `?`, `->` and `is distinct from` resolve from `pg_catalog`, which is always searched first. `p_perm` is only compared against literal arrays and never used in dynamic SQL, so injection is not possible. The function only reads the caller's own membership, and it returns `false` for any business that is not the caller's, so it reveals nothing about other businesses (not even whether an id exists).
- **EXECUTE:** revoked from `public` **and** `anon`. This is needed because the F6 "default privileges for new functions" row grants `anon=EXECUTE`. Granted to `authenticated` and `service_role`. The function is callable through `/rpc/has_perm` by signed-in users, which is harmless because it only answers about the caller.
- `role_default_perms` is `immutable` with a fixed search_path. Revealing the built-in defaults is harmless.

### T14: disagreement hunt (has_perm vs decide), by code inspection

| Case | `decide()` / `resolveTenant()` | `has_perm` | Same? |
|---|---|---|---|
| Owner without a membership, owns 1 business | owner fallback → all | `owner_id` fallback, count = 1 → role owner | yes |
| Owner without a membership, owns 2 businesses | ambiguous → refuse | count ≠ 1 → false | yes |
| Has a membership AND owns another business | membership wins | membership branch, the owned business is ignored | yes |
| Member of 2 businesses | ambiguous → refuse everything (incl. `member`) | `v_n > 1` → false before `member` | yes |
| Membership role null or unknown | `invalid` (null) / unknown_role | impossible: `role not null` + CHECK (owner/manager/staff) in the baseline | n/a |
| Owner/manager with overrides `{owner:true}` | role only | `owner`/`manager` decided before overrides are read | yes |
| Unknown permission, `calendar`, `self`, `''`, `RENTALS`, null | refused (`self` is the app's no-business capability) | not in the known list → false | yes (`self` is intentionally absent from the DB) |
| `member` for an unknown-role member | ok | true (before the role check) | yes |
| Overrides `[]` / string | malformed → refuse sections and switches | `jsonb_typeof <> object` → false | yes |
| Overrides JSON `null` | the client receives `null` → none | `'null'` → treated as none | yes |
| Override value `"true"`, `1`, `null` | malformed → refuse | `is distinct from 'true'::jsonb` → false | yes |
| A role row of the business not an object (other role) | parse fails → refuse manager and staff | `bool_or(... ≠ object)` → false | yes |
| Two rows for one role | parse fails | `count(*) <> count(distinct role)`; also impossible (UNIQUE) | yes |
| Section missing from the customised row | off | `v_stored -> s` is NULL → false | yes |
| Switch missing from the customised row | falls through to the built-in default | same | yes |
| Switch on while its parent section is off | refused | parent checked first | yes |
| Stored switch value malformed, parent on | refuse | `is not distinct from true` → false | yes |
| Business asked about is not the caller's | n/a (the app uses the resolved tenant) | `v_tenant is distinct from p_business` → false | stricter in the DB, as intended |

RLS check: the app reads memberships, owner fallback and `role_permissions` through the RLS
client. `has_perm` reads the same rows as definer. Today's policies (`members_read_team`,
`role_perms_read`) let a member see exactly those rows, so both sides see the same input.

## Findings

### F-3 (point 3): switch-only `role_permissions` rows. **Not a live defect today.**

- **Only writer:** `updateRoleDefaults` in `src/app/(app)/settings/staff-actions.ts` (service role, owner-only guard). It builds the row with `buildAccessMap` (`src/lib/team-rules.ts`). `parseAccessForm` always sets **every** `PERMISSIONS` key (`sections[k] = seen.get(k) === "on"`), whatever the form sends. Every saved row therefore contains all 8 section keys plus any switches.
- **History:** the original writer (commit `7615af9`, which also created the table) also wrote every `PERMISSIONS` key (`for (const k of PERMISSIONS) p[k] = …`). No version of the app has written a row without section keys.
- **Direct API:** `role_permissions` has a select policy only. pgTAP `020_current_staff_powers` already pins "agent-a cannot update role_permissions (0 rows)" and "owner-a cannot update … directly either".
- **Remaining ways:** a hand edit in the Supabase table editor or SQL, or the test seed (below). → `[needs live DB check]`. A read-only query for the founder, to run with the next fingerprint capture:
  ```sql
  select count(*) as rows_missing_a_section
  from public.role_permissions
  where not (permissions ?& array['rentals','clients','cars','marketing','finance','website','settings']);
  -- expected: 0
  ```
- **Severity if it ever happens:** P2. Managers and agents of that business lose every section; this fails closed and does not leak data. The app and the DB behave the same way, so the parity is correct.
- **Recommendations (not fixed here):** (a) SEC-01b adds owner-write on `role_permissions`. Its write path (policy `with check` or a definer function) must require all section keys. Otherwise a direct-API write by an owner could produce this lock-out. (b) SEC-09 (Team screen redesign) must keep sending all sections, or keep `parseAccessForm`'s "absent = off" for sections. If a new form sent only switches, every section would be **switched off**. That is a different and worse risk, and worth a unit test when SEC-09 is built.

### D-1 (P3, Backend + QA): the test seed's `role_permissions` rows are unrealistic
`supabase/tests-seed/30_data.sql` seeds `{"rentals.create": true, "payments.record": true[, "payments.refund": true]}`.
No current app version writes that shape, and `rentals.create` is not a known key. With these rows,
seeded managers and agents have **no sections** under `has_perm` (pgTAP S2b pins this). Once SEC-01b/01c
policies call `has_perm`, every seeded manager/agent test would test a locked-out user, not a
normal one. **Fix before SEC-01b:** seed the shape the app writes (8 section keys + switches) or
seed no rows (built-in defaults). Not changed here, because it can affect other pgTAP files and I
could not run them.

### D-2 (P3, QA/Backend): pgTAP S7 is pinned to this moment in history
`040_has_perm` S7 pins 44 public policies, 5 storage policies, 16 `members_access` tables and an md5
of every policy's deparsed text. Assessment:
- **Across Postgres builds:** low risk. CI pins `major_version = 17` (`config.toml`). `pg_get_expr` text is stable within a major version, and the test fixes `search_path` before reading `pg_policies` (deparse depends on it). The `proconfig` comparison (`search_path=""`) is how Postgres has always stored `set search_path = ''`. Note that `setup-cli version: latest` floats the CLI and image minor version.
- **Real weaknesses:** the md5 repeats the blocking F4 fingerprint (which compares policies with production row by row and shows *which* one differs), while the md5 only says "something changed". Also, **SEC-01b must rewrite S7** (it adds policies, and its policies use `has_perm`), and recomputing the hash needs a running DB.
- **Recommendation:** in SEC-01b, replace the md5 and the counts with F4 as the single check for "policies unchanged". Keep only "no policy uses has_perm" until 01b flips it. I did not edit the file, because I cannot run pgTAP here and a mistake would turn blocking CI red.

### O-1 (process): test claims in the runbook
The runbook tells the founder that "735 checks … all passed; the existing 1,039 database checks still pass".
database.md describes the local run as a "local PGlite rebuild". PGlite is not the Supabase
Postgres image, so roles, `auth.uid()` and default privileges may differ. QA could not reproduce the
claim. **Do not hand the runbook to the founder until the PR's db.yml run shows pgTAP PASS.**

### Predicted CI (db.yml), by inspection
- Fingerprint compare: **red, exactly 5 "only in rebuilt" rows** (F3 index, F5 ×2, F6 ×2), by design. The TODO next to `EXPECTED_DIR` explains it. F1, F2, F4 and F7 are not touched by the migration (no column, constraint, policy, bucket or setting).
- Seed check, seed apply, pgTAP (blocking) and `rls-api`: expected green. Nothing else in the PR changes app behaviour.
- **Not verified:** whether the compare step's red marks the whole job red and so hides other results. Later steps use `if: !cancelled()`, so they still run.

## Not verified

| Item | Why | How to close |
|---|---|---|
| pgTAP `040_has_perm` 735 checks, other DB suites, "applied twice" | No Docker | db.yml on the PR |
| Exact fingerprint difference (5 rows) | No local DB | db.yml artifact `fingerprint-local` |
| Production has no switch-only/`{}` `role_permissions` rows | No production access (by rule) | founder runs the read-only query in F-3 |
| Supabase SQL editor shows no "destructive operation" warning for this script | No access | founder at apply time (runbook already says: Cancel and report if shown) |
| `has_perm` performance inside policies | No policies use it yet | SEC-01b explain test (plan §5) |

## Housekeeping
- After `npm test`, `src/lib/__snapshots__/proxy-access.qa.test.ts.snap` showed a line-ending-only change. I reverted it and did not commit it.
- `supabase/.temp/` (created by the `npx supabase --version` probe) is untracked and not committed.
- Mutation edits to `permissions.ts` and the migration were reverted with `git checkout --` (working tree clean afterwards).
