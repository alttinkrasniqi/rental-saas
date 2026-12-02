# MenaxhoRentin — Project Context (source of truth)

This document is the central context for Claude sessions and custom agents (`.claude/agents/`).
It is grounded in the **actual codebase** as of this writing. Convention used here:

- Plain statements = **confirmed** from code, config, migrations, or the project docs.
- `[assumption]` = inferred, not directly proven in code — verify before relying on it.
- Deeper detail lives in `claude/ROADMAP.md` (living plan, Albanian), `claude/DESIGN_SYSTEM.md`,
  `claude/STATUS.md`, `claude/AUDIT_REPORT.md`, `claude/RLS_REVIEW.md`. Read those for specifics.

**Do not treat this file as instructions to refactor.** It documents the product as it is.

---

## 1. What it is & who it serves

**MenaxhoRentin** is an Albanian-first, **multi-tenant SaaS for rent-a-car businesses** in the
Kosovo/Albania market. The internal package name is `rentflow` (`package.json`); the product was
forked from an earlier single-tenant build called **DORI** (see `claude/STATUS.md`). The public
product name and all UI copy are **MenaxhoRentin**.

Users: **owners and staff of small/mid rent-a-car fleets** (roughly 10–40 cars) who run the whole
operation — fleet, bookings, clients, pricing, payments, documents — in one place. They are
business-savvy but **not technical**, work heavily over **WhatsApp**, in **cash**, often **without
deposits** (Balkan market norm), and frequently on a **phone**.

Tagline (brand): *"Menaxhim më i lehtë. Biznes më i madh."*

---

## 2. Purpose & vision

Strategic goal (owner, "Altin"): pack so much daily value into the product — their site, marketing,
customer relationships, finances — that **leaving means dismantling the business**. This is
"**lock-in through value**", not contracts.

The roadmap (`claude/ROADMAP.md`) defines **three stages on one shared Supabase**:
1. **MenaxhoRentin** — the business side (this app). Must be complete first.
2. **GjejRent** — a customer-facing marketplace (car-oriented search across all fleets), reading the
   same database. `[planned, not built]`
3. **Mobile apps** (iOS/Android, React Native) for customers and owners. `[planned, not built]`

**Sequencing rule:** build everything that needs **no paid dependency** first. Items marked 💳
(payment provider, SMS, WhatsApp Business API, AI API calls) are deferred until the product is paid
and the cost is justified — but their architecture is prepared now.

---

## 3. Existing features (grounded in routes + migrations)

Admin app lives under `src/app/(app)/`. Confirmed feature areas:

- **Dashboard** (`/dashboard`) — executive KPI cards with inline sparklines, "today", needs-attention,
  online bookings, maintenance-due, to-collect. The "Today" ops center was folded into the dashboard.
- **Rentals** (`/rentals`) — date-first create flow (Client → Dates → Car → Price), `bestPrice()`
  auto-combination, **extras & fees** (snapshot in `rentals.extras` jsonb), extend, mark-returned,
  open-ended/flexible rentals with running tally, guided **handover wizard**. Money `total_cents`/`paid_cents`.
- **Cars / fleet** (`/cars`) — vehicles CRUD, photos (`vehicles.photos` jsonb, compressed client-side,
  Supabase Storage), private document vault (`vehicle-docs`), day/week/month tier pricing + `daily_price_cents`.
- **Clients** (`/clients`) — CRM registry (soft-delete, keeps history), SQL-paginated aggregation, client docs.
- **Requests** (`/requests`) — online booking approvals (`rentals.source = 'online'`).
- **Waitlist** (`/waitlist`) — lead capture ("lista e pritjes"); public form on the booking site.
- **Calendar** (`/calendar`) — fleet calendar.
- **Marketing** (`/marketing`) — one page, **three modules behind on/off toggles** (`businesses.mk_*_on`,
  intro/preview when off): **Price rules** (seasonal `price_rules`), **Discount codes** (`promo_codes`),
  **Reward regulars / loyalty** (`loyalty-panel.tsx`, computed from rentals; VIP + win-back + WhatsApp offers).
  `/pricing` and `/loyalty` routes feed into this page.
- **Reviews** (`/reviews` + Settings card) — star-gating: 4–5★ → the owner's Google link, 1–3★ → private
  feedback. Public page at `/s/<slug>/review`.
- **Post Studio** (`/studio`) — a drag-and-drop social-post **design editor** (scene model in
  `src/lib/studio/`, canvas export + template gallery). No paid AI yet; built behind a provider seam.
- **Reports** (`/reports`) — a sector with 7 reports (Përmbledhje, Të ardhura, Makinat, Klientët,
  Rezervimet, Pagesat & borxhet, Mirëmbajtja); internal sidebar + date filter. CSV/PDF export: pending.
- **Finances & docs** — Expenses (`/expenses` + cash), Fines (`/fines`, `traffic_fines`), Invoices
  (`/invoices`, proforma, not fiscalization), Export (`/export`), Activity/audit (`/activity`),
  deposit ledger (optional, off by default), revenue goal.
- **Website builder** (`/website`) — tabbed editor saving to `site_settings`; feeds the public site.
- **Public booking site** (`src/app/s/[slug]/`) — dark, branded, SQ/EN; browse fleet, live availability,
  reserve (no online payment) → creates a RESERVED online rental → WhatsApp handoff. Lead form + review page.
- **Documents** — contract PDF (`/contract`), cross-border **authorization letter** (`/authorization`),
  car-condition report with photos (`rental_conditions`).
- **Onboarding** (`/onboarding`), welcome modal, getting-started, CSV **import** (Settings → Import).

**Security (Phase 1, done — see `claude/STATUS.md`):** email+password, 6-digit email verification,
password policy + HIBP check, trusted devices + new-device code, suspicious-login detection
(`login_locations`), TOTP 2FA, device management, rate limiting (`rate_limits`), audit log
(`audit_log`), RLS isolation review (`rls_verify.sql`), backup/export.

---

## 4. Technical architecture

- **Framework:** Next.js **14.2.15**, App Router, React 18.3, TypeScript. Server Components by default;
  Client Components where interactive. Forms use **Server Actions** (`<form action={...}>`,
  `useFormStatus`/`useFormState` from `react-dom`).
- **Database:** **Supabase** (Postgres + **Row-Level Security**). Clients in `src/lib/supabase/`:
  - `server.ts` → `createClient()` — RLS-scoped SSR client (the default for owner data).
  - `admin.ts` → `createAdminClient()` — **service role, bypasses RLS**; only for public/anonymous paths
    (booking, reviews, leads) and only after verifying ownership. Never exposed to the client.
  - `client.ts` (browser), `middleware.ts` (session refresh). Root `src/middleware.ts` runs
    `updateSession` + hostname routing (public host serves `/s/...`, admin host runs the auth guard).
- **Auth / tenancy:** one **business per owner** (`businesses.owner_id = auth.uid()`). `getBusiness()` /
  `requireBusiness()` in `src/lib/business.ts` guard owner routes; `(app)/layout.tsx` redirects to
  `/onboarding` when there is no business. RLS pattern on owner tables:
  `business_id in (select id from public.businesses where owner_id = auth.uid())`.
- **Integrations:** Supabase (DB, Auth, Storage). Email via `src/lib/notify.ts` + `email_log` (retry).
  WhatsApp = **manual** deep links (`wa.me`), no API. No payment provider, no SMS, no AI yet (all 💳, deferred).
- **Config:** `next.config.mjs` has `typescript.ignoreBuildErrors` **and** `eslint.ignoreDuringBuilds`
  ON, plus `serverActions.bodySizeLimit: "6mb"`. **Consequence:** TypeScript *type* errors do NOT fail
  the build, but real **syntax** errors (e.g. stray git merge markers) DO. `tsconfig` target ES2017.
- **Deploy:** Vercel (git-integrated) + Supabase. Key env: `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `PUBLIC_HOST`, `PUBLIC_BUSINESS_ID`,
  `NEXT_PUBLIC_APP_URL`, `DEVICE_TOKEN_SECRET`. See `claude/STATUS.md`.
- **Migrations:** versioned `.sql` in `supabase/migrations/`, **run manually in the Supabase SQL editor**
  (not auto-applied). Note: several **older core tables** (`vehicles`, `clients`, `rentals`,
  `businesses`, `payments`, `price_rules`, `promo_codes`, `maintenance_blocks`, `rental_conditions`,
  `site_settings`) have **no migration file** and were created by hand (tracked as roadmap item 2.H.2).
- **Testing:** no test runner in `package.json`; pure `src/lib` modules have been checked with
  ad-hoc Node scripts `[assumption, per roadmap notes]`. Treat test coverage as minimal.

---

## 5. UI/UX patterns & design language

Authoritative: `claude/DESIGN_SYSTEM.md` ("soft & slick"). Summary of confirmed patterns:

- **Cards:** `rounded-2xl border border-border bg-card shadow-sm`, hover `shadow-md`. Card header = a
  colored icon chip + title + subtitle, divider `border-t border-border/60`, body `p-5`.
- **List rows:** `rounded-xl border border-border/70 p-3.5`, hover `bg-muted/40`.
- **Segmented control (tabs):** container `rounded-2xl bg-muted/60 p-1`; active `bg-card shadow-sm ring-1 ring-black/5`.
- **Empty state:** centered, icon in `h-12 w-12 rounded-2xl bg-muted` + muted text with a next step.
- **Buttons:** primary `bg-primary text-primary-foreground hover:bg-primary/90`; secondary
  `border border-border hover:bg-muted`; rounded-lg/rounded-full for a modern feel.
- **Status badges:** `rounded-full px-2 py-0.5 text-[11px] font-semibold`, toned.
- **Avatars (clients):** initials circle, rotating tone.
- **Dashboard KPI cards** (brand signature): a 4-card row — one cherry hero + three white — each with an
  icon chip, trend badge, label, big number, and an inline-SVG sparkline. See `dashboard/page.tsx`.
- **Icons:** lucide-react only, sizes `h-4`/`h-5`, consistent metaphors.
- Mobile matters (owners use phones): avoid horizontal scroll, keep tap targets large.

---

## 6. Typography, colors, spacing, components

- **Font:** **Plus Jakarta Sans**, loaded globally via `next/font` in `src/app/layout.tsx`.
  Scale: H1 32/700–800, H2 24/600, H3 20/600, body 14/400, caption 12/400; big KPI numbers
  `font-extrabold tracking-tight`.
- **Colors** = Tailwind tokens backed by HSL CSS vars in `src/app/globals.css` (shadcn-style). Use
  `bg-primary`/`text-muted-foreground`/`bg-card`/`border-border` — **never raw hex**.
  Primary (cherry) `#B12A32` = `356 62% 43%`; primary-ink/burgundy `#7A1E24`. Radius `--radius: 0.65rem`.
  Status colors map to Tailwind palettes: **emerald** = success/on, **sky/blue** = info, **amber** =
  warning/highlight, **rose** = error. The **public booking site is intentionally dark** with yellow
  `#FED600` — a separate world; keep each internally consistent.
- **UI primitives:** `src/components/ui/` — `button, card, input, label, select, textarea, badge`
  (CVA + `cn()` from `src/lib/utils.ts` = clsx + tailwind-merge). Shared app components in
  `src/components/` (e.g. `page-header`, `submit-button`, `confirm-button`, `date-field`, `date-filter`,
  `empty-state`, `status-badges`, `global-search`, `car-photos`, `nav/`). Toasts via **sonner**
  (`app-toaster`).

---

## 7. Established product decisions & patterns

- **Money** is always integer `*_cents`; format with `formatMoney(cents, currency)`. **Dates** render
  **`dd/MM/yyyy`** via `formatDate` (date-fns helpers in `src/lib/format.ts`).
- **Pure, portable domain logic** lives in `src/lib/*` with **no Next imports** (ROADMAP principle H):
  `pricing.ts`, `availability.ts`, `extras.ts`, `loyalty.ts`, `promo.ts`, `studio/`.
- **One availability engine** (`availability.ts`), plus a DB guarantee against double-booking
  (`no_overlap_guard.sql`, exclude-constraint; `src/lib/db-errors.ts` catches SQLSTATE 23P01).
  Overlap rule: `pickup < newReturn AND return > newPickup`; back-to-back allowed.
- **Confirmed snapshots:** extras are stored as a snapshot on the rental so later catalog edits don't
  change past rentals. (Full price-component snapshot is a pending roadmap item.)
- **Deposits = optional, off by default** (`businesses.deposits_enabled`) — Balkan market.
- **Fiscalization:** NOT taken on. The product gives reports/exports + a disclaimer; tax responsibility
  is the business's. Start with Kosovo.
- **AI behind a single provider-agnostic seam** (principle I): a feature flag + non-AI fallback; the
  provider is a one-file swap. Post Studio is built this way (templates now, AI later).
- **Subscription lifecycle (designed, mechanism to build):** 5 days grace → 3 days read-only (public
  site off) → suspended; export always open, data never deleted.
- **Revenue model** `[decision, not yet built]`: monthly per-business tiers (~$20 / $30 / $50).

---

## 8. Language & copywriting conventions

- **Albanian-first.** The UI language is **Kosovo Albanian**, natural and spoken — **simple and
  professional**, never literal, bookish or "forced". EN is a secondary locale.
- **i18n mechanism:** every visible string goes through i18n. `src/lib/i18n/dict.ts` maps the **English
  source string → Albanian** (`SQ[key] ?? key`, so a missing key falls back to the English source).
  `{var}` placeholders are interpolated. `getT()` in server components, `useT()` client, locale from a
  cookie (default `sq`). **Never hardcode user-facing text** — add/keep a key and translate it.
- Copy voice (from owner feedback this project): warm, direct, benefit-driven. Prefer "kerr/veturë",
  "renta", "klient", natural phrasing. Example accepted copy — loyalty intro: *"Vlerëso klientët që
  kthehen përsëri duke i shpërblyer për besimin e tyre…"*; marketing subtitle: *"Menaxho ofertat dhe
  çmimet, krijo zbritje promocionale dhe shpërble klientët besnikë…"*.
- Customer-facing WhatsApp messages are written in Albanian regardless of the owner's UI language.

---

## 9. UX principles & things to avoid

- **Fewer steps.** Owners aren't technical and often on a phone — default sensibly, auto-fill, avoid
  extra screens. Check the dashboard before adding a new nav section (lesson from folding "Today" in).
- **Clear primary action**, friendly empty states that say the next step, consistent names for the
  same concept.
- **Modern, not 2015.** Avoid flat cramped boxes, tiny gray labels everywhere, raw date formats.
  Use the design-system tokens, generous radii, soft depth.
- **Avoid:** hardcoded strings (bypassing i18n); raw hex colors (bypassing tokens); committing a file
  with git **merge markers** (breaks the build despite `ignoreBuildErrors`); weakening RLS or using the
  service-role client for owner data; putting personal data in URLs; adding 💳 paid dependencies before
  the paywall exists.
- **Validate with real paying pilots** before piling on modules (roadmap principle).

---

## 10. Development conventions & project structure

```
src/
  app/
    (app)/            # authenticated admin app (dashboard, rentals, cars, clients, marketing, …)
      layout.tsx      # auth guard → redirect to /onboarding if no business
    s/[slug]/         # public booking site (dark theme, own i18n ./i18n)
    (auth)/, auth/, verify-2fa/, verify-device/, onboarding/
    api/              # route handlers (incl. cron, e.g. /api/cron/reminders)
    contract/, invoice/, authorization/   # generated documents
    landing.tsx, page.tsx                 # marketing landing
  components/         # shared components; components/ui = primitives
  lib/
    supabase/         # server.ts (RLS), admin.ts (service role), client.ts, middleware.ts
    i18n/             # dict.ts (SQ), index.ts (translate), provider/server helpers
    studio/           # Post Studio scene model + renderer (pure)
    *.ts              # pure domain (pricing, availability, extras, loyalty, promo) + infra
  middleware.ts
supabase/migrations/  # versioned .sql, RUN MANUALLY in Supabase
claude/               # ROADMAP.md, DESIGN_SYSTEM.md, STATUS.md, AUDIT_REPORT.md, RLS_REVIEW.md, …
.claude/agents/       # custom subagents for this project
```

Conventions:
- Server Components by default; add `"use client"` only when needed. Forms = Server Actions that call
  `requireBusiness()`, mutate via the RLS client (or admin client for public flows), then
  `revalidatePath(...)`.
- New DB column/table → add a **versioned migration file** AND remember it must be run manually.
  Read columns defensively with a fallback (`(business as any).new_col ?? default`) so the app still
  renders before the migration runs.
- Keep domain logic in `src/lib` (no Next), unit-check it where practical.
- `cn()` for class merging; lucide for icons; sonner for toasts.
- Nav/feature map: `src/lib/nav.ts` (`NAV_TREE`, groups like Marketing & Finances).

---

## Product direction decisions

Owner-approved directions (2026-11-30) are recorded in **`claude/PRODUCT_DECISIONS.md`**: multi-tenant
by slug with strict RLS isolation (drop `PUBLIC_BUSINESS_ID`); centralized, metered, replaceable AI for
Post Studio (no provider committed); WhatsApp stays manual `wa.me`; staff via a future
`business_memberships` model (prep only, single-owner UX for now); and a real quality/testing bar
(investigate errors before removing `ignoreBuildErrors`; tests for booking, tenant isolation, pricing,
payments). **Pricing is still OPEN** (leaning $2/car/month, under deeper analysis). These are direction,
not authorization to build — see that doc for conflicts, sequence and pending confirmations.

## Assumptions & open questions (verify with the owner)

- Testing is minimal/ad-hoc `[assumption]` — no configured test runner.
- `PUBLIC_BUSINESS_ID` pins the public site to one business — the public booking site currently serves a
  **single business**; true multi-tenant public routing is `[to confirm]`.
- Payment provider, exact plan pricing/limits, AI provider for Post Studio, and the WhatsApp-API timing
  are **open decisions** (see `claude/ROADMAP.md` → "Pyetje ende të hapura").
- GjejRent (Stage 2) and mobile apps (Stage 3) are planned, not built.
