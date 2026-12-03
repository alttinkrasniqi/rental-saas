# Feature inventory

Status legend: **Built** · **Partial** · **Missing** · **Planned** · **Deferred 💳** (needs a paid
dependency). Evidence = where it lives in code. Verified by code inspection on 2026-12-03; nothing
here was verified in the running app or live database. Update this table in the same PR that
changes a feature.

## Operations

| Feature | Status | Evidence / notes |
|---|---|---|
| Dashboard (KPIs + sparklines, today, attention, online requests, maintenance due, to collect, revenue goal) | Built | `src/app/(app)/dashboard/` |
| Fleet CRUD, photos, private document vault, archive | Built | `src/app/(app)/cars/`, `src/components/car-photos.tsx`, `vehicle-documents.tsx` |
| Day / week / month prices; service interval & due | Built | `vehicles.*_price_cents`, `service_interval_km.sql` (some columns lack migrations) |
| Hard delete of a car (also deletes its rentals + payments) | Built — **known issue** | `src/app/(app)/cars/[id]/page.tsx` |
| Rentals: date-first create, best price, promo, extras snapshot, open-ended, extend, return, cancel | Built | `src/app/(app)/rentals/` |
| Handover wizard, condition report with photos, e-signature | Built | `rentals/[id]/handover/`, `rental-condition.tsx`, `signature-pad.tsx` |
| Hard delete of a rental | Built — **known issue** | `src/app/(app)/rentals/[id]/page.tsx` |
| Calendar (car × day) + maintenance blocks | Built (weak on phones) | `src/app/(app)/calendar/` |
| Clients CRM, documents, aggregated stats | Built (no delete/merge/flag) | `src/app/(app)/clients/`, `supabase/client_stats_view.sql` |
| Online booking requests: approve / decline | Built | `src/app/(app)/requests/` |
| Waitlist / leads | Built | `src/app/(app)/waitlist/`, `leads` |
| Global search | Built | `src/components/global-search.tsx` |
| Daily reminder emails (pickup / return / overdue) | Built | `src/app/api/cron/reminders/` (needs `CRON_SECRET`, `RESEND_API_KEY`) |
| Client "do not rent" flag, licence expiry, cash close, damage claims, service history | Missing | — |

## Money

| Feature | Status | Evidence / notes |
|---|---|---|
| Payments, refunds, adjustments | Built (ledger integrity issue) | `rentals/actions.ts`, `payments` |
| Deposits ledger (off by default) | Built | `deposit_ledger.sql`, `businesses.deposits_enabled` |
| Proforma invoices with VAT fields | Built | `src/app/invoice/[id]/` |
| Fiscalization | Not taken on (decision) | PDR-0004 |
| Expenses (+ cash), traffic fines | Built | `(app)/expenses`, `(app)/fines` |
| Reports (7: summary, revenue, cars, clients, bookings, payments & debts, maintenance) + P&L | Built | `src/app/(app)/reports/` |
| Report CSV/PDF export | Partial / unverified | generic `/export` covers vehicles, clients, rentals, payments only |
| Online card payment | Deferred 💳 | research in `Claude outputs/Payments_Research_KS_AL.md` |

## Growth

| Feature | Status | Evidence / notes |
|---|---|---|
| Website builder → public booking site `/s/<slug>` (dark, SQ/EN) | Built | `(app)/website`, `src/app/s/[slug]/` |
| Online reservation → request → WhatsApp hand-off | Built (consistency issues) | `src/app/s/[slug]/actions.ts` |
| Reviews with star-gating to Google | Built | `/s/[slug]/review`, `(app)/reviews` |
| Price rules, discount codes, loyalty (toggles) | Built | `(app)/marketing`, `(app)/pricing`, `(app)/loyalty` |
| Post Studio (templates, no AI) | Built; AI Deferred 💳 | `(app)/studio`, `src/lib/studio/` |
| Custom domains | Missing | — |

## Platform & security

| Feature | Status | Evidence / notes |
|---|---|---|
| Email+password, email code, password policy, HIBP check | Built | `src/app/(auth)/`, `lib/pwned.ts` |
| TOTP 2FA, trusted devices, unusual-login detection | Built | middleware, `trusted_devices`, `login_locations` |
| Rate limiting, audit log, activity page | Built | `rate_limits.sql`, `audit_log.sql`, `(app)/activity` |
| Team: owner / manager / staff, per-member permissions, role defaults | Partial (UI only; DB not role-aware) | `(app)/team`, `settings/staff-actions.ts`, `lib/permissions.ts` |
| Data export (JSON backup, CSV) | Built (no permission gate) | `(app)/export/route.ts` |
| Dark mode | Partial | `globals.css .dark`, `theme-toggle.tsx`; many hardcoded light classes |
| i18n SQ + EN | Built | `src/lib/i18n/dict.ts` |
| 13 further locales | Partial (~107 strings each) | `src/lib/i18n/locales/` |
| Subscription billing & lifecycle | Missing (designed) | — |
| Multi-branch, agents/partners, GPS | Missing | — |
| GjejRent, mobile apps | Planned (Stage 2/3) | — |

_Owner: Product Manager · Last reviewed: 2026-12-03_
