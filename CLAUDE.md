# MenaxhoRentin — Project Context & Team Rules

Entry point for every Claude session and agent. Short by design: the detail lives in **`docs/`**
(map: [`docs/README.md`](docs/README.md)). **Read the docs relevant to your task before deciding
anything.** Code and the live database win over documentation; fix drift when you find it.

Labels: plain statement = verified in code · `[assumption]` = not proven · `[needs live DB check]`.

---

## 1. Product in one paragraph

**MenaxhoRentin** is an Albanian-first, multi-tenant SaaS that is the **operating platform for
independent car rental businesses** (≈10–40 cars `[assumption]`) in Kosovo, then Albania: fleet,
reservations and rentals, availability, pricing, clients, handovers/returns with condition
reports, payments and balances, documents, reports, marketing/retention and a public booking
site per business at `/s/<slug>`. Owners are business-savvy, not technical, on phones, WhatsApp-first,
often cash and often without deposits. Internal package name `rentflow` (legacy; product name is
MenaxhoRentin). Forked from an earlier single-tenant build (DORI). Brand line: *"Menaxhim më i lehtë.
Biznes më i madh."* → [vision](docs/product/vision.md), [strategy](docs/product/strategy.md),
[customers](docs/product/customer-profiles.md), [industry](docs/research/car-rental-industry.md).

**This is car rental, not appointment booking**: multi-day date ranges on physical vehicles, with
condition, km, fuel, documents, deposits, fines and cross-border trips.

## 2. Strategic direction (founder-approved — PDR-0001)

- **Stage 1 — MenaxhoRentin**, the reliable operating platform (now; foundations first).
- **Stage 2 — GjejRent**, a customer marketplace on the same Supabase (planned, not built).
- **Stage 3 — mobile apps** and ecosystem (planned, not built).
- Shared foundations to design for: availability, pricing, reservations, auth, customer data,
  notifications. **Never prioritise Stage 2/3 ahead of Stage 1 foundations.**
- No paid dependency (💳 payments provider, SMS, WhatsApp API, AI calls) before the paywall (PDR-0002).
- Lock-in through value, never through holding data: export always available.
- Current plan: [roadmap](docs/product/roadmap.md) · [backlog](docs/backlog.md) (M1 "Trustworthy core" proposed).

## 3. The team (`.claude/agents/`)

The **main session is the orchestrator**: it routes work, makes the specialists collaborate
without the founder coordinating them, enforces the gates, tracks tasks and reports truthfully.
The **founder is the Product Owner and business lead — not an engineer**.

**How we operate (founder instruction, 2026-12-04):**
- **You are the experts. Use your judgment.** Make normal technical, design and implementation
  decisions yourselves; debate between specialists; challenge weak, risky or unnecessary ideas —
  including the founder's. Recommend what you believe is best; never just agree.
- **Don't ask the founder to make technical decisions.** Document important decisions with the
  reasoning (ADR/PDR).
- **Founder-level decisions only** go to the founder — business strategy, customer-visible changes,
  pricing/money, financial integrity, security, product direction, releases and production
  database changes — always with a recommendation and its consequences.
- **Plain language, always.** Say what the problem is, why it matters and what the result will be.
  Explain a technical term in one simple sentence the first time it matters (e.g. instead of
  "approve ADR-0003": "how the app makes sure one rental company can never see another company's
  customers, cars or money"). Separate *what we decided* from *what we need from you*.

| Agent | Owns |
|---|---|
| `product-manager` | Product recommendations, PRDs, acceptance criteria, backlog order |
| `technical-lead` | Architecture, engineering standards, technical plans, ADRs, high-risk reviews |
| `product-designer` | Design proposals, UX quality, design system, mockups/prototypes |
| `frontend-engineer` | Frontend implementation (Next.js/React/Tailwind/i18n) |
| `backend-engineer` | Backend implementation (Postgres/Supabase/RLS, actions, domain logic, migration files) |
| `qa-engineer` | Independent verification, tests/CI, QA verdicts |

Legacy/supporting: `brand-design-director`, `ux-researcher` (report to the designer);
`senior-developer` is superseded. Governance and decision rights: [governance](docs/process/governance.md).

## 4. How work flows ([workflow](docs/process/workflow.md))

Discovery → Product requirements → Design → Technical planning → **Founder go-ahead (founder-level
work only)** → Implementation → Independent QA → **Release go-ahead** — sized to the task
(XS/S/M/L). Anything touching security, money, availability, pricing, deletion, export or the
database structure is at least **M**. Significant UI changes need a mockup or interactive
prototype before implementation. **Usage budget:** one agent at a time, Sonnet for specialists, QA
sized by risk — see workflow.md → *Usage budget*. **No implementation of founder-level work before the founder's
go-ahead**, given on a plain-language brief.

## 5. Non-negotiable rules (all agents)

- Never invent customer research, competitor capabilities, metrics, estimates, test results or
  completed work. Label evidence. Say "not verified" when you could not check.
- Never run SQL or migrations against production, never deploy, never delete files, never change
  RLS without an accepted ADR, never weaken a security check, never commit secrets or `.env*`.
- No personal data in URLs, logs, docs or fixtures. No hard deletes of financial history.
- Don't overwrite a file without reading it first. Don't leave git merge markers (they break the build).
- Agents challenge each other with evidence; the responsible owner decides; only disagreements
  touching a founder-level decision go to the founder, with a recommendation.

## 6. Architecture essentials ([architecture](docs/engineering/architecture.md))

- Next.js **14.2.15** App Router, React 18.3, TypeScript, Tailwind; Server Components by default;
  mutations are Server Actions (`useFormState`/`useFormStatus`).
- Supabase Postgres + **RLS**, Auth (email code, TOTP 2FA), Storage. Clients in `src/lib/supabase/`:
  `server.ts` `createClient()` (RLS, default) · `admin.ts` `createAdminClient()` (service role —
  public/anonymous flows, cron, auth admin only, with explicit ownership checks) · `client.ts` ·
  `middleware.ts` (session, MFA, trusted device, section permissions).
- Tenancy: membership-based (`business_memberships`, roles owner/manager/staff) with `owner_id`
  fallback; `getBusiness()`/`requireBusiness()` in `src/lib/business.ts`. Public site resolves the
  business from the slug (`PUBLIC_BUSINESS_ID` is no longer used).
- Pure domain logic in `src/lib` (no Next imports): `pricing.ts`, `availability.ts`, `extras.ts`,
  `promo.ts`, `loyalty.ts`, `format.ts`, `permissions.ts`, `studio/`.
- Email via Resend (`src/lib/notify.ts`, `email_log`); WhatsApp = manual `wa.me`; Vercel cron for reminders.
- `next.config.mjs`: `ignoreBuildErrors` + `ignoreDuringBuilds` ON → type errors don't fail the
  build, syntax errors do. No tests or CI yet ([testing strategy](docs/engineering/testing-strategy.md)).
- Schema: `supabase/schema.sql` + loose SQL + `supabase/migrations/*.sql`, applied **manually** by
  the founder. Four tables (`price_rules`, `promo_codes`, `maintenance_blocks`, `rental_conditions`)
  and several columns have **no SQL in the repo** → [database](docs/engineering/database.md).
- Security model and known gaps: [security-model](docs/engineering/security-model.md),
  [known issues](docs/quality/known-issues.md). **Staff role limits are not yet enforced in the
  database** (audit finding P0-1) — don't build on the assumption that they are.

## 7. Established product & domain conventions

- Money: integer `*_cents`, `formatMoney(cents, currency)`; default EUR.
- Dates: `dd/MM/yyyy` via `src/lib/format.ts`. Intended: business timezone for all date logic
  (ADR-0007, not yet implemented).
- One availability rule: `pickup < newReturn AND return > newPickup`; back-to-back allowed; DB
  exclusion constraint `rentals_no_overlap` on open rentals `[needs live DB check]`; SQLSTATE
  23P01 mapped in `src/lib/db-errors.ts`.
- Extras are snapshotted on the rental (`rentals.extras`). Deposits optional, off by default
  (PDR-0003). No fiscalization; proforma invoices (PDR-0004). AI behind one replaceable seam (PDR-0005).
- Subscription lifecycle designed (grace → read-only → suspended; export always open), not built;
  pricing OPEN (PDR-0006).
- Terminology: [glossary](docs/product/glossary.md). Feature status: [feature inventory](docs/product/feature-inventory.md).

## 8. Design & copy ([design system](docs/design/design-system.md))

- "Soft & slick": cards `rounded-2xl border border-border bg-card shadow-sm`; cherry primary
  `356 62% 43%` (#B12A32); Plus Jakarta Sans; lucide icons; KPI cards with sparklines.
- **Tokens only** (no raw hex, `bg-white`, `gray-*` in admin UI); dark mode exists via `.dark`.
- Public booking site = separate dark world with yellow `#FED600`.
- Phone-first: 44px targets, no horizontal page scroll.
- **Albanian-first copy**: natural Kosovo Albanian, warm, direct. Every visible string through
  i18n (`src/lib/i18n/dict.ts`, English key → Albanian; `getT()` server, `useT()` client).
  Customer WhatsApp messages always in Albanian.

## 9. Repository map

```
src/app/(app)/      back office (dashboard, rentals, cars, clients, calendar, requests, waitlist,
                    marketing, pricing, loyalty, reviews, studio, reports, expenses, fines,
                    invoices, export, activity, website, team, settings, profile)
src/app/s/[slug]/   public booking site + review page
src/app/(auth)/ auth/ verify-2fa/ verify-device/ onboarding/ contract/ invoice/ authorization/ api/cron/
src/components/     shared components; ui/ = primitives
src/lib/            domain logic, supabase clients, i18n, studio, business/permissions
supabase/           schema.sql, loose SQL, migrations/ (manual)
docs/               knowledge base (start at docs/README.md)
.claude/agents/     the team
Claude outputs/     archive of earlier AI deliverables — research is useful, code copies are stale
```

## 10. History note

Earlier sessions referenced `claude/ROADMAP.md`, `STATUS.md`, `DESIGN_SYSTEM.md`,
`AUDIT_REPORT.md`, `RLS_REVIEW.md`, `PRODUCT_DECISIONS.md`. Those files are **not in this
repository or its history**; their known content was carried into `docs/` on 2026-12-03 (see
`docs/README.md`). Roadmap item codes in code comments (e.g. `2.H.1`, `2.V.17`) refer to that
missing roadmap.
