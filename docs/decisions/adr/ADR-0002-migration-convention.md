# ADR-0002: Migration convention

- **Status:** Accepted by the team (2026-12-04, Technical Lead under delegated authority) — takes effect when the founder gives the M1 go-ahead
- **History:** Proposed 2026-12-03 · revised 2026-12-04 per [decision pack §3](../founder-decisions-m1.md) (D12)
- **Evidence class:** n/a (process); the risk it addresses is confirmed by code (`staff_memberships.sql:48-69`)

## In plain words
Every change to the database design will arrive as one numbered file that is never edited after it
has been applied, with a short explanation, the order it depends on, and a read-only check you run
afterwards. A file run twice or out of order can silently add or skip a security rule — this
convention prevents that. Agents write the files; **only you apply them**, always on the throw-away
copy first, then on the live system. Until you are comfortable with the command-line tool, you apply
them through the Supabase SQL editor and add one line per file to a log.

## Decision
- Path `supabase/migrations/YYYYMMDDHHMM_snake_description.sql` (Supabase CLI style; total order).
- Forward-only; never edit an applied file; one concern per file.
- Idempotent where possible (`if not exists`, `drop policy if exists`). Header states purpose,
  dependencies, verification query and **"rollback notes" — meaning the forward fix we would apply**,
  not an undo script.
- New tables ship with RLS enabled and explicit policies — no dynamic loops over the catalog (the
  `staff_memberships.sql` loop goes stale for tables created later and may have granted staff write
  access to `role_permissions` if re-run, known-issues #8).
- Read-only verification scripts in `supabase/checks/`.
- **Who applies, and how:**
  - Scratch project and CI: the **Supabase CLI** (records what ran automatically).
  - Production: the **founder chooses** the method. **Team default** until the founder opts for the
    CLI: **SQL editor + a log line per file** in `docs/engineering/database.md` (file name, date
    applied, who applied, result of its verification query). Scratch always first.
  - Agents never apply migrations to production.

## Consequences
Pure process, no cost. The CLI, if adopted for production, needs installing and a database password
kept safely on the founder's machine only. No new migration is written outside this convention.
