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
| FND-00 | **Founder read-only DB verification** (checklist in `engineering/database.md`): policies, FK cascades, overlap constraint, missing-table columns, `paid_cents` drift | P0 | S (founder) | Founder + Backend (scripts) | — |
| FND-01 | **Schema baseline** from production dump + archive legacy SQL + replay on scratch project (ADR-0001/0002) | P0 | M | Backend, Tech Lead | FND-00 |
| FND-02 | **Test & CI scaffold**: `npm ci`, Vitest for `src/lib`, Supabase local + pgTAP harness, GitHub Actions (typecheck/lint report-only), untrack `tsconfig.tsbuildinfo` (ADR-0008) | P1→M1 | M | QA, Tech Lead | FND-01 (for DB tests) |
| SEC-01 | **Role-aware RLS** replacing blanket `members_access`; `has_perm()` helper; no DELETE on financial tables; `role_permissions` owner-write only (ADR-0003, PDR-0008) | P0 | L | Backend, Tech Lead | FND-01, FND-02, PDR-0008 |
| SEC-02 | **`authorize(permission)` guard in every Server Action**; fail closed; deterministic membership; fix `updateBusiness` false success; website actions gated | P0 | M | Backend (+Frontend for error states) | PDR-0008 |
| SEC-03 | **Export** owner-only, complete (all tables, paged), CSV-safe, audited | P0 | S | Backend | SEC-02 |
| SEC-04 | Middleware: MFA/permission checks fail closed; path map covers `/export`, `/activity` | P1 | S | Backend | SEC-02 |
| SEC-05 | Storage key validation for service-role deletes/signing (N1) | P1 | S | Backend | — |
| DAT-01 | **No hard deletes**: void/cancel rentals, archive cars, refunds as reversals; FKs `restrict`; decline only pending+unpaid or `rejected` state (ADR-0006) | P0 | M | Backend + Frontend (UI wording), Designer (confirm dialogs) | FND-01 |
| BKG-01 | **Online booking safety**: no past pickups, max duration, pending requests don't flip car status; hold/expiry per PDR-0007; maintenance blocks checked | P0 | M | Backend | PDR-0007, FND-01 |
| BKG-02 | Online booking data quality: find-or-create client by phone | P1 | S | Backend | BKG-01 |
| I18N-01 | Hide the 13 incomplete locales from the switcher and auto-pick (keep SQ/EN); single source for supported locales | P1 | XS | Frontend | founder OK |
| DOC-01 | Knowledge base + agents (**done in M0**) | — | — | Orchestrator | — |

**M1 exit criteria:** a fresh DB can be built from migrations; pgTAP proves staff cannot read
finance/delete history/export and tenant A cannot touch B; every Server Action authorizes;
financial records cannot be deleted; an anonymous request cannot block a car beyond the agreed
hold or mark it rented; CI runs on every PR with the new tests green; QA report + founder sign-off.

## M2 — Correct money & time

| ID | Item | Pri | Size | Owner | Depends |
|---|---|---|---|---|---|
| PRC-01 | Server-side `quote()` for all write paths, price snapshot, audited manual override (ADR-0004); public site uses tiers/rules | P1 | M | Backend, Frontend | FND-02 |
| PAY-01 | Ledger integrity: payments via SQL function/RPC (atomic), `paid_cents` recomputed, refund ≤ paid, drift repair script | P1 | M | Backend | FND-01, FND-02 |
| TIME-01 | `src/lib/time.ts` business-timezone helper; actions, dashboard, reports, cron, emails (ADR-0007) | P1 | M | Backend, Frontend | FND-02 |
| VEH-01 | Derived vehicle status; store only manual states (ADR-0005) | P1 | M | Backend, Frontend | PRC-01 |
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

## Deferred (Stage 2/3 or 💳)

GjejRent marketplace · mobile apps · online card payments (bring-your-own gateway) · SMS ·
WhatsApp Business API · AI in Post Studio · custom domains · multi-branch · agents/partners · GPS.

_Owner: Product Manager (order) · Technical Lead (technical items) · Last reviewed: 2026-12-03_
