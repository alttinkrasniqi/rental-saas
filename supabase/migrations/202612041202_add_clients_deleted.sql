-- =============================================================================
-- 202612041202_add_clients_deleted.sql
-- Backlog: DAT-02 · Known issue: #37 (confirmed live Q12) · Owner: Backend
-- Approved: M1 go-ahead 2026-12-04
-- =============================================================================
--
-- PURPOSE
--   Add the missing column public.clients.deleted (soft-delete flag). The app
--   already reads and writes it (clients/[id]/page.tsx soft-delete/restore,
--   clients list, rentals/new, marketing, reports/clients) but it was never
--   created live, so client delete/restore silently did nothing, the client list
--   fell back to a slower path and the clients report was likely empty.
--
--   Existing clients get deleted = false (nobody is hidden by this change).
--
--   The view public.client_stats is then recreated with EXACTLY the definition
--   in supabase/client_stats_view.sql. Reason: the view selects `c.*`, and
--   Postgres expands `*` into a fixed column list when the view is created — so
--   the existing view will not show the new column until it is recreated.
--   `create or replace view` cannot be used because the new column lands in the
--   middle of the column list; hence drop + create inside one transaction (the
--   view is never missing to other sessions).
--
-- DEPENDENCIES
--   * public.clients, public.rentals (columns used by the view incl. open_ended).
--   * Postgres 15+ for security_invoker views (live is 17).
--   * If some other object depends on client_stats, the drop fails and the whole
--     file rolls back (nothing changed) — send the error to the team.
--
-- SECURITY
--   security_invoker = on (unchanged): the caller's RLS on clients/rentals
--   applies, so the view never crosses tenants. No RLS/policy change.
--   Grant kept identical to the original (select to authenticated). Note:
--   Supabase default privileges may also grant anon on a new view, as they did
--   on the original; with security_invoker anon still sees 0 rows. Tightening
--   that is left to the SEC-01/02 grants review.
--
-- IDEMPOTENT
--   Yes. `add column if not exists`; the view is dropped and recreated each run.
--
-- VERIFICATION (read-only — run after applying)
--   select
--     (select count(*) from information_schema.columns
--       where table_schema = 'public' and table_name = 'clients'
--         and column_name = 'deleted' and data_type = 'boolean'
--         and is_nullable = 'NO')                                   as clients_column,
--     (select count(*) from information_schema.columns
--       where table_schema = 'public' and table_name = 'client_stats'
--         and column_name = 'deleted')                              as view_column,
--     (select reloptions::text from pg_class
--       where oid = 'public.client_stats'::regclass)                as view_options,
--     (select count(*) from public.clients where deleted)           as deleted_clients;
--
--   EXPECTED: clients_column = 1, view_column = 1,
--             view_options = {security_invoker=on}, deleted_clients = 0.
--
-- ROLLBACK NOTES (forward fix, per ADR-0002)
--   The column is additive and defaults to false; nothing needs undoing. If the
--   view misbehaves, re-run supabase/client_stats_view.sql (same definition).
--   Never drop the column once clients have been soft-deleted — that would
--   "restore" them all.
-- =============================================================================

begin;

alter table public.clients
  add column if not exists deleted boolean not null default false;

-- ---- identical to supabase/client_stats_view.sql -------------------------
drop view if exists public.client_stats;

create view public.client_stats
with (security_invoker = on) as
select
  c.*,
  coalesce(s.rentals_count, 0)      as rentals_count,
  coalesce(s.spent_cents, 0)        as spent_cents,
  coalesce(s.outstanding_cents, 0)  as outstanding_cents,
  s.last_pickup                     as last_pickup,
  coalesce(o.out_now, false)        as out_now
from public.clients c
left join lateral (
  select
    count(*)                                   as rentals_count,
    sum(coalesce(r.paid_cents, 0))             as spent_cents,
    -- Owed = unpaid balance on rentals under way or finished; a future
    -- RESERVED rental isn't due yet, so it is excluded.
    sum(
      case when not (r.status = 'RESERVED' and r.pickup_at > now())
           then greatest(0, coalesce(r.total_cents, 0) - coalesce(r.paid_cents, 0))
           else 0 end
    )                                          as outstanding_cents,
    max(r.pickup_at)                           as last_pickup
  from public.rentals r
  where r.client_id = c.id and r.status <> 'CANCELLED'
) s on true
left join lateral (
  -- Does the client currently have a car out?
  select true as out_now
  from public.rentals r
  where r.client_id = c.id
    and r.status in ('ACTIVE', 'RESERVED')
    and r.pickup_at <= now()
    and (r.open_ended or r.return_at >= now())
  limit 1
) o on true;

grant select on public.client_stats to authenticated;
-- --------------------------------------------------------------------------

commit;
