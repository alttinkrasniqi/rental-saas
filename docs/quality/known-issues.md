# Known issues & technical debt

Living register. Each entry: evidence class (C = confirmed by code inspection, DB = needs live
database verification, APP = needs running app, INV = potential), backlog link, status.
Full detail: [audit review](../audit/2026-12-03-audit-review.md).

| # | Issue | Class | Area | Backlog | Status |
|---|---|---|---|---|---|
| 1 | `members_access` FOR ALL → staff role limits not enforced in DB | C + **DB ✔ Q3** | Security | SEC-01 | **Confirmed live** — `members_access` FOR ALL on all 17 business tables |
| 2 | Server Actions have no role/permission checks; `requirePermission()` unused | C | Security | SEC-02 | Open |
| 3 | `/export` open to any member; incomplete; CSV injection; includes IBAN | C | Security | SEC-03 | Open |
| 4 | Middleware checks fail open (MFA, device, permissions); no-membership = owner | C | Security | SEC-04 | Open |
| 5 | Service-role storage deletes/signing accept arbitrary keys | C | Security | SEC-05 | Open |
| 6 | Hard deletes of cars/rentals destroy payments; decline deletes approved online rentals | C + **DB ✔ Q14** | Data | DAT-01 | **Confirmed live** — payments, deposits and condition reports cascade with rentals |
| 7 | Schema not reproducible; 4 tables + several columns without SQL; `schema.sql` order bug; unordered migrations | C + **DB ✔ Q11/Q12** | Database | FND-01 | Open — the 4 tables exist live (columns recorded for the baseline); `clients.deleted` missing live (#37) |
| 8 | Staff policy loop goes stale for later tables; `role_permissions` may be staff-writable | **DB ✔ Q3/Q4** | Security | FND-00 | **Not present** — every business table has the member rule; `role_permissions` is read-only for members (verified 2026-12-04) |
| 9 | Anonymous online requests can block cars / set ACTIVE/RENTED; no date bounds | C | Booking | BKG-01 | Open |
| 10 | Duplicate client per online booking; maintenance blocks not checked online | C | Booking | BKG-02, BKG-01 | Open |
| 11 | Pricing only client-side; public site ignores tiers/rules/extras | C | Pricing | PRC-01 | Open |
| 12 | `paid_cents` read-modify-write; payment insert errors unchecked; refunds unbounded | C + **DB ✔ Q15** | Money | PAY-01 | Open — no drift today (0 of 9 rentals), race still in code |
| 13 | Business timezone unused; server-local parsing; hardcoded Europe/Tirane | C + APP | Time | TIME-01 | Open |
| 14 | Stored `vehicles.status` drifts from date-derived availability | C + **DB ✔ Q21** | Fleet | VEH-01 | **Confirmed live** — 1 car shows AVAILABLE while out on an active rental |
| 15 | No tests, no CI; `ignoreBuildErrors` + `ignoreDuringBuilds`; local `node_modules` incomplete; `tsc` rewrites tracked `tsconfig.tsbuildinfo` | C | Quality | FND-02, QA-02 | Open |
| 16 | 3–5 Supabase calls per request in middleware | C (cost: APP) | Performance | SEC-04 | Open |
| 17 | Composite tenant FKs not enforced | INV + **DB ✔ Q16** | Security | SEC-01 | Open — no cross-business references exist today; still not enforced |
| 18 | `extendRental`/`markReturned` trust form `vehicle_id` | C | Rentals | M2 | Open |
| 19 | Non-deterministic membership (`limit(1)`) | C + **DB ✔ Q18** | Security | SEC-02 | Open — no user is in two businesses today |
| 20 | Promo `used_count` race | C | Marketing | M2 | Open |
| 21 | 13 locales mostly English; auto-picked by country; two locale lists | C + APP | i18n | I18N-01 | Open |
| 22 | Hardcoded Albanian on auth/onboarding; hardcoded English server errors | C / INV | i18n | UX-04 | Open |
| 23 | Token drift: 55 `bg-white`, ~102 gray utilities, hex in 17 files, 112 tiny-text uses | C (visual: APP) | Design | UX-02 | Open |
| 24 | `<html lang="en">`; weak keyboard/focus support in popovers & calendar | C | A11y | UX-03 | Open |
| 25 | Mobile calendar: horizontal matrix, pointer-drag likely fails on touch | C + APP | UX | UX-01 | Open |
| 26 | Dead `src/lib/middleware.ts`; stray `sample.txt`; `Claude outputs/` with stale code; "RentFlow" naming | C | Hygiene | HK-01..03 | Open |
| 27 | No subscription/billing mechanism | C | Commercial | BIL-01 | Open |
| 28 | **P1** Open-ended rentals stored with return = pickup → invisible to `rentals_no_overlap`; creating one skips the app overlap check (maintenance check uses a zero-length window); a car out on one can be booked again (`rentals/actions.ts:112-134`, `schema.sql:343-356`). Fix decided in ADR-0005 | C + **DB ✔ Q9/Q10** | Booking | BKG-03 (rule: ADR-0005) | Open — moot until #45 is fixed; 0 open-ended rentals live today |
| 29 | Decline doesn't reset the stored car status → car stays RESERVED/RENTED (`requests/actions.ts:74-92` vs `s/[slug]/actions.ts:116-119`) | C | Booking | VEH-00, DAT-01 | Open |
| 30 | Dashboard finance cards shown to every member; `/activity`, `/waitlist`, `/invoice/[id]` not gated (`dashboard/page.tsx:423-455`, `permissions.ts:87-98`) | C | Security | SEC-06 | Open |
| 31 | Rental edit action has no business/role check of its own; updates by id only — RLS is the only protection (`rentals/[id]/edit/page.tsx:26-133`) | C | Security | SEC-02 | Open |
| 32 | Deleting price rules / maintenance blocks and deleting/toggling promo codes not scoped to the business in code — RLS is the only protection (`pricing/actions.ts:74`, `marketing/promo-actions.ts:67,77`, `calendar/block-actions.ts:65`) | C | Security | SEC-02 | Open |
| 33 | Invoice number = max + 1, read then written → concurrent invoices can share a number; no uniqueness rule expected (`invoice/[id]/actions.ts:22-36`) | C + **DB ✔ Q13/Q19** | Money | INV-01 | Open — no duplicates today; no uniqueness rule |
| 34 | Delete rental ignores the delete error but still logs `rental_deleted` and redirects (`rentals/[id]/page.tsx:38-40`) | C | Data | DAT-01 | Open |
| 35 | Role/permission changes not written to the activity log (`settings/staff-actions.ts`) | C | Security | SEC-09, SEC-02 | **Fixed in SEC-02 C branch** — role, removal, per-person and role-default changes logged with before → after (`member_*`, `role_defaults_changed`); Team-screen display of the diff is SEC-09 |
| 36 | Personal 2-step login and trusted devices live inside the Settings section → switching Settings off can cut a member off from their own login security (`settings/two-factor.tsx`, `devices-section.tsx`) | C | Security | SEC-07 | Open |
| 37 | `clients.deleted` used by the code but not created in any repo SQL (`clients/[id]/page.tsx:16-40`) | C + **DB ✔ Q12** | Database | FND-01 (drift report) | **Confirmed live** — client delete/restore silently do nothing; client list uses the slow fallback; clients report likely empty (`clients/page.tsx:58`, `reports/clients/page.tsx:42`) · **Fixed 2026-12-05** (migration applied, PR #2 live) |
| 38 | **P1** `rate_limit_hit` executable by `anon` with any key/limit/window → anyone with the public key can lock an owner out of login or reset brute-force counters; app needs it only via service role; `ratelimit.ts` also fails open on error (`supabase/migrations/rate_limits.sql:14-44`, grant `:44`; `src/lib/ratelimit.ts:15-27`) | C + **DB ✔ Q7** | Security | SEC-08 | **Confirmed live** — `anon_exec = true` · **Fixed 2026-12-05** (migration applied, PR #2 live) |
| 39 | Staff handovers/returns write `vehicles` (status, mileage) and `promo_codes` (counter) directly → blocks role-aware RLS until moved into permission-checked functions (`rentals/actions.ts:221-241,434-435,519-524`, `handover/actions.ts:33`) | C | Security | VEH-00, SEC-01 | Open |
| 40 | Payments don't record who entered them; recording payments/refunds writes no activity-log entry; refunds have no upper limit (`schema.sql:108-117`, `rentals/actions.ts:272-350`) — extends #12 | C + DB (Q12) | Money | PAY-02 (M1), PAY-01 (M2) | Open |
| 41 | Maintenance-block date matching uses UTC date slices → off by one day around local midnight (`rentals/actions.ts:62-63`) | C | Booking | BKG-01 (interim Europe/Tirane), TIME-01 | Open |
| 42 | Approve sends the confirmation email even when nothing changed (double click → two emails) (`requests/actions.ts:29-60`) | C | Booking | BKG-01 | Open |
| 43 | Comment claims approve/decline run only for the owner — false, any member can (`requests/actions.ts:9-13`) | C | Security | BKG-01, SEC-02 | Open |
| 44 | Export omits expenses, fines and deposits — conflicts with "export always available" (`export/route.ts:48,61-66`) | C | Security / Data | SEC-03, EXP-01 | Open |
| 45 | **P0** **`rentals_no_overlap` does not exist in production** (Q9: only the primary key on `rentals`). Double bookings are prevented only by an app-level check that two simultaneous bookings can both pass. Data is clean (Q10: 0 overlaps), `btree_gist` is installed, so the protection can be added safely | **DB ✔ Q9/Q10** | Booking | BKG-00 (new, first in M1) | **Confirmed live** · **Fixed 2026-12-05** (migration applied, PR #2 live) |
| 46 | Deleting an owner's login account deletes their whole business and all its data (`businesses.owner_id → auth.users ON DELETE CASCADE`, Q14) | **DB ✔ Q14** | Data | DAT-01 (account closure flow, ADR-0006) | Open |
| 47 | `trustCurrentDevice(uid)` is exported from a server-action file (`(auth)/actions.ts:55`) → may be callable from the browser with any user id, setting a trusted-device cookie for another account (attacker would still need that account's password + 2-step code) | C (exposure: APP) | Security | SEC-02 (phase B) | **Fixed in SEC-02 B branch** — moved to `src/lib/device-trust.ts` (not a server-action module); callers pass the server-verified user id |
| 48 | Marketing, loyalty, Google-review and revenue-goal saves write `businesses` with the normal client; only owners may update it and errors are unchecked → a manager's save silently does nothing (0 managers live today) | C | Security / UX | SEC-02 | **Fixed in SEC-02 C branch** (honesty part) — the four saves now check the affected rows and show "Only the owner can do this." instead of pretending; the permission-checked path for managers is still SEC-01, capability checks phases D/E |
| 49 | `saveSite` writes the business phone, email and address with the master key for any member (`website/site-actions.ts:28-35`) — business identity is owner-only per PDR-0008 | C | Security | SEC-02 (phase B) | **Fixed in SEC-02 B branch** — `authorize("website")` before the master key; writes only phone/email/address (documented exception) |
| 50 | `logAudit` finds the business by `owner_id` only → agents' actions are logged without a business; uses the master key (`audit.ts:28-34`) | C | Security | SEC-02 | Open |
| 51 | Onboarding lets an existing member create a second business (`onboarding/actions.ts:56-61`) — conflicts with "one business per account" (ADR-0003) | C | Security | SEC-02 | **Fixed in SEC-02 C branch** — `createBusiness` refuses anyone with a membership or owned business (resolver + direct check, fails closed); multi-business accounts see the AC8 message instead of /onboarding |
| 52 | Extras prices are taken from the form (not recalculated on the server) | C | Money | PRC-01 | Open |
| 53 | No ESLint config or packages exist, so `next lint` would stop at a setup prompt | C | Quality | FND-02 | Open |
| 54 | **P1 money** `rentalDays` (`src/lib/format.ts`) counts calendar days, not 24-hour periods, despite its comment: 24 h + 1 min = 1 day; 22:00 → 09:00 two days later (35 h) = 2 days but 09:00 → 21:00 next day (36 h) = 1 day; result also depends on server time zone (#13). Late returns are under-charged | T (`format.test.ts`) | Pricing | PRC-00 / ADR-0004 | Open — product to confirm the day rule (grace period?) |
| 55 | `paymentState` never shows a €0 rental as PAID (0/0 = UNPAID; total 0 + €5 paid = PARTIAL) | T (`format.test.ts`) | Payments | PAY-02 | Open |
| 56 | Overpayment shows as PAID with 0 remaining — money owed back to the customer is invisible | T (`format.test.ts`) | Payments | PAY-02 | Open — product to confirm |
| 57 | `waNumber` (`src/lib/loyalty.ts`): `00383…` becomes `383038349…` (invalid WhatsApp number); Albanian local numbers (`069…`) get Kosovo's +383 — blocks the Albania launch | T (`loyalty.test.ts`) | Marketing | BKG-00 phone normalisation (PDR-0007) | Open |
| 58 | Win-back counts days since the last **pickup**, not return: a 3-month rental returned 5 days ago shows "95 days absent" | T (`loyalty.test.ts`) | Marketing | — | Open — product to confirm |
| 59 | `carsReservedSoon` (`src/lib/availability.ts`) has no "soon" window: a booking a year ahead marks the car RESERVED today | T (`availability.test.ts`) | Fleet | VEH-00 / ADR-0005 | Open — product to confirm |
| 60 | `sanitizeExtras`: a flat extra with quantity 0 is stored as qty 0 but charged as qty 1 (minor) | T (`extras.test.ts`) | Pricing | #52 fix | Open |
| 61 | **P1** Policy `own businesses` is FOR ALL to role `public`: an owner's session can **delete the business row through the API**, cascading (ON DELETE CASCADE) to rentals, payments and all history; any logged-in user can also insert a business directly, bypassing onboarding | **DB ✔ F2/F4** | Security / Money | SEC-01 + DAT-01 (ADR-0006) | Open |
| 62 | Legacy owner policies (`own X`, role `public`) sit beside `members_access` on 16 tables + `own audit select`; permissive policies OR together, so the owner path bypasses membership | **DB ✔ F4** | Security | SEC-01 | Open — remove both sets when role-aware policies land |
| 63 | `payments`, `deposit_transactions`, `rental_conditions` are ON DELETE CASCADE from `rentals`; every table cascades from `businesses` — a delete wipes money history | **DB ✔ F2** | Money | DAT-01 / ADR-0006 | Open |
| 64 | `email_log` is writable/deletable by every member (`members_access` FOR ALL) | **DB ✔ F4** | Audit | SEC-01 | Open |
| 65 | `anon`/`authenticated` hold all table privileges incl. TRUNCATE (Supabase defaults); a new table created without RLS is exposed immediately | **DB ✔ F6** | Security | FND-01 CI guard: fail if any public table lacks RLS | Open (hardening) |
| 66 | Public buckets `avatars`/`site` allow anyone to list all objects (avatar folders = user ids); no size or MIME limits on any bucket | **DB ✔ F4/F7** | Security / Storage | SEC (new, M2) | Open |
| 67 | Missing indexes: `rentals.client_id`, `business_memberships.user_id` (used inside every RLS check), `payments.business_id`, `rental_extras.business_id`, `traffic_fines.rental_id/vehicle_id`, `audit_log.user_id`; `idx_businesses_slug` duplicates the unique index; no FK on `email_log.user_id`; no CHECKs on status/amount sign/`return_at >= pickup_at`; `updated_at` never auto-maintained | **DB ✔ F1–F5** | Performance / Data | HK (M2) | Open |
| 68 | **P1** Reminder cron never ran: `/api/cron/reminders` was redirected to `/login` by the session proxy (not in the public list), so Vercel's scheduled job never reached the handler — pickup/return/overdue reminder emails likely never sent | C + QA (`next start`: 307) | Notifications | FND-05 PR | **Fixed in FND-05 branch** (path allowed; route still requires `CRON_SECRET`, fails closed). Founder: confirm `CRON_SECRET` is set in Vercel |
| 69 | **P1** Master-key file removal took the file name from the browser without checking it belonged to the record: `removeVehicleDocument` / `removeClientDocument` deleted any path in the private document buckets, `removeCarPhoto` / `removeConditionPhoto` any file in the shared public `site` bucket (another business's car photos or logo), and `makeCoverPhoto` accepted any URL as the public cover photo. Any signed-in member of any business could do it with a crafted request | C | Security / Storage | SEC-02 B | **Fixed in SEC-02 B branch** — only files listed on that record and inside its folder are removed; cover must be one of the car's photos (`master-key-actions.test.ts`) |

Rows 28–44 = findings F1–F17 of the [M1 decision pack §7](../decisions/founder-decisions-m1.md)
(2026-12-04), mapped to the backlog IDs added on 2026-12-04 (SEC-06…09, PAY-02, VEH-00, BKG-03,
INV-01, EXP-01).

Rows 47–53 come from the Technical Lead's step-2 plan (2026-12-05); row #31 already covers its F-2.
Rows 54–60 were found by the first automatic tests (FND-02 phase 1, 2026-12-05; source "T" = test file). Each test pins today's behaviour and is marked KNOWN ISSUE.
Rows 61–67 come from the live schema fingerprint (F1–F7, captured by the founder 2026-12-05, FND-01).

Live database checked by the founder on 2026-12-04 (queries Q0–Q21, results summarised in the
[decision pack §5.6](../decisions/founder-decisions-m1.md)). **DB ✔ Qn** = verified live by that query.

_Owner: Technical Lead · Update in the same PR that fixes or discovers an issue · Last reviewed: 2026-12-04_
