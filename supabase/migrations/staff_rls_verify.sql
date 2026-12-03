-- Staff RLS verification. Run in the Supabase SQL editor AFTER staff_memberships.sql.
-- Read-only; rolls back. Replace the UUIDs with real users.

-- A) Every business should now have at least one owner membership:
select b.name, count(m.*) as members
from public.businesses b
left join public.business_memberships m on m.business_id = b.id
group by b.name order by b.name;

-- B) Act as a STAFF user and confirm they see ONLY their business's data.
--    Put a staff user's UUID below (create one via the Team UI first, or insert a
--    test membership). They must see their business's rows and NOTHING else.
begin;
select set_config('request.jwt.claims',
  json_build_object('sub','STAFF_USER_UUID','role','authenticated')::text, true);
set local role authenticated;
select 'vehicles visible to staff' as check, count(*) from public.vehicles;
select 'rentals visible to staff'  as check, count(*) from public.rentals;
select 'businesses visible to staff' as check, count(*) from public.businesses; -- expect 1
rollback;

-- C) Isolation: a member of business A must see 0 rows of business B.
--    Compare counts for USER_A vs the known totals of B (should never overlap).
begin;
select set_config('request.jwt.claims',
  json_build_object('sub','USER_A_UUID','role','authenticated')::text, true);
set local role authenticated;
select 'A sees businesses' as check, count(*) from public.businesses; -- expect only A's
rollback;
