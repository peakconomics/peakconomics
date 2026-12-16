-- Peakconomics Migration 005: Anti-Cheat Security Hardening & Dual Rating System
--
-- Enforces at the PostgreSQL level:
--   1. Dual Rating Tracks: Competitive Rating (`rating`, default 1200, floor 100)
--      vs. Casual Elo (`casual_elo`, default 1200, floor 100) + rated counters
--   2. Loophole A: Revoke direct SELECT on `problems.editorials` & `problems.diagram_config`,
--      expose safe `public.problems_public` view, and gate editorials via `get_problem_editorial()`
--   3. Loophole B/C: Lock `submissions` writes, advisory lock + 5s cooldown + 1st-attempt-only
--      rating + partial unique index + Author Preview unrated mode + Community per-author 24h cap (3)
--   4. Loophole D: `guard_profile_protected_columns()` trigger blocking console tampering on
--      `role`, `rating`, `casual_elo`, and rated counts + 30-day school/province edit cooldown
--   5. Loophole F: Arena Private=Unrated, Public=Casual Elo (K=16), 3/24h opponent cap,
--      and Abandon/Rage-Quit Forfeit RPCs (`finalize_arena_match`, `forfeit_arena_match`)
--   6. Loophole G: 5-problem Competitive qualification gate on School & Province leaderboards
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Profiles: Dual Elo Columns, Floor Constraints, Cooldown & Guard Trigger
-- ---------------------------------------------------------------------------
alter table public.profiles
  alter column rating set default 1200;

alter table public.profiles
  add column if not exists casual_elo integer not null default 1200;

alter table public.profiles
  add column if not exists competitive_rated_count integer not null default 0;

alter table public.profiles
  add column if not exists casual_rated_count integer not null default 0;

alter table public.profiles
  add column if not exists region_updated_at timestamptz;

-- Temporarily drop guard trigger if re-running idempotently before backfill
drop trigger if exists trg_z_guard_profile_protected_columns on public.profiles;

-- Backfill existing profiles to the 1200 baseline (floor 100) while preserving any real earned ratings
update public.profiles p
set
  competitive_rated_count = greatest(
    p.competitive_rated_count,
    (select count(*)::integer from public.rating_history rh where rh.user_id = p.id),
    case when p.rating >= 100 and p.rating <> 1200 then 1 else 0 end
  ),
  rating = case when p.rating is null or p.rating < 100 then 1200 else p.rating end,
  max_rating = case
    when p.max_rating is null or p.max_rating < 100 then greatest(1200, coalesce(p.rating, 1200))
    else greatest(p.max_rating, coalesce(p.rating, 1200))
  end,
  casual_elo = case when p.casual_elo is null or p.casual_elo < 100 then 1200 else p.casual_elo end;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_rating_floor_check' and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_rating_floor_check check (rating >= 100);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_casual_elo_floor_check' and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_casual_elo_floor_check check (casual_elo >= 100);
  end if;
end
$$;

-- Normalize new profile rows on INSERT so untouched `handle_new_user()` (which inserts rating=0)
-- cleanly starts users at 1200 / 1200 with 0 rated games.
create or replace function public.init_profile_dual_elo()
returns trigger
language plpgsql
as $$
begin
  if new.rating is null or new.rating < 100 then
    new.rating := 1200;
  end if;
  if new.max_rating is null or new.max_rating < 100 then
    new.max_rating := new.rating;
  end if;
  if new.casual_elo is null or new.casual_elo < 100 then
    new.casual_elo := 1200;
  end if;
  if new.competitive_rated_count is null then
    new.competitive_rated_count := 0;
  end if;
  if new.casual_rated_count is null then
    new.casual_rated_count := 0;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_init_profile_dual_elo on public.profiles;
create trigger trg_init_profile_dual_elo
  before insert on public.profiles
  for each row
  execute function public.init_profile_dual_elo();

-- Guard protected profile columns & enforce 30-day school/province edit cooldown.
-- Prefix `trg_z_` ensures this runs AFTER `trg_sync_profile_school_fields` alphabetically.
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

  -- Block direct client tampering on protected rating/counter/cooldown columns
  if new.rating is distinct from old.rating
     or new.max_rating is distinct from old.max_rating
     or new.casual_elo is distinct from old.casual_elo
     or new.competitive_rated_count is distinct from old.competitive_rated_count
     or new.casual_rated_count is distinct from old.casual_rated_count
     or new.region_updated_at is distinct from old.region_updated_at then
    raise exception 'protected_profile_column: Direct modification of rating or protected metadata is forbidden.'
      using errcode = '42501';
  end if;

  -- Only an existing admin may change `role`
  if new.role is distinct from old.role and not v_caller_is_admin then
    raise exception 'protected_profile_role: Only administrators can modify user roles.'
      using errcode = '42501';
  end if;

  -- Enforce 30-day region/school cooldown (Loophole G)
  v_region_changed :=
    (new.province is distinct from old.province)
    or (new.school_name_normalized is distinct from old.school_name_normalized);

  if v_region_changed and not v_caller_is_admin then
    if old.province is null and old.school_name_normalized is null and old.region_updated_at is null then
      -- First-time affiliation setup allowed immediately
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

create trigger trg_z_guard_profile_protected_columns
  before update on public.profiles
  for each row
  execute function public.guard_profile_protected_columns();

-- Append Dual Elo columns at the END of `public.public_profiles` so view replacement stays idempotent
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
    casual_rated_count
  from public.profiles
  where handle is not null;

grant select on public.public_profiles to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Loophole A: Close Answer-Key & Editorial Leaks in DevTools
-- ---------------------------------------------------------------------------
revoke all on public.problem_keys from anon;

-- Revoke table-wide SELECT on `public.problems` and re-grant ONLY non-secret columns.
-- Direct browser calls to `/rest/v1/problems?select=*` or selecting `editorials`/`diagram_config`
-- will now be rejected by PostgreSQL.
revoke select on public.problems from anon, authenticated;
grant select (
  id,
  code,
  author_id,
  domain,
  tags,
  format,
  osn_level,
  rating,
  points,
  suggested_minutes,
  source,
  statements,
  public_spec,
  status,
  problem_source,
  created_at,
  updated_at
) on public.problems to anon, authenticated;

-- Safe public view omitting `editorials`, `diagram_config`, and ESSAY model answers
create or replace view public.problems_public
  with (security_invoker = true) as
  select
    id,
    code,
    author_id,
    domain,
    tags,
    format,
    osn_level,
    rating,
    points,
    suggested_minutes,
    source,
    statements,
    case
      when format = 'ESSAY' then (public_spec - 'modelAnswerId' - 'modelAnswerEn')
      else public_spec
    end as public_spec,
    status,
    problem_source,
    created_at,
    updated_at
  from public.problems;

grant select on public.problems_public to anon, authenticated;

-- Authorized editorial & interactive diagram RPC:
-- Returns editorials + diagram_config ONLY if the caller has submitted at least once,
-- OR is the problem author, OR is an admin/reviewer.
create or replace function public.get_problem_editorial(p_problem_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_prob record;
  v_can_read boolean := false;
begin
  select id, author_id, format, editorials, diagram_config, public_spec
  into v_prob
  from public.problems
  where id = p_problem_id;

  if not found then
    return jsonb_build_object(
      'unlocked', false,
      'editorials', null,
      'diagram_config', null,
      'model_answer_id', null,
      'model_answer_en', null
    );
  end if;

  if v_uid is not null then
    if v_prob.author_id = v_uid
       or public.is_reviewer()
       or exists (
         select 1 from public.submissions s
         where s.user_id = v_uid and s.problem_id = p_problem_id
       ) then
      v_can_read := true;
    end if;
  end if;

  if not v_can_read then
    return jsonb_build_object(
      'unlocked', false,
      'editorials', null,
      'diagram_config', null,
      'model_answer_id', null,
      'model_answer_en', null
    );
  end if;

  return jsonb_build_object(
    'unlocked', true,
    'editorials', coalesce(v_prob.editorials, '{}'::jsonb),
    'diagram_config', v_prob.diagram_config,
    'model_answer_id', case when v_prob.format = 'ESSAY' then v_prob.public_spec ->> 'modelAnswerId' else null end,
    'model_answer_en', case when v_prob.format = 'ESSAY' then v_prob.public_spec ->> 'modelAnswerEn' else null end
  );
end;
$$;

grant execute on function public.get_problem_editorial(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Submissions Audit Columns, Hard Write Lockdown & Exact SQL Elo Engine
-- ---------------------------------------------------------------------------
alter table public.submissions
  add column if not exists attempt_number integer not null default 1;

alter table public.submissions
  add column if not exists is_rated boolean not null default false;

alter table public.submissions
  add column if not exists rating_track text not null default 'unrated';

alter table public.submissions
  add column if not exists rating_before integer;

alter table public.submissions
  add column if not exists rating_after integer;

alter table public.submissions
  add column if not exists rating_delta integer not null default 0;

alter table public.submissions
  add column if not exists unrated_reason text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'submissions_rating_track_check' and conrelid = 'public.submissions'::regclass
  ) then
    alter table public.submissions
      add constraint submissions_rating_track_check
      check (rating_track in ('competitive', 'casual', 'unrated'));
  end if;
end
$$;

-- Hard database invariant: at most ONE rated submission per (user_id, problem_id)
create unique index if not exists submissions_one_rated_per_user_problem_idx
  on public.submissions (user_id, problem_id)
  where is_rated = true;

create index if not exists submissions_user_created_idx
  on public.submissions (user_id, created_at desc);

-- Loophole D: Block all direct client INSERT / UPDATE / DELETE on `public.submissions`
revoke insert, update, delete on public.submissions from anon, authenticated;
drop policy if exists submissions_insert on public.submissions;
drop policy if exists submissions_update on public.submissions;
drop policy if exists submissions_delete on public.submissions;

-- Exclude Author Self-Attempts from public submission streams, Topic Mastery Radar, and problem stats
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
    p.rating as problem_rating,
    s.is_rated,
    s.rating_track,
    s.rating_delta,
    s.unrated_reason
  from public.submissions s
  join public.problems p on p.id = s.problem_id
  where p.status = 'published'
    and coalesce(s.unrated_reason, '') <> 'author_self_attempt';

create or replace view public.problem_stats as
  select
    problem_id,
    count(*)::int as attempts,
    count(distinct user_id) filter (where verdict = 'AC')::int as solved
  from public.submissions
  where coalesce(unrated_reason, '') <> 'author_self_attempt'
  group by problem_id;

grant select on public.public_submissions, public.problem_stats to anon, authenticated;

-- Exact Elo math helper (matches `src/lib/elo.ts` identically)
create or replace function public.compute_elo_step(
  p_user_rating integer,
  p_opp_rating integer,
  p_actual numeric,
  p_k integer
)
returns table (new_rating integer, delta integer)
language plpgsql
immutable
as $$
declare
  v_base integer := greatest(100, coalesce(p_user_rating, 1200));
  v_opp integer := greatest(100, coalesce(p_opp_rating, 1200));
  v_expected numeric;
  v_raw_delta integer;
  v_new integer;
begin
  v_expected := 1.0 / (1.0 + power(10.0, (v_opp - v_base)::numeric / 400.0));
  v_raw_delta := round(p_k * (p_actual - v_expected))::integer;

  -- Non-zero stakes rule for decisive outcomes (win = 1, loss = 0)
  if p_actual >= 0.999 and v_raw_delta < 1 then
    v_raw_delta := 1;
  elsif p_actual <= 0.001 and v_raw_delta > -1 then
    v_raw_delta := -1;
  end if;

  v_new := greatest(100, v_base + v_raw_delta);
  return query select v_new, (v_new - v_base);
end;
$$;

-- Internal atomic submission & Dual Elo settlement engine
create or replace function public._record_submission_atomic(
  p_user_id uuid,
  p_problem_id uuid,
  p_verdict text,
  p_score integer,
  p_max_score integer,
  p_diagnostic text,
  p_payload jsonb,
  p_contest_id uuid default null,
  p_room_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prob record;
  v_prof record;
  v_last_sub_at timestamptz;
  v_wait_sec integer;
  v_prev_count integer := 0;
  v_attempt_num integer := 1;
  v_author_daily_count integer := 0;
  v_is_rated boolean := false;
  v_track text := 'unrated';
  v_unrated_reason text := null;
  v_before integer := null;
  v_after integer := null;
  v_delta integer := 0;
  v_elo_step record;
  v_sub public.submissions;
  v_is_reviewer boolean := false;
begin
  if p_user_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- Prevent parallel double-click / race-condition exploits per (user, problem)
  perform pg_advisory_xact_lock(hashtext(p_user_id::text || ':' || p_problem_id::text));
  -- Also serialize per-user cooldown & Elo updates cleanly
  perform pg_advisory_xact_lock(hashtext('user_sub:' || p_user_id::text));

  select id, code, author_id, format, rating, points, status, problem_source, editorials, diagram_config, public_spec
  into v_prob
  from public.problems
  where id = p_problem_id;

  if not found then
    raise exception 'problem_not_found' using errcode = 'P0002';
  end if;

  select id, rating, max_rating, casual_elo, competitive_rated_count, casual_rated_count, role
  into v_prof
  from public.profiles
  where id = p_user_id
  for update;

  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  v_is_reviewer := v_prof.role in ('reviewer', 'admin');

  if v_prob.status <> 'published' and v_prob.author_id <> p_user_id and not v_is_reviewer then
    raise exception 'problem_not_published' using errcode = '42501';
  end if;

  -- Enforce 5-second per-user submission cooldown (Loophole C)
  select max(created_at) into v_last_sub_at
  from public.submissions
  where user_id = p_user_id;

  if v_last_sub_at is not null and v_last_sub_at > now() - interval '5 seconds' then
    v_wait_sec := greatest(1, ceil(extract(epoch from ((v_last_sub_at + interval '5 seconds') - now())))::integer);
    raise exception 'submission_cooldown:%', v_wait_sec using errcode = 'P0001';
  end if;

  select count(*)::integer into v_prev_count
  from public.submissions
  where user_id = p_user_id and problem_id = p_problem_id;

  v_attempt_num := v_prev_count + 1;

  -- Determine exact rating track & eligibility
  if p_room_code is not null then
    v_is_rated := false;
    v_track := 'unrated';
    v_unrated_reason := 'arena_match';
  elsif p_contest_id is not null then
    v_is_rated := false;
    v_track := 'unrated';
    v_unrated_reason := 'contest_submission';
  elsif v_prob.author_id = p_user_id then
    -- Loophole B: Author Preview Mode (never awards Elo or counts toward mastery)
    v_is_rated := false;
    v_track := 'unrated';
    v_unrated_reason := 'author_self_attempt';
  elsif v_prob.status <> 'published' then
    v_is_rated := false;
    v_track := 'unrated';
    v_unrated_reason := 'unpublished_problem';
  elsif p_verdict = 'PR' or v_prob.format = 'ESSAY' then
    v_is_rated := false;
    v_track := 'unrated';
    v_unrated_reason := 'essay_rubric_pending';
  elsif v_prev_count > 0 then
    -- Loophole C: Attempt #2+ is strictly Unrated Practice
    v_is_rated := false;
    v_track := 'unrated';
    v_unrated_reason := 'repeat_attempt';
  elsif coalesce(v_prob.problem_source, 'community') = 'official' then
    v_is_rated := true;
    v_track := 'competitive';
  else
    -- Loophole E: Community Problem Per-Author Daily Cap (< 3 rated in past 24h)
    select count(*)::integer into v_author_daily_count
    from public.submissions s
    join public.problems pr on pr.id = s.problem_id
    where s.user_id = p_user_id
      and s.is_rated = true
      and s.rating_track = 'casual'
      and pr.author_id = v_prob.author_id
      and s.created_at > now() - interval '24 hours';

    if v_author_daily_count >= 3 then
      v_is_rated := false;
      v_track := 'unrated';
      v_unrated_reason := 'author_daily_cap';
    else
      v_is_rated := true;
      v_track := 'casual';
    end if;
  end if;

  if v_is_rated then
    if v_track = 'competitive' then
      v_before := greatest(100, coalesce(v_prof.rating, 1200));
    else
      v_before := greatest(100, coalesce(v_prof.casual_elo, 1200));
    end if;

    select * into v_elo_step
    from public.compute_elo_step(
      v_before,
      v_prob.rating,
      case when p_verdict = 'AC' then 1.0 else 0.0 end,
      16
    );

    v_after := v_elo_step.new_rating;
    v_delta := v_elo_step.delta;

    perform set_config('app.allow_rating_update', 'true', true);

    if v_track = 'competitive' then
      update public.profiles
      set
        rating = v_after,
        max_rating = greatest(coalesce(max_rating, 1200), v_after),
        competitive_rated_count = coalesce(competitive_rated_count, 0) + 1
      where id = p_user_id;
    else
      update public.profiles
      set
        casual_elo = v_after,
        casual_rated_count = coalesce(casual_rated_count, 0) + 1
      where id = p_user_id;
    end if;
  else
    if coalesce(v_prob.problem_source, 'community') = 'official' then
      v_before := greatest(100, coalesce(v_prof.rating, 1200));
    else
      v_before := greatest(100, coalesce(v_prof.casual_elo, 1200));
    end if;
    v_after := v_before;
    v_delta := 0;
  end if;

  insert into public.submissions (
    problem_id,
    user_id,
    format,
    verdict,
    score,
    max_score,
    diagnostic,
    payload,
    contest_id,
    room_code,
    attempt_number,
    is_rated,
    rating_track,
    rating_before,
    rating_after,
    rating_delta,
    unrated_reason
  ) values (
    p_problem_id,
    p_user_id,
    v_prob.format,
    p_verdict,
    p_score,
    p_max_score,
    coalesce(p_diagnostic, ''),
    coalesce(p_payload, '{}'::jsonb),
    p_contest_id,
    case when p_room_code is not null then upper(p_room_code) else null end,
    v_attempt_num,
    v_is_rated,
    v_track,
    v_before,
    v_after,
    v_delta,
    v_unrated_reason
  )
  returning * into v_sub;

  return jsonb_build_object(
    'submission', to_jsonb(v_sub),
    'is_correct', (p_verdict = 'AC'),
    'attempt_number', v_attempt_num,
    'is_rated', v_is_rated,
    'rating_track', v_track,
    'rating_before', v_before,
    'rating_after', v_after,
    'rating_delta', v_delta,
    'unrated_reason', v_unrated_reason,
    'editorial', jsonb_build_object(
      'unlocked', true,
      'editorials', coalesce(v_prob.editorials, '{}'::jsonb),
      'diagram_config', v_prob.diagram_config,
      'model_answer_id', case when v_prob.format = 'ESSAY' then v_prob.public_spec ->> 'modelAnswerId' else null end,
      'model_answer_en', case when v_prob.format = 'ESSAY' then v_prob.public_spec ->> 'modelAnswerEn' else null end
    )
  );
end;
$$;

revoke all on function public._record_submission_atomic(uuid, uuid, text, integer, integer, text, jsonb, uuid, text) from public, anon, authenticated;

-- Direct client-callable RPC for MCQ submissions (`submit_problem_answer`)
create or replace function public.submit_problem_answer(
  p_problem_id uuid,
  p_selected_option text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_prob record;
  v_key jsonb;
  v_correct_ids text[];
  v_is_correct boolean := false;
  v_verdict text := 'WA';
  v_score integer := 0;
  v_diag text := '';
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select id, format, points into v_prob
  from public.problems
  where id = p_problem_id;

  if not found then
    raise exception 'problem_not_found' using errcode = 'P0002';
  end if;

  select answer_key into v_key
  from public.problem_keys
  where problem_id = p_problem_id;

  if v_key is null then
    raise exception 'answer_key_missing' using errcode = 'P0002';
  end if;

  if v_prob.format <> 'MCQ' then
    raise exception 'use_grade_api_for_format' using errcode = 'P0001';
  end if;

  select array_agg(val order by val) into v_correct_ids
  from jsonb_array_elements_text(coalesce(v_key -> 'correctOptionIds', '[]'::jsonb)) as val;

  v_is_correct := (array_length(v_correct_ids, 1) = 1 and v_correct_ids[1] = p_selected_option);
  if v_is_correct then
    v_verdict := 'AC';
    v_score := v_prob.points;
    v_diag := 'Correct option selected.';
  else
    v_verdict := 'WA';
    v_score := 0;
    v_diag := 'Selected option does not match the official answer key.';
  end if;

  return public._record_submission_atomic(
    v_uid,
    p_problem_id,
    v_verdict,
    v_score,
    v_prob.points,
    v_diag,
    jsonb_build_object('format', 'MCQ', 'selectedOptionIds', jsonb_build_array(p_selected_option)),
    null,
    null
  );
end;
$$;

grant execute on function public.submit_problem_answer(uuid, text) to authenticated;

-- Service-role RPC called by `/api/submissions/grade` for all 4 formats (MCQ, NUMERIC, JOURNAL, ESSAY)
create or replace function public.record_graded_submission(
  p_user_id uuid,
  p_problem_id uuid,
  p_verdict text,
  p_score integer,
  p_max_score integer,
  p_diagnostic text,
  p_payload jsonb,
  p_contest_id uuid default null,
  p_room_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return public._record_submission_atomic(
    p_user_id,
    p_problem_id,
    p_verdict,
    p_score,
    p_max_score,
    p_diagnostic,
    p_payload,
    p_contest_id,
    p_room_code
  );
end;
$$;

revoke all on function public.record_graded_submission(uuid, uuid, text, integer, integer, text, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.record_graded_submission(uuid, uuid, text, integer, integer, text, jsonb, uuid, text) to service_role;

-- Pre-submit stakes inspection RPC (never exposes answer key or editorial)
create or replace function public.get_problem_stakes(p_problem_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_prob record;
  v_prof record;
  v_prev_count integer := 0;
  v_author_daily integer := 0;
  v_track text := 'unrated';
  v_reason text := null;
  v_win record;
  v_loss record;
  v_user_rating integer := 1200;
begin
  if v_uid is null then
    return jsonb_build_object('authenticated', false);
  end if;

  select id, author_id, format, rating, status, problem_source
  into v_prob
  from public.problems
  where id = p_problem_id;

  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;

  select rating, casual_elo into v_prof
  from public.profiles
  where id = v_uid;

  select count(*)::integer into v_prev_count
  from public.submissions
  where user_id = v_uid and problem_id = p_problem_id;

  if v_prob.author_id = v_uid then
    v_track := 'unrated';
    v_reason := 'author_self_attempt';
  elsif v_prob.status <> 'published' then
    v_track := 'unrated';
    v_reason := 'unpublished_problem';
  elsif v_prob.format = 'ESSAY' then
    v_track := 'unrated';
    v_reason := 'essay_rubric_pending';
  elsif v_prev_count > 0 then
    v_track := 'unrated';
    v_reason := 'repeat_attempt';
  elsif coalesce(v_prob.problem_source, 'community') = 'official' then
    v_track := 'competitive';
    v_user_rating := greatest(100, coalesce(v_prof.rating, 1200));
  else
    select count(*)::integer into v_author_daily
    from public.submissions s
    join public.problems pr on pr.id = s.problem_id
    where s.user_id = v_uid
      and s.is_rated = true
      and s.rating_track = 'casual'
      and pr.author_id = v_prob.author_id
      and s.created_at > now() - interval '24 hours';

    if v_author_daily >= 3 then
      v_track := 'unrated';
      v_reason := 'author_daily_cap';
    else
      v_track := 'casual';
      v_user_rating := greatest(100, coalesce(v_prof.casual_elo, 1200));
    end if;
  end if;

  if v_track in ('competitive', 'casual') then
    select * into v_win from public.compute_elo_step(v_user_rating, v_prob.rating, 1.0, 16);
    select * into v_loss from public.compute_elo_step(v_user_rating, v_prob.rating, 0.0, 16);
    return jsonb_build_object(
      'authenticated', true,
      'is_rated', true,
      'rating_track', v_track,
      'attempt_number', v_prev_count + 1,
      'user_rating', v_user_rating,
      'win_delta', v_win.delta,
      'loss_delta', v_loss.delta,
      'unrated_reason', null,
      'author_daily_used', v_author_daily
    );
  end if;

  return jsonb_build_object(
    'authenticated', true,
    'is_rated', false,
    'rating_track', 'unrated',
    'attempt_number', v_prev_count + 1,
    'user_rating', v_user_rating,
    'win_delta', 0,
    'loss_delta', 0,
    'unrated_reason', v_reason,
    'author_daily_used', v_author_daily
  );
end;
$$;

grant execute on function public.get_problem_stakes(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Formal Contest Competitive Rating Finalization (K = 32)
-- ---------------------------------------------------------------------------
create or replace function public.finalize_contest_ratings(p_contest_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contest record;
  v_is_admin boolean := false;
  v_jwt_role text := coalesce(auth.role(), '');
  v_n integer := 0;
  v_rec record;
  v_opp_avg integer;
  v_actual numeric;
  v_step record;
begin
  if v_jwt_role <> 'service_role' then
    select public.is_admin() into v_is_admin;
    if not v_is_admin then
      raise exception 'admin_only' using errcode = '42501';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtext('contest_finalize:' || p_contest_id::text));

  select * into v_contest from public.contests where id = p_contest_id for update;
  if not found then raise exception 'contest_not_found'; end if;
  if v_contest.finalized then
    return jsonb_build_object('already_finalized', true);
  end if;
  if not v_contest.rated or not coalesce(v_contest.is_formal, true) then
    update public.contests set finalized = true where id = p_contest_id;
    return jsonb_build_object('finalized', true, 'rated', false);
  end if;

  select count(distinct cs.user_id)::integer into v_n
  from public.contest_solves cs
  where cs.contest_id = p_contest_id;

  if v_n >= 2 then
    perform set_config('app.allow_rating_update', 'true', true);

    for v_rec in
      with agg as (
        select
          cs.user_id,
          sum(case when cs.solved then cs.score else 0 end)::integer as total_score,
          sum(case when cs.solved then coalesce(cs.solved_minute, 0) + greatest(0, cs.attempts - 1) * 10 else 0 end)::integer as penalty
        from public.contest_solves cs
        where cs.contest_id = p_contest_id
        group by cs.user_id
      ),
      standings as (
        select
          a.user_id,
          greatest(100, coalesce(pr.rating, 1200)) as old_rating,
          row_number() over (order by a.total_score desc, a.penalty asc, a.user_id asc)::integer as rn
        from agg a
        join public.profiles pr on pr.id = a.user_id
      )
      select
        s.user_id,
        s.old_rating,
        s.rn,
        round((select avg(o.old_rating) from standings o where o.user_id <> s.user_id))::integer as opp_avg
      from standings s
      order by s.rn
    loop
      v_opp_avg := coalesce(v_rec.opp_avg, 1200);
      v_actual := (v_n - v_rec.rn)::numeric / (v_n - 1)::numeric;

      select * into v_step
      from public.compute_elo_step(v_rec.old_rating, v_opp_avg, v_actual, 32);

      update public.profiles
      set
        rating = v_step.new_rating,
        max_rating = greatest(coalesce(max_rating, 1200), v_step.new_rating),
        competitive_rated_count = coalesce(competitive_rated_count, 0) + 1
      where id = v_rec.user_id;

      insert into public.rating_history (user_id, contest_id, contest_title, rank, old_rating, new_rating)
      values (v_rec.user_id, p_contest_id, v_contest.title_en, v_rec.rn, v_rec.old_rating, v_step.new_rating);
    end loop;
  end if;

  update public.contests set finalized = true where id = p_contest_id;
  return jsonb_build_object('finalized', true, 'rated', (v_n >= 2), 'participants', v_n);
end;
$$;

grant execute on function public.finalize_contest_ratings(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Loophole F: Arena Anti-Cheat (Private=Unrated, Public=Casual Elo K=16,
--    3/24h Opponent Cap, Abandon/Rage-Quit Forfeit)
-- ---------------------------------------------------------------------------
alter table public.arena_rooms
  add column if not exists is_private boolean generated always as (not is_public) stored;

alter table public.arena_rooms
  add column if not exists rated_finalized boolean not null default false;

alter table public.arena_rooms
  add column if not exists winner_id uuid references public.profiles(id) on delete set null;

alter table public.arena_rooms
  add column if not exists forfeited_by uuid references public.profiles(id) on delete set null;

alter table public.arena_rooms
  add column if not exists match_summary jsonb;

alter table public.arena_players
  add column if not exists abandoned boolean not null default false;

alter table public.arena_players
  add column if not exists abandoned_at timestamptz;

alter table public.arena_players
  add column if not exists last_seen_at timestamptz not null default now();

-- Prevent players from deleting themselves out of `arena_players` mid-match to dodge forfeits
drop policy if exists players_delete on public.arena_players;
create policy players_delete on public.arena_players
  for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.arena_rooms r
      where r.id = room_id and r.status = 'waiting'
    )
  );

-- Persistent Arena match results table (written ONLY by server RPCs)
create table if not exists public.arena_match_results (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.arena_rooms(id) on delete cascade,
  player_a uuid not null references public.profiles(id) on delete cascade,
  player_b uuid not null references public.profiles(id) on delete cascade,
  winner_id uuid references public.profiles(id) on delete set null,
  is_draw boolean not null default false,
  is_forfeit boolean not null default false,
  is_rated boolean not null default false,
  unrated_reason text,
  elo_before_a integer not null,
  elo_after_a integer not null,
  delta_a integer not null default 0,
  elo_before_b integer not null,
  elo_after_b integer not null,
  delta_b integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists arena_match_results_pair_idx
  on public.arena_match_results (player_a, player_b, created_at desc)
  where is_rated = true;

alter table public.arena_match_results enable row level security;
revoke insert, update, delete on public.arena_match_results from anon, authenticated;
drop policy if exists arena_match_results_select on public.arena_match_results;
create policy arena_match_results_select on public.arena_match_results
  for select to authenticated
  using (public.can_see_room(room_id) or player_a = auth.uid() or player_b = auth.uid());

-- Heartbeat RPC to accurately detect genuine disconnects vs. active players
create or replace function public.heartbeat_arena_player(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then return; end if;
  update public.arena_players
  set last_seen_at = now()
  where room_id = p_room_id and user_id = auth.uid() and not abandoned;
end;
$$;

grant execute on function public.heartbeat_arena_player(uuid) to authenticated;

-- Core Arena Casual Elo settlement (idempotent, advisory-locked)
create or replace function public.finalize_arena_match(
  p_room_id uuid,
  p_forfeiter_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room record;
  v_player_count integer := 0;
  v_p1 record;
  v_p2 record;
  v_winner uuid := null;
  v_is_draw boolean := false;
  v_is_forfeit boolean := (p_forfeiter_id is not null);
  v_is_rated boolean := false;
  v_unrated_reason text := null;
  v_pair_24h integer := 0;
  v_elo1 integer := 1200;
  v_elo2 integer := 1200;
  v_s1 numeric := 0.5;
  v_s2 numeric := 0.5;
  v_step1 record;
  v_step2 record;
  v_new1 integer;
  v_new2 integer;
  v_d1 integer := 0;
  v_d2 integer := 0;
  v_summary jsonb;
  v_h1 text;
  v_h2 text;
begin
  perform pg_advisory_xact_lock(hashtext('arena_finalize:' || p_room_id::text));

  select * into v_room from public.arena_rooms where id = p_room_id for update;
  if not found then
    raise exception 'room_not_found' using errcode = 'P0002';
  end if;

  if v_room.rated_finalized then
    return coalesce(v_room.match_summary, jsonb_build_object('already_finalized', true));
  end if;

  -- Only finalize if already finished, timer expired, or explicit forfeit
  if v_room.status = 'waiting' then
    return jsonb_build_object('finalized', false, 'reason', 'not_started');
  end if;

  if not v_is_forfeit and v_room.status = 'in_progress' and (v_room.ends_at is null or v_room.ends_at > now()) then
    -- Check if all lockout slots are locked
    if not (
      v_room.mode = 'lockout'
      and not exists (select 1 from public.arena_slots where room_id = p_room_id and locked_by is null)
    ) then
      return jsonb_build_object('finalized', false, 'reason', 'match_still_active');
    end if;
  end if;

  select count(*)::integer into v_player_count
  from public.arena_players
  where room_id = p_room_id;

  if v_player_count < 2 then
    v_is_rated := false;
    v_unrated_reason := 'insufficient_players';
    v_summary := jsonb_build_object(
      'finalized', true,
      'is_rated', false,
      'unrated_reason', v_unrated_reason,
      'is_forfeit', v_is_forfeit,
      'players', '[]'::jsonb
    );
    update public.arena_rooms
    set status = 'finished', rated_finalized = true, forfeited_by = p_forfeiter_id, match_summary = v_summary
    where id = p_room_id;
    return v_summary;
  end if;

  -- Rank players by score via pure CTE (forfeiter always finishes last; zero temp tables)
  with scores as (
    select
      ap.user_id,
      (ap.abandoned or ap.user_id = p_forfeiter_id) as abandoned,
      coalesce(sum(sl.points), 0)::integer as score,
      count(asv.label)::integer as solved,
      ap.joined_at
    from public.arena_players ap
    left join public.arena_solves asv on asv.room_id = ap.room_id and asv.user_id = ap.user_id
    left join public.arena_slots sl on sl.room_id = ap.room_id and sl.label = asv.label
    where ap.room_id = p_room_id
    group by ap.user_id, ap.abandoned, ap.joined_at
  ),
  ranked as (
    select
      user_id,
      score,
      solved,
      abandoned,
      row_number() over (order by abandoned asc, score desc, solved desc, joined_at asc)::integer as rn
    from scores
  )
  select user_id, score, solved, abandoned, rn into v_p1
  from ranked
  where rn = 1;

  with scores as (
    select
      ap.user_id,
      (ap.abandoned or ap.user_id = p_forfeiter_id) as abandoned,
      coalesce(sum(sl.points), 0)::integer as score,
      count(asv.label)::integer as solved,
      ap.joined_at
    from public.arena_players ap
    left join public.arena_solves asv on asv.room_id = ap.room_id and asv.user_id = ap.user_id
    left join public.arena_slots sl on sl.room_id = ap.room_id and sl.label = asv.label
    where ap.room_id = p_room_id
    group by ap.user_id, ap.abandoned, ap.joined_at
  ),
  ranked as (
    select
      user_id,
      score,
      solved,
      abandoned,
      row_number() over (order by abandoned asc, score desc, solved desc, joined_at asc)::integer as rn
    from scores
  )
  select user_id, score, solved, abandoned, rn into v_p2
  from ranked
  where (
    p_forfeiter_id is not null
    and v_p1.user_id <> p_forfeiter_id
    and user_id = p_forfeiter_id
  ) or (
    (p_forfeiter_id is null or v_p1.user_id = p_forfeiter_id)
    and rn = 2
  )
  limit 1;

  if not v_is_forfeit and v_p1.score = v_p2.score and not v_p1.abandoned and not v_p2.abandoned then
    v_is_draw := true;
    v_winner := null;
    v_s1 := 0.5;
    v_s2 := 0.5;
  else
    v_is_draw := false;
    v_winner := v_p1.user_id;
    v_s1 := 1.0;
    v_s2 := 0.0;
  end if;

  select greatest(100, coalesce(casual_elo, 1200)), handle into v_elo1, v_h1
  from public.profiles where id = v_p1.user_id for update;
  select greatest(100, coalesce(casual_elo, 1200)), handle into v_elo2, v_h2
  from public.profiles where id = v_p2.user_id for update;

  v_new1 := v_elo1;
  v_new2 := v_elo2;

  if not v_room.is_public then
    v_is_rated := false;
    v_unrated_reason := 'private_room';
  else
    -- Check 24-hour opponent farming cap (max 3 rated matches per pair)
    select count(*)::integer into v_pair_24h
    from public.arena_match_results
    where is_rated = true
      and created_at > now() - interval '24 hours'
      and (
        (player_a = v_p1.user_id and player_b = v_p2.user_id)
        or (player_a = v_p2.user_id and player_b = v_p1.user_id)
      );

    if v_pair_24h >= 3 then
      v_is_rated := false;
      v_unrated_reason := 'opponent_daily_cap';
    else
      v_is_rated := true;
    end if;
  end if;

  if v_is_rated then
    select * into v_step1 from public.compute_elo_step(v_elo1, v_elo2, v_s1, 16);
    select * into v_step2 from public.compute_elo_step(v_elo2, v_elo1, v_s2, 16);
    v_new1 := v_step1.new_rating;
    v_d1 := v_step1.delta;
    v_new2 := v_step2.new_rating;
    v_d2 := v_step2.delta;

    perform set_config('app.allow_rating_update', 'true', true);

    update public.profiles
    set casual_elo = v_new1, casual_rated_count = coalesce(casual_rated_count, 0) + 1
    where id = v_p1.user_id;

    update public.profiles
    set casual_elo = v_new2, casual_rated_count = coalesce(casual_rated_count, 0) + 1
    where id = v_p2.user_id;
  end if;

  insert into public.arena_match_results (
    room_id, player_a, player_b, winner_id, is_draw, is_forfeit, is_rated, unrated_reason,
    elo_before_a, elo_after_a, delta_a, elo_before_b, elo_after_b, delta_b
  ) values (
    p_room_id, v_p1.user_id, v_p2.user_id, v_winner, v_is_draw, v_is_forfeit, v_is_rated, v_unrated_reason,
    v_elo1, v_new1, v_d1, v_elo2, v_new2, v_d2
  );

  v_summary := jsonb_build_object(
    'finalized', true,
    'is_rated', v_is_rated,
    'unrated_reason', v_unrated_reason,
    'is_draw', v_is_draw,
    'is_forfeit', v_is_forfeit,
    'winner_id', v_winner,
    'forfeited_by', p_forfeiter_id,
    'players', jsonb_build_array(
      jsonb_build_object(
        'user_id', v_p1.user_id,
        'handle', v_h1,
        'score', v_p1.score,
        'elo_before', v_elo1,
        'elo_after', v_new1,
        'delta', v_d1,
        'abandoned', v_p1.abandoned
      ),
      jsonb_build_object(
        'user_id', v_p2.user_id,
        'handle', v_h2,
        'score', v_p2.score,
        'elo_before', v_elo2,
        'elo_after', v_new2,
        'delta', v_d2,
        'abandoned', v_p2.abandoned
      )
    )
  );

  update public.arena_rooms
  set
    status = 'finished',
    rated_finalized = true,
    winner_id = v_winner,
    forfeited_by = p_forfeiter_id,
    match_summary = v_summary
  where id = p_room_id;

  if v_is_forfeit then
    insert into public.arena_events (room_id, user_id, kind, message_id, message_en)
    values (
      p_room_id,
      p_forfeiter_id,
      'forfeit',
      '@' || coalesce(v_h2, '?') || ' meninggalkan pertandingan (Forfeit). @' || coalesce(v_h1, '?') || ' menang.',
      '@' || coalesce(v_h2, '?') || ' abandoned the match (Forfeit). @' || coalesce(v_h1, '?') || ' wins.'
    );
  else
    insert into public.arena_events (room_id, user_id, kind, message_id, message_en)
    values (
      p_room_id,
      v_winner,
      'finish',
      case when v_is_draw then 'Pertandingan berakhir seri.' else 'Pertandingan selesai. Pemenang: @' || coalesce(v_h1, '?') || '.' end,
      case when v_is_draw then 'Match ended in a draw.' else 'Match finished. Winner: @' || coalesce(v_h1, '?') || '.' end
    );
  end if;

  return v_summary;
end;
$$;

grant execute on function public.finalize_arena_match(uuid, uuid) to authenticated, service_role;

-- Explicit forfeit / abandon / disconnect-timeout claim RPC
create or replace function public.forfeit_arena_match(
  p_room_id uuid,
  p_forfeiter_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.role(), '');
  v_room record;
  v_target uuid;
  v_target_player record;
begin
  if v_jwt_role <> 'service_role' and v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select * into v_room from public.arena_rooms where id = p_room_id;
  if not found then raise exception 'room_not_found'; end if;

  if v_room.status <> 'in_progress' then
    return coalesce(v_room.match_summary, jsonb_build_object('finalized', v_room.rated_finalized));
  end if;

  v_target := coalesce(p_forfeiter_id, v_uid);

  -- Authorization:
  -- 1. Self-resign / tab-close beacon (v_target = auth.uid() or service_role)
  -- 2. Remaining player claiming opponent disconnect after 45s of silence
  if v_jwt_role <> 'service_role' and v_target <> v_uid then
    if not public.is_room_member(p_room_id) then
      raise exception 'not_room_member' using errcode = '42501';
    end if;

    select * into v_target_player
    from public.arena_players
    where room_id = p_room_id and user_id = v_target;

    if not found then
      raise exception 'player_not_found' using errcode = 'P0002';
    end if;

    if v_target_player.last_seen_at > now() - interval '45 seconds'
       or (v_room.started_at is not null and v_room.started_at > now() - interval '45 seconds') then
      raise exception 'opponent_still_connected' using errcode = 'P0001';
    end if;
  end if;

  update public.arena_players
  set abandoned = true, abandoned_at = now()
  where room_id = p_room_id and user_id = v_target;

  return public.finalize_arena_match(p_room_id, v_target);
end;
$$;

grant execute on function public.forfeit_arena_match(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Loophole G: Qualified Province & School Leaderboards
--    Only counts users with `competitive_rated_count >= 5` OR >= 1 Formal Contest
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
      and (
        pp.competitive_rated_count >= 5
        or exists (
          select 1 from public.rating_history rh
          where rh.user_id = pp.id and rh.contest_id is not null
        )
      )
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
      and (
        pp.competitive_rated_count >= 5
        or exists (
          select 1 from public.rating_history rh
          where rh.user_id = pp.id and rh.contest_id is not null
        )
      )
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
