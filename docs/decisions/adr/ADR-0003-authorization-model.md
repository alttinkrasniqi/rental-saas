# ADR-0003: Authorization model

- **Status:** Proposed (2026-12-03, Technical Lead) — awaiting founder approval
- **Evidence class:** Confirmed by code inspection (repo); live policies need verification

## Context
`members_access` (`staff_memberships.sql`) grants every member FOR ALL on every business table; role permissions are enforced only by middleware on URL paths, which fails open and does not guard Server Actions; `requirePermission()` is unused; `/export` is unmapped.

## Decision
1. **RLS is the boundary.** Replace blanket `members_access` with role-aware policies per table and command, using a security-definer helper `has_perm(business_id, perm)` that reads membership + role defaults. Financial tables: staff read/insert only as the permission matrix (PDR-0008) allows; no DELETE on financial records for anyone.
2. **Every Server Action** calls one guard `authorize(permission)` (user → deterministic membership → role → permission → ownership of referenced ids), failing closed.
3. **Middleware is UX only**: redirects for nav; MFA and permission checks fail closed; role/permissions from JWT custom claims to cut per-request queries.
4. Composite tenant integrity: foreign keys or triggers ensure referenced ids belong to the same business.
5. Storage: service-role deletes/signing only for keys under `${business_id}/` present in the owning row.

## Verification
pgTAP impersonation tests (owner/manager/staff × business A/B × select/insert/update/delete), action-level tests, export tests.
