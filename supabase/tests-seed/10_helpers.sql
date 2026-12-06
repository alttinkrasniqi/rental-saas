-- =============================================================================
-- FND-02 phase 2 (PR 3.1) — test seed, step 1: helper schema `tests`
-- Plan: docs/engineering/plans/M1-step3-plan.md §2.1, §2.3, §2.4
--
-- Lives ONLY in local/CI databases (never in supabase/migrations/, never on
-- production). Applied AFTER the fingerprint step in CI, so the fingerprint never
-- sees it.
--
-- Actors (labels; the database role of "agent-*" is `staff`, PDR-0008 naming):
--   owner-a, manager-a, agent-a  -> business A (slug test-a)
--   owner-b, manager-b, agent-b  -> business B (slug test-b)
--   outsider                     -> signed in, no membership
--   anon                         -> not signed in
-- Users are resolved BY EMAIL (<label>@example.test), so PR 3.2 can create the
-- same users through the Auth API with whatever ids Auth assigns.
--
-- Impersonation = the claims auth.uid() reads (request.jwt.claims -> sub, and the
-- legacy request.jwt.claim.sub) + `role` = authenticated/anon, transaction-local.
-- Same pattern as supabase/migrations/staff_rls_verify.sql.
-- =============================================================================

create schema if not exists tests;
grant usage on schema tests to anon, authenticated;

-- ---- fixed identities -------------------------------------------------------

create or replace function tests.email(p_label text)
returns text language sql immutable
as $$ select p_label || '@example.test' $$;

-- Fixed ids used by 20_users.sql when it has to create a user itself.
create or replace function tests.fixed_uid(p_label text)
returns uuid language sql immutable
as $$
  select (case p_label
    when 'owner-a'   then '00000000-0000-4000-a000-0000000000a1'
    when 'manager-a' then '00000000-0000-4000-a000-0000000000a2'
    when 'agent-a'   then '00000000-0000-4000-a000-0000000000a3'
    when 'owner-b'   then '00000000-0000-4000-a000-0000000000b1'
    when 'manager-b' then '00000000-0000-4000-a000-0000000000b2'
    when 'agent-b'   then '00000000-0000-4000-a000-0000000000b3'
    when 'outsider'  then '00000000-0000-4000-a000-0000000000c1'
  end)::uuid
$$;

-- The real id of a test user (by email). Raises if the user does not exist.
create or replace function tests.uid(p_label text)
returns uuid language plpgsql stable
as $$
declare v uuid;
begin
  select id into v from auth.users where email = tests.email(p_label);
  if v is null then
    raise exception 'tests.uid: no test user %', tests.email(p_label);
  end if;
  return v;
end
$$;

-- Business ids: 'a' / 'b'.
create or replace function tests.biz(p_letter text)
returns uuid language sql immutable
as $$
  select (case lower(p_letter)
    when 'a' then '00000000-0000-4000-8000-00000000000a'
    when 'b' then '00000000-0000-4000-8000-00000000000b'
  end)::uuid
$$;

-- Deterministic ids for seed rows (stable across runs -> idempotent seed).
create or replace function tests.id(p_key text)
returns uuid language sql immutable
as $$ select md5('menaxhorentin-test:' || p_key)::uuid $$;

-- Business letter of a member label ('owner-a' -> 'a'); null for outsider/anon.
create or replace function tests.home(p_label text)
returns text language sql immutable
as $$ select case when p_label ~ '-[ab]$' then right(p_label, 1) end $$;

-- ---- interactive impersonation (for manual sessions / ad-hoc checks) --------

create or replace function tests.act_as(p_label text)
returns void language plpgsql
as $$
declare v uuid := tests.uid(p_label);
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', v, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('request.jwt.claim.sub', v::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('role', 'authenticated', true);
end
$$;

create or replace function tests.act_as_anon()
returns void language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'anon', true);
  perform set_config('role', 'anon', true);
end
$$;

-- Back to the session user (postgres). Callable from authenticated/anon.
create or replace function tests.reset()
returns void language plpgsql
as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
end
$$;

-- ---- probe: run ONE statement as an actor, then undo it ---------------------
-- Runs p_sql as p_actor ('postgres' = no impersonation) inside a sub-transaction,
-- records rows affected/returned (n), the SQLSTATE if it failed (err), and the
-- first column of p_check (val, run as the same actor, after p_sql). The
-- sub-transaction is ALWAYS rolled back, so a probe never changes the seed and
-- the role/claims are restored automatically. Assertions (pgTAP ok/is) are made
-- by the caller afterwards, as postgres.

do $$
begin
  if to_regtype('tests.probe_result') is null then
    create type tests.probe_result as (n bigint, err text, msg text, val text);
  end if;
end
$$;

create or replace function tests.probe(p_actor text, p_sql text, p_check text default null)
returns tests.probe_result language plpgsql
as $$
declare
  r tests.probe_result;
  v uuid;
begin
  if p_actor not in ('anon', 'postgres') then
    v := tests.uid(p_actor);  -- unknown actor -> loud error, not a silent "denied"
  end if;
  begin
    if p_actor = 'anon' then
      perform tests.act_as_anon();
    elsif p_actor <> 'postgres' then
      perform tests.act_as(p_actor);
    end if;
    execute p_sql;
    get diagnostics r.n = row_count;
    if p_check is not null then
      execute p_check into r.val;
    end if;
    raise exception using errcode = 'TPRB0', message = 'tests.probe rollback';
  exception
    when sqlstate 'TPRB0' then null;
    when others then
      r.err := sqlstate;
      r.msg := sqlerrm;
  end;
  return r;
end
$$;

-- Human-readable outcome of a probe, for assertion messages.
create or replace function tests.fmt(r tests.probe_result)
returns text language sql immutable
as $$
  select case when r.err is null then format('ok, %s row(s)%s', r.n, coalesce(', val=' || r.val, ''))
              else format('error %s: %s', r.err, r.msg) end
$$;

-- ---- tenant isolation matrix (§2.4) -----------------------------------------
-- For one business table: every member of A and B against the OTHER business,
-- plus outsider and anon. Returns pgTAP ok() lines. Count per call:
--   table: 6 members x 6 + 2 x 4 = 44   ·   view (p_view): 6 x 2 + 2 x 1 = 14
create or replace function tests.isolation_matrix(p_table text, p_key text default 'business_id', p_view boolean default false)
returns setof text language plpgsql
as $$
declare
  t      text := format('public.%I', p_table);
  actor  text;
  home   uuid;
  other  uuid;
  j      jsonb;
  ins    text;
  move   text;
  r      tests.probe_result;
begin
  foreach actor in array array['owner-a', 'manager-a', 'agent-a', 'owner-b', 'manager-b', 'agent-b'] loop
    home  := tests.biz(tests.home(actor));
    other := tests.biz(case tests.home(actor) when 'a' then 'b' else 'a' end);

    -- 1. positive control: sees its own seeded rows (otherwise "sees nothing" passes trivially)
    r := tests.probe(actor, format('select 1 from %s where %I = %L', t, p_key, home));
    return next ok(r.err is null and r.n > 0,
      format('%s: %s sees own business rows (positive control) [%s]', p_table, actor, tests.fmt(r)));

    -- 2. other business: select -> 0 rows
    r := tests.probe(actor, format('select 1 from %s where %I = %L', t, p_key, other));
    return next ok(r.err is null and r.n = 0,
      format('%s: %s cannot read the other business [%s]', p_table, actor, tests.fmt(r)));

    continue when p_view;

    -- 3. other business: update -> 0 rows
    r := tests.probe(actor, format('update %s set %I = %I where %I = %L', t, p_key, p_key, p_key, other));
    return next ok(r.err is null and r.n = 0,
      format('%s: %s cannot update the other business [%s]', p_table, actor, tests.fmt(r)));

    -- 4. other business: delete -> 0 rows
    r := tests.probe(actor, format('delete from %s where %I = %L', t, p_key, other));
    return next ok(r.err is null and r.n = 0,
      format('%s: %s cannot delete the other business [%s]', p_table, actor, tests.fmt(r)));

    -- 5. insert a row belonging to the other business -> 42501 (RLS)
    execute format('select to_jsonb(x) from %s x where %I = $1 limit 1', t, p_key) using home into j;
    if j ? 'id' then j := j || jsonb_build_object('id', gen_random_uuid()); end if;
    if p_table = 'businesses' then
      -- a business "of the other tenant" = owned by the other owner
      j := j || jsonb_build_object('slug', 'test-probe-' || substr(md5(random()::text), 1, 8),
                                   'owner_id', (select owner_id from public.businesses where id = other));
    else
      j := j || jsonb_build_object(p_key, other);
    end if;
    ins := format('insert into %s select * from jsonb_populate_record(null::%s, %L::jsonb)', t, t, j);
    r := tests.probe(actor, ins);
    return next ok(r.err = '42501',
      format('%s: %s cannot insert into the other business (expect 42501) [%s]', p_table, actor, tests.fmt(r)));

    -- 6. move an own row to the other business -> 42501, or 0 rows where the role cannot update at all
    if p_table = 'businesses' then
      -- hand the own business to the other tenant's owner (id looked up here, as postgres)
      move := format('update %s set owner_id = %L where id = %L', t,
                     (select owner_id from public.businesses where id = other), home);
    else
      move := format('update %s set %I = %L where %I = %L', t, p_key, other, p_key, home);
    end if;
    r := tests.probe(actor, move);
    return next ok(r.err = '42501' or (r.err is null and r.n = 0),
      format('%s: %s cannot move own rows to the other business [%s]', p_table, actor, tests.fmt(r)));
  end loop;

  foreach actor in array array['outsider', 'anon'] loop
    r := tests.probe(actor, format('select 1 from %s where %I in (%L, %L)', t, p_key, tests.biz('a'), tests.biz('b')));
    return next ok(r.err is null and r.n = 0,
      format('%s: %s reads 0 rows [%s]', p_table, actor, tests.fmt(r)));

    continue when p_view;

    r := tests.probe(actor, format('update %s set %I = %I where %I in (%L, %L)', t, p_key, p_key, p_key, tests.biz('a'), tests.biz('b')));
    return next ok(r.err is null and r.n = 0,
      format('%s: %s updates 0 rows [%s]', p_table, actor, tests.fmt(r)));

    r := tests.probe(actor, format('delete from %s where %I in (%L, %L)', t, p_key, tests.biz('a'), tests.biz('b')));
    return next ok(r.err is null and r.n = 0,
      format('%s: %s deletes 0 rows [%s]', p_table, actor, tests.fmt(r)));

    execute format('select to_jsonb(x) from %s x where %I = $1 limit 1', t, p_key) using tests.biz('a') into j;
    if j ? 'id' then j := j || jsonb_build_object('id', gen_random_uuid()); end if;
    if p_table = 'businesses' then
      j := j || jsonb_build_object('slug', 'test-probe-' || substr(md5(random()::text), 1, 8));
    end if;
    r := tests.probe(actor, format('insert into %s select * from jsonb_populate_record(null::%s, %L::jsonb)', t, t, j));
    return next ok(r.err = '42501',
      format('%s: %s cannot insert into business A (expect 42501) [%s]', p_table, actor, tests.fmt(r)));
  end loop;
end
$$;

-- ---- per-user tables (trusted_devices, login_locations) ----------------------
-- Every signed-in test user has one seeded row. Count per call: 7 x 5 + 2 = 37.
create or replace function tests.user_isolation(p_table text)
returns setof text language plpgsql
as $$
declare
  t     text := format('public.%I', p_table);
  actor text;
  me    uuid;
  peer  uuid;
  j     jsonb;
  r     tests.probe_result;
begin
  foreach actor in array array['owner-a', 'manager-a', 'agent-a', 'owner-b', 'manager-b', 'agent-b', 'outsider'] loop
    me   := tests.uid(actor);
    peer := tests.uid(case when actor = 'owner-b' then 'owner-a' else 'owner-b' end);

    r := tests.probe(actor, format('select 1 from %s where user_id = %L', t, me));
    return next ok(r.err is null and r.n > 0,
      format('%s: %s sees own rows (positive control) [%s]', p_table, actor, tests.fmt(r)));

    r := tests.probe(actor, format('select 1 from %s where user_id <> %L', t, me));
    return next ok(r.err is null and r.n = 0,
      format('%s: %s cannot read other users'' rows [%s]', p_table, actor, tests.fmt(r)));

    r := tests.probe(actor, format('update %s set user_id = user_id where user_id <> %L', t, me));
    return next ok(r.err is null and r.n = 0,
      format('%s: %s cannot update other users'' rows [%s]', p_table, actor, tests.fmt(r)));

    r := tests.probe(actor, format('delete from %s where user_id <> %L', t, me));
    return next ok(r.err is null and r.n = 0,
      format('%s: %s cannot delete other users'' rows [%s]', p_table, actor, tests.fmt(r)));

    execute format('select to_jsonb(x) from %s x where user_id = $1 limit 1', t) using me into j;
    if j ? 'id' then j := j || jsonb_build_object('id', gen_random_uuid()); end if;
    if j ? 'country' then j := j || jsonb_build_object('country', 'ZZ'); end if;
    j := j || jsonb_build_object('user_id', peer);
    r := tests.probe(actor, format('insert into %s select * from jsonb_populate_record(null::%s, %L::jsonb)', t, t, j));
    return next ok(r.err = '42501',
      format('%s: %s cannot insert a row for another user (expect 42501) [%s]', p_table, actor, tests.fmt(r)));
  end loop;

  r := tests.probe('anon', format('select 1 from %s', t));
  return next ok(r.err is null and r.n = 0, format('%s: anon reads 0 rows [%s]', p_table, tests.fmt(r)));

  execute format('select to_jsonb(x) from %s x limit 1', t) into j;
  if j ? 'id' then j := j || jsonb_build_object('id', gen_random_uuid()); end if;
  if j ? 'country' then j := j || jsonb_build_object('country', 'ZZ'); end if;
  r := tests.probe('anon', format('insert into %s select * from jsonb_populate_record(null::%s, %L::jsonb)', t, t, j));
  return next ok(r.err = '42501', format('%s: anon cannot insert (expect 42501) [%s]', p_table, tests.fmt(r)));
end
$$;

-- Today's policies on a table, one line: "name:cmd:roles; ..." (pins the policy set).
create or replace function tests.policies(p_table text)
returns text language sql stable
as $$
  select coalesce(string_agg(format('%s:%s:%s', policyname, cmd, array_to_string(roles, ',')), '; ' order by policyname), '(none)')
  from pg_policies where schemaname = 'public' and tablename = p_table
$$;

grant execute on all functions in schema tests to anon, authenticated;
