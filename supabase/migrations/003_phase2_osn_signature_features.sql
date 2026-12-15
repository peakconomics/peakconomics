-- Peakconomics Phase 2 Migration:
-- 1. Province & School Leaderboards (normalized school names + fair Top-5 team scoring RPCs)
-- 2. Public submissions problem_rating projection for Difficulty-Weighted Mastery
-- 3. Interactive Editorial Curve-Shifter Diagram config (`public.problems.diagram_config`)
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Profiles: Province & Normalized School Name
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists province text;

alter table public.profiles
  add column if not exists school_name text;

alter table public.profiles
  add column if not exists school_name_normalized text;

create or replace function public.normalize_school_name(raw text)
returns text
language sql
immutable
as $$
  select nullif(lower(regexp_replace(btrim(coalesce(raw, '')), '\s+', ' ', 'g')), '')
$$;

-- Keep legacy `school` and new `school_name` synchronized and maintain `school_name_normalized`
create or replace function public.sync_profile_school_fields()
returns trigger
language plpgsql
as $$
declare
  resolved_school text;
begin
  if tg_op = 'INSERT' then
    resolved_school := nullif(regexp_replace(btrim(coalesce(new.school_name, new.school, '')), '\s+', ' ', 'g'), '');
  else
    if new.school_name is distinct from old.school_name then
      resolved_school := nullif(regexp_replace(btrim(coalesce(new.school_name, '')), '\s+', ' ', 'g'), '');
    elsif new.school is distinct from old.school then
      resolved_school := nullif(regexp_replace(btrim(coalesce(new.school, '')), '\s+', ' ', 'g'), '');
    else
      resolved_school := nullif(regexp_replace(btrim(coalesce(new.school_name, new.school, '')), '\s+', ' ', 'g'), '');
    end if;
  end if;

  new.school_name := resolved_school;
  new.school := resolved_school;
  new.school_name_normalized := public.normalize_school_name(resolved_school);

  if new.province is not null then
    new.province := nullif(btrim(new.province), '');
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sync_profile_school_fields on public.profiles;
create trigger trg_sync_profile_school_fields
  before insert or update on public.profiles
  for each row
  execute function public.sync_profile_school_fields();

-- Backfill existing profiles cleanly
update public.profiles
set
  school_name = nullif(regexp_replace(btrim(coalesce(school_name, school, '')), '\s+', ' ', 'g'), ''),
  school = nullif(regexp_replace(btrim(coalesce(school_name, school, '')), '\s+', ' ', 'g'), ''),
  school_name_normalized = public.normalize_school_name(coalesce(school_name, school)),
  province = nullif(btrim(coalesce(province, '')), '')
where school_name is distinct from nullif(regexp_replace(btrim(coalesce(school_name, school, '')), '\s+', ' ', 'g'), '')
   or school_name_normalized is distinct from public.normalize_school_name(coalesce(school_name, school));

create index if not exists profiles_province_idx
  on public.profiles (province)
  where province is not null;

create index if not exists profiles_school_norm_idx
  on public.profiles (school_name_normalized)
  where school_name_normalized is not null;

-- Preserve strict column-level UPDATE privileges: users can only update their own safe fields
-- (never role, rating, max_rating, or school_name_normalized directly).
grant update (handle, school, school_name, province, full_name, onboarded) on public.profiles to authenticated;

-- Append new columns at the END of existing public views so CREATE OR REPLACE VIEW stays idempotent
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
    school_name_normalized
  from public.profiles
  where handle is not null;

create or replace view public.public_submissions as
  select
    s.id,
    s.user_id,
    s.problem_id,
    p.code as problem_code,
    p.domain,
    s.format,
    s.verdict,
    s.score,
    s.max_score,
    s.contest_id,
    s.created_at,
    p.rating as problem_rating
  from public.submissions s
  join public.problems p on p.id = s.problem_id
  where p.status = 'published';

grant select on public.public_profiles, public.public_submissions, public.problem_stats to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Fair Team-Scored Leaderboard RPCs (SECURITY INVOKER over public_profiles)
--    Scoring: Top-5 average rating + anti-gaming 5-slot composite score
--    composite_score = (sum(top 5 ratings) + max(0, 5 - active_members) * 1000) / 5
--    Prevents 1-student schools from dominating via raw average and prevents
--    headcount-only gaming via raw sums.
-- ---------------------------------------------------------------------------
create or replace function public.get_province_leaderboard()
returns table (
  province text,
  active_members integer,
  school_count integer,
  top5_avg_rating integer,
  composite_score integer,
  top_member_handle text,
  top_member_rating integer
)
language sql
stable
security invoker
set search_path = public
as $$
  with ranked as (
    select
      pp.province,
      pp.handle,
      pp.rating,
      pp.school_name_normalized,
      row_number() over (
        partition by pp.province
        order by pp.rating desc, pp.max_rating desc, pp.handle asc
      ) as rn
    from public.public_profiles pp
    where pp.province is not null
      and btrim(pp.province) <> ''
      and pp.rating > 0
  )
  select
    r.province,
    count(*)::integer as active_members,
    count(distinct r.school_name_normalized) filter (where r.school_name_normalized is not null)::integer as school_count,
    round(avg(r.rating) filter (where r.rn <= 5))::integer as top5_avg_rating,
    round(
      (
        coalesce(sum(r.rating) filter (where r.rn <= 5), 0)
        + greatest(0, 5 - count(*)) * 1000.0
      ) / 5.0
    )::integer as composite_score,
    max(r.handle) filter (where r.rn = 1) as top_member_handle,
    max(r.rating) filter (where r.rn = 1)::integer as top_member_rating
  from ranked r
  group by r.province
  order by composite_score desc, top5_avg_rating desc, active_members desc, r.province asc;
$$;

grant execute on function public.get_province_leaderboard() to anon, authenticated;

create or replace function public.get_school_leaderboard(filter_province text default null)
returns table (
  school_name text,
  school_name_normalized text,
  province text,
  active_members integer,
  top5_avg_rating integer,
  composite_score integer,
  top_member_handle text,
  top_member_rating integer
)
language sql
stable
security invoker
set search_path = public
as $$
  with ranked as (
    select
      coalesce(pp.school_name, pp.school) as display_school,
      pp.school_name_normalized,
      pp.province,
      pp.handle,
      pp.rating,
      row_number() over (
        partition by pp.school_name_normalized
        order by pp.rating desc, pp.max_rating desc, pp.handle asc
      ) as rn
    from public.public_profiles pp
    where pp.school_name_normalized is not null
      and pp.rating > 0
      and (
        filter_province is null
        or btrim(filter_province) = ''
        or pp.province = filter_province
      )
  )
  select
    mode() within group (order by r.display_school) as school_name,
    r.school_name_normalized,
    mode() within group (order by r.province) filter (where r.province is not null) as province,
    count(*)::integer as active_members,
    round(avg(r.rating) filter (where r.rn <= 5))::integer as top5_avg_rating,
    round(
      (
        coalesce(sum(r.rating) filter (where r.rn <= 5), 0)
        + greatest(0, 5 - count(*)) * 1000.0
      ) / 5.0
    )::integer as composite_score,
    max(r.handle) filter (where r.rn = 1) as top_member_handle,
    max(r.rating) filter (where r.rn = 1)::integer as top_member_rating
  from ranked r
  group by r.school_name_normalized
  order by composite_score desc, top5_avg_rating desc, active_members desc, school_name asc;
$$;

grant execute on function public.get_school_leaderboard(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Interactive Editorial Diagram Config (`public.problems.diagram_config`)
-- ---------------------------------------------------------------------------
alter table public.problems
  add column if not exists diagram_config jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'problems_diagram_config_object_check'
      and conrelid = 'public.problems'::regclass
  ) then
    alter table public.problems
      add constraint problems_diagram_config_object_check
      check (diagram_config is null or jsonb_typeof(diagram_config) = 'object');
  end if;
end
$$;
