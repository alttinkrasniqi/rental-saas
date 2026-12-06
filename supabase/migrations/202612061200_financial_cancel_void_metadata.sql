-- =============================================================================
-- 202612061200_financial_cancel_void_metadata.sql
-- Backlog: DAT-01 part 2b · Decision: ADR-0006 (no hard delete of financial
-- history), ADR-0002 (migration convention) · Plan: M1-step2-plan.md §6 "2b"
-- Owner: Backend · Apply guide: docs/engineering/runbooks/2026-12-06-DAT-01-2b-migration.md
-- =============================================================================
--
-- PURPOSE
--   Give "cancel" and "void" a proper place in the database instead of a hard
--   delete, so money history is never lost:
--     * public.rentals         + cancel_reason text, cancelled_by uuid, cancelled_at timestamptz
--     * public.expenses        + voided_at timestamptz, voided_by uuid, void_reason text
--     * public.traffic_fines   + voided_at timestamptz, voided_by uuid, void_reason text
--   All six columns are NULLABLE with NO default: existing rows stay exactly as
--   they are (NULL = "not cancelled via 2b" / "not voided"). Nothing is
--   back-filled. *_by holds the auth user id of the person who did it (no FK to
--   auth.users: a removed team member must not break or erase history; the
--   activity log keeps the same id).
--
--   The current app (before the 2b app PR) never reads or writes these columns,
--   so applying this file alone changes nothing visible. The 2b app needs it:
--   APPLY THIS FILE FIRST, THEN MERGE/DEPLOY THE APP.
--
-- DEPENDENCIES
--   * public.rentals, public.expenses, public.traffic_fines (baseline
--     202612040000). No other object depends on new columns; the view
--     public.client_stats selects c.* from clients only, so it is unaffected.
--
-- SECURITY
--   No RLS, policy, grant or function change. The columns inherit the tables'
--   existing RLS (tenant isolation by business). Who may void/cancel is decided
--   in the server actions (finance.write / rentals / rentals.void, PDR-0008).
--
-- IDEMPOTENT
--   Yes. `add column if not exists` only; running it twice does nothing the
--   second time. Adding a nullable column without a default is a catalog-only
--   change in Postgres 11+ (no table rewrite, instant on any size).
--
-- VERIFICATION (read-only — run after applying, in a NEW query)
--   select table_name, column_name, data_type, is_nullable, column_default
--   from information_schema.columns
--   where table_schema = 'public'
--     and (   (table_name = 'rentals'
--              and column_name in ('cancel_reason', 'cancelled_by', 'cancelled_at'))
--          or (table_name in ('expenses', 'traffic_fines')
--              and column_name in ('voided_at', 'voided_by', 'void_reason')))
--   order by table_name, column_name;
--
--   EXPECTED: exactly 9 rows, every is_nullable = 'YES', every column_default empty (NULL):
--     expenses       | void_reason   | text                     | YES |
--     expenses       | voided_at     | timestamp with time zone | YES |
--     expenses       | voided_by     | uuid                     | YES |
--     rentals        | cancel_reason | text                     | YES |
--     rentals        | cancelled_at  | timestamp with time zone | YES |
--     rentals        | cancelled_by  | uuid                     | YES |
--     traffic_fines  | void_reason   | text                     | YES |
--     traffic_fines  | voided_at     | timestamp with time zone | YES |
--     traffic_fines  | voided_by     | uuid                     | YES |
--
-- FINGERPRINT (FND-01)
--   After applying, production's F1 gains exactly these 9 column rows (appended
--   at the end of each table's column list). Re-capture F1-F7
--   (runbooks/FND-01-capture-fingerprint.md) into supabase/checks/expected/<date>/
--   and point EXPECTED_DIR in .github/workflows/db.yml at it. Until then db.yml
--   reports these 9 rows as "only in rebuilt" - expected, and nothing else.
--
-- ROLLBACK NOTES (forward fix, per ADR-0002)
--   Additive and harmless: older app code ignores the columns. Keep them for good:
--   removing them after the app has voided/cancelled rows would silently "un-void"
--   expenses and fines in every total. If something is wrong, fix forward with
--   a new numbered file.
-- =============================================================================

begin;

alter table public.rentals
  add column if not exists cancel_reason text,
  add column if not exists cancelled_by  uuid,
  add column if not exists cancelled_at  timestamptz;

alter table public.expenses
  add column if not exists voided_at   timestamptz,
  add column if not exists voided_by   uuid,
  add column if not exists void_reason text;

alter table public.traffic_fines
  add column if not exists voided_at   timestamptz,
  add column if not exists voided_by   uuid,
  add column if not exists void_reason text;

commit;

-- Tell the API (PostgREST) to pick up the new columns right away.
notify pgrst, 'reload schema';
