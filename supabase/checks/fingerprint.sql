-- =============================================================================
-- supabase/checks/fingerprint.sql
-- Backlog: FND-01 · ADR-0001 (Amendment 2026-12-05) · Plan: docs/engineering/plans/M1-step2-plan.md §2.3
-- Owner: Backend (S2) · Founder guide: docs/engineering/runbooks/FND-01-capture-fingerprint.md
-- =============================================================================
--
-- PURPOSE
--   Seven read-only catalog queries (F1-F7) that describe the STRUCTURE of the
--   database: tables, columns, constraints, indexes, guard rules (RLS policies),
--   functions, views, triggers, privileges, extensions, types, storage buckets.
--   Production's output becomes supabase/checks/expected/production-<date>/F1..F7.csv.
--   CI rebuilds an empty Postgres 17 from supabase/migrations/, runs the same
--   seven queries and diffs the output. The baseline is accepted only when the
--   diff is empty (or every difference is on the reviewed allow-list).
--
-- SAFETY (QA checks this the same way as Q0-Q21)
--   * Every query is a single WITH ... SELECT. Nothing is written, nothing is
--     changed, no session setting is touched, no side-effecting function is called.
--   * Catalog only: pg_catalog tables/views, plus storage.buckets (bucket SETTINGS
--     only: id, name, public, size limit, MIME types; never the owner column).
--     No business table is read. No auth.* table is read. storage.objects is not read.
--   * Every free-text definition (column defaults, constraint/index/policy
--     expressions, function/view/trigger definitions, type details) passes
--     through the same redaction as Q8, extended:
--        connection strings   -> <scheme>://<REDACTED_CONN>
--        URLs                 -> scheme://host/<REDACTED_PATH>   (host kept, path/query/userinfo dropped)
--        JWTs (eyJ...)        -> <REDACTED_JWT>
--        bearer/apikey/secret/token/password/key followed by a 16+ char value -> <REDACTED>
--        e-mail addresses     -> <REDACTED_EMAIL>
--        UUID literals        -> <REDACTED_UUID>
--     CI runs the identical text, so redaction is symmetrical and never causes a
--     diff by itself. If a redaction marker shows up in production's output, the
--     baseline needs a decision (placeholder or fix-forward) - see the S2 report.
--
-- DETERMINISM (so the output can be diffed line by line)
--   * Every value is text and never NULL (NULL -> '-'); no OIDs, no timestamps,
--     no sizes, no row counts of business data, no sequence current values.
--   * Definitions are whitespace-collapsed (runs of whitespace -> one space).
--   * Column position is renumbered 1..n (dropped columns leave gaps in attnum).
--   * Privileges ignore the grantor and are sorted; ACL arrays never printed raw.
--   * Every ORDER BY on text uses COLLATE "C" (hosted and local images may use
--     different default collations).
--   * pg_get_*def / format_type / regprocedure qualify names according to the
--     current search_path. F7 prints it (kind = 'session'); CI must run with the
--     SAME search_path, e.g. PGOPTIONS="-c search_path=<value from F7>".
--   * Each query ends with an explicit LIMIT far above the expected row count
--     (so the SQL editor does not apply its own) and one final marker row
--     '~END Fn' with the number of rows above it. A file without that last row
--     was cut off.
--
-- HOW TO RUN
--   Founder (Supabase SQL editor): one section at a time, from its START line to
--   its END line, each in a NEW query; download each result as CSV (F1.csv ... F7.csv).
--   CI (later, scripts/db/compare-fingerprint.mjs + .github/workflows/db.yml):
--   split this file on the START/END marker lines and run each section with
--   psql -X --csv -v ON_ERROR_STOP=1 -f <section> > Fn.csv. Compare as PARSED CSV
--   (Supabase and psql may quote fields differently), not raw bytes.
--
-- VERIFICATION / ROLLBACK
--   Read-only: nothing to verify or roll back. Postgres 17.
-- =============================================================================


-- >>> F1 START: select from here ---------------------------------------------
-- F1. Tables, columns and sequences in schema public. Read-only.
with rel as (
  select c.oid, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity,
         c.relpersistence, c.relreplident, c.reloptions
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'p', 'f')
    and not exists (select 1 from pg_catalog.pg_depend d
                    where d.classid = 'pg_catalog.pg_class'::regclass
                      and d.objid = c.oid and d.deptype = 'e')
),
items as (
  select r.relname::text as table_name,
         0 as item_no,
         '(table)' as item,
         case r.relkind when 'r' then 'table' when 'p' then 'partitioned table'
                        else 'foreign table' end as kind,
         '-' as data_type,
         '-' as not_null,
         null::text as default_value,
         '-' as identity_kind,
         '-' as generated_kind,
         'rls_enabled=' || r.relrowsecurity::text
           || '; rls_forced=' || r.relforcerowsecurity::text
           || '; persistence=' || r.relpersistence::text
           || '; replica_identity=' || r.relreplident::text
           || '; options=' || coalesce(r.reloptions::text, '-') as details
  from rel r
  union all
  select r.relname::text,
         (row_number() over (partition by r.oid order by a.attnum))::int,
         a.attname::text,
         'column',
         pg_catalog.format_type(a.atttypid, a.atttypmod),
         a.attnotnull::text,
         pg_catalog.pg_get_expr(ad.adbin, ad.adrelid),
         case a.attidentity when 'a' then 'always' when 'd' then 'by default' else '-' end,
         case a.attgenerated when 's' then 'stored' else '-' end,
         case when a.attcollation <> 0 and a.attcollation <> t.typcollation
              then 'collation=' || co.collname::text else '-' end
  from rel r
  join pg_catalog.pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
  join pg_catalog.pg_type t on t.oid = a.atttypid
  left join pg_catalog.pg_attrdef ad on ad.adrelid = a.attrelid and ad.adnum = a.attnum
  left join pg_catalog.pg_collation co on co.oid = a.attcollation
  union all
  select s.relname::text,
         0,
         '(sequence)',
         'sequence',
         pg_catalog.format_type(q.seqtypid, null),
         '-',
         null::text,
         '-',
         '-',
         'start=' || q.seqstart::text || '; increment=' || q.seqincrement::text
           || '; min=' || q.seqmin::text || '; max=' || q.seqmax::text
           || '; cache=' || q.seqcache::text || '; cycle=' || q.seqcycle::text
           || '; owned_by=' || coalesce(ot.relname::text || '.' || oa.attname::text, '-')
  from pg_catalog.pg_class s
  join pg_catalog.pg_namespace n on n.oid = s.relnamespace and n.nspname = 'public'
  join pg_catalog.pg_sequence q on q.seqrelid = s.oid
  left join pg_catalog.pg_depend d on d.classid = 'pg_catalog.pg_class'::regclass and d.objid = s.oid
        and d.refclassid = 'pg_catalog.pg_class'::regclass and d.deptype in ('a', 'i')
  left join pg_catalog.pg_class ot on ot.oid = d.refobjid
  left join pg_catalog.pg_attribute oa on oa.attrelid = d.refobjid and oa.attnum = d.refobjsubid
  where s.relkind = 'S'
),
result_rows as (
  select 0 as is_end, table_name, item_no, item, kind, data_type, not_null,
         coalesce(
           regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
             btrim(regexp_replace(default_value, '\s+', ' ', 'g')),
             '(postgres(ql)?|mysql|redis|mongodb(\+srv)?)://[^\s''"]*', '\1://<REDACTED_CONN>', 'gi'),
             '(https?://)([^/\s''"@]*@)?([A-Za-z0-9.\-]+)[^\s''"]*', '\1\3/<REDACTED_PATH>', 'gi'),
             'eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+', '<REDACTED_JWT>', 'g'),
             '(bearer|apikey|api_key|api-key|secret|token|password|passwd|pwd|key)([\s:=''"]{1,6})[A-Za-z0-9_\-\.\+/=]{16,}', '\1\2<REDACTED>', 'gi'),
             '[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}', '<REDACTED_EMAIL>', 'g'),
             '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}', '<REDACTED_UUID>', 'g'),
           '-') as default_value,
         identity_kind, generated_kind, details
  from items
  union all
  select 1, '~END F1', 0, '-', '-', '-', '-', '-', '-', '-',
         'rows=' || (select count(*) from items)::text
)
select table_name, item_no, item, kind, data_type, not_null, default_value,
       identity_kind, generated_kind, details
from result_rows
order by is_end, table_name collate "C", item_no, item collate "C", kind collate "C"
limit 100000;
-- <<< F1 END: select up to here ------------------------------------------------


-- >>> F2 START: select from here ---------------------------------------------
-- F2. Constraints in schema public (primary/foreign/unique/check/exclusion,
-- including domain constraints). Read-only.
with cons as (
  select coalesce(cl.relname::text, 'domain ' || ty.typname::text) as table_name,
         c.conname::text as constraint_name,
         case c.contype when 'p' then 'primary key' when 'u' then 'unique'
                        when 'f' then 'foreign key' when 'c' then 'check'
                        when 'x' then 'exclusion' when 't' then 'constraint trigger'
                        else c.contype::text end as constraint_type,
         pg_catalog.pg_get_constraintdef(c.oid, true) as definition,
         c.condeferrable::text as is_deferrable,
         c.condeferred::text as is_deferred,
         c.convalidated::text as is_validated
  from pg_catalog.pg_constraint c
  left join pg_catalog.pg_class cl on cl.oid = c.conrelid
  left join pg_catalog.pg_type ty on ty.oid = c.contypid
  where c.connamespace = 'public'::regnamespace
),
result_rows as (
  select 0 as is_end, table_name, constraint_name, constraint_type,
         coalesce(
           regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
             btrim(regexp_replace(definition, '\s+', ' ', 'g')),
             '(postgres(ql)?|mysql|redis|mongodb(\+srv)?)://[^\s''"]*', '\1://<REDACTED_CONN>', 'gi'),
             '(https?://)([^/\s''"@]*@)?([A-Za-z0-9.\-]+)[^\s''"]*', '\1\3/<REDACTED_PATH>', 'gi'),
             'eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+', '<REDACTED_JWT>', 'g'),
             '(bearer|apikey|api_key|api-key|secret|token|password|passwd|pwd|key)([\s:=''"]{1,6})[A-Za-z0-9_\-\.\+/=]{16,}', '\1\2<REDACTED>', 'gi'),
             '[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}', '<REDACTED_EMAIL>', 'g'),
             '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}', '<REDACTED_UUID>', 'g'),
           '-') as definition,
         is_deferrable, is_deferred, is_validated
  from cons
  union all
  select 1, '~END F2', '-', '-', 'rows=' || (select count(*) from cons)::text, '-', '-', '-'
)
select table_name, constraint_name, constraint_type, definition,
       is_deferrable, is_deferred, is_validated
from result_rows
order by is_end, table_name collate "C", constraint_name collate "C"
limit 100000;
-- <<< F2 END: select up to here ------------------------------------------------


-- >>> F3 START: select from here ---------------------------------------------
-- F3. Indexes on tables in schema public (including those behind primary keys,
-- unique and exclusion constraints). Read-only.
with idx as (
  select t.relname::text as table_name,
         i.relname::text as index_name,
         pg_catalog.pg_get_indexdef(i.oid) as definition,
         x.indisvalid::text as is_valid
  from pg_catalog.pg_index x
  join pg_catalog.pg_class i on i.oid = x.indexrelid
  join pg_catalog.pg_class t on t.oid = x.indrelid
  join pg_catalog.pg_namespace n on n.oid = t.relnamespace
  where n.nspname = 'public'
),
result_rows as (
  select 0 as is_end, table_name, index_name,
         coalesce(
           regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
             btrim(regexp_replace(definition, '\s+', ' ', 'g')),
             '(postgres(ql)?|mysql|redis|mongodb(\+srv)?)://[^\s''"]*', '\1://<REDACTED_CONN>', 'gi'),
             '(https?://)([^/\s''"@]*@)?([A-Za-z0-9.\-]+)[^\s''"]*', '\1\3/<REDACTED_PATH>', 'gi'),
             'eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+', '<REDACTED_JWT>', 'g'),
             '(bearer|apikey|api_key|api-key|secret|token|password|passwd|pwd|key)([\s:=''"]{1,6})[A-Za-z0-9_\-\.\+/=]{16,}', '\1\2<REDACTED>', 'gi'),
             '[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}', '<REDACTED_EMAIL>', 'g'),
             '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}', '<REDACTED_UUID>', 'g'),
           '-') as definition,
         is_valid
  from idx
  union all
  select 1, '~END F3', '-', 'rows=' || (select count(*) from idx)::text, '-'
)
select table_name, index_name, definition, is_valid
from result_rows
order by is_end, table_name collate "C", index_name collate "C"
limit 100000;
-- <<< F3 END: select up to here ------------------------------------------------


-- >>> F4 START: select from here ---------------------------------------------
-- F4. Guard rules (row-level security policies) in schemas public and storage.
-- Same source as Q5, re-run after step 1. Read-only.
with pol as (
  select p.schemaname::text as schema_name,
         p.tablename::text as table_name,
         p.policyname::text as policy_name,
         p.permissive::text as permissive,
         array_to_string(p.roles, ',') as roles,
         p.cmd::text as command,
         p.qual as using_expr,
         p.with_check as check_expr
  from pg_catalog.pg_policies p
  where p.schemaname in ('public', 'storage')
),
result_rows as (
  select 0 as is_end, schema_name, table_name, policy_name, permissive, roles, command,
         coalesce(
           regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
             btrim(regexp_replace(using_expr, '\s+', ' ', 'g')),
             '(postgres(ql)?|mysql|redis|mongodb(\+srv)?)://[^\s''"]*', '\1://<REDACTED_CONN>', 'gi'),
             '(https?://)([^/\s''"@]*@)?([A-Za-z0-9.\-]+)[^\s''"]*', '\1\3/<REDACTED_PATH>', 'gi'),
             'eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+', '<REDACTED_JWT>', 'g'),
             '(bearer|apikey|api_key|api-key|secret|token|password|passwd|pwd|key)([\s:=''"]{1,6})[A-Za-z0-9_\-\.\+/=]{16,}', '\1\2<REDACTED>', 'gi'),
             '[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}', '<REDACTED_EMAIL>', 'g'),
             '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}', '<REDACTED_UUID>', 'g'),
           '-') as using_expr,
         coalesce(
           regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
             btrim(regexp_replace(check_expr, '\s+', ' ', 'g')),
             '(postgres(ql)?|mysql|redis|mongodb(\+srv)?)://[^\s''"]*', '\1://<REDACTED_CONN>', 'gi'),
             '(https?://)([^/\s''"@]*@)?([A-Za-z0-9.\-]+)[^\s''"]*', '\1\3/<REDACTED_PATH>', 'gi'),
             'eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+', '<REDACTED_JWT>', 'g'),
             '(bearer|apikey|api_key|api-key|secret|token|password|passwd|pwd|key)([\s:=''"]{1,6})[A-Za-z0-9_\-\.\+/=]{16,}', '\1\2<REDACTED>', 'gi'),
             '[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}', '<REDACTED_EMAIL>', 'g'),
             '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}', '<REDACTED_UUID>', 'g'),
           '-') as check_expr
  from pol
  union all
  select 1, '~END F4', '-', '-', '-', '-', '-', 'rows=' || (select count(*) from pol)::text, '-'
)
select schema_name, table_name, policy_name, permissive, roles, command, using_expr, check_expr
from result_rows
order by is_end, schema_name collate "C", table_name collate "C", policy_name collate "C"
limit 100000;
-- <<< F4 END: select up to here ------------------------------------------------


-- >>> F5 START: select from here ---------------------------------------------
-- F5. Code objects: functions in schema public (not those belonging to an
-- extension), views in public, triggers in every non-system schema (including
-- auth and storage), event triggers. Read-only.
with code as (
  select 'function' as kind,
         n.nspname::text as schema_name,
         p.proname::text as object_name,
         pg_catalog.pg_get_function_identity_arguments(p.oid) as target,
         'type=' || case p.prokind when 'f' then 'function' when 'p' then 'procedure'
                                   when 'a' then 'aggregate' when 'w' then 'window'
                                   else p.prokind::text end
           || '; language=' || l.lanname::text
           || '; returns=' || coalesce(pg_catalog.pg_get_function_result(p.oid), '-')
           || '; security_definer=' || p.prosecdef::text
           || '; volatility=' || p.provolatile::text
           || '; strict=' || p.proisstrict::text
           || '; leakproof=' || p.proleakproof::text
           || '; parallel=' || p.proparallel::text
           || '; config=' || coalesce(array_to_string(p.proconfig, ','), '-')
           || '; owner=' || pg_catalog.pg_get_userbyid(p.proowner)::text as attributes,
         case when p.prokind in ('f', 'p') then pg_catalog.pg_get_functiondef(p.oid)
              else '-' end as definition
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  join pg_catalog.pg_language l on l.oid = p.prolang
  where n.nspname = 'public'
    and not exists (select 1 from pg_catalog.pg_depend d
                    where d.classid = 'pg_catalog.pg_proc'::regclass
                      and d.objid = p.oid and d.deptype = 'e')
  union all
  select case c.relkind when 'v' then 'view' else 'materialized view' end,
         n.nspname::text,
         c.relname::text,
         '-',
         'options=' || coalesce(c.reloptions::text, '-')
           || '; owner=' || pg_catalog.pg_get_userbyid(c.relowner)::text,
         pg_catalog.pg_get_viewdef(c.oid, true)
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('v', 'm')
    and not exists (select 1 from pg_catalog.pg_depend d
                    where d.classid = 'pg_catalog.pg_class'::regclass
                      and d.objid = c.oid and d.deptype = 'e')
  union all
  select 'trigger',
         n.nspname::text,
         tg.tgname::text,
         c.relname::text,
         'enabled=' || tg.tgenabled::text,
         pg_catalog.pg_get_triggerdef(tg.oid, true)
  from pg_catalog.pg_trigger tg
  join pg_catalog.pg_class c on c.oid = tg.tgrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where not tg.tgisinternal
    and n.nspname not in ('pg_catalog', 'information_schema')
    and n.nspname not like 'pg\_toast%'
    and n.nspname not like 'pg\_temp%'
  union all
  select 'event trigger',
         '-',
         e.evtname::text,
         e.evtevent::text,
         'enabled=' || e.evtenabled::text
           || '; function=' || e.evtfoid::regprocedure::text
           || '; tags=' || coalesce(array_to_string(e.evttags, ','), '-')
           || '; owner=' || pg_catalog.pg_get_userbyid(e.evtowner)::text,
         '-'
  from pg_catalog.pg_event_trigger e
),
result_rows as (
  select 0 as is_end, kind, schema_name, object_name, target, attributes,
         coalesce(
           regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
             btrim(regexp_replace(definition, '\s+', ' ', 'g')),
             '(postgres(ql)?|mysql|redis|mongodb(\+srv)?)://[^\s''"]*', '\1://<REDACTED_CONN>', 'gi'),
             '(https?://)([^/\s''"@]*@)?([A-Za-z0-9.\-]+)[^\s''"]*', '\1\3/<REDACTED_PATH>', 'gi'),
             'eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+', '<REDACTED_JWT>', 'g'),
             '(bearer|apikey|api_key|api-key|secret|token|password|passwd|pwd|key)([\s:=''"]{1,6})[A-Za-z0-9_\-\.\+/=]{16,}', '\1\2<REDACTED>', 'gi'),
             '[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}', '<REDACTED_EMAIL>', 'g'),
             '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}', '<REDACTED_UUID>', 'g'),
           '-') as definition
  from code
  union all
  select 1, '~END F5', '-', '-', '-', 'rows=' || (select count(*) from code)::text, '-'
)
select kind, schema_name, object_name, target, attributes, definition
from result_rows
order by is_end, kind collate "C", schema_name collate "C", object_name collate "C",
         target collate "C"
limit 100000;
-- <<< F5 END: select up to here ------------------------------------------------


-- >>> F6 START: select from here ---------------------------------------------
-- F6. Who may use what: privileges on schema public, its tables, views,
-- sequences, columns and functions (not those belonging to an extension), and
-- the default privileges for new objects. Who handed a right out is ignored;
-- '*' = may pass the right on. Read-only.
with objs as (
  select 'schema' as object_type,
         n.nspname::text as schema_name,
         n.nspname::text as object_name,
         pg_catalog.pg_get_userbyid(n.nspowner)::text as owner,
         coalesce(n.nspacl, pg_catalog.acldefault('n', n.nspowner)) as acl
  from pg_catalog.pg_namespace n
  where n.nspname = 'public'
  union all
  select case c.relkind when 'r' then 'table' when 'p' then 'partitioned table'
                        when 'v' then 'view' when 'm' then 'materialized view'
                        when 'S' then 'sequence' else 'foreign table' end,
         n.nspname::text,
         c.relname::text,
         pg_catalog.pg_get_userbyid(c.relowner)::text,
         coalesce(c.relacl, pg_catalog.acldefault(
                    (case when c.relkind = 'S' then 's' else 'r' end)::"char", c.relowner))
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    and not exists (select 1 from pg_catalog.pg_depend d
                    where d.classid = 'pg_catalog.pg_class'::regclass
                      and d.objid = c.oid and d.deptype = 'e')
  union all
  select 'column',
         n.nspname::text,
         c.relname::text || '.' || a.attname::text,
         pg_catalog.pg_get_userbyid(c.relowner)::text,
         a.attacl
  from pg_catalog.pg_attribute a
  join pg_catalog.pg_class c on c.oid = a.attrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and a.attnum > 0 and not a.attisdropped
    and a.attacl is not null
  union all
  select case p.prokind when 'p' then 'procedure' else 'function' end,
         n.nspname::text,
         p.proname::text || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')',
         pg_catalog.pg_get_userbyid(p.proowner)::text,
         coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and not exists (select 1 from pg_catalog.pg_depend d
                    where d.classid = 'pg_catalog.pg_proc'::regclass
                      and d.objid = p.oid and d.deptype = 'e')
  union all
  select 'default privileges for new '
           || case da.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences'
                                    when 'f' then 'functions' when 'T' then 'types'
                                    when 'n' then 'schemas' else da.defaclobjtype::text end,
         coalesce(dn.nspname::text, '(all schemas)'),
         'objects made by ' || pg_catalog.pg_get_userbyid(da.defaclrole)::text,
         '-',
         da.defaclacl
  from pg_catalog.pg_default_acl da
  left join pg_catalog.pg_namespace dn on dn.oid = da.defaclnamespace
  where da.defaclnamespace = 0 or dn.nspname = 'public'
),
entries as (
  select distinct o.object_type, o.schema_name, o.object_name, o.owner,
         case when e.to_role = 0 then 'PUBLIC'
              else pg_catalog.pg_get_userbyid(e.to_role)::text end as role_name,
         e.priv,
         e.with_option
  from objs o
  left join lateral pg_catalog.aclexplode(o.acl) as e(by_role, to_role, priv, with_option) on true
),
per_role as (
  select object_type, schema_name, object_name, owner, role_name,
         string_agg(priv || case when with_option then '*' else '' end, ','
                    order by priv collate "C") as privs
  from entries
  group by object_type, schema_name, object_name, owner, role_name
),
per_object as (
  select object_type, schema_name, object_name, owner,
         coalesce(string_agg(role_name || '=' || privs, '; ' order by role_name collate "C"),
                  '(none)') as privileges
  from per_role
  group by object_type, schema_name, object_name, owner
),
result_rows as (
  select 0 as is_end, object_type, schema_name, object_name, owner, privileges
  from per_object
  union all
  select 1, '~END F6', '-', '-', '-', 'rows=' || (select count(*) from per_object)::text
)
select object_type, schema_name, object_name, owner, privileges
from result_rows
order by is_end, object_type collate "C", schema_name collate "C", object_name collate "C"
limit 100000;
-- <<< F6 END: select up to here ------------------------------------------------


-- >>> F7 START: select from here ---------------------------------------------
-- F7. Platform: session settings that affect how names are printed, schemas,
-- extensions, custom types in public, storage bucket settings, realtime
-- publications. Read-only.
with platform as (
  select 'session' as kind,
         '-' as schema_name,
         'settings' as name,
         'server_major=' || (current_setting('server_version_num')::int / 10000)::text
           || '; user=' || current_user::text
           || '; search_path=' || current_setting('search_path') as details
  union all
  select 'schema', n.nspname::text, n.nspname::text,
         'owner=' || pg_catalog.pg_get_userbyid(n.nspowner)::text
  from pg_catalog.pg_namespace n
  where n.nspname not like 'pg\_%' and n.nspname <> 'information_schema'
  union all
  select 'extension', n.nspname::text, e.extname::text,
         'version=' || e.extversion::text || '; relocatable=' || e.extrelocatable::text
  from pg_catalog.pg_extension e
  join pg_catalog.pg_namespace n on n.oid = e.extnamespace
  union all
  select case t.typtype when 'e' then 'type: enum' when 'd' then 'type: domain'
                        when 'c' then 'type: composite' when 'r' then 'type: range'
                        else 'type: base' end,
         n.nspname::text,
         t.typname::text,
         case t.typtype
           when 'e' then 'labels=' || coalesce((select string_agg(en.enumlabel::text, ',' order by en.enumsortorder)
                                                from pg_catalog.pg_enum en where en.enumtypid = t.oid), '-')
           when 'd' then 'base=' || pg_catalog.format_type(t.typbasetype, t.typtypmod)
                         || '; not_null=' || t.typnotnull::text
                         || '; default=' || coalesce(t.typdefault, '-')
           when 'c' then 'attributes=' || coalesce((select string_agg(a.attname::text || ' '
                                                       || pg_catalog.format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum)
                                                    from pg_catalog.pg_attribute a
                                                    where a.attrelid = t.typrelid and a.attnum > 0
                                                      and not a.attisdropped), '-')
           when 'r' then 'subtype=' || coalesce((select pg_catalog.format_type(rg.rngsubtype, null)
                                                 from pg_catalog.pg_range rg where rg.rngtypid = t.oid), '-')
           else '-' end
  from pg_catalog.pg_type t
  join pg_catalog.pg_namespace n on n.oid = t.typnamespace
  where n.nspname = 'public'
    and t.typtype in ('b', 'c', 'd', 'e', 'r')
    and t.typcategory <> 'A'
    and (t.typrelid = 0
         or exists (select 1 from pg_catalog.pg_class tc where tc.oid = t.typrelid and tc.relkind = 'c'))
    and not exists (select 1 from pg_catalog.pg_depend d
                    where d.classid = 'pg_catalog.pg_type'::regclass
                      and d.objid = t.oid and d.deptype = 'e')
  union all
  select 'storage bucket', 'storage', b.id::text,
         'name=' || b.name::text
           || '; public=' || coalesce(b.public::text, '-')
           || '; file_size_limit=' || coalesce(b.file_size_limit::text, '-')
           || '; allowed_mime_types=' || coalesce((select string_agg(m, ',' order by m collate "C")
                                                   from unnest(b.allowed_mime_types) as m), '-')
  from storage.buckets b
  union all
  select 'publication', '-', pb.pubname::text, 'all_tables=' || pb.puballtables::text
  from pg_catalog.pg_publication pb
  union all
  select 'publication table', pt.schemaname::text, pt.tablename::text, 'publication=' || pt.pubname::text
  from pg_catalog.pg_publication_tables pt
),
result_rows as (
  select 0 as is_end, kind, schema_name, name,
         coalesce(
           regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
             btrim(regexp_replace(details, '\s+', ' ', 'g')),
             '(postgres(ql)?|mysql|redis|mongodb(\+srv)?)://[^\s''"]*', '\1://<REDACTED_CONN>', 'gi'),
             '(https?://)([^/\s''"@]*@)?([A-Za-z0-9.\-]+)[^\s''"]*', '\1\3/<REDACTED_PATH>', 'gi'),
             'eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+', '<REDACTED_JWT>', 'g'),
             '(bearer|apikey|api_key|api-key|secret|token|password|passwd|pwd|key)([\s:=''"]{1,6})[A-Za-z0-9_\-\.\+/=]{16,}', '\1\2<REDACTED>', 'gi'),
             '[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}', '<REDACTED_EMAIL>', 'g'),
             '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}', '<REDACTED_UUID>', 'g'),
           '-') as details
  from platform
  union all
  select 1, '~END F7', '-', '-', 'rows=' || (select count(*) from platform)::text
)
select kind, schema_name, name, details
from result_rows
order by is_end, kind collate "C", schema_name collate "C", name collate "C"
limit 100000;
-- <<< F7 END: select up to here ------------------------------------------------
