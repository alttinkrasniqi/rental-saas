---
name: db-change-flow
description: The safe path for any database change: migration file, tests, runbook, founder applies it, fingerprint re-capture. Use whenever a change touches supabase/.
---

1. Migration in `supabase/migrations/<yyyymmddhhmm>_<name>.sql`: additive first, idempotent, one transaction;
   add constraints `NOT VALID` then `VALIDATE`. Never run it yourself; never against production.
2. pgTAP test in `supabase/tests/database/NNN_*.test.sql` (CI runs it) and a read-only check in `supabase/checks/`.
3. Apply the migration BEFORE deploying app code that needs it; app reads should tolerate the column missing.
4. Runbook in `docs/engineering/runbooks/<date>-<ID>-migration.md`: what, order, rollback, expected fingerprint diff.
5. CI job "Rebuild from migrations and compare with production" fails until the founder applies the migration and
   re-runs the 7 read-only fingerprint queries (F1-F7). Then copy the CSVs to `supabase/checks/expected/<date>/`,
   check the diff is exactly the expected one, move `EXPECTED_DIR` in `.github/workflows/db.yml` and the 3 test
   files that read F1, update `docs/engineering/database.md`, push.
6. Risky swaps (e.g. constraints) need a read-only count query run by the founder first.
