# ADR-0003: Authorization model

- **Status:** Accepted by the team (2026-12-04, Technical Lead under delegated authority) — takes effect when the founder gives the M1 go-ahead
- **History:** Proposed 2026-12-03 · revised 2026-12-04 per [decision pack §3](../founder-decisions-m1.md) (D13)
- **Depends on:** PDR-0008 (permission matrix, decision pack §1) · ADR-0001 baseline · ADR-0005 M1 slice (sequencing, below) · ADR-0008 phase 2 (database tests)
- **Evidence class:** Confirmed by code inspection (repo); live policies need verification (decision pack Q3/Q4/Q7)

## In plain words
Today the staff role settings only hide pages: a staff member who knows how to use the browser's
developer tools can still record or refund money, delete rentals or download every client and the IBAN.
We will put the real lock **inside the database** — guard rules (*RLS*: rules the database checks on
every read and write, whichever screen the request came from) — and add the same check to every Save
button's server code. Staff will see "not allowed" where the matrix says so, and you get a Team screen
with on/off sections plus six sensitive switches. Until the database part ships, the Team screen must
not be presented as real protection.

## Context
`members_access` (`staff_memberships.sql:48-69`) grants every member FOR ALL on every business table;
role permissions are enforced only by middleware on URL paths, which fails open and does not guard
Server Actions; `requirePermission()` is unused (`business.ts:99-106`); `/export` is unmapped; the
membership is chosen with an unordered `limit(1)` in two places that could disagree
(`business.ts:21-26`, `middleware.ts:154-159`).

## Decision
1. **RLS is the boundary.** Replace blanket `members_access` with role-aware policies per table and
   command, using one `security definer` helper `has_perm(business_id, perm)` (stable, fixed
   `search_path`, reads only the signed-in user's membership). Policies call it as
   `(select has_perm(...))` so Postgres evaluates it **once per query, not once per row**. Financial
   tables: staff read/insert only as PDR-0008 allows; no DELETE on financial records for anyone (ADR-0006).
2. **One source of role defaults, in the database.** Role defaults live in a database table/function
   seeded by migration; `src/lib/permissions.ts` reads or mirrors them only for display and is tested
   against the database version. No second hard-coded copy decides access.
3. **Permissions are not stored in login tokens** (no JWT custom claims). A token stays valid for up to
   about an hour `[assumption: Supabase default]`, so a removed or demoted member would keep access;
   every check reads the current membership instead.
4. **Every Server Action** calls one guard `authorize(permission)` (user → membership → role →
   permission → ownership of every referenced id), failing closed. Where an action uses the
   service-role ("master") key, which skips RLS, **this guard is the only lock** and must be reviewed
   as such. Current list (FACT, decision pack §1.6): `cars/document-actions.ts`,
   `clients/document-actions.ts`, `profile/actions.ts`, `rentals/condition-actions.ts`,
   `settings/staff-actions.ts`, `team/page.tsx`, `website/car-actions.ts`,
   `website/photos-actions.ts`, `website/site-actions.ts`. Any new master-key use is added to this
   list in `security-model.md`.
5. **Deterministic membership:** one business per user account until multi-business is designed. A
   user with more than one membership is refused with a clear message (or, if Q18 shows real cases,
   resolved by one ordered rule used by both `getBusiness()` and middleware). Never an unordered `limit(1)`.
6. **Middleware is navigation only**: redirects for UX; MFA and permission checks fail closed; it is
   never relied on as a lock.
7. **Owner-only, never grantable:** team & permissions, full export, business identity (IBAN, fiscal
   number, currency, timezone), subscription/closing the business. Per-person overrides can toggle
   sections and the six switches, never these. Every role/permission change is written to the
   activity log with before/after.
8. **Tenant integrity:** foreign keys or triggers ensure referenced ids belong to the same business.
9. **Storage:** service-role deletes/signing only for keys under `${business_id}/` present in the owning row.

## Sequencing
- **Interim, no migration needed:** Save-action checks (SEC-02) and owner-only export (SEC-03) can ship
  first.
- **Before or together with the RLS change:** the ADR-0005 M1 slice. Staff handovers/returns today
  write `vehicles` (status, mileage) and `promo_codes` (usage counter) directly
  (`rentals/actions.ts:221-241,434-435,519-524`, `handover/actions.ts:33`); locking those tables to
  the `cars`/`marketing` sections would break handovers unless the writes move into small,
  permission-checked database functions first.

## Rollout and rollback
1. On the scratch project: add the new role-aware policies **alongside** `members_access` (no
   behaviour change yet, because permissive policies are OR-ed), with pgTAP tests written against the
   target state.
2. In one migration: drop `members_access`; run the tests (they must now pass).
3. Production: founder applies the same migration after scratch is green; run the verification query.
4. **Way back (written before applying):** a prepared forward-fix migration that re-creates
   `members_access` exactly as the baseline recorded it, to be used only if staff are locked out of
   daily work; it restores today's (unsafe) behaviour while the defect is fixed.

## Verification
pgTAP impersonation tests (owner/manager/agent × business A/B × select/insert/update/delete for every
matrix cell), action-level tests including master-key actions, export tests; a removed member loses
access on their next action; a user with two memberships is refused or always resolved to the same
business (decision pack §3.2).
