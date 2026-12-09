# Security model

## Threat model (who we defend against)

1. **Another tenant** trying to read or change a different business's data.
2. **A staff member** exceeding their role (seeing revenue, exporting clients, deleting history,
   editing prices or the public site).
3. **Anonymous internet users** abusing public endpoints (booking spam, blocking inventory,
   scraping, review spam).
4. **Account takeover** (stolen password, new device).
5. **Operator mistakes** (deleting history, wrong migration).

## Layers — as built (verified by code inspection 2026-12-03)

| Layer | What exists | Assessment |
|---|---|---|
| Authentication | Supabase email+password, 6-digit email code, password policy + HIBP, TOTP 2FA, trusted devices (signed cookie + DB row), unusual-country login challenge, rate limits | Good. MFA, trusted-device and unusual-country checks **fail closed** in the proxy and at login since SEC-04 (PR 3.5, `src/lib/session-gates.ts`; pending QA); rate limit fails closed since SEC-08 |
| Tenant isolation (RLS) | Owner policies `business_id in (select id from businesses where owner_id = auth.uid())`; membership policies via `my_business_ids()` (security definer, filters by `auth.uid()`); memberships are read-only to users | **Holds in code** for cross-tenant reads/writes `[needs live DB check]`. Composite FKs not enforced (a row of A can reference an id of B via direct REST insert) |
| Role permissions | `business_memberships.role/permissions`, `role_permissions`; enforced by middleware on URL paths; nav hides sections | **Not a security boundary.** `members_access` is `FOR ALL` on every business table → staff can do anything via the REST API. The session proxy uses the same resolver/decision as `authorize()` and fails closed (SEC-02 F, SEC-04); `/activity` is owner + manager (SEC-06). Actions are guarded by `authorize()` itself, not by the proxy |
| Server Actions | `requireBusiness()` everywhere; `requireRole` only in staff actions; `requirePermission()` unused | **Closed in actions (SEC-02 B–E, branches)** — every Server Action / `(app)` route calls `authorize(capability)` + `assertOwns` on ids; `scripts/check-authorize.mjs --strict` blocks CI; map + exemptions in `scripts/authz-expected.json`. Middleware still on the old lookup until phase F; database limits are SEC-01 |
| Export | `/export` JSON/CSV | Any member; includes business IBAN; incomplete; CSV formula injection not escaped |
| Service role | Public booking/leads/reviews, cron, staff admin, storage operations | Since SEC-02 B (branch): every master-key Server Action calls `authorize()` + `assertOwns` before the admin client; file removals only touch files listed on that record and inside its folder (`cars/<vehicle>/`, `conditions/<rental>/`, `<business>/<record>/`). Car photo / condition keys are not yet prefixed by `business_id` (target rule 4). BKG-01b (branch `bkg01b-requests-server`): the public booking form now calls only `create_online_request` (no rental/client insert, no promo count), business resolved from the slug, car read scoped by `business_id`, per business+IP-hash limit 3/hour + 6/day; `updateRequestHoldSettings` uses the admin client (businesses UPDATE is owner-only, #61) after `authorize("manager")`, scoped to `ctx.businessId`, audited |
| Audit | `audit_log` (members read-only) | Good base; deletes keep only ids |
| Secrets | Env vars on Vercel; service key server-only | OK; never commit `.env*`. Optional `REQUEST_IP_HASH_SECRET` (≥32 chars) keys the visitor-IP HMAC; falls back to a key derived from the service key; refuses public requests if neither exists. Raw IPs are never stored; the hash is excluded from export |

## Target model (proposed ADR-0003)

1. **RLS is the boundary.** Policies are role-aware: e.g. `has_perm(business_id, 'finance')`
   (security definer helper reading membership + role defaults). Financial tables and settings
   are not writable by staff; deletes of financial records are not allowed for anyone (void /
   archive instead).
2. **Every Server Action** starts with one guard: `authorize(permission)` → user, membership
   (deterministic business), role, permission, tenant ownership of every referenced id; fails closed.
3. **Middleware is UX only** (redirects), fails closed for MFA/permissions, reads role from JWT
   custom claims to avoid per-request queries.
4. **Service-role use** limited to: anonymous public flows, cron, auth admin. Every query scoped by
   `business_id`; storage keys must start with `${business_id}/` and be present in the owning row.
5. **Public endpoints:** date bounds, max duration, pending requests don't hold inventory (or hold
   with short expiry), rate limits per IP and per slug.
6. **Exports:** owner (or explicit permission) only; complete; paged; CSV-safe; logged.
7. **Personal data:** ID/licence scans in private buckets with signed URLs; never in URLs or logs;
   retention and deletion rules to be defined (Kosovo Law No. 06/L-082 — see industry research).

## Rules for every change

- New table → RLS enabled + explicit policies in the same migration + isolation test.
- Never weaken a policy without an approved ADR. Never disable a security check to fix a bug.
- Classify findings by evidence; never assert a production vulnerability without live verification.
- No personal data in URLs, logs, docs or test fixtures.

_Owner: Technical Lead · Last reviewed: 2026-12-03_
