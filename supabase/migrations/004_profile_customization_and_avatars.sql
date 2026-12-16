-- Peakconomics Migration 004: Profile Customization & Avatar Storage
-- 1. Add `bio`, `display_name`, and ensure `avatar_url` exist on `public.profiles`
-- 2. Keep strict column-level UPDATE grants & owner-only RLS on `public.profiles`
-- 3. Expose `display_name` and `bio` on `public.public_profiles` view
-- 4. Provision public Supabase Storage bucket `avatars` with per-user folder RLS
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Profiles: `bio`, `display_name`, and `avatar_url`
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists bio text;

alter table public.profiles
  add column if not exists display_name text;

alter table public.profiles
  add column if not exists avatar_url text;

alter table public.profiles
  add column if not exists school_name text;

alter table public.profiles
  add column if not exists school_name_normalized text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_bio_length_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_bio_length_check
      check (bio is null or char_length(bio) <= 240);
  end if;
end
$$;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_display_name_length_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_display_name_length_check
      check (display_name is null or char_length(display_name) <= 80);
  end if;
end
$$;

-- Backfill `display_name` from `full_name` for existing rows where unset
update public.profiles
set display_name = left(btrim(full_name), 80)
where display_name is null
  and full_name is not null
  and btrim(full_name) <> '';

-- Preserve strict column-level UPDATE privileges: authenticated users can only update
-- their own safe profile fields (never `role`, `rating`, `max_rating`, or `school_name_normalized`).
grant update (
  handle,
  school,
  school_name,
  province,
  full_name,
  display_name,
  bio,
  avatar_url,
  onboarded
) on public.profiles to authenticated;

-- Re-assert own-row RLS policy idempotently
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Append `display_name` and `bio` at the END of `public.public_profiles` so CREATE OR REPLACE VIEW stays idempotent
create or replace view public.public_profiles as
  select
    id,
    handle,
    avatar_url,
    school,
    province,
    rating,
    max_rating,
    role,
    created_at,
    coalesce(school_name, school) as school_name,
    school_name_normalized,
    coalesce(display_name, full_name) as display_name,
    bio
  from public.profiles
  where handle is not null;

grant select on public.public_profiles to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Supabase Storage: Public `avatars` bucket + strict owner-folder RLS
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists avatars_public_select on storage.objects;
create policy avatars_public_select on storage.objects
  for select to public
  using (bucket_id = 'avatars');

drop policy if exists avatars_owner_insert on storage.objects;
create policy avatars_owner_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists avatars_owner_update on storage.objects;
create policy avatars_owner_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists avatars_owner_delete on storage.objects;
create policy avatars_owner_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
