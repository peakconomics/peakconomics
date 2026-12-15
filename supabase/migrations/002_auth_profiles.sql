-- Peakconomics — Google (Gmail) auth bootstrap.
-- Creates a public.profiles row for every new auth.users row.
-- The very first account on a fresh database (no admin yet) becomes `admin`;
-- afterwards, set ADMIN_EMAIL (+ SUPABASE_SERVICE_ROLE_KEY) in .env.local to grant admin by e-mail on login.

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url, handle, rating, role, onboarded)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture'),
    null,
    0,
    case when exists (select 1 from public.profiles where role = 'admin') then 'member' else 'admin' end,
    false
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Back-fill profiles for auth users that signed in before this migration ran.
insert into public.profiles (id, email, full_name, avatar_url, rating, role, onboarded)
select u.id, u.email,
       coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name'),
       coalesce(u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture'),
       0, 'member', false
from auth.users u
on conflict (id) do nothing;
