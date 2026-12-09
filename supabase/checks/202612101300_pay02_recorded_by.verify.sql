-- Read-only verification for supabase/migrations/202612101300_pay02_recorded_by.sql
-- (PAY-02, ADR-0006, ADR-0002). Changes nothing. Run in the Supabase SQL editor after applying.
--
-- EXPECTED: exactly 2 rows, in this order:
--   item                  data_type  is_nullable  column_default  foreign_key
--   deposit_transactions  uuid       YES          auth.uid()      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
--   payments              uuid       YES          auth.uid()      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
select c.table_name as item, c.data_type, c.is_nullable, c.column_default,
       pg_get_constraintdef(k.oid) as foreign_key
from information_schema.columns c
left join pg_constraint k
  on k.conrelid = format('public.%I', c.table_name)::regclass
 and k.conname = c.table_name || '_created_by_fkey'
where c.table_schema = 'public' and c.column_name = 'created_by'
  and c.table_name in ('payments', 'deposit_transactions')
order by c.table_name;
