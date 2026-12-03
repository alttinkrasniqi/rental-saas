-- Staff accounts & roles (2.9) — additive membership model.
-- SAFE cutover: ADDS membership-based access to every business table WITHOUT
-- removing existing owner policies. Owners keep working exactly as before;
-- staff gain access through the new policy. Re-runnable (idempotent).

-- 1. Memberships: a user belongs to a business with a role.
create table if not exists public.business_memberships (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'staff' check (role in ('owner','manager','staff')),
  email text,
  name text,
  created_at timestamptz not null default now(),
  unique (business_id, user_id)
);
alter table public.business_memberships enable row level security;

-- 2. Backfill an owner membership for every existing business (idempotent).
insert into public.business_memberships (business_id, user_id, role, email, name)
  select b.id, b.owner_id, 'owner', u.email,
         coalesce(u.raw_user_meta_data->>'full_name', u.email)
  from public.businesses b
  join auth.users u on u.id = b.owner_id
  where b.owner_id is not null
  on conflict (business_id, user_id) do nothing;

-- 3. Helper: the business ids the current user belongs to. SECURITY DEFINER so
--    policies can call it without RLS recursion; it only ever returns the
--    caller's own memberships (filtered by auth.uid()).
create or replace function public.my_business_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select business_id from public.business_memberships where user_id = auth.uid()
$$;
revoke all on function public.my_business_ids() from public;
grant execute on function public.my_business_ids() to authenticated;

-- 4. Memberships RLS: a member can read their team. Writes go through the
--    service-role staff actions (owner-gated in the app).
drop policy if exists "members_read_team" on public.business_memberships;
create policy "members_read_team" on public.business_memberships
  for select to authenticated
  using (business_id in (select public.my_business_ids()));

-- 5. Add membership access to every business-scoped table — discovered from the
--    live catalog, so it also covers tables created manually outside the repo.
--    audit_log is handled read-only below to protect its integrity.
do $$
declare t text;
begin
  for t in
    select c.table_name
    from information_schema.columns c
    join information_schema.tables tb
      on tb.table_schema = c.table_schema and tb.table_name = c.table_name
     and tb.table_type = 'BASE TABLE'
    where c.table_schema = 'public'
      and c.column_name = 'business_id'
      and c.table_name <> 'audit_log'
      and c.table_name <> 'business_memberships'
  loop
    execute format('alter table public.%I enable row level security;', t);
    execute format('drop policy if exists "members_access" on public.%I;', t);
    execute format(
      'create policy "members_access" on public.%I for all to authenticated '
      || 'using (business_id in (select public.my_business_ids())) '
      || 'with check (business_id in (select public.my_business_ids()));', t);
  end loop;
end $$;

-- audit_log: members can READ their business's trail, but not alter it.
drop policy if exists "members_read_audit" on public.audit_log;
create policy "members_read_audit" on public.audit_log
  for select to authenticated
  using (business_id in (select public.my_business_ids()));

-- 6. Businesses: members can read the business (owner policies stay as-is).
drop policy if exists "members_read_business" on public.businesses;
create policy "members_read_business" on public.businesses
  for select to authenticated
  using (id in (select public.my_business_ids()));
