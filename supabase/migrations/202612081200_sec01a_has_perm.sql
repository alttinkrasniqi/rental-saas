-- =============================================================================
-- 202612081200_sec01a_has_perm.sql
-- Backlog: SEC-01 part a (PR 3.7) · Decisions: ADR-0003 §1, §2, §3, §7 (authorization
-- model), PDR-0008 (staff permission matrix), ADR-0002 (migration convention)
-- Plan: docs/engineering/plans/M1-step3-plan.md row 3.7, §5 "01a", §8
-- Owner: Backend · Apply guide: docs/engineering/runbooks/2026-12-08-SEC-01a-migration.md
-- =============================================================================
--
-- PURPOSE
--   Put the permission rule the app already uses (src/lib/authz.ts) INSIDE the
--   database, so the later guard rules (SEC-01b/01c) and the VEH-00b database
--   functions can ask "may the signed-in person do X in this business?" with one
--   call. Three additive objects:
--
--   1. public.role_default_perms(p_role text) returns text[]
--      The BUILT-IN defaults per role (PDR-0008 matrix): sections + the six
--      switches. Same values as ROLE_SECTION_DEFAULTS / ROLE_SWITCH_DEFAULTS in
--      src/lib/permissions.ts (Vitest parity test: src/lib/sec01a-parity.test.ts
--      reads THIS file). Unknown role -> empty array.
--      Why a function, not a seeded table: the defaults are product rules that
--      change only through a reviewed migration (ADR-0003 §2 "seeded by
--      migration"); a function has no rows anyone can edit through the API, needs
--      no RLS/policies of its own, and adds nothing to the column/constraint
--      fingerprint. Per-business customisation already lives in
--      public.role_permissions and is honoured below.
--
--   2. public.has_perm(p_business uuid, p_perm text) returns boolean
--      STABLE, SECURITY DEFINER, search_path fixed to '' (every name qualified).
--      Reads ONLY auth.uid()'s own membership row(s), the businesses it owns
--      (owner_id fallback) and the role_permissions rows of that one business.
--      Mirrors decide() in src/lib/authz.ts exactly (all refusals -> false):
--        * signed out / null arguments / unknown permission -> false (even for
--          the owner: a typo never becomes "allowed"). Known permissions:
--          sections rentals, clients, cars, marketing, finance, website,
--          settings; switches payments.record, payments.refund,
--          pricing.override, rentals.void, requests.decide, finance.write;
--          fixed owner, manager, member. ('calendar' is not a server section,
--          Calendar = Rentals, PRD AC32. 'self' needs no business and is not
--          offered here.)
--        * tenant = EVERY membership row of the user; more than one -> false
--          everywhere (ambiguous, PRD AC8); none -> the business with
--          owner_id = user, only if exactly one (role owner). The business
--          asked about must be that tenant, otherwise false.
--        * member -> true for any member. owner role -> true for every known
--          permission. 'owner' is owner-only and 'manager' is owner/manager by
--          ROLE only: per-person overrides are never read for them (ADR-0003 §7).
--        * section: per-person override -> the business's customised row for
--          the role (a complete list: a section missing from it is OFF) ->
--          built-in default.
--        * switch: its parent section must be allowed (as above), then
--          override -> customised row (a missing key falls through) -> built-in.
--        * malformed data fails closed: overrides not an object, a looked-up
--          value that is not true/false, any role_permissions row of the
--          business whose permissions are not an object.
--      Policies will call it as `(select public.has_perm(business_id, '...'))`
--      so it runs once per query, not once per row (ADR-0003 §1).
--
--   3. index business_memberships_user_id_idx on business_memberships(user_id)
--      (known issue #67): has_perm and my_business_ids() look memberships up by
--      user_id on every check.
--
--   NOTHING USES these objects yet: no policy, grant on a table, trigger or app
--   code changes. Users notice nothing. SEC-01b (role-aware policies beside the
--   current ones) and VEH-00b (record_handover/record_return/use_promo_code)
--   start calling has_perm in later PRs.
--
-- DEPENDENCIES
--   * public.business_memberships, public.businesses, public.role_permissions
--     (baseline 202612040000) and auth.uid() (Supabase).
--   * Application rule it mirrors: src/lib/authz.ts decide()/resolveTenant(),
--     src/lib/permissions.ts. Changing either side needs the other side and
--     both tests (Vitest parity + supabase/tests/database/040_has_perm.test.sql).
--
-- SECURITY
--   * No existing policy, table grant or function is changed or dropped.
--   * SECURITY DEFINER (owner postgres) so a future policy on
--     business_memberships/role_permissions can call it without recursion; it
--     only ever reads rows of auth.uid() and of the business auth.uid() belongs
--     to, and returns a yes/no about the caller only.
--   * EXECUTE: authenticated and service_role only. Revoked from PUBLIC and
--     anon explicitly (Supabase's default privileges grant anon directly, so a
--     PUBLIC revoke alone is not enough — same as 202612041201). Consequence for
--     SEC-01b: policies that call has_perm must be `to authenticated`, otherwise
--     an anonymous request gets "permission denied" instead of 0 rows.
--   * search_path = '' : nothing can be shadowed by a same-named object.
--
-- IDEMPOTENT
--   Yes. `create or replace function`, `create index if not exists`, revoke/grant
--   re-run safely. All-or-nothing (begin/commit). The index build takes a short
--   lock on business_memberships (a few rows per business: instant).
--
-- VERIFICATION (read-only — run after applying, in a NEW query)
--   Also saved as supabase/checks/202612081200_sec01a_has_perm.verify.sql
--   select 'has_perm' as item,
--          to_regprocedure('public.has_perm(uuid,text)') is not null as present,
--          has_function_privilege('authenticated', 'public.has_perm(uuid,text)', 'execute') as authenticated_exec,
--          has_function_privilege('anon', 'public.has_perm(uuid,text)', 'execute') as anon_exec
--   union all
--   select 'role_default_perms',
--          to_regprocedure('public.role_default_perms(text)') is not null,
--          has_function_privilege('authenticated', 'public.role_default_perms(text)', 'execute'),
--          has_function_privilege('anon', 'public.role_default_perms(text)', 'execute')
--   union all
--   select 'index business_memberships_user_id_idx',
--          to_regclass('public.business_memberships_user_id_idx') is not null, null, null
--   union all
--   select 'staff defaults = rentals,clients,payments.record,requests.decide',
--          public.role_default_perms('staff')
--            = array['rentals','clients','payments.record','requests.decide'], null, null
--   union all
--   select 'signed-out answer is no (SQL editor has no login)',
--          public.has_perm((select b.id from public.businesses b order by b.id limit 1), 'rentals') = false, null, null;
--
--   EXPECTED: 5 rows. present = true on all 5; authenticated_exec = true and
--   anon_exec = false on the first two rows; the last three show empty (NULL)
--   in the two right-hand columns.
--
-- FINGERPRINT (FND-01)
--   After applying, production's capture changes in exactly three queries:
--     F3 (indexes)   + 1 row  business_memberships_user_id_idx         rows 54 -> 55
--     F5 (functions) + 2 rows has_perm, role_default_perms              rows 21 -> 23
--     F6 (privileges)+ 2 rows has_perm(...), role_default_perms(...)    rows 33 -> 35
--   F1, F2, F4, F7 unchanged (no column, constraint, policy, bucket or setting).
--   Until the founder applies it and re-captures F3/F5/F6, db.yml reports these
--   5 rows as "only in rebuilt" - expected, and nothing else.
--
-- ROLLBACK NOTES (forward fix, per ADR-0002)
--   Additive and unused until SEC-01b / VEH-00b ship: nothing to undo. If it
--   must be removed BEFORE anything calls it (check: no policy or function
--   mentions has_perm), the statement is in the runbook. After SEC-01b/VEH-00b
--   depend on it, never drop it; fix forward with a new numbered file.
-- =============================================================================

begin;

-- ---- 1. Built-in role defaults (PDR-0008) ------------------------------------
-- Order inside each list = order in src/lib/permissions.ts (SECTIONS, then SWITCHES).
create or replace function public.role_default_perms(p_role text)
returns text[]
language sql
immutable
set search_path = ''
as $fn$
  select case p_role
    when 'owner' then array[
      'rentals', 'clients', 'cars', 'marketing', 'finance', 'website', 'settings',
      'payments.record', 'payments.refund', 'pricing.override', 'rentals.void', 'requests.decide', 'finance.write']
    when 'manager' then array[
      'rentals', 'clients', 'cars', 'marketing', 'finance', 'website', 'settings',
      'payments.record', 'payments.refund', 'pricing.override', 'rentals.void', 'requests.decide', 'finance.write']
    when 'staff' then array[
      'rentals', 'clients',
      'payments.record', 'requests.decide']
    else array[]::text[]
  end
$fn$;

comment on function public.role_default_perms(text) is
  'SEC-01a (ADR-0003 §2, PDR-0008): built-in default permissions per role. Must equal ROLE_SECTION_DEFAULTS + ROLE_SWITCH_DEFAULTS in src/lib/permissions.ts (parity test).';

-- ---- 2. The permission check (mirror of decide() in src/lib/authz.ts) ---------
create or replace function public.has_perm(p_business uuid, p_perm text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_uid      uuid := auth.uid();
  v_sections constant text[] := array['rentals', 'clients', 'cars', 'marketing', 'finance', 'website', 'settings'];
  v_switches constant text[] := array['payments.record', 'payments.refund', 'pricing.override', 'rentals.void', 'requests.decide', 'finance.write'];
  v_n        bigint;
  v_tenant   uuid;
  v_role     text;
  v_over     jsonb;
  v_bad_rows boolean;
  v_stored   jsonb;
  v_section  text;
begin
  -- Signed out, missing arguments, unknown permission: no (even for the owner).
  if v_uid is null or p_business is null or p_perm is null then
    return false;
  end if;
  if not (p_perm = any (v_sections) or p_perm = any (v_switches) or p_perm in ('owner', 'manager', 'member')) then
    return false;
  end if;

  -- Tenant: every membership row of the user (no limit-1 guess).
  select count(*) over (), m.business_id, m.role, m.permissions
    into v_n, v_tenant, v_role, v_over
    from public.business_memberships m
   where m.user_id = v_uid
   limit 1;
  if coalesce(v_n, 0) > 1 then
    return false;                       -- in more than one business: ambiguous, refused
  elsif coalesce(v_n, 0) = 0 then
    -- No membership: owner_id fallback, only if exactly one business.
    select count(*) over (), b.id
      into v_n, v_tenant
      from public.businesses b
     where b.owner_id = v_uid
     limit 1;
    if coalesce(v_n, 0) <> 1 then
      return false;
    end if;
    v_role := 'owner';
    v_over := null;
  end if;
  if v_tenant is distinct from p_business then
    return false;                       -- not this user's business
  end if;

  -- Fixed capabilities (never grantable per person).
  if p_perm = 'member' then
    return true;
  end if;
  if v_role = 'owner' then
    return true;
  end if;
  if p_perm = 'owner' then
    return false;
  end if;
  if v_role is null or v_role not in ('manager', 'staff') then
    return false;                       -- unknown role
  end if;
  if p_perm = 'manager' then
    return v_role = 'manager';
  end if;

  -- Manager / staff: sections and switches.
  if v_over is not null and jsonb_typeof(v_over) = 'null' then
    v_over := null;                     -- JSON null = no overrides (as the app reads it)
  end if;
  if v_over is not null and jsonb_typeof(v_over) <> 'object' then
    return false;                       -- malformed overrides
  end if;

  select coalesce(bool_or(jsonb_typeof(rp.permissions) is distinct from 'object'), false)
           or count(*) <> count(distinct rp.role),
         (array_agg(rp.permissions) filter (where rp.role = v_role))[1]
    into v_bad_rows, v_stored
    from public.role_permissions rp
   where rp.business_id = v_tenant;
  if v_bad_rows then
    return false;                       -- malformed customised role defaults
  end if;

  -- The section to check: the permission itself, or the switch's parent section.
  v_section := case p_perm
    when 'payments.record'  then 'rentals'
    when 'payments.refund'  then 'rentals'
    when 'pricing.override' then 'rentals'
    when 'rentals.void'     then 'rentals'
    when 'requests.decide'  then 'rentals'
    when 'finance.write'    then 'finance'
    else p_perm
  end;

  -- A value counts as "on" only if it is exactly JSON true; false, null, "true",
  -- 1, ... are all "no" (the app refuses non-boolean values as malformed).
  -- No ::boolean cast on purpose: a cast of a non-boolean value would raise.
  if coalesce(v_over ? v_section, false) then
    if (v_over -> v_section) is distinct from 'true'::jsonb then
      return false;
    end if;
  elsif v_stored is not null then
    -- A customised role row is a complete list for sections: missing = off.
    if (v_stored -> v_section) is distinct from 'true'::jsonb then
      return false;
    end if;
  elsif not (v_section = any (public.role_default_perms(v_role))) then
    return false;
  end if;

  if p_perm = v_section then
    return true;                        -- a section, allowed
  end if;

  -- Switch (parent allowed): override -> customised row (missing key falls
  -- through: the rows predate the switches) -> built-in default.
  if coalesce(v_over ? p_perm, false) then
    return (v_over -> p_perm) is not distinct from 'true'::jsonb;
  end if;
  if v_stored is not null and v_stored ? p_perm then
    return (v_stored -> p_perm) is not distinct from 'true'::jsonb;
  end if;
  return p_perm = any (public.role_default_perms(v_role));
end
$fn$;

comment on function public.has_perm(uuid, text) is
  'SEC-01a (ADR-0003 §1): may the signed-in user (auth.uid()) use permission p_perm in business p_business? Same rule as decide() in src/lib/authz.ts; false on any doubt. Call from policies as (select public.has_perm(...)).';

-- ---- 3. Privileges ---------------------------------------------------------
revoke all on function public.role_default_perms(text) from public;
revoke all on function public.role_default_perms(text) from anon;
grant execute on function public.role_default_perms(text) to authenticated, service_role;

revoke all on function public.has_perm(uuid, text) from public;
revoke all on function public.has_perm(uuid, text) from anon;
grant execute on function public.has_perm(uuid, text) to authenticated, service_role;

-- ---- 4. Index for membership look-ups by user (#67) -----------------------------
create index if not exists business_memberships_user_id_idx
  on public.business_memberships (user_id);

commit;

-- Tell the API (PostgREST) to pick up the new functions right away.
notify pgrst, 'reload schema';
