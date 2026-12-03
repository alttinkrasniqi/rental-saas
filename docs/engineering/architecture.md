# Technical architecture

Describes the system **as it is** (verified by code inspection 2026-12-03), then the target
direction. Target items are proposals until an ADR is accepted.

## Stack

Next.js 14.2.15 App Router · React 18.3 · TypeScript 5.6 · Tailwind 3.4 (shadcn-style tokens, CVA,
tailwind-merge) · Supabase (Postgres + RLS, Auth, Storage) via `@supabase/ssr` 0.5 and
supabase-js 2.45 · zod · date-fns · lucide-react · sonner · Resend (raw `fetch`) · Vercel
(+ one cron, `vercel.json`). Internal package name `rentflow`.

## Structure

```
src/
  middleware.ts                 → updateSession (src/lib/supabase/middleware.ts)
  app/
    (app)/                      authenticated back office; layout.tsx redirects to /onboarding without a business
    (auth)/ auth/ verify-2fa/ verify-device/ onboarding/
    s/[slug]/                   public booking site + review page (service-role reads/writes)
    contract/ invoice/ authorization/   printable documents (authenticated)
    api/cron/reminders/         daily reminder emails (CRON_SECRET)
    (app)/export/route.ts       JSON/CSV export
  components/  ui/ (primitives), nav/, shared components
  lib/
    supabase/  server.ts (RLS client) · admin.ts (service role) · client.ts · middleware.ts
    i18n/      dict.ts (SQ), locales/*, server/provider helpers
    studio/    Post Studio scene model + renderer (pure)
    pricing.ts availability.ts extras.ts promo.ts loyalty.ts format.ts permissions.ts … (pure domain)
    business.ts (tenant + role resolution) notify.ts ratelimit.ts audit.ts device.ts
supabase/   schema.sql, loose *.sql, migrations/*.sql (applied manually)
```

## Request flow

1. **Middleware** (`src/lib/supabase/middleware.ts`) on every non-static request: refresh session
   (`getUser`), MFA assurance check, trusted-device check (`trusted_devices`), section-permission
   check (`business_memberships`, `role_permissions`) by URL path. 3–5 Supabase calls; these
   checks fail open on errors.
2. **Layout** `(app)/layout.tsx`: `getBusiness()` (membership → business, fallback `owner_id`),
   pending-request badge count, effective permissions → nav.
3. **Pages** are Server Components querying with the RLS client.
4. **Mutations** are Server Actions (`"use server"`) → `requireBusiness()` → RLS client →
   `revalidatePath`. Role/permission checks exist only in `settings/staff-actions.ts`
   (`requireRole`); `requirePermission()` exists but is unused.
5. **Public flows** (`/s/<slug>`): resolve business by slug with the **service-role** client,
   validate ids belong to it, rate-limit by IP, write rentals/clients/leads/reviews.

## Tenancy

One business per account (memberships allow staff). RLS isolates businesses with owner policies
(`owner_id = auth.uid()`) plus membership policies (`my_business_ids()`). See
[security-model.md](security-model.md).

## Domain logic

Pure modules in `src/lib` (no Next imports): `pricing.ts` (`bestPrice`, `applicablePriceRule`,
`effectiveRates`), `availability.ts` (open-status rule, cars out / reserved soon,
`liveVehicleStatus`), `extras.ts`, `promo.ts`, `loyalty.ts`, `format.ts` (money, dates,
`rentalDays`, `paymentState`, `effectiveStatus`), `permissions.ts`.
**Today pricing runs only in the browser form**; the server trusts submitted totals (known issue).

## Integrations

Supabase (DB, Auth incl. TOTP MFA, Storage buckets `site` public + private document buckets) ·
Resend email with `email_log` · WhatsApp via manual `wa.me` links · HIBP password check ·
Vercel cron. No payment provider, SMS, WhatsApp API or AI (deferred 💳).

## Configuration & deploy

`next.config.mjs`: `typescript.ignoreBuildErrors` and `eslint.ignoreDuringBuilds` **on**,
`serverActions.bodySizeLimit = 6mb`. Type errors don't fail the build; syntax errors do.
Env: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
`NEXT_PUBLIC_APP_URL`, `RESEND_API_KEY`, `MAIL_FROM`, `NOTIFY_EMAIL`, `DEVICE_TOKEN_SECRET`,
`CRON_SECRET`, `NEXT_PUBLIC_SUPPORT_*`. `PUBLIC_BUSINESS_ID` is **no longer used**
(`.env.example`). Deploy: Vercel git integration. Migrations: run manually by the founder in the
Supabase SQL editor. No CI, no tests.

## Target direction (proposed ADRs — see decisions/README.md)

- Schema baseline from production + timestamped forward-only migrations (ADR-0001, ADR-0002).
- Authorization enforced in RLS and in every Server Action; middleware is UX only (ADR-0003).
- One server-side `quote()` for all price writes, price snapshot, audited overrides (ADR-0004).
- Vehicle availability derived from rentals + maintenance; store only manual states (ADR-0005).
- No hard deletes of financial records (ADR-0006).
- Business-timezone date handling (ADR-0007).
- Quality gate: Vitest + pgTAP + Playwright in CI; remove `ignoreBuildErrors` after triage (ADR-0008).
- Stage 2/3 readiness: availability, pricing, reservations, customers, notifications become
  server-side services with clear interfaces (Postgres functions/RPC or route handlers) so
  GjejRent and mobile reuse them — **designed when needed, not built now**.

_Owner: Technical Lead · Last reviewed: 2026-12-03_
