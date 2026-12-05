-- =============================================================================
-- 202612041201_lock_rate_limit_hit.sql
-- Backlog: SEC-08 · Known issue: #38 (P1, confirmed live Q7) · Owner: Backend
-- Approved: M1 go-ahead 2026-12-04
-- =============================================================================
--
-- PURPOSE
--   Close the login-protection function to the public. Today
--   public.rate_limit_hit(text, int, int) is SECURITY DEFINER and executable by
--   `anon` and `authenticated` (supabase/migrations/rate_limits.sql:44, confirmed
--   live). Anyone holding the website's public (anon) key can call it with any
--   key, limit and window — e.g. push an owner's "login:email:<address>" counter
--   over the limit to lock them out, or reset counters to defeat brute-force
--   protection.
--
--   The app only ever calls it through the service-role admin client
--   (src/lib/ratelimit.ts -> createAdminClient(); no other caller in src/), so
--   execute is kept for service_role only.
--
--   Revoked from PUBLIC, anon and authenticated explicitly: Supabase grants
--   EXECUTE to anon/authenticated directly through default privileges, so
--   revoking from PUBLIC alone would not be enough.
--
-- NOT INCLUDED (deliberately)
--   Revoking anon EXECUTE on public.my_business_ids() was considered and left
--   out. The repo policy "role_perms_read" on role_permissions
--   (supabase/migrations/role_permissions.sql:20-21) has no `to authenticated`
--   clause, so it is evaluated for anon too; revoking anon EXECUTE would turn
--   anon reads of that table from "0 rows" into a permission error, and live
--   policy roles were not individually verified. my_business_ids() only returns
--   rows for auth.uid(), which is null for anon, so it leaks nothing today.
--   To be done with the SEC-01/02 policy rewrite (policies scoped `to authenticated`).
--
-- DEPENDENCIES
--   * public.rate_limit_hit(text, integer, integer) exists (confirmed live).
--     If it does not, this file does nothing and says so (notice).
--   * App: src/lib/ratelimit.ts uses the service-role client. The M1 step-1 app
--     change also makes the limiter fail CLOSED on error.
--
-- IDEMPOTENT
--   Yes. revoke/grant can be re-run safely.
--
-- VERIFICATION (read-only — run after applying)
--   select
--     has_function_privilege('anon',          'public.rate_limit_hit(text,integer,integer)', 'execute') as anon_exec,
--     has_function_privilege('authenticated', 'public.rate_limit_hit(text,integer,integer)', 'execute') as authenticated_exec,
--     has_function_privilege('service_role',  'public.rate_limit_hit(text,integer,integer)', 'execute') as service_role_exec;
--
--   EXPECTED: anon_exec = false, authenticated_exec = false, service_role_exec = true.
--   Then: log in to the app once — it should work normally.
--
-- ROLLBACK NOTES (forward fix, per ADR-0002)
--   If logins fail with a "too many attempts" message right after this, the
--   service-role key in the deployment is probably missing/wrong (the limiter
--   now fails closed). Fix the key; do NOT re-grant to anon. Emergency only:
--   `grant execute on function public.rate_limit_hit(text, integer, integer) to authenticated;`
--   (never anon) and tell the team.
-- =============================================================================

do $$
begin
  if to_regprocedure('public.rate_limit_hit(text, integer, integer)') is null then
    raise notice 'public.rate_limit_hit(text, integer, integer) not found - nothing to do. Tell the team.';
    return;
  end if;

  revoke execute on function public.rate_limit_hit(text, integer, integer) from public;
  revoke execute on function public.rate_limit_hit(text, integer, integer) from anon;
  revoke execute on function public.rate_limit_hit(text, integer, integer) from authenticated;
  grant  execute on function public.rate_limit_hit(text, integer, integer) to service_role;

  raise notice 'rate_limit_hit is now executable by service_role only.';
end
$$;
