# M1 step 3 — technical plan

FND-02 phase 2 database tests · VEH-00 calculated car status · PRC-00 public price · BKG-01/02/03
online requests and open-ended rentals · PAY-02 who recorded a payment · SEC-01 role-aware RLS ·
DAT-01 database part · SEC-04/06/07/09 alongside

- **Author:** Technical Lead (Driton) · **Date:** 2026-12-06 · **Status:** Plan, decided by the team
  under the founder's delegation of 2026-12-04. Nothing in this document changes code, RLS or
  production. Every migration below is applied by the founder; RLS changes happen only under ADR-0003
  (accepted).
- **Starting point:** `main` @ 1355dc8. Step 2 done and live: FND-01 baseline + blocking fingerprint
  (`db.yml`, `supabase/checks/expected/2026-12-06`), FND-05 (Next 16 / React 19), SEC-02 A–F2,
  SEC-03, DAT-01 2a + 2b (migration `202612061200` applied).
- **Binding inputs:** ADR-0003, 0005, 0006, 0007, 0008 · PDR-0007, 0008 · PRDs `M1-01`, `M1-02`,
  `M1-03` · step-2 plan D-3 (hosted scratch in step 3) · `known-issues.md` (rows cited as `#n`).
- **Evidence labels:** *code* = confirmed by reading the repo · *live* = confirmed by the founder's
  read-only checks · `[assumption]` = not verified · `[estimate]` = not measured ·
  `[needs live DB check]`.
- **Out of scope:** PAY-01 (one database function for ledger + paid total; closes QA-D-1 and #70),
  INV-01 beyond the optional unique index, TIME-01 (ADR-0007 full), password re-authentication
  (#76 residual), storage bucket hardening (#66). All stay M2 unless noted.

---

## In plain words (for the founder)

Step 3 finishes the "trustworthy core":

1. **A robot tests the database's own locks on every change.** It builds a test copy with two fake
   rental companies (A and B) and fake owner / manager / agent logins, then tries to read and change
   the other company's data. Company A must never see company B. It also writes down, honestly, what
   an agent can still do today that they shouldn't (the known gap "P0-1") so we can prove it is
   closed later. No real customer data is ever used.
2. **Car badges are calculated, never typed.** "Available / Reserved / Rented" always matches the
   calendar.
3. **Online requests stop blocking cars forever.** A web request holds the car for a few hours (6 by
   default), then the hold ends by itself. The office is never blocked. Declining never deletes.
   The price the web customer sees uses your real price rules.
4. **A rental "with no return date" blocks its car until it comes back**, so nobody can book a car
   that is still out.
5. **Every payment shows who recorded it.**
6. **The permission lock moves into the database** (the main goal of M1): an agent's login can't
   refund, see revenue or change prices even with technical tricks — and nobody can permanently
   delete money history, not even through the database.

**What we need from you** (details and recommendations in §9):

| # | What | When | Time |
|---|---|---|---|
| 1 | Read a 1-page note on how online requests will behave for your customers (hold, expiry, "call us for today") and say yes or what to change | Before BKG-01 building starts (week 1–2) | 5 min |
| 2 | **Create a free second Supabase project ("test copy")** and put its keys in GitHub and Vercel (we send the clicks). It never holds real data | When SEC-01a merges (≈ week 2) | 15 min |
| 3 | Apply 5 small **additive** database changes (they only add things), with our step-by-step notes; can be done in 2 sittings | As each one is ready (weeks 2–4) | ~5 min each |
| 4 | Run 2 read-only counting queries (open-ended rentals with bookings behind them; old unanswered web requests) | Before BKG-03b / BKG-01c | 5 min |
| 5 | Try the test copy as owner, manager and agent (we give you 3 test logins), then apply **the permission lock** | End of step 3 | 30 min |
| 6 | Apply the "no deleting money history" database change | After item 5 is stable for 2–3 days | 5 min |
| 7 | Look at the Team screen mockup; release go-ahead for the online-request change and the permission lock | As they come | 10 min each |

No payment, no password of the live database, no new paid service (PDR-0002).

---

## 0. Decisions made in this plan (summary)

| # | Decision | Why (short) |
|---|---|---|
| D3-1 | **FND-02 phase 2 = two PRs.** 3.1: synthetic seed + pgTAP tests (tenant isolation, P0-1 characterisation, constraint/grant regressions), **report-only**. 3.2: real-login tests through the local Auth + REST API, then both flip to **blocking**. | Small first PR; real-login needs the full local stack, which must not disturb the blocking fingerprint job. |
| D3-2 | **Seed is synthetic and lives outside `supabase/migrations/`** (`supabase/tests-seed/`), applied by `psql` **after** the fingerprint step. Emails `@example.test` (reserved TLD), fixed fake UUIDs, no real names/phones/IBANs. The seed refuses to run on a database that contains any non-test business. | Seed must never reach production or the fingerprint; fail closed if run on the wrong DB. |
| D3-3 | **P0-1 is pinned, not fixed, in 3.1**: tests assert today's staff powers and are labelled `KNOWN ISSUE P0-1 (#1)`. SEC-01 must flip them in the same PR. | Same "characterisation first" approach as FND-02 phase 1; a change in DB behaviour can't go unnoticed. |
| D3-4 | **SEC-01 split into a/b/c:** 01a additive (`has_perm()`, role defaults in the DB, membership index), 01b add role-aware policies **beside** today's (no behaviour change), 01c drop `members_access` + legacy `own X` (the real switch). Rollback file for 01c written before it is applied. | ADR-0003 rollout; 01a is needed early because VEH-00 functions check permissions with it. |
| D3-5 | **Online requests move to their own table `booking_requests`**, not a new status on `rentals`. Approval is one database function that creates the rental. | Reports and `client_stats` count every non-cancelled rental (code: baseline §6) — a request status on `rentals` would leak into revenue/outstanding unless every query is fixed. A separate table also serves GjejRent later. |
| D3-6 | **One lock per car** (`pg_advisory_xact_lock` on the vehicle id) shared by: create hold, approve request, (later) create rental in a DB function. Final safety net stays `rentals_no_overlap`. | PDR-0007 approval rule 2; AC4 (two simultaneous requests → one hold). |
| D3-7 | **Phone normalisation has one implementation, in TypeScript** (`src/lib/phone.ts`, also fixes #57); the database stores its output (`phone_normalized`) and never re-implements it. | One source of truth; no SQL twin to drift. |
| D3-8 | **DAT-01 database part rewrites the money FKs once**: `on delete restrict` and, in the same rewrite, composite `(x_id, business_id)` FKs for tenant integrity (#17, ADR-0003 §8). Created `NOT VALID`, then validated. | Both changes touch the same constraints; doing them together means one risky migration instead of two. |
| D3-9 | VEH-00 mileage/promo writes go through `security definer` functions that call `has_perm()` and check the rental's business. | ADR-0005 M1 slice point 4; prerequisite for 01c (#39). |
| D3-10 | Hosted scratch is used for (a) rehearsing each migration exactly the way the founder applies it and (b) a Vercel preview with test logins. CI may run the same tests against it on manual trigger only. | Local CI cannot prove "what the founder pastes works on hosted Supabase". |

---

## 1. PR order, owners and dependencies

```
Week 1        3.1 FND-02 2a ─► 3.2 FND-02 2b (blocking) ─────────────────────────────┐ gate for SEC-01
              3.3 PRC-00 · 3.4 VEH-00a · 3.5 SEC-04/06 rest · 3.6 SEC-07 · SEC-09 mockup (parallel, app-only)
Week 2        3.7 SEC-01a [M additive] ─► 3.8 VEH-00b [M additive] ─► 3.9 PAY-02 [M additive]
              3.10 BKG-03a [M additive] · 3.12 BKG-01a [M additive]   (founder creates scratch, F2)
Week 3        3.13 BKG-01b (app) ─► 3.14 BKG-02 ─► 3.15 BKG-01c (legacy path off; F4 count)
              3.11 BKG-03b [M RISKY, after F4 count = 0]
Week 4        3.16 SEC-01b+c [M additive + M RISKY] ─► scratch rehearsal ─► F5 ─► 3.17 SEC-09 release
Week 4–5      3.18 DAT-01 DB [M RISKY] ─► QA M1 exit report
```
`[M …]` = PR contains a migration the founder applies. Weeks are a sequence guide `[estimate]`, not a promise.

| PR | Item | Owner (reviewer) | Depends on | Migration | Size `[estimate]` |
|---|---|---|---|---|---|
| 3.1 | FND-02 2a — seed + pgTAP, report-only | QA Engineer (Backend for seed vs schema, TL) | — | none | S–M, 1.5–2.5 d |
| 3.2 | FND-02 2b — real-login API tests; DB tests blocking | QA Engineer (TL) | 3.1 + 3 green runs | none | S, 1–1.5 d |
| 3.3 | PRC-00 — public site uses `rental-price.server.ts` (E2) incl. extras from catalog; quote snapshot returned to the action | Backend (QA) | — | none | S, 1 d |
| 3.4 | VEH-00a — stop writing `vehicles.status` from create/handover/return/extend/cancel/web/approve/decline; screens show calculated status; maintenance check on every path in `Europe/Tirane` days (#41, #29). PM decides the "soon" window for #59 | Backend + Frontend (QA, TL) | — | none | M, 2–3 d |
| 3.5 | SEC-04 rest (MFA/permission checks fail closed, #4) + SEC-06 `/activity` → owner+manager (#30) | Backend (QA) | — | none | S, 1 d |
| 3.6 | SEC-07 — personal 2-step login + trusted devices move to Profile (#36) | Frontend (Designer, QA) | — | none | S, 1 d |
| 3.7 | SEC-01a — `has_perm(business_id, perm)`, role defaults in DB (`role_default_perms()` seeded by migration), index `business_memberships(user_id)` (#67); pgTAP for every matrix cell of `has_perm`; Vitest parity test `permissions.ts` ↔ DB | Backend (TL) | 3.2 | **additive** | S–M, 1.5–2 d |
| 3.8 | VEH-00b — `record_handover()`, `record_return()`, `use_promo_code()` definer functions with `has_perm('rentals')` + business check; app switched to them (#39) | Backend (TL, QA) | 3.4, 3.7 | **additive** | S–M, 2 d |
| 3.9 | PAY-02 — `payments.created_by`, `deposit_transactions.created_by` (default `auth.uid()`, FK `auth.users on delete set null`); "recorded by" on rental page; PM confirms #55/#56 | Backend + Frontend (QA) | 3.2 | **additive** | S, 1–1.5 d |
| 3.10 | BKG-03a — `rentals.expected_return_at` + CHECK `> pickup_at` (NOT VALID then validate); open-ended creation runs overlap + maintenance checks; overdue warning in office; public site unavailable (#28) | Backend + Frontend (Designer copy, QA) | 3.4 | **additive** | S–M, 2 d |
| 3.11 | BKG-03b — replace `rentals_no_overlap` with the blocking-window constraint (ADR-0005 §3) | Backend (TL) | 3.10 applied + F4 count = 0 | **RISKY** (drops/re-adds a constraint) | XS–S, 0.5 d |
| 3.12 | BKG-01a — `booking_requests` table (role-aware RLS from day one), `create_online_request()`, `approve_online_request()`, `decline_online_request()`, advisory lock per car, hold length on `businesses` (`request_hold_hours`, default 6, CHECK in 2/6/12/24), **business-wide hold cap** (`request_hold_cap`, default 3, CHECK 1–10, checked under the lock), `blocked_phones` table, release-hold function (F1 addendum) | Backend (TL) | 3.7, 3.3 | **additive** (new table + functions + 1 column) | M, 3 d |
| 3.13 | BKG-01b — public site writes requests (not rentals); date limits (tomorrow…12 months, ≤ 30 days, `Europe/Tirane`); Requests screen with countdown, approve/decline via functions, walk-in auto-decline + WhatsApp prefill; one email per approval (#42) | Frontend + Backend (Designer copy, QA) | 3.12, F1 | none | M, 3–4 d |
| 3.14 | BKG-02 — `src/lib/phone.ts` (fixes #57), find-or-create client by normalised phone, max 2 live holds per phone, per-IP limit **3/hour + 6/day** fails closed, blocked-number check, owner "release hold" / "block number" buttons (PDR-0007 founder addendum) | Backend (QA) | 3.13 | none (uses 3.12 column) | S, 1–1.5 d |
| 3.15 | BKG-01c — remove the legacy `approved = false` rental path once legacy pending rows = 0 (F4) | Backend (QA) | 3.13 live + F4 | none | XS, 0.5 d |
| 3.16 | SEC-01b + 01c — role-aware policies per table/command; `businesses` (#61), `email_log` (#64), `role_permissions` owner-write; then drop `members_access` and legacy `own X` (#62); flip P0-1 tests; rollback file | Backend (TL pairs, QA) | 3.2, 3.8, 3.9, 3.15, F2 | 01b **additive**, 01c **RISKY** | L, 4–6 d |
| 3.17 | SEC-09 — Team screen per PDR-0008 (mockup first); released with/after 01c so it is never shown as protection before it is | Designer → Frontend, Backend (QA) | 3.16 | none | M, 2–3 d |
| 3.18 | DAT-01 DB — `restrict` + composite tenant FKs on money tables (#63, #17); `businesses.owner_id` no longer cascades from `auth.users` (#46); pgTAP proves deletes fail; optional unique `(business_id, invoice_no)` (#33) with a stop-if-duplicates pre-check | Backend (TL, QA) | 3.16 applied | **RISKY** (FK rewrite) | M, 2–3 d |

**Total ≈ 32–45 agent-days** `[estimate]`, of which ~8 can run in parallel in week 1.

Ordering rules:
- Every PR with a migration ships **migration first, app second** (DAT-01 2b runbook pattern): the
  app change that uses it merges only after the founder has applied it and re-captured the fingerprint.
- From 3.2 on, **every migration PR includes pgTAP tests** for what it adds, and updates the
  fingerprint expectations as in the 2b PR.
- Nothing in 3.16 merges until 3.8 is live: otherwise agents lose handover/return (ADR-0003 sequencing).
- PAY-01 (QA-D-1, #70) is not pulled in; 01c must not make it worse (agents keep `payments.record`
  insert; refunds stay server-capped as today).

---

## 2. PR 3.1 — FND-02 phase 2a: database tests (concrete)

### 2.1 Files

| File | Purpose |
|---|---|
| `supabase/tests-seed/00_guard.sql` | Refuses (raise exception) if `public.businesses` contains any row whose slug does not start with `test-`, or if `current_database()`/host looks non-local (`inet_server_addr()` not loopback/docker) — fail closed on a real DB |
| `supabase/tests-seed/10_helpers.sql` | Schema `tests` (never in migrations): `tests.uid(label)` → fixed UUID; `tests.act_as(label)` = `set_config('role','authenticated',true)` + `set_config('request.jwt.claims', json {sub, role:'authenticated', aal:'aal1'}, true)`; `tests.act_as_anon()`; `tests.reset()` back to `postgres`; `tests.rows_visible(table, business)` etc. Grants usage to `authenticated`, `anon` |
| `supabase/tests-seed/20_users.sql` | Inserts **minimal** `auth.users` rows (id, instance_id, aud, role, email, created/updated, empty meta) **only if no user with that email exists** — so 3.2 can pre-create the same emails through the Auth API and this file just finds them. `encrypted_password` stays null: these rows cannot log in |
| `supabase/tests-seed/30_data.sql` | Business A and B, memberships, and one row in every business table (below) |
| `supabase/tests/database/001_rls_enabled.test.sql` | Every table in `public` has RLS on (#65 guard); no table without policies except `rate_limits` (allow-list with reason) |
| `supabase/tests/database/010_tenant_isolation.test.sql` | A ↔ B matrix (§2.4) |
| `supabase/tests/database/020_current_staff_powers.test.sql` | P0-1 characterisation (§2.5) |
| `supabase/tests/database/030_regressions.test.sql` | `rentals_no_overlap` exists and raises 23P01; back-to-back allowed; `rate_limit_hit` not executable by `anon`/`authenticated` (SEC-08); 202612061200 columns exist; `my_business_ids()` returns only the caller's business |
| `scripts/db/check-test-seed.mjs` | Blocking lint on the seed: every email ends `@example.test`, phones match the fake pattern `+38300000xxx`, no `@gmail`/`@hotmail`/etc., no IBAN-shaped strings, no `eyJ` tokens |
| `.github/workflows/db.yml` | New steps in the **same job** after the fingerprint step (§2.6) |
| `package.json` | `db:test` script for developers (`supabase db reset` → seed → `supabase test db`) |
| `docs/engineering/testing-strategy.md` | T11/T12 rows point to the files; how to run locally |

`supabase/tests/` contains only test files (the CLI runs every file there `[assumption: checked in
the first CI run; fallback: run pg_prove via the CLI image on an explicit file list]`). Each test file
starts `begin; create extension if not exists pgtap with schema extensions; select plan(n);` and ends
`select * from finish(); rollback;` — **nothing a test does survives**, so the seed is applied once.

### 2.2 Seed without personal data

| Label | Fixed UUID (pattern) | Role | Business |
|---|---|---|---|
| `owner-a`, `manager-a`, `agent-a` | `00000000-0000-4000-a000-0000000000a1…a3` | owner / manager / staff | A (`test-a`) |
| `owner-b`, `manager-b`, `agent-b` | `…b1…b3` | owner / manager / staff | B (`test-b`) |
| `outsider` | `…c1` | no membership | — |

Per business: names "Test Business A", 2 vehicles (`TEST-A1`, `TEST-A2`), 2 clients ("Klient Test 1",
phone `+38300000101`), 1 closed rental with 1 payment + 1 refund row, 1 future rental with a deposit
transaction and a rental condition, rental extras, 1 expense, 1 fine, 1 price rule, 1 promo code,
1 maintenance block, site settings, 1 lead, 1 review, 1 audit-log row, 1 email-log row, `role_permissions`
for manager and staff (defaults), `bank_iban = 'TEST-NOT-AN-IBAN'`. The **role in the database is
`staff`**; tests and docs call it "agent" (PDR-0008 naming) — label `agent-a` maps to role `staff`.

### 2.3 How auth users are created locally
- **3.1 (pgTAP only):** minimal `auth.users` rows inserted by SQL. Impersonation uses the JWT claims
  that `auth.uid()` reads (`request.jwt.claims` → `sub`), the same pattern as the repo's
  `staff_rls_verify.sql`. These users have no password and no identity, so they cannot sign in.
- **3.2 (real login):** a Node script `scripts/db/seed-auth-users.mjs` creates the same 7 emails through
  the local Auth **admin API** (`auth.admin.createUser`, `email_confirm: true`) using the CLI's
  built-in local service key, with a **random password generated per run** (kept in the job's memory,
  never printed or stored). Then `20_users.sql` finds them by email and `30_data.sql` attaches
  memberships to whatever ids Auth assigned. `tests.uid()` therefore resolves by email, not by
  constant, in both modes.

### 2.4 What 3.1 proves — tenant isolation under **current** RLS (blocking-intended)

For each of the 17 `members_access` tables + `businesses`, `business_memberships`, `audit_log`,
`role_permissions`, the `client_stats` view, and the per-user tables `trusted_devices`, `login_locations`:

| Actor | Own business | Other business |
|---|---|---|
| owner-a, manager-a, agent-a | **sees** its seeded rows (positive control — otherwise "sees nothing" would pass trivially) | select → 0 rows; update/delete → 0 rows affected; insert with B's `business_id` → error 42501 |
| outsider (signed in, no membership) | — | 0 rows everywhere; insert into any business → 42501 |
| anon | — | 0 rows everywhere; insert → 42501 (public flows use the service key, not anon) |

Plus: an A member cannot move a row to B (`update … set business_id = B` → 42501); A cannot attach
A's rental to B's car or client (**expected to pass today only because RLS hides B's ids** — composite
FKs come in 3.18, #17; test is written so it keeps passing after).

Generated by one helper (`tests.isolation_matrix(table)` returning `setof text` of pgTAP `ok()` lines)
so ~23 tables × 5 actors × 4 commands ≈ 450 assertions stay one short file `[estimate]`.

### 2.5 What 3.1 documents — what an agent can do **today** (P0-1, pinned)

Each assertion's description starts `KNOWN ISSUE P0-1 (#1) — SEC-01 flips this`. They assert today's
behaviour, so they pass now and **must** be changed by the SEC-01 PR:

| As agent-a in business A | Today (asserted) | Target after 3.16 |
|---|---|---|
| read `payments`, `expenses`, `traffic_fines`, `deposit_transactions` | allowed | payments/deposits of rentals: read (needed at handover); expenses/fines: denied |
| insert a payment | allowed | allowed (`payments.record`) |
| update a payment amount | allowed | denied (nobody) |
| delete a payment / a rental (cascading its payments, #63) | allowed | denied for everyone |
| update `rentals.total_cents` directly | allowed | allowed only with `pricing.override` — or via function |
| update `vehicles` (status, mileage) / `promo_codes.used_count` | allowed (#39) | denied; via 3.8 functions |
| insert/delete `email_log` (#64) | allowed | denied |
| write `price_rules`, `site_settings` | allowed | denied (sections off for agents) |
| update `role_permissions` | **denied** (live Q4 verified) | denied |
| As owner-a: delete the `businesses` row (#61) | allowed (cascades everything) | denied |
| As outsider: insert a business with `owner_id = self` (#61) | allowed | only through onboarding (function or checked policy) |

The test file also records one line per table: which policies exist today (names from `pg_policies`),
so a policy appearing or disappearing turns the file red until someone updates it on purpose.

### 2.6 How it runs in CI

Added to the existing `db.yml` job, **after** "Fingerprint and compare" (so the fingerprint never sees
the seed or the `tests` schema):

1. `node scripts/db/check-test-seed.mjs` — **blocking** from day one (it guards personal data).
2. `psql -v ON_ERROR_STOP=1 -f supabase/tests-seed/{00,10,20,30}*.sql` — step id `seed`.
3. `supabase test db` — `continue-on-error: true` in 3.1 (**report-only**), summary with pass/fail
   counts in the job summary.
4. Paths filter gains `supabase/tests/**`, `supabase/tests-seed/**`; nightly run stays.

**Flip to blocking (in 3.2):** after 3 consecutive green runs on `main` including one nightly, QA
removes `continue-on-error`. It must be blocking **before the first step-3 migration PR (3.7) merges**.

### 2.7 How it stays fast
- **One** local stack start shared with the fingerprint job (`supabase db start`, database only — no
  Auth/REST containers in 3.1); the stack start dominates (~1–2 min `[estimate]`).
- Seed applied **once**; every test file runs in a transaction and rolls back — no re-seeding.
- Matrix generated by SQL helpers, one `supabase test db` invocation; target < 30 s for the tests,
  < 6 min for the whole job `[estimate]`.
- The DB job runs only when database files change (plus nightly and `main`); app-only PRs don't pay for it.

### 2.8 QA acceptance for 3.1
- A deliberately broken policy on a branch (e.g. `members_access` on `rentals` changed to `using (true)`)
  turns `010_tenant_isolation` red. Removing the positive control makes the "sees own rows" check red.
- Running the seed against a DB with a non-`test-` business stops with the guard message.
- `check-test-seed.mjs` fails on an inserted `@gmail.com` address.
- Fingerprint job result unchanged (still green, same allow-list).

### 2.9 Risks / rollback
Local auth schema columns differ between CLI versions (minimal insert may need a column) → pin the
CLI version in `db.yml` instead of `latest` once green; `supabase test db` file discovery differs →
explicit list fallback. Rollback: revert the PR; nothing touches production.

---

## 3. PR 3.2 — FND-02 phase 2b: real-login tests (gate for SEC-01)

- **Separate job** `rls-api` in `db.yml`, own runner, `supabase start` with only db + auth + rest
  (`-x` for realtime, studio, storage-api, imgproxy, edge runtime, logflare, vector, inbucket, pg-meta,
  supavisor `[assumption: exact service names checked in the run]`). Kept apart so the fingerprint job
  keeps its proven `db start`.
- `scripts/db/seed-auth-users.mjs` (§2.3) → seed SQL → Vitest with **its own config**
  `vitest.db.config.mts` (`tests/db/**/*.test.ts`), so `npm test` stays database-free and fast.
- Tests: sign in with password via the anon key for owner-a, agent-a, owner-b, outsider; through
  PostgREST: A sees only A's rentals/clients; agent-a can insert a payment and delete one (pinned P0-1,
  mirrors §2.5); signed-out client sees nothing; an expired/garbage JWT is refused. This proves the real
  token → `auth.uid()` → policy path that pgTAP simulates with `set_config`.
- **Parity test** (added in 3.7): `src/lib/permissions.ts` role defaults equal the DB's role defaults.
- Flip pgTAP and `rls-api` to blocking. **Founder click (optional, recommended):** make "DB baseline"
  a required check on GitHub (same as step 2).
- Size S, 1–1.5 d `[estimate]`. Rollback: revert.

---

## 4. Domain work (3.3–3.15)

### 4.1 VEH-00 (3.4 app, 3.8 functions)
- 3.4 removes every write of `vehicles.status` except manual states (MAINTENANCE, UNAVAILABLE) and
  archive; `effectiveStatus` is the only reader for badges. Public site availability uses the same
  engine. Stored RESERVED/RENTED values are left in place (VEH-01, M2) and ignored.
- 3.8 functions (all `security definer`, `set search_path = public`, `revoke all from public`, grant to
  `authenticated`): check `has_perm(rental.business_id, 'rentals')`, rental belongs to that business,
  status allows the step; mileage never decreases; promo counter increments with
  `used_count < max_uses` in the same statement (fixes the race #20 as a side effect).
- Failure mode: 3.8 applied but app not deployed → old direct writes still work (policies unchanged
  until 01c). App deployed before migration → handover fails loudly → order rule in §1.

### 4.2 PRC-00 (3.3)
Public `createBooking` computes the quote with `rental-price.server.ts` (same function as the back
office, E2) incl. price rules, week/month rates and catalog extras (#52 public part, #60). Day-count
rule #54 stays as today (PRC-01); the quote is what the request stores and approval honours.

### 4.3 BKG-01 / BKG-02 (3.12–3.15)
- **Table** `booking_requests`: business_id, vehicle_id, pickup_at, return_at, status
  (`requested`/`approved`/`declined`/`expired` — expired is computed: `requested and hold_until <= now()`,
  stored only by the tidy-up job), `hold_until` (null = stored without hold, e.g. 3rd request per phone),
  `quoted_total_cents` + `quote` jsonb snapshot, `phone_normalized`, customer name/email/phone,
  `client_id` (nullable until approval), `rental_id` (after approval), `decided_by/at`, `decline_reason`,
  `created_at`. No DELETE policy. Members read per `requests` section; writes only via functions;
  anonymous inserts only via the service key inside `create_online_request()`.
- **`create_online_request()`** (called by the public server action with the service key, which
  already resolved the business from the slug): takes the car lock; re-checks confirmed rentals,
  live holds (`hold_until > now()`), maintenance blocks (Europe/Tirane days); computes `hold_until`
  = created + N h, capped at pickup, night rule 21:00–09:00 → 10:00 next morning; counts live holds for
  the phone (≤ 2).
- **`approve_online_request()`**: `has_perm(…,'requests.decide')`, car lock, only `requested`/expired,
  re-check incl. **other customers'** live holds, find-or-create client by `phone_normalized`, insert
  rental at the quoted price (different price needs `pricing.override` + reason), mark approved,
  activity-log row — all one transaction; 23P01 → friendly message. Email sent by the app only after
  success (#42).
- **Walk-in over a hold**: the office's create-rental path warns, then `decline_online_request(…,
  reason 'walk_in', actor)` in the same server action; allowed for anyone with `rentals` (PDR-0007 §2).
- **Hold expiry needs no job** — every check compares `hold_until` with `now()` (AC3). The existing
  reminder cron may tidy statuses later; not required for correctness.
- **Legacy rows:** existing `rentals` with `approved = false` stay visible in Requests until handled;
  3.15 removes that path once the founder's count (F4) is 0 `[needs live DB check]`.
- **Fallback (PDR-0007 Option A):** if 3.12 review shows the hold is too large for M1, ship the table,
  date limits, abuse limits and approval re-check with `hold_until` always null; add holds later.

### 4.4 BKG-03 (3.10, 3.11)
3.11 replaces the constraint with
`exclude using gist (vehicle_id with =, tstzrange(pickup_at, case when open_ended then coalesce(expected_return_at, 'infinity') else return_at end) with &&) where (status in ('ACTIVE','RESERVED'))`,
inside one transaction with the same "STOPPED: n overlaps" pre-check as `202612041200`. Live had 0
open-ended rentals on 2026-12-04 (Q9/Q10), so the count is expected to be 0 `[needs live DB check]`.

### 4.5 PAY-02 (3.9)
Column default `auth.uid()` means the RLS client fills it without app trust; service-key inserts
(none for payments today — code) would leave it null and are flagged in review. Rental page shows
"Regjistruar nga {name}"; "cash per person" view stays M2.

---

## 5. SEC-01 (3.7, 3.16)

- **01a (additive, 3.7):** `has_perm(p_business uuid, p_perm text) returns boolean` — `stable`,
  `security definer`, fixed `search_path`, reads only `auth.uid()`'s membership + role defaults +
  per-person overrides, owner-only items never grantable, switch requires its parent section (same
  rules as `src/lib/authz.ts`; parity tested). Policies will call it as `(select has_perm(...))`.
- **01b (additive):** one policy per table × command following PDR-0008; financial tables have no
  DELETE policy; `payments`/`deposit_transactions` have no UPDATE policy; `businesses`: select for
  members, update owner-only, **no delete, no direct insert** (onboarding moves to a
  `create_business()` function that refuses existing members — mirrors #51); `email_log` read-only for
  owner/manager; `role_permissions` owner-write. Because permissive policies OR together, nothing
  changes for users while `members_access` exists.
- **01c (risky):** drop `members_access` (17 tables) and the legacy `own X` policies (#62). This is
  the moment agents lose powers. Same PR flips every §2.5 assertion to the target column.
- **Rollback file** `supabase/rollback/SEC-01c-restore-members-access.sql` (outside `migrations/` so CI
  never applies it): re-creates the baseline policies exactly. CI proves it by applying it on the local
  DB and re-running the §2.5 "today" assertions. Use only if staff are locked out of daily work.
- **Rehearsal on hosted scratch (F2/F5):** founder pastes 01b, then 01c into scratch exactly as for
  production; real-login tests run against scratch (manual workflow trigger with scratch secrets);
  founder clicks through a Vercel preview as owner/manager/agent test logins.
- **Performance:** index on `business_memberships(user_id)` in 01a; `(select …)` wrapper; pgTAP checks
  `has_perm` is not called per row via `explain` on a 1,000-row seeded table `[estimate: cheap at this
  scale]`.

## 6. DAT-01 database part (3.18)
- For `payments`, `deposit_transactions`, `rental_conditions` → `rentals`; `rentals`, `expenses`,
  `traffic_fines` → `vehicles`/`clients`; all → `businesses`: drop the cascade FK and add
  `(child.x_id, child.business_id) → parent(id, business_id) on delete restrict` (parents get a
  `unique (id, business_id)`), `NOT VALID` then `VALIDATE` in the same file. Tables are small, so the
  brief locks are acceptable `[assumption: tens of thousands of rows at most]`.
- `businesses.owner_id → auth.users`: `on delete restrict` (#46): deleting an owner's login can no
  longer wipe a business; account closure is a designed flow later (ADR-0006 §6).
- pgTAP: deleting a rental with payments, a car with rentals, a business with data → error, as owner
  and as service role (FK level).
- Optional in the same PR: unique `(business_id, invoice_no)` with a pre-check that stops if any
  duplicate exists (#33).
- After this, #81's guard blind spots no longer matter for safety (the database refuses).

---

## 7. Failure modes and mitigations (step-wide)

| Failure | Effect | Mitigation |
|---|---|---|
| Local Supabase differs from hosted (Auth version, default grants) | Tests green locally, wrong on production | 3.2 real-login job; scratch rehearsal before every risky migration; pin CLI version |
| Seed accidentally contains real data | Personal data in git | `check-test-seed.mjs` blocking; guard refuses non-test DBs; review |
| 01c locks agents out of handover/payments | Business stops at the counter | 3.8 live first; scratch click-through; rollback file proven in CI; apply at a quiet hour with the team reachable |
| `has_perm` slow inside policies | Slow pages | index + `(select …)`; explain test; it reads ≤ 2 small rows per query |
| Hold logic wrong at DST / midnight | Car shown free/taken wrongly online | Pure tests with `TZ=UTC` at exact second ±1 and both DST changes (PDR-0007 AC3); office never blocked by holds |
| Two requests at once | Two holds | Advisory lock per car + test with two parallel connections (pgTAP can't; Vitest DB test does) |
| BKG-01 grows beyond M1 | Delay | Option A fallback (§4.3) decided by TL + PM, no founder escalation needed |
| FK rewrite fails on existing data | Migration stops | All-or-nothing file; `NOT VALID`/`VALIDATE`; Q16 showed no cross-business refs (live); pre-check counts |
| Production changes between fingerprint captures | Red fingerprint | Each migration PR updates expectations; founder re-captures after applying (2b runbook pattern) |
| Free scratch project paused when idle `[assumption]` | Rehearsal delayed | Create it close to use (when 3.7 merges); unpausing is one click |

## 8. Rollout / rollback per migration

| Migration | Kind | Rollback |
|---|---|---|
| 3.7 SEC-01a | additive (functions, table/function for defaults, index) | none needed; unused if app reverted |
| 3.8 VEH-00b | additive (functions) | revert app; functions stay harmless |
| 3.9 PAY-02 | additive (2 nullable columns + FK) | revert app; columns stay |
| 3.10 BKG-03a | additive (column + CHECK) | revert app |
| 3.12 BKG-01a | additive (table, functions, 1 column) | revert app; table stays empty |
| 3.11 BKG-03b | **risky** (constraint swap in one transaction) | prepared forward-fix re-adding the `202612041200` constraint |
| 3.16 01b | additive (policies, no behaviour change) | drop the new policies (prepared file) |
| 3.16 01c | **risky** (removes old policies) | `SEC-01c-restore-members-access.sql` (proven in CI) |
| 3.18 DAT-01 DB | **risky** (FK rewrite) | prepared forward-fix restoring cascade FKs (only if a legitimate flow is blocked) |

Every migration: runbook in `docs/engineering/runbooks/`, `*.verify.sql` read-only check, applied first
on local CI, then (from 3.7 on, once F2 exists) on hosted scratch, then by the founder on production.

## 9. Founder decisions and actions (plain language, with recommendation)

| # | Type | Ask | Recommendation | When |
|---|---|---|---|---|
| F1 | **Decision** (customers will see it) | Web requests hold a car for 6 hours (you can choose 2/6/12/24), then the hold ends by itself; same-day requests are asked to call; max 30 days, max 12 months ahead; a walk-in customer always wins and the web customer gets a polite WhatsApp | **Yes**, as agreed in PDR-0007. If you prefer, we start without the hold (simpler) and add it later | **Decided 2026-12-08: yes, with anti-abuse safeguards** (PDR-0007 addendum) |
| F2 | **Action + security decision** | Create a free second Supabase project as a test copy; add its address and keys as GitHub secrets and to a Vercel preview (we send the clicks). It only ever contains fake data; your live keys are never used | **Yes** — it is the only way to rehearse the permission lock exactly as you will apply it | When 3.7 merges (≈ week 2) |
| F3 | Action | Apply 5 additive database changes (3.7, 3.8, 3.9, 3.10, 3.12), each with a step-by-step note | Batch into 2 sittings | Weeks 2–3 |
| F4 | Action (read-only) | Run 2 counting queries: bookings behind open-ended rentals; old unanswered web requests | — | Before 3.11 / 3.15 |
| F5 | **Release decision** (security, everyone notices) | After trying the test copy as owner, manager and agent: apply the permission lock (01b, then 01c) | **Yes** once QA's report is green; tell your agent the day before (we draft the message) | End of week 4 |
| F6 | **Release decision** (money history) | Apply "no deleting money history" in the database; also stops deleting your login from wiping your business | **Yes** | 2–3 days after F5 is stable |
| F7 | Design look | Team screen mockup (who can do what, six switches) | — | Week 2–3, released with F5 |
| F8 | Optional click | Make the database tests a required check on GitHub | Yes | After 3.2 |

_Owner: Technical Lead · Last reviewed: 2026-12-06_
