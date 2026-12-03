# Known issues & technical debt

Living register. Each entry: evidence class (C = confirmed by code inspection, DB = needs live
database verification, APP = needs running app, INV = potential), backlog link, status.
Full detail: [audit review](../audit/2026-12-03-audit-review.md).

| # | Issue | Class | Area | Backlog | Status |
|---|---|---|---|---|---|
| 1 | `members_access` FOR ALL → staff role limits not enforced in DB | C + DB | Security | SEC-01 | Open |
| 2 | Server Actions have no role/permission checks; `requirePermission()` unused | C | Security | SEC-02 | Open |
| 3 | `/export` open to any member; incomplete; CSV injection; includes IBAN | C | Security | SEC-03 | Open |
| 4 | Middleware checks fail open (MFA, device, permissions); no-membership = owner | C | Security | SEC-04 | Open |
| 5 | Service-role storage deletes/signing accept arbitrary keys | C | Security | SEC-05 | Open |
| 6 | Hard deletes of cars/rentals destroy payments; decline deletes approved online rentals | C + DB | Data | DAT-01 | Open |
| 7 | Schema not reproducible; 4 tables + several columns without SQL; `schema.sql` order bug; unordered migrations | C | Database | FND-01 | Open |
| 8 | Staff policy loop goes stale for later tables; `role_permissions` may be staff-writable | DB | Security | FND-00 | Verify |
| 9 | Anonymous online requests can block cars / set ACTIVE/RENTED; no date bounds | C | Booking | BKG-01 | Open |
| 10 | Duplicate client per online booking; maintenance blocks not checked online | C | Booking | BKG-02, BKG-01 | Open |
| 11 | Pricing only client-side; public site ignores tiers/rules/extras | C | Pricing | PRC-01 | Open |
| 12 | `paid_cents` read-modify-write; payment insert errors unchecked; refunds unbounded | C + DB | Money | PAY-01 | Open |
| 13 | Business timezone unused; server-local parsing; hardcoded Europe/Tirane | C + APP | Time | TIME-01 | Open |
| 14 | Stored `vehicles.status` drifts from date-derived availability | C | Fleet | VEH-01 | Open |
| 15 | No tests, no CI; `ignoreBuildErrors` + `ignoreDuringBuilds`; local `node_modules` incomplete; `tsc` rewrites tracked `tsconfig.tsbuildinfo` | C | Quality | FND-02, QA-02 | Open |
| 16 | 3–5 Supabase calls per request in middleware | C (cost: APP) | Performance | SEC-04 | Open |
| 17 | Composite tenant FKs not enforced | INV + DB | Security | SEC-01 | Investigate |
| 18 | `extendRental`/`markReturned` trust form `vehicle_id` | C | Rentals | M2 | Open |
| 19 | Non-deterministic membership (`limit(1)`) | C | Security | SEC-02 | Open |
| 20 | Promo `used_count` race | C | Marketing | M2 | Open |
| 21 | 13 locales mostly English; auto-picked by country; two locale lists | C + APP | i18n | I18N-01 | Open |
| 22 | Hardcoded Albanian on auth/onboarding; hardcoded English server errors | C / INV | i18n | UX-04 | Open |
| 23 | Token drift: 55 `bg-white`, ~102 gray utilities, hex in 17 files, 112 tiny-text uses | C (visual: APP) | Design | UX-02 | Open |
| 24 | `<html lang="en">`; weak keyboard/focus support in popovers & calendar | C | A11y | UX-03 | Open |
| 25 | Mobile calendar: horizontal matrix, pointer-drag likely fails on touch | C + APP | UX | UX-01 | Open |
| 26 | Dead `src/lib/middleware.ts`; stray `sample.txt`; `Claude outputs/` with stale code; "RentFlow" naming | C | Hygiene | HK-01..03 | Open |
| 27 | No subscription/billing mechanism | C | Commercial | BIL-01 | Open |

_Owner: Technical Lead · Update in the same PR that fixes or discovers an issue · Last reviewed: 2026-12-03_
