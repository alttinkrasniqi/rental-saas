-- =============================================================================
-- 202612101300_pay02_recorded_by.sql
-- Backlog: PAY-02 (PR 3.9) · Decisions: ADR-0006 (no hard delete of financial
-- history), ADR-0002 (migration convention), ADR-0003 (authorization model)
-- Plan: docs/engineering/plans/M1-step3-plan.md row 3.9, §4.5
-- Owner: Backend · Apply guide: docs/engineering/runbooks/2026-12-10-PAY-02-migration.md
-- =============================================================================
--
-- PURPOSE
--   Remember WHO recorded each money line, so the rental page can show
--   "Regjistruar nga <name>" next to every payment, refund, correction and
--   deposit return/deduction. Two additive columns, nothing else:
--
--     * public.payments.created_by              uuid, default auth.uid()
--     * public.deposit_transactions.created_by  uuid, default auth.uid()
--       each with FK -> auth.users(id) ON DELETE SET NULL
--       (payments_created_by_fkey, deposit_transactions_created_by_fkey)
--
--   The DATABASE fills the value (column default = auth.uid(), the signed-in
--   user of the request), so the app does not send it and cannot forget it.
--   Every insert into these two tables today runs with the user's session
--   client (src/app/(app)/rentals/actions.ts: createRental, recordPayment,
--   recordRefund, moveDeposit; no SQL function inserts into them), so auth.uid()
--   is set. A service-role insert (none today) would leave it NULL unless it
--   passes created_by explicitly - flag any such insert in review.
--
--   EXISTING ROWS STAY NULL (= "unknown", shown as "—"). Nothing is back-filled:
--   the column is added first WITHOUT a default, and only then gets its default,
--   so the default is never evaluated for old rows.
--
--   Not added: payments.created_at. paid_at is the date the money changed hands
--   (the user may back-date it); the moment of entry is already in audit_log
--   (payment_recorded / refund_recorded / deposit_returned / deposit_kept, with
--   the same user id). Kept minimal on purpose.
--
--   FK, ON DELETE SET NULL (plan row 3.9): the value must be a real user (no
--   made-up ids). The app never deletes a login that has history (staff removal
--   deletes only the membership row; auth users are deleted only for a failed
--   invite, which has no payments). If a login is ever deleted by hand, its lines
--   become "unknown" instead of blocking the delete or losing the money line.
--   (DAT-01 2b's cancelled_by/voided_by chose no FK; both choices keep the money
--   row - this one trades "survives login deletion" for "no invalid ids".)
--
-- DEPENDENCIES
--   * public.payments, public.deposit_transactions (baseline 202612040000),
--     auth.users, auth.uid() (Supabase).
--   * App: src/lib/recorded-by.ts + src/app/(app)/rentals/[id]/page.tsx read the
--     column with select("*"); a missing column reads as undefined -> "—", so the
--     app is safe before AND after this file is applied.
--
-- SECURITY
--   * No RLS, policy, grant or function change. The columns inherit the tables'
--     existing policies (members_access / own X) and privileges.
--   * KNOWN LIMIT (not closed here, logged for SEC-01b/01c): a default is only a
--     default. A member calling the API directly could send created_by = another
--     member's id. Today the same member can already write these tables directly
--     (P0-1, members_access). Closing it = the 01b/01c INSERT policy adds
--     `with check (created_by = (select auth.uid()))` (or a trigger), and there is
--     no UPDATE policy on payments/deposit_transactions after 01c.
--
-- IDEMPOTENT
--   Yes. `add column if not exists`, `set default` re-runs, FK added only if its
--   name is missing. All-or-nothing (begin/commit). Short lock on payments and
--   deposit_transactions (no table rewrite: nullable column, no default at add
--   time; the FK validates over NULLs only) - instant at our size.
--
-- VERIFICATION (read-only - run after applying, in a NEW query)
--   Also saved as supabase/checks/202612101300_pay02_recorded_by.verify.sql
--   select c.table_name as item, c.data_type, c.is_nullable, c.column_default,
--          pg_get_constraintdef(k.oid) as foreign_key
--   from information_schema.columns c
--   left join pg_constraint k
--     on k.conrelid = format('public.%I', c.table_name)::regclass
--    and k.conname = c.table_name || '_created_by_fkey'
--   where c.table_schema = 'public' and c.column_name = 'created_by'
--     and c.table_name in ('payments', 'deposit_transactions')
--   order by c.table_name;
--
--   EXPECTED: exactly 2 rows (deposit_transactions, payments):
--     data_type uuid · is_nullable YES · column_default auth.uid()
--     foreign_key FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
--
-- FINGERPRINT (FND-01) - relative to expected/2026-12-09b
--   F1 (columns)     + 2 rows  payments.created_by (item 9), deposit_transactions.created_by (item 8)
--                              rows 329 -> 331 if applied alone
--   F2 (constraints) + 2 rows  payments_created_by_fkey, deposit_transactions_created_by_fkey
--                              rows 98 -> 100 if applied alone
--   F3, F4, F5, F6, F7 unchanged (no index, policy, function, trigger, grant, bucket).
--   If 202612101200 (BKG-02) is applied in the same sitting, add its rows on top.
--
-- ROLLBACK NOTES (forward fix, per ADR-0002)
--   Additive. The app tolerates the columns missing, so reverting the app is
--   enough; the columns can stay. Dropping them would erase who recorded which
--   money line - do not, once the team has used it. Before first use only, the
--   statement is in the runbook.
-- =============================================================================

begin;

-- ---- 1. payments.created_by ------------------------------------------------
-- Add without a default first: existing rows stay NULL ("unknown").
alter table public.payments add column if not exists created_by uuid;
alter table public.payments alter column created_by set default auth.uid();

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.payments'::regclass and conname = 'payments_created_by_fkey') then
    alter table public.payments add constraint payments_created_by_fkey
      foreign key (created_by) references auth.users (id) on delete set null;
  end if;
end
$$;

comment on column public.payments.created_by is
  'PAY-02: auth user who recorded this line (default auth.uid()). NULL = unknown (recorded before 2026-12-10, by the service role, or the login was deleted).';

-- ---- 2. deposit_transactions.created_by ------------------------------------
alter table public.deposit_transactions add column if not exists created_by uuid;
alter table public.deposit_transactions alter column created_by set default auth.uid();

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.deposit_transactions'::regclass and conname = 'deposit_transactions_created_by_fkey') then
    alter table public.deposit_transactions add constraint deposit_transactions_created_by_fkey
      foreign key (created_by) references auth.users (id) on delete set null;
  end if;
end
$$;

comment on column public.deposit_transactions.created_by is
  'PAY-02: auth user who recorded this deposit return/deduction (default auth.uid()). NULL = unknown (recorded before 2026-12-10, by the service role, or the login was deleted).';

commit;

-- Tell the API (PostgREST) to pick up the new columns right away.
notify pgrst, 'reload schema';
