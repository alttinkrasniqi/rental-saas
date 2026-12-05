# ADR-0001: Baseline the schema from production

- **Status:** Accepted by the team (2026-12-04, Technical Lead under delegated authority) — takes effect when the founder gives the M1 go-ahead
- **History:** Proposed 2026-12-03 · revised 2026-12-04 per [decision pack §3](../founder-decisions-m1.md) (D11)
- **Evidence class:** Confirmed by code inspection (repo); production state needs live DB verification (decision pack §5)

## In plain words
Today nobody could rebuild MenaxhoRentin's database from what is stored in the code repository:
four tables and several columns exist only in the live system, and the main setup file fails on an
empty database. We will take a *structure-only* copy of the live database (no customer data, no
passwords or keys) and save it as the starting point for all future changes, then prove it by
rebuilding a throw-away copy. You will not notice anything in the app; you run one export and
approve the result. This is what makes every later security fix safe to test before it goes live.

> *Schema* = the design of the database (which tables and columns exist and which guard rules apply).
> *Migration* = a numbered instruction file that changes that design, run once, in order (see ADR-0002).

## Context
Four tables used by the code (`price_rules`, `promo_codes`, `maintenance_blocks`, `rental_conditions`)
and several columns (e.g. `clients.deleted`, known-issues #37) have no SQL in the repo;
`supabase/schema.sql` alters `rentals` (`:40-41`) before creating it (`:83`); migrations have hidden
ordering dependencies. No environment can be rebuilt, so tests, staging and safe RLS changes are blocked.

## Decision
0. **Step 0 — live checks first.** The founder runs the read-only checks Q0–Q21 (decision pack §5);
   their results define the baseline's expected content and the drift report (step 5).
1. The **founder** runs a schema-only dump of production (`supabase db dump --schema-only` or
   `pg_dump -s --no-owner --no-privileges` plus an explicit grants section). **In scope:** tables,
   columns, constraints, indexes, views, policies, functions, triggers, grants, extensions, storage
   buckets and storage policies. **Never in scope:** user accounts (`auth.*` rows), business data,
   secrets, passwords, API keys, connection strings, webhook headers.
2. **Secrets review before commit.** The Technical Lead and Backend Engineer review the dump for
   secrets or personal data (search for `@`, `eyJ…` tokens, UUIDs of real users/businesses, URLs with
   keys, hand-made triggers/webhooks); anything found is replaced with a placeholder and documented.
   Only the reviewed file is committed.
3. Commit it as `supabase/migrations/<timestamp>_baseline.sql` (ADR-0002 naming), recorded as already
   applied in production.
4. Prove the baseline by replaying it on a **scratch Supabase project** (throw-away copy) and diffing
   its schema against production; differences are fixed in the baseline before acceptance.
5. **Drift report:** a short written list, in `docs/engineering/database.md`, of everything production
   had that the repo lacked (or vice versa), each item with its decision (keep / fix in a follow-up
   migration). Drift that is a security issue goes to `docs/quality/known-issues.md`.
6. **Moving the old SQL files** (`schema.sql`, root `*.sql`, existing `migrations/*.sql`) to
   `supabase/archive/` is a **separate founder approval** (it moves files); until then they stay where
   they are, marked superseded in `database.md`.

## Amendment 2026-12-05 (Technical Lead, delegated authority) — how step 1 is done
Step 1 may also be done **without a dump**. The team rebuilds the baseline from the repo SQL plus
the live catalog results. The founder then runs a few more read-only catalog `SELECT`s (the
"fingerprint") in the SQL editor. CI rebuilds an empty local Postgres 17 from the migrations and
compares its fingerprint with production's. The baseline is accepted only when the two match, or
when each difference is on a reviewed allow-list with a reason. This is now the default method
because it needs no database password, CLI or Docker on the founder's machine. A `pg_dump` is the
fallback if the comparison does not converge. Step 4's "scratch project" is satisfied by the local
CI database for the baseline proof. A hosted scratch project is still required before SEC-01.
Details: [M1 step 2 plan §2](../../engineering/plans/M1-step2-plan.md).

## Consequences
The repo becomes the only source of truth. Enables database tests in CI (ADR-0008 phase 2), staging
and safe RLS changes (ADR-0003). Costs roughly an hour of founder time plus a scratch project. If
postponed: app-only fixes can proceed, but database security work cannot start — do not postpone past
the start of SEC-01.
