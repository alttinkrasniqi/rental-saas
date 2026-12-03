# ADR-0001: Baseline the schema from production

- **Status:** Proposed (2026-12-03, Technical Lead) — awaiting founder approval
- **Evidence class:** Confirmed by code inspection (repo); production state needs live DB verification

## Context
Four tables used by the code (`price_rules`, `promo_codes`, `maintenance_blocks`, `rental_conditions`) and several columns have no SQL in the repo; `supabase/schema.sql` alters `rentals` before creating it; migrations have hidden ordering dependencies. No environment can be rebuilt, so tests, staging and safe RLS changes are blocked.

## Decision
1. The **founder** runs a schema-only dump of production (`supabase db dump --schema-only` or `pg_dump -s --no-owner`): tables, constraints, indexes, policies, functions, grants, buckets/storage policies — **no data, no secrets**.
2. Commit it as `supabase/migrations/<timestamp>_baseline.sql`, recorded as already applied in production.
3. Move `schema.sql`, root `*.sql` and existing `migrations/*.sql` to `supabase/archive/` (history kept; founder approves the move).
4. Prove the baseline by replaying it on a scratch Supabase project and diffing the schema against production.

## Consequences
The repo becomes the only source of truth. Enables CI database tests and staging. Requires founder time (dump + scratch project).
