# M1 step 2 — technical plan

FND-01 schema baseline · FND-02 phase 1 test & CI scaffold · SEC-02 `authorize()` in every Server
Action · SEC-03 owner-only complete export · DAT-01 app part (no more hard deletes)

- **Author:** Technical Lead (Driton) · **Date:** 2026-12-04 · **Status:** Plan, decided by the team under
  the founder's delegation of 2026-12-04 (M1 go-ahead). Nothing here changes RLS or production.
- **Binding inputs:** ADR-0001, 0002, 0003, 0006, 0008 · PDR-0008 · PRD `M1-01-roles-and-permissions`
  · decision pack §5.6 (live results) · code at branch `m1-trustworthy-core` on 2026-12-04.
- **Out of scope here:** step 1 (BKG-00, SEC-08, DAT-02, being done by Backend now), SEC-01 (RLS),
  VEH-00, PRC-00, BKG-01/02/03, PAY-02, SEC-04/06/07/09 except where stated.
- **Evidence labels:** *code* = confirmed by reading the code · *live* = confirmed by the founder's
  read-only checks (§5.6) · *[assumption]* = not verified · *[estimate]* = not measured.

---

## In plain words (for the founder)

Step 2 does four things you mostly won't see, and one you will:

1. **A complete, data-free blueprint of your database goes into the code.** Today nobody could rebuild
   your database from the code. After this step a robot on GitHub rebuilds it from scratch on every
   change and checks it matches the real one exactly. No customer data is involved.
2. **Automatic checks on every change.** Each proposed change gets green or red ticks on GitHub before
   it can be merged — calculations (prices, dates, availability) are tested automatically.
3. **Every Save button checks the person's role on the server.** Today a staff login that knows the
   browser's developer tools can refund money or download all your clients. After step 2 the server
   refuses anything the role doesn't allow, with a clear Albanian message. **Nothing changes for
   owners.** Your one agent account keeps everything it uses today (rentals, calendar, clients, taking
   payments, answering web requests); it loses refunds, cancelling paid bookings, returning deposits
   and the full export — which it should never have had.
4. **Only the owner can download the full export**, and it now contains everything (expenses, fines,
   deposits, activity log…), opens correctly in Excel with ë and ç, and can't carry spreadsheet tricks.
5. **"Delete" disappears for money history** (what you will see): cars are archived, rentals are
   cancelled with a reason, a declined web request is kept as cancelled instead of erased, and
   expenses and fines get "Void" instead of "Delete".

**What we need from you (about 45 minutes in total, spread over the step):**

| # | What | When | Time |
|---|---|---|---|
| 1 | Run **7 read-only copy-paste queries** in the Supabase SQL editor, exactly like last time, and send us the results. We send a step-by-step note. No password, no installing anything. | After you have applied the three step-1 fixes | ~25 min (maybe a 10-min second round) |
| 2 | Apply **one small database change** (adds "void" and "cancel reason" fields) by pasting one file, with our step-by-step note | Mid-step, after item 1 is finished | ~5 min |
| 3 | **Yes/no:** may we move the old, unused database files into an `archive` folder? It does not touch your live system or the app. Recommended: yes | Any time this week | 1 min |
| 4 | *Optional:* send your agent's business the two-line message we'll prepare, before the role checks go live | Before the SEC-02 release | 2 min |

**Not needed now:** your database password, any installation, any new account, any money. A free
second Supabase project ("test copy") is **not** needed in step 2; we'll ask you to create one
(5 minutes, free) before the permission rules move into the database in step 3.

---

## 0. Decisions made in this plan (summary)

| # | Decision | Why (short) |
|---|---|---|
| D-1 | **FND-01 baseline is reconstructed from repo SQL + live catalog, then proven by a "fingerprint" comparison**, not taken from `pg_dump`. Founder runs 7 read-only SELECTs; no password, no CLI, no Docker. `pg_dump` stays the fallback. | Same tool the founder already used safely for Q0–Q21; the live schema is simple (2 functions, 0 triggers, all policies known); the fingerprint diff gives the same proof a dump would. |
| D-2 | Baseline = production **as it was before step 1**, file `202612040000_baseline.sql`; step-1 files (`202612041200…1202`) replay on top; CI compares *baseline + step 1* with production captured *after* step 1. | Keeps the step-1 files valid as written, and proves they replay cleanly. |
| D-3 | **No hosted scratch Supabase project in step 2.** A local Supabase (Postgres 17) inside GitHub Actions is the scratch for FND-01 proof and FND-02 phase 2. Hosted scratch is created **by the founder** (free tier, own account) before SEC-01 goes to production (step 3). | Nothing in step 2 needs real logins against a hosted DB; avoids founder effort now. |
| D-4 | Test runner **Vitest**, node environment, co-located `src/lib/*.test.ts`, alias `@/` in config, no globals, `TZ=UTC` in CI. Lint via ESLint 8 + `eslint-config-next@14.2.15`. Node 22 LTS in CI. | Minimal dependencies, matches Next 14; Node 20 is end-of-life by now [assumption: Node 20 EOL April 2026]. |
| D-5 | CI: typecheck + lint **report-only**; unit tests, merge-marker/`.env` guard, authorize-coverage guard and no-financial-delete guard **blocking**. | ADR-0008 phase 1. |
| D-6 | `authorize(capability)` = one server helper over one **pure** decision function (`src/lib/authz.ts`); fails closed on every error; refuses users with more than one business; owner-only items are never grantable by overrides; every switch also requires its parent section. | ADR-0003 §4–7, PDR-0008. |
| D-7 | `getBusiness()`, `authorize()` and (tail of SEC-02) the middleware use **one** tenant resolver; no unordered `limit(1)` anywhere. | ADR-0003 §5 (both paths must agree). |
| D-8 | `pricing.override` interim (until PRC-01): the server computes the **standard price** with the same pure pricing code the form uses; without the switch the server **uses the standard price and ignores typed rate/total**; with it, a different price needs a reason and is logged. | PRD AC12; one source of truth — PRC-00 later reuses the same function. |
| D-9 | Error shape: `authorize` throws a typed `AuthzError`; each action style maps it in one helper to the PRD's Albanian copy; form-state actions keep inputs; button actions redirect back with a `toast=forbidden` key. | AC15/16; the three existing action styles stay as they are. |
| D-10 | Rollout of SEC-02 in six small PRs, **master-key actions first**, owner path unchanged, every PR revertible on its own (no DB change). | Highest risk first; fail-closed errors are visible immediately and cheap to roll back. |
| D-11 | SEC-03 export: owner-only, all business tables, paged in 1,000-row pages, CSV neutralised against formulas, UTF-8 BOM, audited with counts only. | PRD AC17–21. |
| D-12 | DAT-01 app part in two halves: **2a** (no migration) cars → archive only, rental delete removed → cancel with reason, decline → cancel-not-delete; **2b** one additive migration (cancel/void metadata columns) then expenses/fines "Void". | ADR-0006 said "app part needs no migration" — true for 2a only; expenses have no status column to void with. |
| D-13 | `permissions.ts` and its tests belong to the SEC-02 engineer, not QA. | Avoids two people editing the same module during the switch-key change. |

---

## 1. Work streams, file ownership and sequencing

No two engineers edit the same file. Where a file is shared by nature (`dict.ts`, `ci.yml`,
`package.json`) one stream owns it and the others send it requests.

| Stream | Item | Engineer | Owns these files (exclusive during step 2) |
|---|---|---|---|
| S1 | FND-02 ph. 1 | QA Engineer (TL reviews) | `package.json`, `package-lock.json`, `vitest.config.mts`, `.eslintrc.json`, `.nvmrc`, `.gitignore`, `tsconfig.tsbuildinfo` (untrack), `.github/workflows/ci.yml`, `scripts/check-merge-markers.mjs`, tests `src/lib/{pricing,availability,format,promo,extras,loyalty}.test.ts` |
| S2 | FND-01 | Backend Engineer A (TL pairs) | `supabase/config.toml`, `supabase/migrations/202612040000_baseline.sql`, `supabase/checks/fingerprint.sql`, `supabase/checks/expected/**`, `scripts/db/compare-fingerprint.mjs`, `.github/workflows/db.yml`, founder note `docs/engineering/runbooks/FND-01-capture-fingerprint.md`; later the drift section of `docs/engineering/database.md` (after the current edits on that file land) |
| S3 | SEC-02 | Backend Engineer B | `src/lib/authz.ts`, `src/lib/authz.test.ts`, `src/lib/authorize.ts`, `src/lib/action-errors.ts`, `src/lib/business.ts`, `src/lib/permissions.ts` + `permissions.test.ts`, `src/lib/audit.ts`, `src/lib/rental-price.ts` + test, `src/lib/rental-price.server.ts`, `src/lib/device-trust.ts` (new), `src/lib/supabase/middleware.ts` (phase F only), `scripts/check-authorize.mjs` + `scripts/authz-expected.json`, and **every action file in §4.5 except** those owned by S4/S5 |
| S4 | SEC-03 | Backend Engineer C | `src/app/(app)/export/route.ts`, `src/lib/csv.ts` + `csv.test.ts`, `src/lib/export-tables.ts` |
| S5 | DAT-01 app | Backend Engineer C (after S4) | `src/app/(app)/cars/[id]/page.tsx`, `src/app/(app)/rentals/[id]/page.tsx`, `src/app/(app)/requests/actions.ts`, `src/app/(app)/expenses/actions.ts`, `src/app/(app)/fines/actions.ts` (**including** the `authorize` calls for every action in these five files), `scripts/check-no-financial-delete.mjs`, migration `supabase/migrations/<ts>_financial_cancel_void_metadata.sql` (2b) |
| S6 | UI for S3–S5 | Frontend Engineer | `src/lib/i18n/dict.ts` + locales, `src/components/app-toaster.tsx`, `src/app/(app)/rentals/rental-form.tsx`, `src/app/(app)/settings/page.tsx`, new dialog components (`cancel-rental-dialog.tsx`, `void-dialog.tsx`), expense/fine/request list components, rentals list filter |

**Cross-stream rules**
- S1 pre-wires `ci.yml` to run `scripts/check-authorize.mjs` and `scripts/check-no-financial-delete.mjs`
  **if the file exists**; S3/S5 control strictness inside their scripts. S1 also adds the npm scripts
  `test`, `typecheck`, `lint` once, so nobody else touches `package.json`.
- Backend streams send copy keys (English key + proposed Albanian from the PRD) to S6; only S6 edits `dict.ts`.
- Step 1 is still open on `rentals/actions.ts`, `rentals/[id]/edit/page.tsx`, `s/[slug]/actions.ts`,
  `ratelimit.ts` and probably `dict.ts`. **No step-2 stream edits those files until step 1 is merged.**

**Order**

```
now ──► S1 scaffold ──────► merged (CI green on main) ───────────────────────────────►
now ──► S2 draft fingerprint queries ─► founder runs (after step-1 applied) ─► baseline PR ─► db.yml green ─► 2b migration authored
now ──► S3 phase A (new files only) ─► [step 1 merged + S1 merged] ─► phases B, C, D, E, E2, F (one PR each)
        S4 SEC-03 (after S3 phase A merged) ─► S5 DAT-01 2a ─► (after baseline + founder applied 2b) ─► S5 2b
        S6 follows S3/S4/S5 PRs (copy keys first, then UI pieces)
```

Parallel from day one: S1, S2, S3-phase-A. S4 and S5 start when phase A (`authorize` exists) is merged.
Release order to production: S1 (no runtime effect) → S3 A → S3 B → S4 → S3 C/D → S5 2a → S3 E/E2/F → S5 2b.

---

## 2. FND-01 — schema baseline

### 2.1 Context
- *code:* `schema.sql` fails on an empty DB (alters `rentals` before creating it); 26 unordered legacy
  files in `supabase/migrations/`; 4 tables with no SQL in the repo.
- *live (§5.6):* Postgres 17.11; only 2 public functions (`my_business_ids`, `rate_limit_hit`); no
  triggers in `public`; all policies listed (Q5); the 4 repo-less tables exist with known columns (Q11);
  column presence (Q12), indexes for 6 tables (Q13), all FKs (Q14), rentals constraints (Q9), buckets and
  views (Q20) captured. **Gaps:** full column definitions (types/defaults/nullability) for the other
  ~20 tables, CHECK/UNIQUE constraints outside `rentals`, indexes outside the 6 tables, grants,
  view definitions, bucket settings, triggers outside `public`, custom types, extension schemas.

### 2.2 Options

| Option | Founder effort | Risk | Proof strength |
|---|---|---|---|
| A. Founder runs `supabase db dump --schema-only` | Install the CLI (and, on most setups, Docker [assumption: the CLI runs `pg_dump` in a container]), find/reset the DB password, run commands in a terminal | Password handling on a non-technical machine; a reset password can break any tool that used it; dump contains Supabase-internal noise to clean | Strong |
| B. Supabase dashboard exports | Low | Free plan has no downloadable backups [assumption]; table "definition" views don't cover policies, grants, functions in one place | Partial — not sufficient alone |
| **C. Reconstruct + fingerprint (chosen)** | Paste 7 SELECT queries in the SQL editor they already used; download/copy results | Reconstruction errors — **caught mechanically** by the fingerprint diff | Strong: the rebuilt DB must produce byte-identical catalog listings to production |

**Decision D-1: option C**, with A as fallback only if the diff does not converge after two founder
rounds. Reasons: no secret leaves Supabase, no install, the founder already did this safely, and the
live schema is small and fully catalogued.

### 2.3 Approach
1. **Fingerprint queries** — S2 writes `supabase/checks/fingerprint.sql`: 7 plain `SELECT`s over system
   catalogs only, each returning one row per object with a normalised definition (sorted, whitespace
   collapsed), QA-reviewed for read-only-ness exactly as Q0–Q21 were:
   - **F1 tables & columns** — per table in `public`: RLS enabled/forced; per column (attnum order)
     name, `format_type`, not-null, default expression, identity, generated.
   - **F2 constraints** — every `pg_constraint` in `public`: table, name, type, `pg_get_constraintdef`.
   - **F3 indexes** — `pg_indexes` for `public` (`indexdef`).
   - **F4 policies** — `pg_policies` for `public` and `storage` (same as Q5, re-run after step 1).
   - **F5 code objects** — public non-extension functions (`pg_get_functiondef`, security definer,
     `proconfig`); views (`pg_get_viewdef`, `reloptions`); triggers in **every** non-system schema
     including `auth` and `storage` (name, table, `pg_get_triggerdef`) — Supabase's own triggers appear
     identically in the local stack, so only hand-made ones show up in the diff.
   - **F6 privileges** — `relacl` for public tables/views/sequences, `proacl` for public functions,
     `pg_default_acl` rows for `public`.
   - **F7 platform** — extensions (name, version, schema), custom types/enums in `public`,
     `storage.buckets` (id, public, size limit, allowed MIME types), `pg_publication_tables`.
   No query touches a business table's rows. Expected size: a few hundred rows in total.
2. **Founder runs them** (runbook in plain language, same safety belt as §5.2, scan for `@`, `eyJ`,
   36-char ids before sending). **Timing:** after the three step-1 files are applied in production.
3. **Secrets review** (ADR-0001 step 2) by S2 + TL; then commit the results as
   `supabase/checks/expected/production-<date>/F1.csv … F7.csv`.
4. **Write the baseline** `supabase/migrations/202612040000_baseline.sql` = production **before step 1**
   (D-2): from repo SQL where it matches the fingerprint, from F1–F7 where it doesn't (the 4 repo-less
   tables and the columns the code relies on). Sections in fixed order: extensions → types → tables
   (no FKs) → FKs → indexes → views → functions → RLS enable + policies (explicit, no catalog loops) →
   grants that differ from Supabase defaults → storage buckets (`insert … on conflict do nothing`) →
   storage policies. Header per ADR-0002, plus "recorded as already applied in production; never run
   against production".
5. **Local stack:** `supabase init` → `supabase/config.toml` with `[db] major_version = 17`.
   Legacy un-timestamped files in `supabase/migrations/` are skipped by the CLI
   [assumption: the CLI skips files not named `<timestamp>_name.sql` with a warning — **verified in the
   first CI run**; if it errors instead, the archive move (founder item 3) becomes blocking].
6. **CI proof** `.github/workflows/db.yml` (on PRs touching `supabase/**` + nightly): setup Supabase CLI
   → `supabase db start` → migrations applied from empty → run `fingerprint.sql` with `psql` against the
   local DB → `scripts/db/compare-fingerprint.mjs` diffs against `expected/`. **Blocking** once green.
   An explicit allow-list file covers known benign differences (e.g. extension patch versions of the
   local image), each line with a reason.
7. **Drift report** in `database.md` (after the current edit on that file lands): everything production
   had that the repo lacked and vice versa, each with keep / fix-forward decision; security drift also
   in `known-issues.md`.
8. **Archive** of legacy SQL only after founder item 3; until then `database.md` marks them superseded.

### 2.4 Hosted scratch project (D-3)
- Step 2 needs: a DB built from nothing (CI local ✔), catalog comparison (CI local ✔), additive 2b
  migration rehearsal (CI local ✔ — this is ADR-0002's "scratch first" for step 2).
- Step 3 needs a **hosted** scratch: rehearse SEC-01 (RLS swap) the way the founder will apply it, and
  click through with real owner/manager/agent test logins on a Vercel preview pointed at it. Creating
  it requires the founder's Supabase account → **the founder creates it** (free; ~5 min; we send the
  clicks) at the start of step 3 [assumption: the free plan allows a second active project and pauses
  idle projects after about a week — acceptable for a test copy].

### 2.5 Failure modes
| Failure | Effect | Mitigation |
|---|---|---|
| Founder result contains personal data or a secret | Leak into git | Scan instructions; S2+TL review before commit; queries read catalogs only |
| Reconstruction differs from production | False baseline | Fingerprint diff is blocking; nothing is accepted until empty (or allow-listed with reason) |
| Production changes between capture and acceptance (e.g. founder applies something) | Stale baseline | Capture date in folder name; any production change goes through a numbered file anyway (ADR-0002); re-capture if in doubt |
| Local image's Supabase internals differ from hosted (auth/storage triggers, default grants) | Noisy diff | Restrict F5/F6 to objects we own + allow-list Supabase-owned ones by name |
| CLI refuses legacy file names | db.yml can't run | Founder item 3 (archive move) |
| Diff never converges | Blocks FND-02 phase 2 and SEC-01 | Fallback A (dump with password) with a dedicated runbook |

### 2.6 QA verification
- Review `fingerprint.sql`: only `SELECT`, catalog-only, no business rows (QA signs as for Q0–Q21).
- db.yml run log shows: empty DB → all timestamped migrations applied → fingerprint diff empty (or only
  allow-listed lines). QA re-runs it once from a clean cache.
- Grep the baseline for `@`, `eyJ`, `http`, UUID literals: none, or each justified.
- Negative check: a PR that removes one policy from the baseline turns db.yml red.

### 2.7 Rollout / rollback
Nothing is applied to production — the baseline describes production. Rollback = revert the PR.
**Size [estimate]: M** — about 2–4 agent-days for S2, plus ~25 min founder (+ possibly 10 min).

---

## 3. FND-02 phase 1 — test & CI scaffold (no database)

### 3.1 Packages (dev dependencies, approved by ADR-0008; engineers install)
| Package | Version rule | Why |
|---|---|---|
| `vitest` | latest stable major at install time; record exact version in the lockfile | unit runner |
| `eslint` | `^8.57` | Next 14's `next lint` uses ESLint 8 + `.eslintrc` |
| `eslint-config-next` | ~~`14.2.15`~~ `14.2.35` exact (match `next`; see §3.7) | rules for `next lint` |

Nothing else (no jsdom, testing-library, coverage, tsconfig-paths plugin) in phase 1. *code:* no ESLint
config or package exists today, so `next lint` would stop at an interactive prompt in CI.

### 3.2 Config
- `vitest.config.mts` (renamed, §3.7 D7): `test.environment = "node"`, `include: ["src/**/*.test.ts"]`, `resolve.alias`
  `@` → `./src`, no globals (tests `import { describe, it, expect } from "vitest"` so `tsc` is happy).
- `.eslintrc.json`: `{ "extends": "next/core-web-vitals" }`.
- `.nvmrc`: `22`. **Do not** add `engines` to `package.json` (it would change Vercel's production Node
  version — separate decision).
- npm scripts: `"test": "vitest run"`, `"test:watch": "vitest"`, `"typecheck": "tsc --noEmit"`; keep `lint`.
- `.gitignore`: add `*.tsbuildinfo`; `git rm --cached tsconfig.tsbuildinfo` (untracks, keeps the local file
  — ADR-0008 covers this; it is not a file deletion).

### 3.3 First tests (S1 writes; characterisation first)
Rule: tests describe today's behaviour. ~~Where today's behaviour is a known bug, write `it.fails(...)`~~
**Superseded by §3.7 D2:** a known bug is pinned with a normal assertion of today's (wrong) value plus a
`// KNOWN ISSUE #NN` comment; the fix PR changes the assertion deliberately.

| Module | Cases |
|---|---|
| `pricing.ts` | `bestPrice` at 1/6/7/8/13/14/29/30/31/60 days with and without weekly/monthly; integer cents only; `applicablePriceRule` car-specific beats business-wide, latest start wins, open `end_date`, date outside rule; `effectiveRates` percent ±, `fixed_daily`, weekly/monthly scaling |
| `availability.ts` | back-to-back (return 10:00 = pickup 10:00) not overlapping; CANCELLED/COMPLETED don't block; `carsOutNow`, `carsReservedSoon` window edges; `liveVehicleStatus` |
| `format.ts` | `formatMoney` (EUR, 0, negative, large); `rentalDays` at exact 24 h, 24 h + 1 min, same day; `paymentState`/`remainingCents` (unpaid/partial/paid/overpaid); `formatDate` `dd/MM/yyyy` under `TZ=UTC` |
| `promo.ts`, `extras.ts` | expired/inactive/over-limit codes, percent vs fixed, discount never > total; `sanitizeExtras` drops negatives/empty names, `extraAmount` flat vs per-day |
| `loyalty.ts` | VIP threshold, win-back days, `waNumber` normalisation |

`permissions.ts` tests are written by S3 (D-13), because S3 changes that module.

### 3.4 Workflow `.github/workflows/ci.yml` (on `pull_request` and push to `main`)
1. checkout · setup-node 22 with npm cache · `npm ci`
2. **Guard (blocking):** `scripts/check-merge-markers.mjs` — fails on lines starting `<<<<<<< `,
   `>>>>>>> ` anywhere, or a line exactly `=======` in non-Markdown files; fails if any tracked file
   matches `.env*` other than `.env.example`.
3. **Unit tests (blocking):** `TZ=UTC npm test`.
4. **Typecheck (report-only):** `npm run typecheck`, `continue-on-error: true`; write the error count to
   the job summary (the count is the QA-02 burn-down number).
5. **Lint (report-only):** `npm run lint`, same treatment.
6. **Build (report-only first, blocking once green twice):** `next build` with placeholder public env
   values; no secrets in CI (ADR-0008).
7. **If present (blocking, strictness inside the script):** `node scripts/check-authorize.mjs`,
   `node scripts/check-no-financial-delete.mjs`.
Permissions: `contents: read`. No production secrets anywhere.

### 3.5 Risks
- `npm ci` may fail if `package-lock.json` is out of sync with `package.json` *[not verified — nothing
  could be run]*; S1 regenerates the lock with `npm install` once and commits it.
- GitHub Actions minutes: phase 1 run ≈ 3–5 min [estimate] — within the free allowance for a private
  repo [assumption: GitHub Free includes 2,000 min/month].
- Making checks *required* before merge is a repository setting → optional founder click (or the
  orchestrator with the founder's OK). Until then, red checks are advisory.

### 3.6 QA verification / rollback
Throwaway PRs prove each gate: a failing test → red; a merge marker → red; a type error → still green
with count reported; `git ls-files | grep tsbuildinfo` → empty. Rollback: revert; nothing runs in
production. **Size [estimate]: S–M** (1–2 agent-days).

### 3.7 Technical Lead decisions after the S1 review (2026-12-05; addendum to ADR-0008)
| # | Question | Decision | Reason |
|---|---|---|---|
| D1 | vitest 4 vs 5 | **vitest 4** (`^4.1.12`) | 5 wants `@types/node` ≥ 22; bumping Node types is out of phase-1 scope. Revisit with the Node 22 production decision. |
| D2 | Known-bug convention | **Assert today's value + `// KNOWN ISSUE #NN` comment** (not `it.fails`) | `it.fails` passes on *any* failure (a thrown error, a renamed export), so it hides regressions; several items are "product to confirm" and have no agreed correct value to write. The fix PR flips the assertion. Comments now carry #13, #52, #54–#60. |
| D3 | `TZ` default in vitest config | **Keep `process.env.TZ ??= "UTC"`** | Same results on a laptop in Prishtina and in CI until TIME-01 (#13) makes date logic zone-explicit; an explicit `TZ=` still wins. |
| D4 | `next-env.d.ts` in `.gitignore` | **Keep it ignored (QA was right)** | Generated by Next on every build/dev and never tracked in this repo; Next's own template ignores it. Checked: `tsc` gives the same 16 errors with and without it, so CI (which typechecks before building) is unaffected. |
| D5 | `tsconfig` includes `Claude outputs/` | **Excluded** (`"exclude": ["node_modules", "Claude outputs"]`) | Archive, not product code; its stale copies added 3 type errors. Baseline is now **16** (15 dup keys in `dict.ts`, 1 in `s/[slug]/layout.tsx`). |
| D6 | `actions/checkout@v5`, `setup-node@v5` | **Keep v5** | Current majors; GitHub-hosted runners support them. |
| D7 | Vite "ESM in a file loaded as CommonJS" warning | **Renamed to `vitest.config.mts`** | Explicit ESM without adding `"type": "module"` (which would change how Next/PostCSS configs load). |
| D8 | Next.js security exposure | **Upgrade now `next` + `eslint-config-next` 14.2.15 → 14.2.35 (exact pin)**; schedule a supported-line upgrade (Next 15.5/16 + React 19) as a separate, founder-approved M1 item | 14.2.35 is the last 14.x release and closes CVE-2025-29927 (middleware bypass) and the Dec 2025 App Router DoS (CVE-2025-55184/67779). Next 14 is end-of-life: later advisories (e.g. CVE-2026-23864 App Router DoS, Server Actions DoS GHSA-m99w/p3m5) have **no 14.x fix**. `npm audit` still reports them against 14.2.35. |

Residual `npm audit` items after D8 (assessed, not fixed in phase 1): `next` (EOL line, see D8);
`zod` 3.x memory exhaustion GHSA-mrhx-c7xc-m3w5 (fix only in zod 4 — major; Server Action bodies are
capped at 6 MB, track with the framework upgrade); `postcss` inside `next` (build-time only, our own
CSS — not reachable by users); `eslint`/`glob`/`minimatch`/`rimraf`/`flat-cache` (dev tooling only).
**Never run `npm audit fix --force`** — it installs Next 16 and zod 4 unreviewed.

---

## 4. SEC-02 — `authorize()` in every Server Action

### 4.1 Context (code)
- Actions call `requireBusiness()` only ("is a member"), except `settings/staff-actions.ts`
  (`requireRole(["owner"])`). `requirePermission()` (`business.ts:99-106`) is unused and redirects
  instead of refusing.
- Membership picked with unordered `limit(1)` in `business.ts:21-26` and `supabase/middleware.ts:153-158`;
  middleware treats "no membership" as owner and fails open.
- 9 actions use the master key (list in ADR-0003 §4) → their own check is the only lock.
- Live: 1 agent account, 0 managers, 0 users in two businesses (Q18, PRD AC8).

### 4.2 Design (D-6)

**Capabilities**
```ts
// src/lib/authz.ts — pure, no Next/Supabase imports
export type Section = "rentals" | "clients" | "cars" | "marketing" | "finance" | "website" | "settings";
export type Switch  = "payments.record" | "payments.refund" | "pricing.override"
                    | "rentals.void" | "requests.decide" | "finance.write";
export type Fixed   = "owner"     // owner only, never grantable
                    | "manager"   // owner or manager by role, never grantable (e.g. client archive)
                    | "member"    // any member of the resolved business
                    | "self";     // signed-in user acting on their own account (no business needed)
export type Capability = Section | Switch | Fixed;

export const SWITCH_PARENT: Record<Switch, Section> = {
  "payments.record": "rentals", "payments.refund": "rentals", "pricing.override": "rentals",
  "rentals.void": "rentals", "requests.decide": "rentals", "finance.write": "finance",
};

export type Tenant =
  | { kind: "none" } | { kind: "ambiguous"; count: number }
  | { kind: "one"; businessId: string; role: string; overrides: unknown; viaOwnerFallback: boolean };

export function resolveTenant(memberships: {business_id: string; role: string; permissions: unknown}[],
                              ownedBusinessIds: string[]): Tenant;
export function decide(t: Tenant, cap: Capability, roleDefaults: unknown):
  { ok: true } | { ok: false; code: AuthzCode };
```
Rules in `decide` (all unit-tested, every role × capability × override shape):
- `owner` role → everything except nothing-is-allowed items (there are none in the capability list;
  "nobody deletes financial history" is enforced by removing the actions, DAT-01).
- Unknown role string → **deny** everything except `member`/`self` (stricter than today's "treat as staff";
  live has only owner/staff, so nobody is affected).
- Section: per-person override (boolean) wins, else business role default (`role_permissions`), else
  built-in default. `calendar` keys are ignored; Calendar = `rentals` (PRD AC32).
- Switch: allowed only if the parent section is allowed **and** the switch is (override → role default →
  built-in default: agent `payments.record`, `requests.decide`; manager all six).
- `owner`, `manager`: from the role only; overrides are ignored even if a crafted request stored them (AC6).
- Overrides that are not a plain object, or non-boolean values → **deny** (fail closed), log once.
- Built-in defaults live in `permissions.ts` for now; SEC-01 moves them into the database and adds a
  test that both agree (ADR-0003 §2). Customised business defaults keep working for sections.

**Resolver** `resolveTenant`: all membership rows for the user (no `limit`) + businesses where
`owner_id = user` (owner fallback, used only when the user has **no** membership rows). One distinct
business → `one`; zero → `none`; more → `ambiguous` (refused everywhere, AC8 message).

**Server helper**
```ts
// src/lib/authorize.ts — server only
export class AuthzError extends Error {
  code: "UNAUTHENTICATED" | "NO_BUSINESS" | "AMBIGUOUS_MEMBERSHIP" | "FORBIDDEN"
      | "OWNER_ONLY" | "NOT_FOUND" | "CHECK_FAILED";
}
export type AuthzContext = {
  userId: string; businessId: string; business: Business; role: Role;
  can(cap: Capability): boolean;                       // for conditional checks inside an action
  assertOwns(table: OwnedTable, id: string): Promise<void>; // id belongs to businessId, via the RLS client
};
export async function authorize(need: Capability | Capability[] /* any-of */,
                                 opts?: { action: string }): Promise<AuthzContext>;
```
- Reads the **current** user (`auth.getUser()`), memberships, business row and (non-owners) role
  defaults on **every call** — no caching across requests, no JWT claims (ADR-0003 §3, AC7).
- Any Supabase error, missing row or exception → `CHECK_FAILED` (deny). Never "allow on error".
- `assertOwns` uses the RLS client (`select id … where id = $1 and business_id = ctx.businessId`) → proves
  the *user* can see it, which matters most in master-key actions. Table list is a typed whitelist.
- On deny: `console.warn("[authz]", { action, cap, code, role, businessId })` — no names, emails or ids
  of people; plus an activity-log row `permission_denied` (action, capability) for FORBIDDEN/OWNER_ONLY
  so the owner can see attempts.
- `getBusiness()` / `requireBusiness()` keep their signatures but use `resolveTenant` (ambiguous → null /
  throw). `requireRole`/`requirePermission` become thin wrappers over `authorize`, then unused.
- `logAudit` receives `businessId`/`userId` from the context (fixes *code* `audit.ts:28-34`, which
  looks up the business by `owner_id` only, so agents' actions are logged with no business).

**Error shape for the UI (D-9)** — `src/lib/action-errors.ts`:
`actionErrorMessage(e): Promise<string | null>` returns the translated PRD copy, or `null` if `e` isn't an
`AuthzError` (then rethrow).

| Code | Copy key (PRD) |
|---|---|
| FORBIDDEN | "You're not allowed to do this. If you need it, ask the owner." |
| OWNER_ONLY | "Only the owner can do this." |
| AMBIGUOUS_MEMBERSHIP | AC8 text ("Kjo llogari është e lidhur me më shumë se një biznes. Na kontaktoni.") |
| UNAUTHENTICATED / NO_BUSINESS | existing "Please sign in again." |
| NOT_FOUND | "This record was not found." *(new key — Designer to word)* |
| CHECK_FAILED | "We couldn't check your access. Try again." *(new key — Designer to word)* |

Per action style (all three exist today):
1. **Form-state actions** (`useFormState`, return `{ error }`) → `return { error }`; inputs stay (AC15).
2. **RPC-style** (`{ ok, error }`) → `return { ok: false, error }`.
3. **Button form actions** (return `void`, redirect with `?toast=`) → `authorizeOrRedirect(cap, backPath)`:
   on deny `redirect(backPath + "?toast=forbidden")` (or `owner_only`); S6 adds the toast keys in
   `app-toaster.tsx`. `redirect()` must be called **outside** any `try/catch` that swallows it.
4. **Read helpers** (search, promo preview, device list) → return an empty/neutral result.

### 4.3 `pricing.override` interim (D-8)
- New pure `src/lib/rental-price.ts`: `standardRentalPrice({ rates, rules, vehicleId, pickupDate
  /* the submitted YYYY-MM-DD string, as the form uses */, days })` → `{ dailyCents, totalCents }` built
  only from `applicablePriceRule` + `effectiveRates` + `bestPrice` — the exact chain the form uses
  (*code:* `rental-form.tsx:127-166`). Loader `rental-price.server.ts` reads the vehicle's rates and the
  business's price rules with the RLS client. **PRC-00 reuses this** for the public site.
- `createRental` / `updateRentalAction` / `extendRental`:
  - without `pricing.override`: ignore submitted `daily_rate`/`total`; store the standard values; if the
    submitted values differed, log `price_override_blocked` (tamper signal). Promo (already server-checked)
    and extras still apply.
  - with it: accept typed values; if they differ from standard, require `price_reason` (PRD AC12) and log
    `price_overridden` with before/after cents and reason. Applies to owners too (PRD AC12); ships in the
    **same PR** as S6's reason field so no owner is ever blocked by a missing field.
  - edit with unchanged car, dates and price → no check (an agent editing notes on a discounted rental
    keeps the owner's price). Changed dates/car by someone without the switch → standard price.
  - open-ended rentals (total 0 at creation) → no check at creation.
- Known residual (PRC-01, M2): extras' unit prices still come from the form (*code:* `extras.ts:41-55`
  only clamps to ≥ 0).

### 4.4 Rollout order (D-10) — one PR each, each revertible alone
| Phase | Content | Behaviour change |
|---|---|---|
| A | `authz.ts` (+ full matrix tests), `authorize.ts`, `action-errors.ts`, `business.ts` on the resolver, `permissions.ts` switch defaults, `audit.ts` context, `scripts/check-authorize.mjs` **report-only** | None for current users (0 ambiguous accounts) |
| B | All **master-key** actions (§4.5 ⚿) + `team/page.tsx` gate + `device-trust` fix (§4.6) | Agent loses: car/website photo & document edits, client-document removal (never used by them today [assumption]) |
| C | Owner-only: `updateBusiness` (+ fix false success: `.select("id")` and error on 0 rows), staff actions (last-owner rule AC9, owner-only keys stripped from overrides, activity-log before/after AC29), onboarding guard | Managers (0 live) refused on identity |
| D | Money: payments, refunds, deposits, cancel with/without money, `finance.write` actions, invoices, revenue goal | Agent loses refund / deposit return / paid-cancel |
| E | Remaining sections: cars, clients, marketing, website, rentals, search, waitlist | Section checks match the nav the agent already sees |
| E2 | `pricing.override` interim with S6's form change | Agent's typed prices ignored |
| F | Middleware uses `resolveTenant` (no `limit(1)`, no "no membership = owner"); rest of SEC-04 stays separate | Navigation agrees with actions |

`check-authorize.mjs` becomes **blocking** at the end of phase E. It uses the TypeScript compiler API
(already installed) to list every exported function of every `"use server"` file, every inline
`"use server"` function and every `route.ts` under `src/app/(app)`, and fails if one doesn't call
`authorize`/`authorizeOrRedirect` or isn't in `scripts/authz-expected.json` as exempt with a reason. It
also extracts the capability literal and compares it to the expected map (§4.5) — the map is the test oracle.

### 4.5 Action → capability map (39 `"use server"` files)
⚿ = uses the master key (guard is the only lock; ownership check mandatory). Owner of the file in
step 2 in brackets when not S3.

| # | File | Functions → capability |
|---|---|---|
| 1 | `(app)/calendar/block-actions.ts` | `createMaintenanceBlock`, `deleteMaintenanceBlock` → `cars` (D8; agents view only); owns vehicle/block |
| 2 | `(app)/cars/[id]/page.tsx` [S5] | `deleteVehicleAction` → **removed** (DAT-01); until then `owner` |
| 3 | `(app)/cars/actions.ts` | `createVehicle`, `updateVehicle`, `setVehicleStatus`, `archiveVehicle` → `cars` |
| 4 | `(app)/cars/document-actions.ts` ⚿ | `addVehicleDocument`, `removeVehicleDocument` → `cars`; owns vehicle |
| 5 | `(app)/clients/[id]/page.tsx` | `softDeleteClientAction`, `restoreClientAction` → `manager` (client archive: owner/manager, fixed) |
| 6 | `(app)/clients/actions.ts` | `createClientRecord` → any of `rentals`,`clients`; `updateClientRecord` → `clients` |
| 7 | `(app)/clients/document-actions.ts` ⚿ | `addClientDocument` → any of `rentals`,`clients`; `removeClientDocument` → `manager`; owns client |
| 8 | `(app)/dashboard/goal-actions.ts` | `setRevenueGoal` → `finance.write` (writes `businesses` — see F-3) |
| 9 | `(app)/expenses/actions.ts` [S5] | `addExpense` → `finance.write`; `deleteExpense` → replaced by `voidExpense` (`finance.write`); until 2b: `owner` |
| 10 | `(app)/fines/actions.ts` [S5] | `addFine`, `setFineStatus` → `finance.write`; `deleteFine` → `voidFine` (`finance.write`); until 2b: `owner` |
| 11 | `(app)/invoices/actions.ts` | `issueFromRegister` → `finance.write` (own check; today it only delegates — *code* `:9-13`) |
| 12 | `(app)/loyalty/actions.ts` | `saveLoyaltySettings` → `marketing` (writes `businesses` — F-3) |
| 13 | `(app)/marketing/marketing-actions.ts` | `setMarketingFeature` → `marketing` (writes `businesses` — F-3) |
| 14 | `(app)/marketing/promo-actions.ts` | `createPromoCode`, `deletePromoCode`, `togglePromoCode` → `marketing`; `checkPromoCode` → any of `rentals`,`marketing` (read; neutral result on deny) |
| 15 | `(app)/pricing/actions.ts` | `createPriceRule`, `deletePriceRule` → `marketing` |
| 16 | `(app)/profile/actions.ts` ⚿ | `updateMyProfile`, `uploadAvatar`, `removeAvatar`, `changeMyPassword` → `member`; writes pinned to `user_id = ctx.userId and business_id = ctx.businessId` |
| 17 | `(app)/rentals/[id]/edit/page.tsx` | `updateRentalAction` → `rentals` + §4.3; owns rental, vehicle, client (*code:* today **no** business check at all, `:26-30`) |
| 18 | `(app)/rentals/[id]/handover/actions.ts` | `completeHandover`, `updateClientDocs`, `saveSignature` → `rentals`; owns rental |
| 19 | `(app)/rentals/[id]/page.tsx` [S5] | `deleteRentalAction` → **removed** (DAT-01); until then `owner` |
| 20 | `(app)/rentals/actions.ts` | `createRental` → `rentals` (+ `payments.record` if an upfront payment > 0, + §4.3); `recordPayment` → `payments.record`; `recordRefund` → `payments.refund` (cap = PAY-02); `moveDeposit` (return or keep) → `payments.refund`; `markReturned`, `extendRental` → `rentals`; `cancelRental` → `rentals` + reason required, and `rentals.void` when the rental has any payment or deposit movement |
| 21 | `(app)/rentals/condition-actions.ts` ⚿ | `saveConditionDetails`, `addConditionPhoto`, `removeConditionPhoto` → `rentals`; owns rental (replaces local `assertOwnRental`) |
| 22 | `(app)/requests/actions.ts` [S5] | `approveRequest`, `declineRequest` → `requests.decide` |
| 23 | `(app)/reviews/actions.ts` | `deleteReview` → `marketing` |
| 24 | `(app)/search-actions.ts` | `globalSearch` → any of `rentals`,`clients`,`cars` (returns `[]` on deny) |
| 25 | `(app)/settings/actions.ts` | `getTrustedDevices`, `revokeDevice`, `getMfaStatus`, `enrollTwoFactor`, `verifyEnroll`, `disableTwoFactor`, `revokeAllDevices` → `self` (scoped to own user; moves to Profile in SEC-07); `updateBusiness` → `owner` |
| 26 | `(app)/settings/extras-actions.ts` | `addExtra`, `updateExtra`, `deleteExtra`, `addCommonExtras` → `marketing` (moved from settings, PDR-0008) |
| 27 | `(app)/settings/review-actions.ts` | `saveGoogleReview` → `marketing` (writes `businesses` — F-3) |
| 28 | `(app)/settings/staff-actions.ts` ⚿ | `createStaff`, `updateStaffRole`, `removeStaff`, `updateStaffPermissions`, `updateRoleDefaults` → `owner` |
| 29 | `(app)/waitlist/actions.ts` | `setLeadStatus`, `addManualLead`, `deleteLead` → `clients` |
| 30 | `(app)/website/car-actions.ts` ⚿ | `saveCarDetails` → `website`; owns vehicle |
| 31 | `(app)/website/photos-actions.ts` ⚿ | `addCarPhoto`, `removeCarPhoto`, `makeCoverPhoto`, `setCoverPosition` → `website`; owns vehicle |
| 32 | `(app)/website/site-actions.ts` ⚿ | `saveSite` → `website` — may write only `phone`, `email`, `address` on `businesses` (public contact data, not identity); documented master-key exception (F-4) |
| 33 | `(auth)/actions.ts` | `login`, `signupStart`, `verifySignup`, `resendSignupCode`, `requestPasswordReset`, `resetWithCode` → **exempt** (pre-login; rate-limited); `updatePassword` → `self`; `trustCurrentDevice` → **stop exporting** (§4.6) |
| 34 | `app/actions.ts` | `logout`, `setLocale` → exempt (no data access beyond own session); `markWelcomeSeen` → `self` |
| 35 | `invoice/[id]/actions.ts` | `issueInvoice` → `finance.write`; owns rental |
| 36 | `onboarding/actions.ts` ⚿ | `createBusiness` → `self` **and** resolver returns `none` (refuse if the user already belongs to any business — *code:* today only `owner_id` is checked, `:56-61`, so an agent could create a second business and become "two-business") |
| 37 | `s/[slug]/actions.ts` ⚿ | `createOnlineReservation`, `createLead`, `submitReview` → **exempt** (public, anonymous; business from slug, ids validated against it, rate-limited); reviewed under BKG-01/PRC-00, not here |
| 38 | `verify-2fa/actions.ts` | `verifyTwoFactor` → `self` (session-bound; no business required) |
| 39 | `verify-device/actions.ts` | `sendDeviceCode`, `verifyDeviceCode` → `self` |

Not a `"use server"` file but in scope: `(app)/team/page.tsx` ⚿ (reads users' emails with the master
key) → `authorize("owner")` at the top of the page, before any master-key call; `(app)/export/route.ts` → SEC-03.
Any new master-key use must be added to the ADR-0003 §4 list in `security-model.md` — this plan adds
`audit.ts` (writes `audit_log`) and `onboarding/actions.ts` (creates the owner membership) to that list.

### 4.6 Findings from this review (to add to `known-issues.md`; not added here because that file is being edited)
| # | Finding | Evidence | Severity | Fix in |
|---|---|---|---|---|
| F-1 | `trustCurrentDevice(uid)` is **exported from a `"use server"` file**, so it may be callable from a browser with any `uid`, setting a valid trusted-device cookie for another user's account (still needs that user's password + 2-step code) | *code* `(auth)/actions.ts:55`; whether Next 14 exposes an action that no client component imports: **needs running-app verification** | P1 potential | SEC-02 B: move to `src/lib/device-trust.ts` (not a server-action module); callers pass the server-verified user id |
| F-2 | `updateRentalAction` has no business/role check; relies on RLS alone | *code* `rentals/[id]/edit/page.tsx:26-30` | P1 | SEC-02 E |
| F-3 | Marketing, loyalty, Google-review and revenue-goal saves update `businesses` with the RLS client; only the owner may update `businesses` (repo `schema.sql:270-272`; live policy per Q4) and errors aren't checked → for managers these saves silently do nothing | *code* `marketing-actions.ts:19`, `loyalty/actions.ts:18`, `review-actions.ts:12`, `goal-actions.ts:19` | P2 (0 managers live) | SEC-02 checks affected rows and shows an honest error; SEC-01 adds a narrow permission-checked path for these columns |
| F-4 | `saveSite` writes business phone/email/address with the master key for any member | *code* `website/site-actions.ts:28-35` | P1 | SEC-02 B: `website` capability + column whitelist |
| F-5 | `logAudit` uses the master key and resolves the business by `owner_id` only → agent actions are logged without a business | *code* `audit.ts:28-34,43` | P2 | SEC-02 A |
| F-6 | Onboarding lets an existing member create a second business | *code* `onboarding/actions.ts:56-61` | P2 | SEC-02 C |
| F-7 | Extras' unit prices come from the form | *code* `extras.ts:41-55`, `rentals/actions.ts` (`extras_json`) | P2 | PRC-01 |
| F-8 | No ESLint config/packages; `next lint` would prompt interactively | *code* `package.json`, repo root | P3 | FND-02 ph. 1 |

### 4.7 Failure modes
| Failure | Effect | Mitigation |
|---|---|---|
| Wrong capability on an action | Owner/agent wrongly refused (fail closed) or agent wrongly allowed | Expected map is data, compared by the CI guard; matrix unit tests; QA reviews map against PDR-0008 |
| Owner refused by a bug | Business blocked | Unit test: owner allowed for every capability; phase-by-phase release; instant rollback (Vercel "promote previous deployment" or revert) |
| `redirect()` swallowed by a `try/catch` | Action silently "succeeds" | `authorizeOrRedirect` outside try blocks; lint-like check in `check-authorize.mjs` |
| Extra DB round-trips slow actions | ~2–3 small queries per action (today ~2) | Single membership query with business join; acceptable at this scale [estimate] |
| Customised `role_permissions` with `calendar` only | Agent loses calendar | `calendar` maps to `rentals`; live has 1 agent with defaults [assumption: no custom calendar-only setting — check Q18 `role_default_rows`] |
| Price rule date differs between browser and server | Agent's standard price differs from what the form showed | Server uses the submitted `pickup_date` string for rule lookup, like the form; timezone correctness is ADR-0007 (M2) |
| SEC-01 not yet shipped | Agent can still bypass actions via the database API with their own login | Stated honestly (PRD AC31); SEC-01 in step 3 |

### 4.8 QA verification
- **Unit:** `authz.test.ts` — full table: 3 roles + unknown role × 17 capabilities × {no override, grant,
  revoke, malformed} × {custom role defaults, none}; ambiguous/none tenants; owner-only never grantable;
  switch without parent section denied. `rental-price.test.ts` against the form's examples.
- **Static:** `check-authorize.mjs` blocking; its extracted map equals §4.5.
- **Mocked server tests** (Vitest, Supabase client stubbed): `authorize` returns `CHECK_FAILED` on query
  error, on missing user, on two memberships; `assertOwns` refuses a foreign id.
- **Real-login checks:** not possible without a database in step 2 → crafted-request role tests run in
  FND-02 phase 2 (local Supabase seeded with owner/manager/agent × business A/B) and are a **gate for
  SEC-01**, not for SEC-02. Justification: SEC-02 only narrows access, fails closed, and is revertible in
  minutes; the owner path is covered by unit tests.
- **Manual on the preview build** (no production data): screens render; forbidden toast appears; form
  keeps its inputs.

### 4.9 Rollout / rollback
No database change. Each phase deploys alone; rollback = Vercel previous deployment or revert of that PR.
Before phase D goes live: optional founder message to the business with the agent (PRD). **Size
[estimate]: M–L** (≈ 4–6 agent-days for S3 incl. tests and E2; backlog said M).

---

## 5. SEC-03 — owner-only, complete, CSV-safe export

- **Gate:** `authorize("owner")` first line of `GET`; non-owners get the not-allowed response (PRD AC21);
  S6 shows the export links only to the owner (`settings/page.tsx:151-165`).
- **Complete (AC17):** one list in `src/lib/export-tables.ts`: businesses (own row), site_settings,
  vehicles (incl. archived), clients (incl. deleted), rentals (all statuses), payments,
  deposit_transactions, expenses, traffic_fines, rental_extras, price_rules, promo_codes,
  maintenance_blocks, rental_conditions (data + file names, not files), leads, reviews, email_log,
  audit_log, business_memberships (name, role, contact fields — no auth data), role_permissions.
  **Excluded:** trusted_devices, login_locations, rate_limits (security telemetry, not business data).
  Each table filtered by `business_id` explicitly as well as by RLS.
- **Paged (AC18):** `fetchAll(table)` loops `.order("id").range(from, from+999)` until a short page
  [assumption: the project's API row cap is 1,000 — paging is correct whatever the cap is]. Pure paging
  logic tested with a fake fetcher returning 2,500 rows.
- **CSV-safe (AC19):** `src/lib/csv.ts` — a cell whose first character is `=`, `+`, `-`, `@`, tab or CR gets
  a leading `'`; always quote cells containing `,` `"` CR LF; prefix the file with a UTF-8 BOM; JSON
  values serialised then neutralised; CSV for every table in the list (`?table=` whitelist).
- **Audited (AC20):** `logAudit({ action: "data_exported", businessId, metadata: { format, tables,
  row_counts } })` — counts only, no content.
- **Size risk:** very large JSON could exceed the host's response limit [assumption: about 4.5 MB on
  Vercel functions]; today's data is tiny (9 rentals). If a business approaches it, the UI offers
  per-table CSV (already supported). Streaming/zip is a later item, not M1.
- **QA:** csv unit tests (each dangerous prefix, BOM, ë/ç, quotes, newlines); paging test; static map says
  `owner`; on a preview with a seeded DB in phase 2: ≥ 2,500 rows exported. **Rollback:** revert.
  **Size [estimate]: S** (≈ 1 agent-day).

---

## 6. DAT-01 app part — no more hard deletes (ADR-0006)

**2a — no migration (S5, after SEC-03)**
- **Cars:** remove `deleteVehicleAction` and its button (it deletes payments and rentals — *code*
  `cars/[id]/page.tsx:22-50`); `archiveVehicle` is the only path (`cars`). Confirm dialog wording by the Designer.
- **Rentals:** remove `deleteRentalAction` and its button (`rentals/[id]/page.tsx:30-45`). Cancel via
  `cancelRental` (S3 owns that function): reason required; rentals with money need `rentals.void` and
  show "record the refund separately" (refund cap = PAY-02). Until 2b, the reason is stored in the
  activity-log metadata of `rental_cancelled`.
- **Online request decline:** `update rentals set status = 'CANCELLED'` **where** `source = 'online' and
  approved = false and status = 'RESERVED'` (no delete). Zero rows updated → "This booking is already
  approved — cancel it from the rental page." Activity-log row `request_declined` with optional reason.
  S6 hides unapproved cancelled online rentals from the default rentals list. Proper *Declined/Expired*
  states arrive with BKG-01; the stale car status after decline is VEH-00.
- **Guard:** `scripts/check-no-financial-delete.mjs` (blocking) fails on `.from("<t>").delete(` for
  rentals, payments, deposit_transactions, expenses, traffic_fines, vehicles anywhere in `src/`
  (expenses/fines allowed until 2b via an explicit, dated exception list).
- **Not financial, deletes stay** (permission-gated by SEC-02): extras catalog (rentals keep a snapshot),
  maintenance blocks, promo codes, price rules, reviews, leads, client documents, team members.

**2b — after the baseline is committed (S5)**
- One additive migration `supabase/migrations/<ts>_financial_cancel_void_metadata.sql`: nullable
  `cancel_reason`, `cancelled_by`, `cancelled_at` on `rentals`; `voided_at`, `voided_by`, `void_reason`
  on `expenses` and `traffic_fines`. Header per ADR-0002; verification query; rehearsed by db.yml.
- Founder applies it (founder item 2); **then** the app PR merges: `voidExpense`, `voidFine`
  (`finance.write`, reason required), reports exclude voided rows by default; `cancelRental` writes the
  columns (and still logs). The exception list in the guard is emptied.
- The database rules (no DELETE policies, `restrict` foreign keys) remain the DAT-01 database part with
  SEC-01 (step 3).

**Failure modes:** an approved request can no longer be declined by mistake (refused); cancelled online
requests clutter lists (filtered); 2b app deployed before the migration → void fails (order enforced:
migration first, app second; columns are unused by older code, so the migration alone is harmless).
**QA:** guard red on a planted delete; decline on approved → refused; cancel without reason → refused;
agent cancel of a paid rental → refused; reports totals unchanged by voided/cancelled rows as specified.
**Rollback:** 2a revert; 2b forward-fix only (columns are additive and harmless). **Size [estimate]:
S–M** (≈ 1.5–2.5 agent-days incl. 2b).

---

## 7. Founder decisions and actions needed

| Item | Type | Plain-words ask |
|---|---|---|
| Run the 7 read-only queries (FND-01) | Action | As in the "In plain words" table, item 1 |
| Apply the 2b database change | Action | Item 2 |
| Move old database files to `supabase/archive/` | **Yes/no** (moves files; ADR-0001 §6) | Item 3 — recommended yes; it becomes blocking only if the CLI refuses the old file names |
| Require green checks before merging on GitHub | Optional click (repository setting) | We send the clicks, or allow the orchestrator to do it |
| Hosted test copy of the database | Not now — step 3 | Free, ~5 min, your Supabase account |

Nothing here needs a password, payment or a new paid service (PDR-0002).

## 8. Changes to the backlog order (for the PM/orchestrator to apply — `backlog.md` not edited here)
1. **FND-02 phase 1 merges first** in step 2; SEC-02 action PRs wait for it (and for step 1 to merge).
2. **The server price calculation core moves from PRC-00 into SEC-02 (E2)**, because `pricing.override`
   cannot be enforced without it; PRC-00 then only wires the public site to the same function (no second
   price calculator).
3. **DAT-01 app part needs one small additive migration (2b)** for expenses/fines void and cancel reasons;
   ADR-0006's "app part needs no migration" holds for cars, rentals and declines only.
4. **The middleware's membership lookup (part of SEC-04) rides with SEC-02 phase F**, because ADR-0003 §5
   requires actions and navigation to resolve the business the same way. The rest of SEC-04 is unchanged.
5. **Real-login role tests become a gate for SEC-01, not for SEC-02** (no database in step 2).
6. SEC-02 re-estimated **M → M–L** [estimate].
7. ADR-0001 step 1 amended to allow the fingerprint-proven reconstruction (D-1); recorded in the ADR.

_Owner: Technical Lead · Last reviewed: 2026-12-04_
