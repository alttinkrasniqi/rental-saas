-- Per-member permissions (Phase 2). NULL = use the role's defaults.
alter table public.business_memberships
  add column if not exists permissions jsonb;
