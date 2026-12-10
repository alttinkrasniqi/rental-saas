-- Read-only verification for supabase/migrations/202612101500_bkg03b_open_ended_guard.sql (BKG-03b).
-- Changes nothing. Run in the Supabase SQL editor after applying.
-- EXPECTED: 2 rows, every `ok` = true.
select 'rentals_no_overlap is an exclusion constraint that knows open_ended' as item,
       (select count(*) = 1 from pg_constraint k
         where k.conrelid = 'public.rentals'::regclass and k.conname = 'rentals_no_overlap'
           and k.contype = 'x'
           and pg_get_constraintdef(k.oid) like '%open_ended%'
           and pg_get_constraintdef(k.oid) like '%expected_return_at%') as ok
union all
select 'its index exists and is valid',
       (select count(*) = 1 from pg_index i join pg_class c on c.oid = i.indexrelid
         where c.relname = 'rentals_no_overlap' and i.indisvalid);
