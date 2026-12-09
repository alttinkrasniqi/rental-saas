-- SEC-01a (PR 3.7) · ADR-0003 §1/§2/§7 · PDR-0008 · plan docs/engineering/plans/M1-step3-plan.md §5
-- Every matrix cell of public.has_perm(business, perm), called AS the actor (tests.probe:
-- role authenticated + the actor's auth.uid()), against a literal copy of the PDR-0008 matrix
-- (NOT computed from the function under test):
--   S1 built-in defaults          · S2 per-business customised role defaults (role_permissions)
--   S3 per-person overrides, switch without its parent, owner-only items never grantable
--   S4 malformed data fails closed · S5 tenant rules (owner_id fallback, two businesses,
--   removed member, role from the membership) · S6 signed-out / anon / privileges / shape
--   S7 the migration changed NO existing policy.
-- The same rule lives in src/lib/authz.ts (decide); src/lib/sec01a-parity.test.ts checks the
-- defaults in the migration equal src/lib/permissions.ts.
-- Requires the seed: supabase/tests-seed/*.sql. Data changes below are made as postgres inside
-- this transaction and rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(735);

-- ---- helpers (exist only inside this transaction) ----------------------------
-- has_perm as the actor -> 'true' / 'false' / SQLSTATE on error.
create function tests.hp(p_actor text, p_biz text, p_perm text)
returns text language plpgsql as $$
declare r tests.probe_result;
begin
  r := tests.probe(p_actor, 'select 1',
         format('select public.has_perm(%L::uuid, %L::text)::text', tests.biz(p_biz), p_perm));
  return coalesce(r.err, r.val, 'NULL');
end $$;

-- The 16 known permissions, in a fixed order.
create function tests.known_perms()
returns table (ord int, perm text) language sql immutable as $$
  select o::int, p from unnest(array[
    'rentals', 'clients', 'cars', 'marketing', 'finance', 'website', 'settings',
    'payments.record', 'payments.refund', 'pricing.override', 'rentals.void', 'requests.decide', 'finance.write',
    'owner', 'manager', 'member']) with ordinality as t(p, o)
$$;

-- One is() per known permission: allowed exactly when the permission is in p_allowed.
create function tests.cells(p_label text, p_actor text, p_biz text, p_allowed text[])
returns setof text language sql as $$
  select is(tests.hp(p_actor, p_biz, k.perm), (k.perm = any (p_allowed))::text,
            format('%s: %s in business %s -> %s', p_label, p_actor, upper(p_biz), k.perm))
  from tests.known_perms() k order by k.ord
$$;

-- PDR-0008 built-in matrix, written out literally.
create function tests.pdr_defaults(p_role text)
returns text[] language sql immutable as $$
  select case p_role
    when 'owner'   then array['rentals', 'clients', 'cars', 'marketing', 'finance', 'website', 'settings',
                              'payments.record', 'payments.refund', 'pricing.override', 'rentals.void',
                              'requests.decide', 'finance.write', 'owner', 'manager', 'member']
    when 'manager' then array['rentals', 'clients', 'cars', 'marketing', 'finance', 'website', 'settings',
                              'payments.record', 'payments.refund', 'pricing.override', 'rentals.void',
                              'requests.decide', 'finance.write', 'manager', 'member']
    when 'staff'   then array['rentals', 'clients', 'payments.record', 'requests.decide', 'member']
    else array[]::text[] end
$$;

-- =============================================================================
-- S1 built-in defaults: no customised role rows, no per-person overrides.
-- 7 actors x 2 businesses x 16 = 224
-- =============================================================================
delete from public.role_permissions where business_id in (tests.biz('a'), tests.biz('b'));

select tests.cells('S1 defaults', a.actor, b.biz,
         case when tests.home(a.actor) = b.biz then tests.pdr_defaults(a.role) else array[]::text[] end)
from (values (1, 'owner-a', 'owner'), (2, 'manager-a', 'manager'), (3, 'agent-a', 'staff'),
             (4, 'owner-b', 'owner'), (5, 'manager-b', 'manager'), (6, 'agent-b', 'staff'),
             (7, 'outsider', null)) a(n, actor, role)
cross join (values ('a'), ('b')) b(biz)
order by a.n, b.biz;

-- =============================================================================
-- S2 customised role defaults for business A only (role_permissions).
-- A customised row is a complete list for SECTIONS (missing = off); a missing
-- SWITCH key falls through to the built-in default. 5 x 16 = 80
-- =============================================================================
insert into public.role_permissions (business_id, role, permissions) values
  (tests.biz('a'), 'staff',   '{"rentals": true, "cars": true, "payments.refund": true, "payments.record": false}'),
  (tests.biz('a'), 'manager', '{"rentals": true, "clients": true, "finance": false, "finance.write": true}');

select tests.cells('S2 custom role defaults', 'agent-a', 'a',
  array['rentals', 'cars', 'payments.refund', 'requests.decide', 'member']);
select tests.cells('S2 custom role defaults', 'manager-a', 'a',
  array['rentals', 'clients', 'payments.record', 'payments.refund', 'pricing.override', 'rentals.void',
        'requests.decide', 'manager', 'member']);
select tests.cells('S2 custom role defaults (owner ignores them)', 'owner-a', 'a', tests.pdr_defaults('owner'));
select tests.cells('S2 custom role defaults of A do not reach B', 'agent-b', 'b', tests.pdr_defaults('staff'));
select tests.cells('S2 custom role defaults of A do not reach B', 'manager-b', 'b', tests.pdr_defaults('manager'));

-- S2b rows with switch keys only and no section key (the shape the test seed used
-- before VEH-00b fixed QA D-1; no app version writes it): every section is off for
-- that role, exactly as src/lib/authz.ts decides today. 2 x 16 = 32
delete from public.role_permissions where business_id = tests.biz('a');
insert into public.role_permissions (business_id, role, permissions) values
  (tests.biz('a'), 'staff',   '{"rentals.create": true, "payments.record": true}'),
  (tests.biz('a'), 'manager', '{"rentals.create": true, "payments.record": true, "payments.refund": true}');
select tests.cells('S2b rows without section keys', 'agent-a', 'a', array['member']);
select tests.cells('S2b rows without section keys', 'manager-a', 'a', array['manager', 'member']);
delete from public.role_permissions where business_id = tests.biz('a');

-- =============================================================================
-- S3 per-person overrides (business_memberships.permissions). 4 x 16 = 64
-- =============================================================================
-- Section off -> its switches off even when switched on ("switch without parent");
-- owner/manager never grantable; member cannot be taken away; unknown keys ignored.
update public.business_memberships
   set permissions = '{"cars": true, "rentals": false, "payments.refund": true, "owner": true, "manager": true, "member": false, "calendar": true}'
 where id = tests.id('a:m:agent');
select tests.cells('S3 overrides', 'agent-a', 'a', array['clients', 'cars', 'member']);

update public.business_memberships
   set permissions = '{"finance": false, "finance.write": true, "website": false, "rentals.void": false, "owner": true}'
 where id = tests.id('a:m:manager');
select tests.cells('S3 overrides', 'manager-a', 'a',
  array['rentals', 'clients', 'cars', 'marketing', 'settings', 'payments.record', 'payments.refund',
        'pricing.override', 'requests.decide', 'manager', 'member']);

-- A switch switched on per person while its parent is on by default.
update public.business_memberships set permissions = '{"payments.refund": true, "requests.decide": false}'
 where id = tests.id('a:m:agent');
select tests.cells('S3 switch override, parent on by default', 'agent-a', 'a',
  array['rentals', 'clients', 'payments.record', 'payments.refund', 'member']);

-- Override beats the customised role row; the row beats the built-in default.
insert into public.role_permissions (business_id, role, permissions) values
  (tests.biz('a'), 'staff', '{"rentals": false, "clients": true, "payments.record": false}');
update public.business_memberships set permissions = '{"rentals": true, "payments.record": true}'
 where id = tests.id('a:m:agent');
select tests.cells('S3 override beats role row', 'agent-a', 'a',
  array['rentals', 'clients', 'payments.record', 'requests.decide', 'member']);
delete from public.role_permissions where business_id = tests.biz('a');
update public.business_memberships set permissions = null where business_id = tests.biz('a');

-- =============================================================================
-- S4 malformed data fails closed. 7 x 16 = 112
-- =============================================================================
update public.business_memberships set permissions = '[]' where id = tests.id('a:m:agent');
select tests.cells('S4 overrides not an object', 'agent-a', 'a', array['member']);

update public.business_memberships set permissions = 'null' where id = tests.id('a:m:agent');
select tests.cells('S4 JSON null overrides = none', 'agent-a', 'a', tests.pdr_defaults('staff'));

update public.business_memberships
   set permissions = '{"rentals": "true", "clients": 1, "requests.decide": null}'
 where id = tests.id('a:m:agent');
select tests.cells('S4 override values not true/false', 'agent-a', 'a', array['member']);
update public.business_memberships set permissions = null where id = tests.id('a:m:agent');

-- Any malformed role row of the business refuses manager AND staff (as authz.ts).
insert into public.role_permissions (business_id, role, permissions) values (tests.biz('a'), 'staff', '[]');
select tests.cells('S4 a role row not an object', 'agent-a', 'a', array['member']);
select tests.cells('S4 a role row not an object (other role too)', 'manager-a', 'a', array['manager', 'member']);
select tests.cells('S4 a role row not an object (owner unaffected)', 'owner-a', 'a', tests.pdr_defaults('owner'));
delete from public.role_permissions where business_id = tests.biz('a');

insert into public.role_permissions (business_id, role, permissions)
values (tests.biz('a'), 'manager', '{"rentals": "yes", "clients": true}');
select tests.cells('S4 role row value not true/false', 'manager-a', 'a', array['clients', 'manager', 'member']);
delete from public.role_permissions where business_id = tests.biz('a');

-- =============================================================================
-- S5 tenant rules. 11 x 16 = 176
-- =============================================================================
-- Owner with no membership row: owner_id fallback (one business only).
delete from public.business_memberships where id = tests.id('a:m:owner');
select tests.cells('S5 owner_id fallback', 'owner-a', 'a', tests.pdr_defaults('owner'));
select tests.cells('S5 owner_id fallback', 'owner-a', 'b', array[]::text[]);
-- ... owning two businesses and no membership: ambiguous -> refused everywhere.
update public.businesses set owner_id = tests.uid('owner-a') where id = tests.biz('b');
select tests.cells('S5 owner of two businesses, no membership', 'owner-a', 'a', array[]::text[]);
select tests.cells('S5 owner of two businesses, no membership', 'owner-a', 'b', array[]::text[]);
update public.businesses set owner_id = tests.uid('owner-b') where id = tests.biz('b');

-- A new member gets the role defaults; a member of two businesses is refused everywhere.
insert into public.business_memberships (business_id, user_id, role)
values (tests.biz('a'), tests.uid('outsider'), 'staff');
select tests.cells('S5 new staff member', 'outsider', 'a', tests.pdr_defaults('staff'));
select tests.cells('S5 new staff member, other business', 'outsider', 'b', array[]::text[]);
insert into public.business_memberships (business_id, user_id, role)
values (tests.biz('b'), tests.uid('outsider'), 'manager');
select tests.cells('S5 member of two businesses', 'outsider', 'a', array[]::text[]);
select tests.cells('S5 member of two businesses', 'outsider', 'b', array[]::text[]);

-- Removed member: nothing, from the next call on (no token caching).
delete from public.business_memberships where id = tests.id('b:m:agent');
select tests.cells('S5 removed member', 'agent-b', 'b', array[]::text[]);

-- The role comes from the membership row (not owner_id): promoted / demoted.
update public.business_memberships set role = 'owner' where id = tests.id('b:m:manager');
select tests.cells('S5 promoted to owner', 'manager-b', 'b', tests.pdr_defaults('owner'));
update public.business_memberships set role = 'staff' where id = tests.id('b:m:owner');
select tests.cells('S5 owner_id holder demoted to staff', 'owner-b', 'b', tests.pdr_defaults('staff'));

-- =============================================================================
-- S6 unknown permissions, signed out, anon, privileges, shape. 7 + 16 + 4 + 7 + 2 + 5 + 1 = 42
-- =============================================================================
-- Unknown or empty permission: no, even for an owner (manager-b was promoted to owner in S5).
select is(tests.hp('manager-b', 'b', u.perm), 'false', format('S6 unknown permission %s -> false (owner)', coalesce(u.perm, 'NULL')))
from (values (1, 'calendar'), (2, 'self'), (3, 'RENTALS'), (4, 'rentals '), (5, ''), (6, null)) u(n, perm)
order by u.n;
select is(tests.hp('manager-b', null, 'member'), 'false', 'S6 null business -> false');

-- Signed in as authenticated but no user id (auth.uid() is null): no. 16
select is(r.val, 'false', format('S6 no user id (authenticated, no sub) -> %s', k.perm))
from tests.known_perms() k
cross join lateral tests.probe('postgres', 'select set_config(''role'', ''authenticated'', true)',
  format('select public.has_perm(%L::uuid, %L)::text', tests.biz('b'), k.perm)) r
order by k.ord;

-- Not signed in (anon key): may not even call it (policies using it will be `to authenticated`).
select is(tests.hp('anon', 'a', 'member'), '42501', 'S6 anon cannot execute has_perm (permission denied)');
select is(tests.hp('anon', 'a', 'rentals'), '42501', 'S6 anon cannot execute has_perm (rentals)');
select ok(r.err = '42501', 'S6 anon cannot execute role_default_perms [' || tests.fmt(r) || ']')
from tests.probe('anon', 'select public.role_default_perms(''staff'')') r;
select ok(r.err is null, 'S6 authenticated can execute role_default_perms [' || tests.fmt(r) || ']')
from tests.probe('agent-b', 'select public.role_default_perms(''staff'')') r;

select ok(not has_function_privilege('anon', 'public.has_perm(uuid, text)', 'execute'), 'S6 privilege: anon has no EXECUTE on has_perm');
select ok(has_function_privilege('authenticated', 'public.has_perm(uuid, text)', 'execute'), 'S6 privilege: authenticated has EXECUTE on has_perm');
select ok(has_function_privilege('service_role', 'public.has_perm(uuid, text)', 'execute'), 'S6 privilege: service_role has EXECUTE on has_perm');
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) e
                       where p.oid = 'public.has_perm(uuid, text)'::regprocedure and e.grantee = 0),
  'S6 privilege: PUBLIC has no EXECUTE on has_perm');
select ok(not has_function_privilege('anon', 'public.role_default_perms(text)', 'execute'), 'S6 privilege: anon has no EXECUTE on role_default_perms');
select ok(has_function_privilege('authenticated', 'public.role_default_perms(text)', 'execute'), 'S6 privilege: authenticated has EXECUTE on role_default_perms');
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) e
                       where p.oid = 'public.role_default_perms(text)'::regprocedure and e.grantee = 0),
  'S6 privilege: PUBLIC has no EXECUTE on role_default_perms');

select is((select row(prosecdef, provolatile, proconfig)::text from pg_proc where oid = 'public.has_perm(uuid, text)'::regprocedure),
  row(true, 's'::"char", array['search_path=""'])::text,
  'S6 has_perm is SECURITY DEFINER, STABLE, search_path fixed to empty');
select is((select row(prosecdef, provolatile, proconfig)::text from pg_proc where oid = 'public.role_default_perms(text)'::regprocedure),
  row(false, 'i'::"char", array['search_path=""'])::text,
  'S6 role_default_perms is IMMUTABLE with a fixed search_path');

-- Built-in defaults in the database (also checked against permissions.ts by Vitest). 5
select is(public.role_default_perms('owner'),
  array['rentals', 'clients', 'cars', 'marketing', 'finance', 'website', 'settings',
        'payments.record', 'payments.refund', 'pricing.override', 'rentals.void', 'requests.decide', 'finance.write'],
  'S6 role_default_perms(owner)');
select is(public.role_default_perms('manager'),
  array['rentals', 'clients', 'cars', 'marketing', 'finance', 'website', 'settings',
        'payments.record', 'payments.refund', 'pricing.override', 'rentals.void', 'requests.decide', 'finance.write'],
  'S6 role_default_perms(manager)');
select is(public.role_default_perms('staff'), array['rentals', 'clients', 'payments.record', 'requests.decide'],
  'S6 role_default_perms(staff)');
select is(public.role_default_perms('guest'), array[]::text[], 'S6 role_default_perms(unknown role) is empty');
select is(public.role_default_perms(null), array[]::text[], 'S6 role_default_perms(null) is empty');

-- Membership look-up index (#67).
select is((select pg_get_indexdef(i.indexrelid) from pg_index i
            where i.indexrelid = to_regclass('public.business_memberships_user_id_idx')),
  'CREATE INDEX business_memberships_user_id_idx ON public.business_memberships USING btree (user_id)',
  'S6 index business_memberships(user_id) exists (#67)');

-- =============================================================================
-- S7 the migration changed NO existing policy (SEC-01b/01c are later PRs). 5
-- The blocking fingerprint F4 compares every policy with production's capture as
-- well; this pins the same set inside the test run.
-- BKG-01a (202612091300) adds two NEW tables with their own role-aware SELECT policies
-- (booking_requests, blocked_phones; tested in 060): they are left out here, so these pins
-- still mean "no EXISTING policy changed".
-- =============================================================================
set local search_path = "$user", public, extensions;
select is((select count(*)::int from pg_policies where schemaname = 'public'
              and tablename not in ('booking_requests', 'blocked_phones')), 44, 'S7 public still has 44 policies (outside the BKG-01a tables)');
select is((select count(*)::int from pg_policies where schemaname = 'storage'), 5, 'S7 storage still has 5 policies');
select is((select count(distinct tablename)::int from pg_policies where schemaname = 'public' and policyname = 'members_access'),
  16, 'S7 members_access still on the same 16 tables');
select is((select md5(string_agg(format('%s|%s|%s|%s|%s|%s|%s', tablename, policyname, permissive,
                                        array_to_string(roles, ','), cmd, coalesce(qual, '-'), coalesce(with_check, '-')),
                                 E'\n' order by tablename collate "C", policyname collate "C"))
             from pg_policies where schemaname = 'public' and tablename not in ('booking_requests', 'blocked_phones')),
  '28bb4d6f2ebe5927a954ae5dfe0492c6',
  'S7 every public policy (name, roles, command, USING, WITH CHECK) is byte-for-byte unchanged');
select is((select count(*)::int from pg_policies
            where tablename not in ('booking_requests', 'blocked_phones')
              and (coalesce(qual, '') ~ '(has_perm|role_default_perms)' or coalesce(with_check, '') ~ '(has_perm|role_default_perms)')),
  0, 'S7 no existing policy uses has_perm or role_default_perms yet (BKG-01a''s new tables do, by design)');

select * from finish();
rollback;
