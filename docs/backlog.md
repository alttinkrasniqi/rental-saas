# Engineering & product backlog

Ordered by the Product Manager, technical sequencing by the Technical Lead, based on the
[audit review](audit/2026-12-03-audit-review.md). **Sizes are relative estimates by the
orchestrator from reading the code (XS < 0.5 day … L > 1 week of agent work) — not measured;
engineers re-estimate during technical planning.** Nothing here is approved for implementation
until the founder approves the milestone/PRD.

Columns: ID · Item · Priority · Size · Owner(s) · Depends on · Milestone.

## M1 — Trustworthy core (proposed first milestone)

| ID | Item | Pri | Size | Owner | Depends | 
|---|---|---|---|---|---|
| FND-00 | ~~Founder read-only DB verification~~ — **done 2026-12-04** (Q0–Q21; results in [decision pack §5.6](decisions/founder-decisions-m1.md)) | — | — | Founder | — |
| BKG-00 | ✅ **Done 2026-12-05** (PR #2; migration applied by founder) · **Add the missing double-booking protection** (`rentals_no_overlap` absent live — known issue #45). Data is clean (Q10 = 0), `btree_gist` installed. Map the conflict error to a clear Albanian message everywhere. First in M1 | P0 | XS | Backend | — |
| DAT-02 | ✅ **Done 2026-12-05** (PR #2; migration applied by founder) · **Add the missing `clients.deleted` column** (known issue #37) so client delete/restore, the client list and the clients report work; check the update result so failures are no longer silent | P1 | XS | Backend | — |
| FND-01 | **Schema baseline** from production dump + archive legacy SQL + replay on scratch project (ADR-0001/0002) | P0 | M | Backend, Tech Lead | FND-00 |
| FND-02 | 🔄 **Phase 2 in review** (PR 3.1 merged 2026-12-06: synthetic seed + pgTAP tenant-isolation / P0-1 characterisation tests in `db.yml`, green in CI; PR 3.2, 2026-12-08, branch `fnd02-real-login`: real-login tests — job `rls-api`, `tests/db/` — and pgTAP + `rls-api` **blocking**; done when 3.2 is green in CI and merged — M1-step3-plan §2–3) · **Test & CI scaffold**: `npm ci`, Vitest for `src/lib`, Supabase local + pgTAP harness, GitHub Actions (typecheck/lint report-only), untrack `tsconfig.tsbuildinfo` (ADR-0008) | P1→M1 | M | QA, Tech Lead | FND-01 (for DB tests) |
| FND-05 | ✅ **Done 2026-12-05** (PR #6, Next 16.5.0 + React 19.3.1; founder smoke test passed) · **Move to a supported Next.js (15.5 or 16) + React 19.** Next 14 is end-of-life since 14.2.35 (installed 2026-12-05); open denial-of-service advisories on Server Actions/Server Components can't be fixed on 14 (TL assessment, M1-step2-plan §3.7). Team decision (orchestrator + TL, 2026-12-05): do it **before SEC-02**, because both touch every Server Action (Next 15 makes `cookies()`/`headers()` async) — doing it after would mean reworking SEC-02. TL writes the plan; CI from FND-02 is the safety net | P1 | M | Frontend + TL | FND-02 ph. 1 |
| SEC-01 | 🟡 **01a built on `sec01a-has-perm` (PR 3.7, 2026-12-08), pending QA + founder apply** — additive migration `202612081200_sec01a_has_perm.sql`: `has_perm(business, perm)` (same rule as `authz.ts`), built-in role defaults in the DB (`role_default_perms()`), index `business_memberships(user_id)` (#67); no policy changed, nobody notices; pgTAP matrix `040_has_perm` (735 checks) + Vitest parity `sec01a-parity.test.ts`; [runbook](engineering/runbooks/2026-12-08-SEC-01a-migration.md). 01b/01c (the real lock) still to do · **Role-aware RLS** replacing blanket `members_access`; `has_perm()` helper; no DELETE on financial tables; `role_permissions` owner-write only (ADR-0003, PDR-0008) | P0 | L | Backend, Tech Lead | FND-01, FND-02, PDR-0008 |
| SEC-02 | **`authorize(permission)` guard in every Server Action**; fail closed; deterministic membership; fix `updateBusiness` false success; website actions gated | P0 | M | Backend (+Frontend for error states) | PDR-0008 |
| SEC-03 | **Export** owner-only, complete (all tables, paged), CSV-safe, audited | P0 | S | Backend | SEC-02 |
| SEC-04 | 🟡 **Built on `sec04-06-fail-closed` (PR 3.5, 2026-12-08), pending QA** — MFA, trusted-device and permission checks fail closed in the proxy and at login (#4). `/activity` in the path map (owner + manager); `/export` stays checked by its own route (owner-only, SEC-03) · Middleware: MFA/permission checks fail closed; path map covers `/export`, `/activity` | P1 | S | Backend | SEC-02 |
| SEC-05 | Storage key validation for service-role deletes/signing (N1) | P1 | S | Backend | — |
| SEC-06 | 🟡 **`/activity` → owner + manager built on `sec04-06-fail-closed` (PR 3.5), pending QA**; other pages done in SEC-02 F2 (#30); "own collected today" waits for OPS-01 · **Gate pages open to every member** (F3): dashboard money cards → `finance`; `/activity` → owner + manager; `/invoice/[id]` → `finance`; agents see only their own "collected today" once OPS-01 exists | P0 | S | Backend + Frontend | SEC-02 |
| SEC-07 | 🟡 **Built on `sec07-2fa-profile` (PR 3.6, 2026-12-08); QA: Pass with known issues (1 × P3, QA-D-1)** — "Login security" section on `/profile`; Settings keeps a link (#36) · **Personal 2-step login and trusted devices move from Settings to Profile** (F9), so turning Settings off never cuts anyone off from their own login security | P1 | S | Frontend | — |
| SEC-08 | ✅ **Done 2026-12-05** (PR #2; migration applied by founder) · **Close the public rate-limit function** (F11, **confirmed live** Q7): revoke anonymous/logged-in execute on `rate_limit_hit`, server-only via service key; rate limit fails closed on error | P0 | XS–S | Backend | — |
| SEC-09 | **Team screen** for PDR-0008: "Agjent qiraje" naming, six special switches, owner-only items not grantable, honest "finance off" copy, role changes in activity log (F8) — **mockup first** | P1 | M | Designer → Frontend, Backend | SEC-02 |
| PAY-02 | ✅ **Update 2026-12-10: built, QA-reported, merged (PR #26) and migration applied 2026-12-09 per the founder (fingerprint re-captured); the older status text below is history.** 🟡 **Built on `pay02-recorded-by` (PR 3.9, 2026-12-10); migration `202612101300` not yet applied; QA pending** — `created_by` on payments + deposit movements, "Regjistruar nga …" on the booking page; #55/#56 left for PM · **Payments record who recorded them** (`created_by`), payment/refund writes an activity-log row, refund capped at net paid (server check) — base for the cash controls in PDR-0008 (F13) | P0 | S–M | Backend | FND-01 |
| DAT-01 | **No hard deletes**: void/cancel rentals (reason, who, when), archive cars, refunds as reversals; FKs `restrict`; online requests get a **Declined** state, never deleted (ADR-0006, PDR-0007) | P0 | M | Backend + Frontend (UI wording), Designer (confirm dialogs) | FND-01 |
| VEH-00 | **ADR-0005 M1 slice — calculated car status**: stop writing car status from rentals, handovers, returns, cancels, declines and web requests; show calculated status; check maintenance blocks on every booking path; mileage and promo counter via small permission-checked DB functions (F2, F12). Required before SEC-01. **VEH-00a (app part, PR 3.4) built on branch `veh00a-calculated-status` (2026-12-08), QA pending**: no booking path writes car status; badges calculated (`calculatedStatuses`); maintenance checked on create/edit/extend/public/approve in Europe/Tirane days (#41, #29); **#59 decided: "Reserved" only when the next pickup is today or tomorrow** (ADR-0005 notes). VEH-00b (DB functions, step 3.8) still to do | P0 | M | Backend + Frontend | FND-01 |
| BKG-01 | **Update 2026-12-10: 01a applied to production 2026-12-09; 01b merged (PR #26); 01c (remove the old pending-request path) still to do and gates SEC-01b/c.** 🟡 **01a (database part) built on `bkg01a-booking-requests` (PR 3.12, 2026-12-09), pending QA + CI + founder apply** — additive migration `202612091300_bkg01a_booking_requests.sql`: tables `booking_requests` (role-aware RLS from day one, no anon access) and `blocked_phones`; `businesses.request_hold_hours`/`request_hold_cap`; functions `create_online_request` (service role; per-car + per-business lock; date limits, night rule, 2 holds per phone, business cap, blocked phone), `approve_online_request` (re-check, quoted price, promo counted on approval #87, one approval #42), `decline_online_request` (incl. walk-in), `release_hold`, `block_phone`/`unblock_phone`; pgTAP `060_booking_requests` (163 checks) + QA `061_booking_requests_qa` (50); [runbook](engineering/runbooks/2026-12-09-BKG-01a-migration.md). App switch = 3.13, abuse buttons + phone.ts = 3.14 · **Online requests per PDR-0007**: Requested/Approved/Declined/Expired states; 6 h soft hold (2/6/12/24 h, night rule) that never blocks the office; walk-in over a hold auto-declines it; date limits (tomorrow … 12 months, ≤ 30 days, Europe/Tirane); approval as one DB step with re-check and `requests.decide`; price shown is honoured; Decline never deletes; maintenance blocks checked. Fallback: Option A | P0 | M–L | Backend + Frontend, Designer (copy) | PDR-0007, FND-01, VEH-00 |
| BKG-02 | ✅ **Update 2026-12-10: built, QA-reported, merged (PR #26) and applied 2026-12-09.** Online booking data quality: phone normalisation, find-or-create client by phone, max 2 live holds per phone | P1 | S | Backend | BKG-01 |
| BKG-03 | 🟡 **Update 2026-12-10: step 3.10 (BKG-03a: `expected_return_at`, app checks, public site, overdue warning) merged (PR #28), migration `202612101400` applied by the founder, QA pass with known issues. Step 3.11 (swap the database rule) NOT done: needs the founder's read-only count of open-ended rentals to return 0 first (query in `docs/engineering/plans/BKG-03-brief.md` §5). Known minor: no maintenance warning for open-ended rentals without an expected return; 2 lint errors in rentals-list.tsx.** **Open-ended rentals block their car until returned**; optional expected return date limits the block; overdue → office warning, public site unavailable; creation runs overlap/maintenance checks; clean up bookings already behind open-ended rentals first (F1, PDR-0007, ADR-0005) | P0 | S–M | Backend + Frontend | FND-00 (Q10), VEH-00 |
| PRC-00 | **Public site uses the back office's existing price calculation** (`src/lib/pricing.ts`: seasonal rules, weekly/monthly rates) on the server, so the price a web customer is shown — and that approval honours — is correct. Full `quote()` stays PRC-01 (M2). **Built on branch `prc00-public-pricing` (2026-12-08); QA: pass with known issues ([QA](quality/qa-reports/2026-12-08-PRC-00-public-pricing.md))**: `quoteRental` + shared `priceAddOns` (code + catalog extras), page estimate on the same function | P0 | S | Backend | — |
| I18N-01 | Hide the 13 incomplete locales from the switcher and auto-pick (keep SQ/EN); single source for supported locales | P1 | XS | Frontend | founder OK |
| DOC-01 | Knowledge base + agents (**done in M0**) | — | — | Orchestrator | — |

**M1 exit criteria:** a fresh DB can be built from migrations; pgTAP proves staff cannot read
finance/delete history/export and tenant A cannot touch B; every Server Action authorizes;
financial records cannot be deleted; every payment shows who recorded it; an anonymous request
cannot block a car beyond the agreed hold or mark it rented; an open-ended rental blocks its car;
the public rate-limit function is not callable anonymously; CI runs on every PR with the new tests
green; QA report + founder sign-off.

**M1 order** (updated 2026-12-05 after the live checks and the Technical Lead's
[step-2 plan](engineering/plans/M1-step2-plan.md)):
1. ✅ **Urgent small fixes** — SEC-08, BKG-00, DAT-02 — **done 2026-12-05** (migrations applied by the founder, app live via PR #2, login verified).
2. **Step 2** — FND-02 phase 1 merges first (tests + CI, no database; ships Next.js 14.2.35 security update); then **FND-05** (supported Next.js); then SEC-02 in six small PRs
   (A–F; master-key actions first; phase E2 adds the server-side standard price that `pricing.override`
   needs and PRC-00 then reuses; phase F moves the middleware's business lookup onto the same rule);
   SEC-03; DAT-01 in two halves (2a app-only; 2b one small additive database change for cancel/void
   fields). FND-01 baseline rebuilt from repo SQL + live catalog, proven by 7 read-only fingerprint
   queries the founder runs — no password needed. SEC-02 re-estimated M–L (estimate).
3. **Step 3** — FND-02 phase 2 (database tests; real-login tests gate SEC-01) → VEH-00 + PRC-00 +
   BKG-01/02/03 + PAY-02 → SEC-01 (needs a free hosted test project the founder creates), then DAT-01
   database part. SEC-06/07/09 alongside SEC-02.

## M2 — Correct money & time

| ID | Item | Pri | Size | Owner | Depends |
|---|---|---|---|---|---|
| PRC-01 | Server-side `quote()` for all write paths, price snapshot, audited manual override (ADR-0004); public site already uses tiers/rules from PRC-00 | P1 | M | Backend, Frontend | FND-02 |
| PAY-01 | Ledger integrity: payments via SQL function/RPC (atomic), `paid_cents` recomputed, refund ≤ paid enforced in the DB (app check ships in PAY-02), drift repair script | P1 | M | Backend | FND-01, FND-02 |
| TIME-01 | `src/lib/time.ts` business-timezone helper; actions, dashboard, reports, cron, emails (ADR-0007) | P1 | M | Backend, Frontend | FND-02 |
| VEH-01 | Derived vehicle status — **remainder** after the M1 slice (VEH-00); store only manual states (ADR-0005) | P1 | M | Backend, Frontend | VEH-00, PRC-01 |
| INV-01 | **Invoice numbering inside the database** with a per-business uniqueness rule (F6) | P1 | S | Backend | FND-01, FND-00 (Q19) |
| EXP-01 | **Owner-only monthly finance export** for the bookkeeper: payments, invoices, expenses, fines, deposits for a chosen month (PDR-0008 D5). Differs from SEC-03 (full data export) | P1 | S | Backend | SEC-03, PAY-02 |
| OPS-01 | **Cash controls** (PDR-0008 trade-off 1): cash collected per person today; agent's own "collected today"; returned car with unpaid balance flagged on the owner's dashboard; today's cancellations listed | P1 | S–M | Designer → Frontend, Backend | PAY-02, SEC-06 |
| QA-01 | E2E smoke (Playwright): create rental, handover, payment, return, online request approve | P1 | M | QA | FND-02 |
| QA-02 | Type-error triage → make typecheck blocking → remove `ignoreBuildErrors` | P1 | M–L | Frontend, Backend, QA | FND-02 |
| N3/N5 | Use rental's own vehicle_id in extend/return; atomic promo counter | P2 | S | Backend | — |

## M3 — Ready to charge

| ID | Item | Pri | Size | Owner | Depends |
|---|---|---|---|---|---|
| BIL-01 | Manual subscription status + lifecycle (grace → read-only → suspended; export always on) (PDR-0006) | P1 | M | PM (PRD), Backend, Frontend, Designer | PDR-0006 |
| BIL-02 | Pilot onboarding kit: import, getting started, support path | P1 | S | PM, Designer | — |
| MET-01 | Privacy-respecting usage metrics (module usage per business) to validate what owners use | P1 | S | PM, Backend | — |

## M4 — Phone-first operations & polish

| ID | Item | Pri | Size | Owner | Depends |
|---|---|---|---|---|---|
| UX-01 | Mobile calendar agenda/car view + tap-to-book (**interactive prototype first**) | P1 | M | Designer → Frontend | founder approves prototype |
| UX-02 | Status tokens (light/dark token sheet) + token sweep (bg-white, gray, hex, 10–11px) | P2 | M | Designer → Frontend | — |
| UX-03 | Shared Popover/Menu primitive (keyboard, Escape, focus); visible focus on primitives; `lang`/`dir` from locale | P2 | S | Frontend | — |
| UX-04 | i18n of auth/onboarding pages; translated server errors | P2 | S | Frontend | — |
| UX-05 | IA: Requests as tab/badge in Rentals, Waitlist under Clients, Activity under Settings; handover step labels on phones | P2 | S | Designer → Frontend | — |

## Stage 1c candidates (validate with pilots before PRDs)

Client "do not rent" flag · licence/ID expiry warning at handover · daily cash close per staff ·
damage/accident claim lifecycle with costs · service history log · fuel/km charges at return ·
editable contract terms · report CSV/PDF export · utilization/ADR/RevPAC reporting.

## Housekeeping (needs founder approval — involves moving/deleting files)

| ID | Item | Pri | Size |
|---|---|---|---|
| HK-01 | Move `Claude outputs/` out of the repo (keep research in `docs/archive/`) | P2 | XS |
| HK-02 | Delete dead `src/lib/middleware.ts` and `src/app/verify-device/sample.txt` | P2 | XS |
| HK-03 | Rename "RentFlow" in README, DEPLOYMENT, `.env.example`, package name | P2 | XS |
| HK-04 | Add decision-pack findings F1–F17 to `docs/quality/known-issues.md` (doc edit only) | P1 | XS |

## Deferred (Stage 2/3 or 💳)

GjejRent marketplace · mobile apps · online card payments (bring-your-own gateway) · SMS ·
WhatsApp Business API · AI in Post Studio · custom domains · multi-branch · agents/partners · GPS.

_Owner: Product Manager (order) · Technical Lead (technical items) · Last reviewed: 2026-12-04
(updated per [decision pack §4](decisions/founder-decisions-m1.md), PDR-0007 and PDR-0008; new IDs
SEC-06…09, PAY-02, VEH-00, BKG-03, INV-01, EXP-01, OPS-01, HK-04 — sizes are orchestrator/PM guesses
for engineers to re-estimate)_
