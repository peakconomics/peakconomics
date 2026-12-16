-- Peakconomics Migration 006: Peak Trillion Daily Minigame
--
-- Creates:
--   1. `public.daily_puzzles` (public read-only metadata & 7 prompts; ZERO answer keys)
--   2. `public.daily_puzzle_secrets` (LOCKED DOWN: RLS enabled, ZERO client policies,
--      revoked from anon/authenticated; readable/writable ONLY via service_role)
--   3. `public.daily_runs` (1 official scored run per user per day; server-side writes only)
--   4. `public.daily_leaderboard` (safe public leaderboard view omitting `rounds_data` spoilers)
--   5. `daily_streak`, `best_daily_streak`, `last_daily_date` on `public.profiles` protected
--      inside `public.guard_profile_protected_columns()`
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Profiles: Daily Streak Columns & Protected Column Trigger Update
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists daily_streak integer not null default 0;

alter table public.profiles
  add column if not exists best_daily_streak integer not null default 0;

alter table public.profiles
  add column if not exists last_daily_date date;

-- Extend `guard_profile_protected_columns()` so daily streak columns cannot be spoofed from DevTools
create or replace function public.guard_profile_protected_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allow_rating boolean := current_setting('app.allow_rating_update', true) = 'true';
  v_jwt_role text := coalesce(auth.role(), '');
  v_caller_is_admin boolean := false;
  v_region_changed boolean := false;
  v_unlock_iso text;
begin
  -- Allow server-side SECURITY DEFINER RPCs, service_role, or direct Postgres superuser migrations
  if v_allow_rating or v_jwt_role = 'service_role' or (auth.uid() is null and current_user in ('postgres', 'supabase_admin')) then
    return new;
  end if;

  if auth.uid() is not null then
    select exists (
      select 1 from public.profiles where id = auth.uid() and role = 'admin'
    ) into v_caller_is_admin;
  end if;

  -- Block direct client tampering on protected rating, streak, counter, or cooldown columns
  if new.rating is distinct from old.rating
     or new.max_rating is distinct from old.max_rating
     or new.casual_elo is distinct from old.casual_elo
     or new.competitive_rated_count is distinct from old.competitive_rated_count
     or new.casual_rated_count is distinct from old.casual_rated_count
     or new.region_updated_at is distinct from old.region_updated_at
     or new.daily_streak is distinct from old.daily_streak
     or new.best_daily_streak is distinct from old.best_daily_streak
     or new.last_daily_date is distinct from old.last_daily_date then
    raise exception 'protected_profile_column: Direct modification of rating, streak, or protected metadata is forbidden.'
      using errcode = '42501';
  end if;

  -- Only an existing admin may change `role`
  if new.role is distinct from old.role and not v_caller_is_admin then
    raise exception 'protected_profile_role: Only administrators can modify user roles.'
      using errcode = '42501';
  end if;

  -- Enforce 30-day region/school cooldown
  v_region_changed :=
    (new.province is distinct from old.province)
    or (new.school_name_normalized is distinct from old.school_name_normalized);

  if v_region_changed and not v_caller_is_admin then
    if old.province is null and old.school_name_normalized is null and old.region_updated_at is null then
      new.region_updated_at := now();
    elsif old.region_updated_at is not null and old.region_updated_at > now() - interval '30 days' then
      v_unlock_iso := to_char((old.region_updated_at + interval '30 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
      raise exception 'region_cooldown_active:%', v_unlock_iso
        using errcode = 'P0001';
    else
      new.region_updated_at := now();
    end if;
  end if;

  return new;
end;
$$;

-- Append daily streak columns at the END of `public.public_profiles` so CREATE OR REPLACE VIEW stays idempotent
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
    bio,
    casual_elo,
    competitive_rated_count,
    casual_rated_count,
    daily_streak,
    best_daily_streak,
    last_daily_date
  from public.profiles
  where handle is not null;

grant select on public.public_profiles to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. `public.daily_puzzles` (Public safe puzzle metadata — NEVER stores answers)
-- ---------------------------------------------------------------------------
create table if not exists public.daily_puzzles (
  id uuid primary key default gen_random_uuid(),
  puzzle_date date not null unique,
  puzzle_number integer generated by default as identity,
  theme_en text not null,
  theme_id text not null,
  subtitle_en text,
  subtitle_id text,
  prompts jsonb not null,
  source text not null default 'ai' check (source in ('ai', 'curated', 'admin')),
  created_at timestamptz not null default now()
);

create index if not exists daily_puzzles_date_idx
  on public.daily_puzzles (puzzle_date desc);

alter table public.daily_puzzles enable row level security;
revoke insert, update, delete on public.daily_puzzles from anon, authenticated;
grant select on public.daily_puzzles to anon, authenticated;

drop policy if exists daily_puzzles_public_select on public.daily_puzzles;
create policy daily_puzzles_public_select on public.daily_puzzles
  for select to anon, authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- 3. `public.daily_puzzle_secrets` (LOCKED DOWN — service_role ONLY)
--    RLS enabled with ZERO policies for anon or authenticated.
-- ---------------------------------------------------------------------------
create table if not exists public.daily_puzzle_secrets (
  puzzle_id uuid primary key references public.daily_puzzles(id) on delete cascade,
  answer_bank jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.daily_puzzle_secrets enable row level security;
revoke all on public.daily_puzzle_secrets from public, anon, authenticated;

drop trigger if exists trg_daily_puzzle_secrets_updated on public.daily_puzzle_secrets;
create trigger trg_daily_puzzle_secrets_updated
  before update on public.daily_puzzle_secrets
  for each row
  execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- 4. `public.daily_runs` (1 official scored run per user per day; server writes only)
-- ---------------------------------------------------------------------------
create table if not exists public.daily_runs (
  id uuid primary key default gen_random_uuid(),
  puzzle_id uuid not null references public.daily_puzzles(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  current_round integer not null default 0 check (current_round between 0 and 7),
  round_started_at timestamptz,
  rounds_data jsonb not null default '[]'::jsonb,
  total_score integer not null default 0 check (total_score between 0 and 700),
  completed boolean not null default false,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint daily_runs_one_per_user_puzzle unique (puzzle_id, user_id)
);

create index if not exists daily_runs_leaderboard_idx
  on public.daily_runs (puzzle_id, completed, total_score desc, completed_at asc);

create index if not exists daily_runs_user_idx
  on public.daily_runs (user_id, created_at desc);

alter table public.daily_runs enable row level security;
revoke insert, update, delete on public.daily_runs from anon, authenticated;
grant select on public.daily_runs to authenticated;

drop policy if exists daily_runs_select_own on public.daily_runs;
create policy daily_runs_select_own on public.daily_runs
  for select to authenticated
  using (user_id = auth.uid());

-- Spoiler-free public daily leaderboard view (never exposes `rounds_data` answers)
create or replace view public.daily_leaderboard as
  select
    dr.puzzle_id,
    dp.puzzle_date,
    dp.puzzle_number,
    dr.user_id,
    pr.handle,
    pr.avatar_url,
    pr.rating,
    pr.daily_streak,
    dr.total_score,
    dr.completed_at
  from public.daily_runs dr
  join public.daily_puzzles dp on dp.id = dr.puzzle_id
  join public.profiles pr on pr.id = dr.user_id
  where dr.completed = true
    and pr.handle is not null;

grant select on public.daily_leaderboard to anon, authenticated;
