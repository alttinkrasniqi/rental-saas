-- Read-only verification for supabase/migrations/202612061200_financial_cancel_void_metadata.sql
-- (DAT-01 2b, ADR-0002). Changes nothing. Run in the Supabase SQL editor after applying.
--
-- EXPECTED: exactly 9 rows, every is_nullable = 'YES', every column_default empty (NULL):
--   expenses      void_reason    text
--   expenses      voided_at      timestamp with time zone
--   expenses      voided_by      uuid
--   rentals       cancel_reason  text
--   rentals       cancelled_at   timestamp with time zone
--   rentals       cancelled_by   uuid
--   traffic_fines void_reason    text
--   traffic_fines voided_at      timestamp with time zone
--   traffic_fines voided_by      uuid
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and (   (table_name = 'rentals'
           and column_name in ('cancel_reason', 'cancelled_by', 'cancelled_at'))
       or (table_name in ('expenses', 'traffic_fines')
           and column_name in ('voided_at', 'voided_by', 'void_reason')))
order by table_name, column_name;
