-- =============================================================================
-- FND-02 phase 2 (PR 3.1) — test seed, step 0: SAFETY GUARD
-- Plan: docs/engineering/plans/M1-step3-plan.md §2.1–2.2
--
-- WHAT
--   Stops (raise exception) before anything is written if this database could be
--   anything other than a throw-away local/CI database. Fails CLOSED.
--
-- WHY
--   The seed inserts synthetic businesses, users and money rows. Run by mistake
--   against production it would pollute real data. Never run this on hosted Supabase.
--
-- CHECKS (all must pass)
--   1. Every row in public.businesses has a slug starting with 'test-'
--      (a real business has a real slug -> stop). THIS is the strong guard.
--   2. Every auth.users email ends with '@example.test' (real users -> stop).
--   3. current_database() = 'postgres' and the server address is null (socket),
--      loopback, or a private/docker range. Weak on its own (hosted servers also
--      sit on private IPs) — checks 1 and 2 are what really protect production.
--
-- Run order: 00_guard -> 10_helpers -> 20_users -> 30_data, in ONE psql session
-- with ON_ERROR_STOP=1 (see .github/workflows/db.yml, `npm run db:test`).
-- Idempotent: re-running on a database that only holds this seed is allowed.
-- =============================================================================

do $guard$
declare
  v_real_businesses int;
  v_real_users      int;
  v_addr            inet := inet_server_addr();
begin
  select count(*) into v_real_businesses
  from public.businesses
  where slug is null or slug not like 'test-%';
  if v_real_businesses > 0 then
    raise exception 'TEST SEED REFUSED: % business(es) without a test- slug exist. This looks like a real database. Nothing was written.', v_real_businesses;
  end if;

  select count(*) into v_real_users
  from auth.users
  where email is null or email not like '%@example.test';
  if v_real_users > 0 then
    raise exception 'TEST SEED REFUSED: % auth user(s) without an @example.test email exist. This looks like a real database. Nothing was written.', v_real_users;
  end if;

  if current_database() <> 'postgres' then
    raise exception 'TEST SEED REFUSED: database is %, expected the local "postgres" database.', current_database();
  end if;

  if v_addr is not null
     and not (v_addr <<= inet '127.0.0.0/8'
           or v_addr = inet '::1'
           or v_addr <<= inet '10.0.0.0/8'
           or v_addr <<= inet '172.16.0.0/12'
           or v_addr <<= inet '192.168.0.0/16') then
    raise exception 'TEST SEED REFUSED: server address % is not local/docker.', v_addr;
  end if;

  raise notice 'test seed guard: OK (empty or test-only database)';
end
$guard$;
