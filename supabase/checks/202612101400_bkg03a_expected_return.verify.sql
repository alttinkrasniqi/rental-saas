-- Read-only verification for supabase/migrations/202612101400_bkg03a_expected_return.sql
-- (BKG-03a, ADR-0005, ADR-0002). Changes nothing. Run in the Supabase SQL editor after applying.
--
-- EXPECTED: exactly 3 rows, every `ok` = true:
--   item                                       ok
--   rentals.expected_return_at                 true   (timestamp with time zone, nullable, no default)
--   rentals_expected_return_after_pickup       true   (CHECK expected_return_at is null or > pickup_at, validated)
--   functions honour expected_return_at        true   (both functions mention it and no longer say "when r.open_ended then 'infinity'")
begin;

select 'rentals.expected_return_at' as item,
       (select count(*) = 1
          from information_schema.columns c
         where c.table_schema = 'public' and c.table_name = 'rentals' and c.column_name = 'expected_return_at'
           and c.data_type = 'timestamp with time zone' and c.is_nullable = 'YES' and c.column_default is null) as ok
union all
select 'rentals_expected_return_after_pickup',
       (select count(*) = 1
          from pg_constraint k
         where k.conrelid = 'public.rentals'::regclass and k.conname = 'rentals_expected_return_after_pickup'
           and k.contype = 'c' and k.convalidated
           and pg_get_constraintdef(k.oid) ilike '%expected_return_at IS NULL%expected_return_at > pickup_at%')
union all
select 'functions honour expected_return_at',
       (select count(*) = 2
          from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and p.proname in ('booking_request_conflict', 'decline_online_request')
           and p.prosrc like '%expected_return_at%'
           and p.prosrc not like '%when r.open_ended then ''infinity''::timestamptz%');

rollback;
