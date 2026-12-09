-- PAY-02 (PR 3.9) · migration 202612101300_pay02_recorded_by.sql · plan M1-step3-plan.md row 3.9, §4.5
-- payments.created_by / deposit_transactions.created_by: default auth.uid(), FK auth.users on delete set null.
--   P1 shape: column type, nullable, default, FK definition, comment
--   P2 old rows stay "unknown" (seed rows were written before/without a login -> NULL)
--   P3 a signed-in insert records the signed-in person (owner, manager, agent; both tables)
--   P4 no login (service role, SQL editor/postgres) -> NULL; an explicit value is kept
--   P5 FK: a made-up id is refused; deleting the login sets NULL, the money line stays
--   P6 known limit pinned (closed by SEC-01b/01c): a member can name someone else explicitly
--   P7 nothing else changed: policies byte-for-byte, no trigger/index on the two tables, RLS unchanged
-- Requires the seed: supabase/tests-seed/*.sql. Everything below is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(39);

-- ---- helper (exists only inside this transaction) -----------------------------
-- Insert ONE money line into business A's closed rental as p_actor ('postgres',
-- 'service_role', 'anon' or a test label), optionally with an explicit created_by,
-- and return the stored created_by ('NULL' if empty) or 'ERR:<SQLSTATE>'. Always rolled back.
create function tests.pay02_ins(p_actor text, p_table text, p_explicit uuid default null)
returns text language plpgsql as $$
declare
  v   text;
  cols text := case p_table when 'payments' then 'business_id, rental_id, amount_cents, kind, method'
                            else 'business_id, rental_id, kind, amount_cents, reason' end;
  vals text := case p_table when 'payments' then format('%L, %L, 100, ''payment'', ''cash''', tests.biz('a'), tests.id('a:rental:closed'))
                            else format('%L, %L, ''return'', 100, ''pay02 test''', tests.biz('a'), tests.id('a:rental:closed')) end;
begin
  if p_explicit is not null then
    cols := cols || ', created_by';
    vals := vals || format(', %L', p_explicit);
  end if;
  begin
    if p_actor = 'service_role' then
      perform set_config('role', 'service_role', true);
    elsif p_actor = 'anon' then
      perform tests.act_as_anon();
    elsif p_actor <> 'postgres' then
      perform tests.act_as(p_actor);
    end if;
    execute format('insert into public.%I (%s) values (%s) returning coalesce(created_by::text, ''NULL'')', p_table, cols, vals)
      into v;
    raise exception using errcode = 'TPRB0', message = 'tests.pay02_ins rollback';
  exception
    when sqlstate 'TPRB0' then null;
    when others then v := 'ERR:' || sqlstate;
  end;
  perform tests.reset();
  return v;
end $$;

-- =============================================================================
-- P1 shape. 2 tables x 4 = 8
-- =============================================================================
select is(format_type(a.atttypid, a.atttypmod) || '|' || (not a.attnotnull)::text || '|' || pg_get_expr(d.adbin, d.adrelid),
          'uuid|true|auth.uid()',
          format('P1 %s.created_by: uuid, nullable, default auth.uid()', c.relname))
from pg_class c
join pg_attribute a on a.attrelid = c.oid and a.attname = 'created_by' and not a.attisdropped
left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
where c.oid in ('public.payments'::regclass, 'public.deposit_transactions'::regclass)
order by c.relname;

select is((select pg_get_constraintdef(k.oid) from pg_constraint k
            where k.conrelid = format('public.%I', t)::regclass and k.conname = t || '_created_by_fkey'),
          'FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL',
          format('P1 %s_created_by_fkey -> auth.users(id) on delete set null', t))
from unnest(array['deposit_transactions', 'payments']) t;

select is((select count(*)::int from pg_constraint k
            where k.conrelid = format('public.%I', t)::regclass and k.contype = 'f'
              and k.conkey = array[(select attnum from pg_attribute where attrelid = format('public.%I', t)::regclass and attname = 'created_by')]),
          1, format('P1 %s.created_by has exactly one foreign key', t))
from unnest(array['deposit_transactions', 'payments']) t;

select ok(col_description(format('public.%I', t)::regclass,
            (select attnum from pg_attribute where attrelid = format('public.%I', t)::regclass and attname = 'created_by')::int) like 'PAY-02:%',
          format('P1 %s.created_by has its PAY-02 comment', t))
from unnest(array['deposit_transactions', 'payments']) t;

-- =============================================================================
-- P2 existing rows untouched: NULL = unknown. 2
-- =============================================================================
select is((select count(*)::int from public.payments where created_by is not null), 0,
  'P2 payments written before PAY-02 / without a login keep created_by NULL (no back-fill)');
select is((select count(*)::int from public.deposit_transactions where created_by is not null), 0,
  'P2 deposit_transactions written before PAY-02 / without a login keep created_by NULL');

-- =============================================================================
-- P3 signed-in inserts record the signed-in person. 3 actors x 2 tables = 6
-- =============================================================================
select is(tests.pay02_ins(a.actor, t.tbl), tests.uid(a.actor)::text,
          format('P3 %s inserts into %s -> created_by = their own id', a.actor, t.tbl))
from (values (1, 'owner-a'), (2, 'manager-a'), (3, 'agent-a')) a(n, actor)
cross join (values ('payments'), ('deposit_transactions')) t(tbl)
order by a.n, t.tbl;

-- =============================================================================
-- P4 no login -> NULL; explicit value (server code with the service key) kept. 2 x 3 = 6
-- =============================================================================
select is(tests.pay02_ins('service_role', t), 'NULL', format('P4 service role inserts into %s -> created_by NULL (unknown)', t))
from unnest(array['deposit_transactions', 'payments']) t;
select is(tests.pay02_ins('postgres', t), 'NULL', format('P4 SQL editor (postgres, no login) inserts into %s -> created_by NULL', t))
from unnest(array['deposit_transactions', 'payments']) t;
select is(tests.pay02_ins('service_role', t, tests.uid('agent-a')), tests.uid('agent-a')::text,
          format('P4 service role passing created_by explicitly into %s -> kept', t))
from unnest(array['deposit_transactions', 'payments']) t;

-- =============================================================================
-- P5 FK behaviour. 2 + 7 = 9
-- =============================================================================
select is(tests.pay02_ins('postgres', t, '00000000-0000-4000-a000-00000000dead'::uuid), 'ERR:23503',
          format('P5 %s: created_by that is not a real login -> refused (23503)', t))
from unnest(array['deposit_transactions', 'payments']) t;

-- A temporary login (exists only in this transaction) records one line in each table, then is deleted.
insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values (tests.id('pay02:temp-user'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'pay02-temp@example.test', '{}'::jsonb, '{}'::jsonb, now(), now());
insert into public.payments (id, business_id, rental_id, amount_cents, kind, method, created_by)
values (tests.id('pay02:pay'), tests.biz('a'), tests.id('a:rental:closed'), 1234, 'payment', 'cash', tests.id('pay02:temp-user'));
insert into public.deposit_transactions (id, business_id, rental_id, kind, amount_cents, reason, created_by)
values (tests.id('pay02:dep'), tests.biz('a'), tests.id('a:rental:closed'), 'deduction', 4321, 'pay02 test', tests.id('pay02:temp-user'));

select is((select created_by from public.payments where id = tests.id('pay02:pay')), tests.id('pay02:temp-user'),
  'P5 before: the payment names the temporary login');
delete from auth.users where id = tests.id('pay02:temp-user');
select is((select count(*)::int from auth.users where id = tests.id('pay02:temp-user')), 0,
  'P5 deleting a login that recorded money lines is NOT blocked');
select is((select count(*)::int from public.payments where id = tests.id('pay02:pay')), 1,
  'P5 after: the payment line still exists');
select is((select amount_cents from public.payments where id = tests.id('pay02:pay') and created_by is null), 1234,
  'P5 after: same amount, created_by now NULL (unknown)');
select is((select count(*)::int from public.deposit_transactions where id = tests.id('pay02:dep')), 1,
  'P5 after: the deposit line still exists');
select is((select amount_cents from public.deposit_transactions where id = tests.id('pay02:dep') and created_by is null), 4321,
  'P5 after: same amount, created_by now NULL (unknown)');
select is((select count(*)::int from public.payments where created_by is not null)
          + (select count(*)::int from public.deposit_transactions where created_by is not null), 0,
  'P5 after: no other line was touched');

-- =============================================================================
-- P6 KNOWN LIMIT (SEC-01b/01c closes it; flip then): a member may send created_by
-- explicitly and name another person. The app never does (Vitest pins that). 2
-- =============================================================================
select is(tests.pay02_ins('agent-a', t, tests.uid('owner-a')), tests.uid('owner-a')::text,
          format('P6 known limit: agent-a can still name owner-a on a %s line (closed by SEC-01b/01c)', t))
from unnest(array['deposit_transactions', 'payments']) t;

-- =============================================================================
-- P7 nothing else changed. 6
-- =============================================================================
set local search_path = "$user", public, extensions;
select is((select md5(string_agg(format('%s|%s|%s|%s|%s|%s|%s', tablename, policyname, permissive,
                                        array_to_string(roles, ','), cmd, coalesce(qual, '-'), coalesce(with_check, '-')),
                                 E'\n' order by tablename collate "C", policyname collate "C"))
             from pg_policies where schemaname = 'public' and tablename not in ('booking_requests', 'blocked_phones')),
  '28bb4d6f2ebe5927a954ae5dfe0492c6',
  'P7 every public policy (outside the BKG-01a tables) is byte-for-byte unchanged (same pin as 040 S7)');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename in ('payments', 'deposit_transactions')), 4,
  'P7 payments/deposit_transactions still have exactly their 4 policies');
select is((select count(*)::int from pg_trigger where not tgisinternal
             and tgrelid in ('public.payments'::regclass, 'public.deposit_transactions'::regclass)), 0,
  'P7 no trigger on payments/deposit_transactions');
select is((select count(*)::int from pg_index
             where indrelid in ('public.payments'::regclass, 'public.deposit_transactions'::regclass)), 5,
  'P7 no new index (payments 2, deposit_transactions 3)');
select is((select string_agg(relname || ':' || relrowsecurity::text, ',' order by relname)
             from pg_class where oid in ('public.payments'::regclass, 'public.deposit_transactions'::regclass)),
  'deposit_transactions:true,payments:true', 'P7 RLS still on for both tables');
select is((select count(*)::int from pg_attribute
             where attrelid in ('public.payments'::regclass, 'public.deposit_transactions'::regclass)
               and attnum > 0 and not attisdropped), 17,
  'P7 exactly one new column per table (payments 9, deposit_transactions 8)');

select * from finish();
rollback;
