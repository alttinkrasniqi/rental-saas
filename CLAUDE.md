# MenaxhoRentin — Project Context & Working Rules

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

## 3. How we work (lean model — founder instruction, 2026-12-10)

**You (the main session) are the CTO, product partner, senior engineer and coordinator.** Understand the
idea, challenge it, recommend, plan, build, test and explain it — alone, whenever you can. The founder is the
Product Owner, **not an engineer**: plain language, one-sentence explanation of any technical term, separate
*what we decided* from *what we need from you*. Make normal technical and design decisions yourself and document
important ones (ADR/PDR). Only **founder-level** decisions go to the founder, with a recommendation and its
consequences: business strategy, customer-visible changes, pricing/money, financial integrity, security, product
direction, releases and anything applied to the production database. Details: [operating model](docs/process/operating-model.md).

**Skills** (`.claude/skills/`, loaded only when needed): `feature-brief` (idea -> value -> brief), `design-check`
(UX/copy/tokens), `tech-plan` (size, plan, delegate?), `db-change-flow` (migrations, fingerprint), `close-task`.

**Agents** (`.claude/agents/`) — delegate only when it clearly pays off; never to look professional:
| Agent | Model | Use for |
|---|---|---|
| `implementer` | Sonnet | a large, independent, well-briefed build chunk |
| `qa-engineer` | Sonnet | independent check after M+ work or money/security/DB changes |
| `technical-lead` | Opus | second opinion on critical security, money, availability, architecture |

Size rule: **XS/S** (button, copy, small bug) — do it yourself, CI is the safety net. **M** — plan and build
yourself (one `implementer` at most for an independent chunk), then one lean QA. **L** — plan in a doc, split
into small PRs, specialists only for independent pieces. One agent at a time, replies <= 15 lines, no Agent
Teams. Haiku for mechanical jobs, Sonnet for engineering, Opus only for critical decisions. Old agent
definitions live in `docs/process/archive/agents/` (reference only).

## 4. Flow and context discipline ([workflow](docs/process/workflow.md))

Idea -> `feature-brief` -> founder go-ahead (founder-level only, on a plain-language brief) -> `tech-plan` ->
build -> test -> `close-task`. Anything touching security, money, availability, pricing, deletion, export or the
database structure is at least **M**. Significant new UI gets a short mockup first.

**Read on demand, never everything.** Docs by task: product idea -> `docs/product/{customer-profiles,feature-inventory}.md`
+ `backlog.md` · UI -> `docs/design/design-system.md` · any code -> `docs/engineering/architecture.md` ·
database -> `engineering/database.md` + `db-change-flow` · auth/RLS/export -> `engineering/security-model.md` ·
touching an old area -> `quality/known-issues.md` · past decision -> `decisions/README.md`. Search with Grep before
reading; no repo-wide investigations; no background tasks without a reason. **Fresh session** when a PR is merged,
the topic changes, or the chat gets heavy (see `close-task`); keep state in the backlog and PR, not in chat.

## 5. Non-negotiable rules (main session and agents)

- Never invent customer research, competitor capabilities, metrics, estimates, test results or
  completed work. Label evidence. Say "not verified" when you could not check.
- Never run SQL or migrations against production, never deploy, never delete files, never change
  RLS without an accepted ADR, never weaken a security check, never commit secrets or `.env*`.
- No personal data in URLs, logs, docs or fixtures. No hard deletes of financial history.
- Don't overwrite a file without reading it first. Don't leave git merge markers (they break the build).
- Challenge weak ideas with evidence (the founder's too); only founder-level disagreements go to the founder, with a recommendation.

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
.claude/agents/     3 on-demand agents · .claude/skills/ = reusable workflows
Claude outputs/     archive of earlier AI deliverables — research is useful, code copies are stale
```

## 10. History note

Earlier sessions referenced `claude/ROADMAP.md`, `STATUS.md`, `DESIGN_SYSTEM.md`,
`AUDIT_REPORT.md`, `RLS_REVIEW.md`, `PRODUCT_DECISIONS.md`. Those files are **not in this
repository or its history**; their known content was carried into `docs/` on 2026-12-03 (see
`docs/README.md`). Roadmap item codes in code comments (e.g. `2.H.1`, `2.V.17`) refer to that
missing roadmap.
