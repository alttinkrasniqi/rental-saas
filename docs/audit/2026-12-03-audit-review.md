# Audit findings review — 2026-12-03

Independent review of the [initial audit](2026-12-03-initial-audit.md) by five specialists, each
working read-only under its role definition: Backend Engineer, Technical Lead, Product Designer,
QA Engineer (independent verifier) and Product Manager. The orchestrator spot-checked the most
serious new claims (storage key deletion, request decline) in the code.

**Nothing was executed against the live database or the running app.** No production
vulnerability or database state is claimed as confirmed. "Confirmed by code inspection" means
the repository code/SQL does this; whether production matches the repository is a separate question.

Classification key: **C** = Confirmed by code inspection · **DB** = Requires live database
verification · **APP** = Requires running application verification · **INV** = Potential issue
requiring further investigation.

## P0 — foundations

| ID | Finding | Class | Key evidence | Reviewer verdicts | Final |
|---|---|---|---|---|---|
| P0-1 | Staff permissions not enforced in the DB: `members_access` FOR ALL on every business table | **C** (repo) + **DB** (live policies, run order) | `supabase/migrations/staff_memberships.sql:48-71`; no restrictive policies anywhere | Backend, Tech Lead, QA agree. Cross-tenant isolation **holds in code** (owner policies, `my_business_ids()` filters `auth.uid()`, memberships read-only). | **P0** |
| P0-1a | `role_permissions` may be writable by staff (depends on run order) | **DB** | `role_permissions.sql` needs `my_business_ids()`; loop in `staff_memberships.sql` | Backend: only if staff migration re-ran after it | P0 check (verify first) |
| P0-1b | Policy loop goes stale: tables created after the staff migration get no member policy | **DB** | `staff_memberships.sql` catalog loop | Tech Lead + QA (new) | P1 |
| P0-2 | Server Actions lack role/permission checks; `requirePermission()` unused; middleware fails open, treats no-membership as owner, path-based only | **C**; bypass via action posted to `/dashboard` = **APP** | Only `settings/staff-actions.ts` uses `requireRole`; `business.ts:99-105`; `middleware.ts:148-186` | All agree. Backend: `updateBusiness` reports success + audit even when RLS blocks the write (`settings/actions.ts:162`). `website/site-actions.ts` writes `site_settings` with the service role → any member can rewrite the public site (orchestrator verified the service-role upsert). | **P0** |
| P0-3 | `/export` open to any member | **C** | `permissions.ts` returns null for `/export`; `export/route.ts` only `requireBusiness()` | PM P0; Backend P1 (staff can already read via P0-1). Also: export incomplete (no expenses, fines, deposits, leads, reviews, pricing, conditions, storage files), unpaged (row cap **DB/APP**), CSV formula injection, includes IBAN. | **P0** (inside the authorization epic) |
| P0-4 | Permanent deletion of financial history | **C** (app) + **DB** (live FK cascade) | `cars/[id]/page.tsx:38-44`; `rentals/[id]/page.tsx:38`; `payments … on delete cascade` (`schema.sql:111`) | All agree. **New:** `requests/actions.ts` decline deletes any `source='online'` rental without checking `approved=false` → can delete an approved, paid online rental (orchestrator verified). Storage files orphaned. | **P0** |
| P0-5 | Schema not reproducible; migrations unordered | **C** (repo) + **DB** (production truth) | No SQL for `price_rules`, `promo_codes`, `maintenance_blocks`, `rental_conditions`; columns `weekly/monthly_price_cents`, `service_due*`, `discount_cents`, `promo_code`; `schema.sql:40-41` before `:83`; `member_profile.sql` depends on `staff_memberships.sql` | All agree; Tech Lead: worse than reported (hidden ordering). Must come **first** — it blocks tests and safe RLS changes. | **P0** |
| P0-6 | Documentation inconsistent; `claude/*` docs missing; stale CLAUDE.md; "RentFlow" naming; dead `src/lib/middleware.ts`; `Claude outputs/` stale code copies; stray `sample.txt` | **C** | see Tech Lead review | Tech Lead P1, QA P2, PM "P0-lite". **Resolved in part by this setup** (docs/ knowledge base, CLAUDE.md refreshed). Remaining repo cleanup needs founder approval (file moves/deletions). | Docs: done · Cleanup: **P2** |

## P1 — correctness

| ID | Finding | Class | Key evidence | Verdicts | Final |
|---|---|---|---|---|---|
| P1-1 | Business timezone ignored; server-local parsing; `Europe/Tirane` hardcoded | **C**; real offset on Vercel **APP** | `rentals/actions.ts:30-35,284,327`; `s/[slug]/actions.ts:47-48`; `calendar/block-actions.ts:39-40`; `dashboard/page.tsx` `startOfDay`; promo "today" in UTC; cron/activity/notify hardcode | All agree. Low blast radius while all tenants are KS/AL, but times likely off 1–2h on UTC servers. | **P1** |
| P1-2 | Pricing computed only client-side; server trusts totals; public site = days × daily price | **C** | `rental-form.tsx:127-166`; `rentals/actions.ts:140-147,427,484`; `s/[slug]/actions.ts:93-94` | All agree. Manual override is legitimate but must be explicit + audited. | **P1** |
| P1-3a | Anonymous online request can block inventory and set car ACTIVE/RENTED before approval (past pickup → ACTIVE; no date bounds/max duration; spoofable IP for rate limit) | **C** | `s/[slug]/actions.ts:47-48,95,116-119`; `ratelimit.ts:7` | PM: upgrade to P0 (internet-exploitable, our sales pitch). Backend: P1. **Orchestrator: P0** — trivial anonymous abuse of the core promise "never wrong availability". | **P0** |
| P1-3b | Duplicate client per online booking; maintenance blocks not checked online; price mismatch | **C** | `s/[slug]/actions.ts:86-94` | All agree | **P1** (bundled with P1-3a in M1) |
| P1-4 | Payment ledger: `paid_cents` read-modify-write beside `payments` insert; insert errors unchecked; refunds unbounded | **C**; actual drift **DB** | `rentals/actions.ts:229-236,286-304,329-349` | All agree; PM: top of P1 ("who owes me" is the key number) | **P1** |
| P1-5 | No tests, no CI, build checks ignored | **C** | `package.json`, no `.github/`, `next.config.mjs:3-4`; `node_modules/.bin` missing | All agree; PM: start in M1 on the paths M1 touches | **P1 (starts in M1)** |

## P2 — experience & commercial

| ID | Finding | Class | Evidence | Verdicts | Final |
|---|---|---|---|---|---|
| P2-1 | Design-token drift breaks dark mode | **C**; visual impact **APP** | 55 `bg-white` (21 files), ~102 raw gray utilities, raw hex in **17** admin/auth files (not ~10), 112 `text-[10-11px]` | Designer: add status tokens; fix screen by screen; no redesign | **P2** |
| P2-2 | Mobile calendar | structure **C**; usability **APP** | `calendar-matrix.tsx:206,213,243`; drag via pointer events (touch likely fails, **APP**); menus open on click (correction: no right-click), no Escape | PM + Designer: **upgrade to P1** — "which car is free Saturday?" is the most frequent phone question `[assumption]` | **P1** (M4, prototype first) |
| P2-3 | Accessibility | **C**; AT impact **APP** | `layout.tsx:29` `lang="en"`; 45 `aria-*` in 26/135 files; 4 `focus-visible` in ui; hardcoded Albanian aria-label | Agree | **P2** |
| P2-4 | Translation completeness | **C**; auto-pick exposure **APP** | 13 locales ~107 lines vs SQ 1,247; `SUPPORTED` lists 15; locale auto-picked by country/Accept-Language; `dict.ts` `LOCALES` = sq/en (two sources of truth); hardcoded Albanian in onboarding, login, signup, reset, auth-shell, support widget | PM: **hide the 13 now** (XS); keep SQ/EN | **P1-XS** (hide) / P2 (i18n of auth pages) |
| P2-5 | Subscription billing missing | **C** | no code | PM: split → manual subscription status + lifecycle = **P1 (M3)**; provider automation stays 💳 deferred | **P1 (M3)** |

## New findings from the review

| ID | Finding | Class | Evidence | Severity |
|---|---|---|---|---|
| N1 | Service-role storage deletes accept any key: an owner can delete another business's public car photo by URL; document deletes/signing don't validate paths | **C** (orchestrator verified `removeCarPhoto` removes the key without checking it is in the car's list) | `website/photos-actions.ts:80-106`; `rentals/condition-actions.ts:150-155`; `cars/document-actions.ts:73`; `clients/document-actions.ts:77`; `lib/client-docs.ts:25` | **P1** (cross-tenant integrity) |
| N2 | Composite tenant FKs not enforced (row in A can reference B's ids via direct REST insert) | **INV** (policy text reviewed; FKs need **DB**) | `with check` validates only `business_id` | P2 |
| N3 | `extendRental` / `markReturned` use the form's `vehicle_id`, not the rental's | **C** (Backend review; orchestrator did not re-check) | `rentals/actions.ts:405,453` | P2 |
| N4 | Membership resolution non-deterministic (`limit(1)` without order) for users in two businesses | **C** | `business.ts:21-26`; `middleware.ts:154-159` | P2 (P1 before multi-business users) |
| N5 | Promo `used_count` lost updates; promo lookup without `business_id` filter relies on RLS | **C** | `rentals/actions.ts:155,221-226` | P2 |
| N6 | MFA lookup error skips 2FA (fail open) | **C** | `middleware.ts:77-83` | **P1** (part of authz epic) |
| N7 | Many Server Action error strings are hardcoded English | **INV** (are they translated downstream?) | `s/[slug]/actions.ts`, `rentals/actions.ts` | P2 |
| N8 | Missing operational workflows: client "do not rent" flag, licence/ID expiry, daily cash close, damage-claim lifecycle, service history, fuel/km return charges | **C** (absent in code); need **[assumption — validate with pilots]** | PM review | Backlog candidates (Stage 1c) |

## Disagreements and how they were resolved

| Topic | Positions | Resolution (orchestrator; founder may overrule) |
|---|---|---|
| Online booking severity | PM P0 vs Backend P1 | Split: abuse/inventory-blocking subset **P0**, data-quality subset P1, both in M1 |
| Export severity | PM P0 vs Backend P1 | P0 as part of the authorization epic (one-click bulk PII export) |
| Documentation severity | Tech Lead P1, QA P2, PM P0-lite | Knowledge base delivered now; repo cleanup P2, needs founder approval |
| Mobile calendar | Audit P2 vs PM/Designer P1 | P1, after foundations (M4), prototype first |
| Billing | Audit P2 vs PM P1 (manual) | Manual subscription status P1 (M3); automation deferred 💳 |

## What needs the founder (verification you can run read-only)

See `docs/engineering/database.md` → *Live-database verification checklist*. The results decide
P0-1a, P0-1b, the real cascade behaviour (P0-4) and whether the overlap constraint exists.
