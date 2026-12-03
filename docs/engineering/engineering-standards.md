# Engineering standards

Binding for all agents writing code. Exceptions need the Technical Lead's written reason in the PR.

## Code organisation

- Server Components by default; `"use client"` only for interactivity.
- Mutations = Server Actions. Shape: `authorize(permission)` → validate input (zod) → verify
  ownership of every id → mutate via the RLS client → `logAudit` for security/financial events →
  `revalidatePath`. Return `{ ok, error }`, never throw raw errors to the UI.
- Pure domain logic in `src/lib/*` with **no Next imports** (pricing, availability, extras,
  promo, loyalty, format, permissions, time). Unit-tested.
- One implementation per concept: one pricing function, one availability engine, one time helper,
  one authorization guard. Don't duplicate logic into components.
- `createAdminClient()` only for public/anonymous flows, cron and auth admin — with explicit
  `business_id` scoping and ownership checks. Never import it into a client component.

## Data & money

- Money: integer `*_cents`; display via `formatMoney(cents, currency)`.
- Ledger first: `payments` is the source of truth; cached totals updated atomically (SQL function)
  or derived. No read-modify-write in application code.
- Financial history is never hard-deleted: cancel, archive, void, reverse.
- Snapshots: what the customer agreed to (extras, price components) is stored on the rental.

## Time

- Store `timestamptz`. Interpret user input and compute day boundaries in `businesses.timezone`
  via a single helper. Never rely on server local time (UTC on Vercel). Display `dd/MM/yyyy`,
  `HH:mm`.

## Database

- Every schema change is a new timestamped migration (see `database.md`) with RLS policies,
  header, verification script. Never edit an applied migration. Agents never run SQL on production.
- App reads new columns defensively (`?? default`) so it renders before the migration is applied.

## UI

- Design tokens and primitives only (`docs/design/design-system.md`); no raw hex, `bg-white`,
  `gray-*` in admin UI.
- All visible text through i18n; keys in English, Albanian in `dict.ts`.
- Responsive to 360px, accessible (labels, focus, aria for icon buttons).

## Quality gates (target; see testing-strategy.md)

- Tests for any changed `src/lib` logic; RLS test for any policy change; E2E smoke for core flows.
- Typecheck and lint run in CI (report-only until the error backlog is cleared, then blocking).
- No merge markers, no `.env*`, no generated junk, no stray files committed.
- Dependencies: no new runtime dependency without Technical Lead approval; pin versions; no paid
  services (💳) without founder approval.

## Git & review

- Branch per task from `main`; small PRs (one concern); descriptive commit messages.
- PR description: what/why, linked PRD/ADR, test evidence (real output), migration notes, rollback.
- High-risk areas (auth, RLS, money, availability, pricing, migrations, deletion, export) need
  Technical Lead review **and** QA verification.
- Nothing is merged to `main` or deployed without founder approval.

_Owner: Technical Lead · Last reviewed: 2026-12-03_
