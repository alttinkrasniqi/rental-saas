-- Member self-service profile fields + avatar storage.
-- Safe to run multiple times.

-- 1) Profile columns on memberships (owner can seed phone/position; member edits their own).
alter table business_memberships
  add column if not exists phone text,
  add column if not exists position text,
  add column if not exists avatar_url text;

-- 2) Public avatars bucket.
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do update set public = true;

-- 3) Storage policies: anyone can read; a user can write only inside their own folder (avatars/<uid>/...).
drop policy if exists "avatars_read" on storage.objects;
create policy "avatars_read" on storage.objects
  for select using ( bucket_id = 'avatars' );

drop policy if exists "avatars_insert" on storage.objects;
create policy "avatars_insert" on storage.objects
  for insert to authenticated
  with check ( bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text );

drop policy if exists "avatars_update" on storage.objects;
create policy "avatars_update" on storage.objects
  for update to authenticated
  using ( bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text );

drop policy if exists "avatars_delete" on storage.objects;
create policy "avatars_delete" on storage.objects
  for delete to authenticated
  using ( bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text );
