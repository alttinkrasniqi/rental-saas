-- Per-business, editable default access for the Manager and Staff roles.
-- Owner is always full access; Team & billing stays owner-only.
-- Absent row => fall back to the app's built-in ROLE_DEFAULTS.
-- Safe to run multiple times.

create table if not exists role_permissions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  role text not null check (role in ('manager', 'staff')),
  permissions jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (business_id, role)
);

alter table role_permissions enable row level security;

-- Every member of the business may READ its role defaults (needed to resolve
-- nav + route access). Writes go through the service role (owner-gated action).
drop policy if exists "role_perms_read" on role_permissions;
create policy "role_perms_read" on role_permissions
  for select using ( business_id in (select my_business_ids()) );
