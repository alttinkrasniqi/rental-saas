# ADR-0002: Migration convention

- **Status:** Proposed (2026-12-03, Technical Lead) — awaiting founder approval
- **Evidence class:** n/a (process)

## Decision
- Path `supabase/migrations/YYYYMMDDHHMM_snake_description.sql` (Supabase CLI style; total order).
- Forward-only; never edit an applied file; one concern per file.
- Idempotent where possible (`if not exists`, `drop policy if exists`); header states purpose, dependencies, verification query, rollback notes.
- New tables ship with RLS enabled and explicit policies — no dynamic loops over the catalog (the `staff_memberships.sql` loop goes stale for tables created later).
- Read-only verification scripts in `supabase/checks/`.
- Agents write migrations; the founder applies them (scratch project first, then production) and they are recorded in `docs/engineering/database.md`.
- Decision needed: adopt the Supabase CLI for applying, or keep the SQL editor with a manual log.
