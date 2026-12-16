-- Peakconomics Migration 007:
--   1. Balanced Single-Problem Elo (600-spread, [0.20, 0.65] clamp, K=20 standard / K=30 provisional)
--   2. Auto-Calibrating Problem Difficulty (`rated_attempt_count`, K_problem=8 -> 4, bounds [600, 2600])
--   3. Statement Exam Diagrams (`statement_diagram_config`), Optional Hints (`hint_id`, `hint_en`),
--      and explicit `numeric_tolerance` column
--   4. Mistake Notebook & Bookmarks (`public.problem_bookmarks` + expanded `public.public_submissions`)
--   5. Supabase Storage `problem-media` bucket + strict owner-folder RLS
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Problems: Calibration Counter, Statement Diagrams, Hints & Tolerance
-- ---------------------------------------------------------------------------
alter table public.problems
  add column if not exists rated_attempt_count integer not null default 0;

alter table public.problems
  add column if not exists statement_diagram_config jsonb;

alter table public.problems
  add column if not exists hint_id text;

alter table public.problems
  add column if not exists hint_en text;

alter table public.problems
  add column if not exists numeric_tolerance double precision;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'problems_rated_attempt_count_nonneg'
      and conrelid = 'public.problems'::regclass
  ) then
    alter table public.problems
      add constraint problems_rated_attempt_count_nonneg
      check (rated_attempt_count >= 0);
  end if;
end
$$;

-- Re-grant safe non-secret SELECT columns on `public.problems` (still strictly excluding
-- `editorials` and `diagram_config` from direct browser queries)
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
  updated_at,
  rated_attempt_count,
  statement_diagram_config,
  hint_id,
  hint_en,
  numeric_tolerance
) on public.problems to anon, authenticated;

-- Append new safe columns at the END of `public.problems_public` so CREATE OR REPLACE VIEW stays idempotent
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
    updated_at,
    rated_attempt_count,
    statement_diagram_config,
    hint_id,
    hint_en,
    numeric_tolerance
  from public.problems;

grant select on public.problems_public to anon, authenticated;

-- Prevent clients from directly mutating `rated_attempt_count` or tampering with published `rating`
create or replace function public.guard_problem_calibration_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allow_cal boolean := current_setting('app.allow_problem_calibration', true) = 'true';
  v_jwt_role text := coalesce(auth.role(), '');
  v_caller_is_admin boolean := false;
begin
  if v_allow_cal or v_jwt_role = 'service_role' or (auth.uid() is null and current_user in ('postgres', 'supabase_admin')) then
    return new;
  end if;

  if auth.uid() is not null then
    select exists (
      select 1 from public.profiles where id = auth.uid() and role = 'admin'
    ) into v_caller_is_admin;
  end if;

  -- Never allow direct client mutation of `rated_attempt_count`
  if new.rated_attempt_count is distinct from old.rated_attempt_count then
    raise exception 'protected_problem_column: rated_attempt_count can only be updated by the server.'
      using errcode = '42501';
  end if;

  -- Once published, only server calibration RPCs or admins may modify `problems.rating`
  if old.status = 'published' and new.rating is distinct from old.rating and not v_caller_is_admin then
    raise exception 'protected_problem_column: Published problem ratings are calibrated by the server.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_z_guard_problem_calibration on public.problems;
create trigger trg_z_guard_problem_calibration
  before update on public.problems
  for each row
  execute function public.guard_problem_calibration_columns();

-- ---------------------------------------------------------------------------
-- 2. Balanced Single-Problem Elo & Auto-Calibrating Problem Difficulty Math
--    (Matches `src/lib/elo.ts` identically)
-- ---------------------------------------------------------------------------
create or replace function public.compute_single_problem_elo_step(
  p_user_rating integer,
  p_problem_rating integer,
  p_actual numeric,
  p_rated_count integer default 10
)
returns table (
  new_rating integer,
  delta integer,
  k_used integer,
  expected_clamped numeric
)
language plpgsql
immutable
as $$
declare
  v_user integer := greatest(100, coalesce(p_user_rating, 1200));
  v_prob integer := greatest(100, coalesce(nullif(p_problem_rating, 0), 1200));
  v_exp_raw numeric;
  v_exp numeric;
  v_k integer;
  v_raw_delta integer;
  v_new integer;
begin
  -- 600-point spread clamped to [0.20, 0.65] eliminates punishing +1 / -15 swings
  v_exp_raw := 1.0 / (1.0 + power(10.0, (v_prob - v_user)::numeric / 600.0));
  v_exp := least(0.65, greatest(0.20, v_exp_raw));

  -- Provisional boost (K=30) for first 10 rated attempts on this track, then K=20
  v_k := case when coalesce(p_rated_count, 0) < 10 then 30 else 20 end;
  v_raw_delta := round(v_k * (p_actual - v_exp))::integer;

  -- Non-zero stakes rule for decisive outcomes (anti-zero-risk guessing)
  if p_actual >= 0.999 and v_raw_delta < 1 then
    v_raw_delta := 1;
  elsif p_actual <= 0.001 and v_raw_delta > -1 then
    v_raw_delta := -1;
  end if;

  v_new := greatest(100, v_user + v_raw_delta);
  return query select v_new, (v_new - v_user), v_k, v_exp;
end;
$$;

create or replace function public.compute_problem_calibration_step(
  p_problem_rating integer,
  p_user_rating integer,
  p_user_solved boolean,
  p_rated_attempt_count integer default 0
)
returns table (
  new_problem_rating integer,
  delta integer
)
language plpgsql
immutable
as $$
declare
  v_prob integer := greatest(600, least(2600, coalesce(nullif(p_problem_rating, 0), 1200)));
  v_user integer := greatest(100, coalesce(p_user_rating, 1200));
  v_exp_user_raw numeric;
  v_exp_prob numeric;
  v_actual_prob numeric;
  v_k_prob integer;
  v_new integer;
begin
  -- Unclamped 600-spread mirror so problems calibrate accurately across the full rating pool
  v_exp_user_raw := 1.0 / (1.0 + power(10.0, (v_prob - v_user)::numeric / 600.0));
  v_exp_prob := 1.0 - v_exp_user_raw;
  v_actual_prob := case when p_user_solved then 0.0 else 1.0 end;
  v_k_prob := case when coalesce(p_rated_attempt_count, 0) < 15 then 8 else 4 end;

  v_new := greatest(
    600,
    least(2600, round(v_prob + v_k_prob * (v_actual_prob - v_exp_prob))::integer)
  );
  return query select v_new, (v_new - v_prob);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Update Atomic Submission Engine, Stakes Preview & Direct RPC Grading
-- ---------------------------------------------------------------------------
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
  v_track_rated_count integer := 0;
  v_k_used integer := 20;
  v_elo_step record;
  v_cal_step record;
  v_prob_rating_after integer := null;
  v_sub public.submissions;
  v_is_reviewer boolean := false;
begin
  if p_user_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- Prevent parallel double-click / race-condition exploits per (user, problem)
  perform pg_advisory_xact_lock(hashtext(p_user_id::text || ':' || p_problem_id::text));
  perform pg_advisory_xact_lock(hashtext('user_sub:' || p_user_id::text));

  select
    id, code, author_id, format, rating, rated_attempt_count, points, status,
    problem_source, editorials, diagram_config, public_spec
  into v_prob
  from public.problems
  where id = p_problem_id
  for update;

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

  -- Enforce 5-second per-user submission cooldown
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
    v_is_rated := false;
    v_track := 'unrated';
    v_unrated_reason := 'repeat_attempt';
  elsif coalesce(v_prob.problem_source, 'community') = 'official' then
    v_is_rated := true;
    v_track := 'competitive';
  else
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

  v_prob_rating_after := coalesce(nullif(v_prob.rating, 0), 1200);

  if v_is_rated then
    if v_track = 'competitive' then
      v_before := greatest(100, coalesce(v_prof.rating, 1200));
      v_track_rated_count := coalesce(v_prof.competitive_rated_count, 0);
    else
      v_before := greatest(100, coalesce(v_prof.casual_elo, 1200));
      v_track_rated_count := coalesce(v_prof.casual_rated_count, 0);
    end if;

    select * into v_elo_step
    from public.compute_single_problem_elo_step(
      v_before,
      v_prob.rating,
      case when p_verdict = 'AC' then 1.0 else 0.0 end,
      v_track_rated_count
    );

    v_after := v_elo_step.new_rating;
    v_delta := v_elo_step.delta;
    v_k_used := v_elo_step.k_used;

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

    -- Auto-calibrate problem difficulty against the student's pre-attempt rating
    select * into v_cal_step
    from public.compute_problem_calibration_step(
      v_prob.rating,
      v_before,
      (p_verdict = 'AC'),
      coalesce(v_prob.rated_attempt_count, 0)
    );
    v_prob_rating_after := v_cal_step.new_problem_rating;

    perform set_config('app.allow_problem_calibration', 'true', true);
    update public.problems
    set
      rating = v_prob_rating_after,
      rated_attempt_count = coalesce(rated_attempt_count, 0) + 1
    where id = p_problem_id;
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
    'k_used', v_k_used,
    'is_provisional', (v_is_rated and v_track_rated_count < 10),
    'problem_rating_after', v_prob_rating_after,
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

-- Upgrade `submit_problem_answer` to support both MCQ and NUMERIC (with numeric_tolerance)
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
  v_payload jsonb;
  v_submitted_num double precision;
  v_expected_num double precision;
  v_tol double precision;
  v_tol_mode text;
  v_allowed double precision;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select id, format, points, numeric_tolerance into v_prob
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

  if v_prob.format = 'MCQ' then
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
    v_payload := jsonb_build_object('format', 'MCQ', 'selectedOptionIds', jsonb_build_array(p_selected_option));

  elsif v_prob.format = 'NUMERIC' then
    begin
      v_submitted_num := replace(replace(btrim(coalesce(p_selected_option, '')), ',', ''), ' ', '')::double precision;
    exception when others then
      raise exception 'invalid_numeric_input' using errcode = 'P0001';
    end;

    v_expected_num := coalesce((v_key ->> 'expected')::double precision, 0);
    v_tol := greatest(0, coalesce(v_prob.numeric_tolerance, (v_key ->> 'tolerance')::double precision, 0.01));
    v_tol_mode := coalesce(v_key ->> 'toleranceMode', 'absolute');
    v_allowed := case
      when v_tol_mode = 'percent' then abs(v_expected_num) * (v_tol / 100.0)
      else v_tol
    end;

    v_is_correct := abs(v_submitted_num - v_expected_num) <= (v_allowed + 1e-9);
    if v_is_correct then
      v_verdict := 'AC';
      v_score := v_prob.points;
      v_diag := 'Numeric answer is within accepted tolerance.';
    else
      v_verdict := 'WA';
      v_score := 0;
      v_diag := 'Numeric answer is outside accepted tolerance.';
    end if;
    v_payload := jsonb_build_object('format', 'NUMERIC', 'rawValue', coalesce(p_selected_option, ''));

  else
    raise exception 'use_grade_api_for_format' using errcode = 'P0001';
  end if;

  return public._record_submission_atomic(
    v_uid,
    p_problem_id,
    v_verdict,
    v_score,
    v_prob.points,
    v_diag,
    v_payload,
    null,
    null
  );
end;
$$;

grant execute on function public.submit_problem_answer(uuid, text) to authenticated;

-- Pre-submit stakes preview RPC updated for Balanced Single-Problem Elo + Provisional Boost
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
  v_track_rated_count integer := 0;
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

  select rating, casual_elo, competitive_rated_count, casual_rated_count
  into v_prof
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
    v_track_rated_count := coalesce(v_prof.competitive_rated_count, 0);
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
      v_track_rated_count := coalesce(v_prof.casual_rated_count, 0);
    end if;
  end if;

  if v_track in ('competitive', 'casual') then
    select * into v_win from public.compute_single_problem_elo_step(v_user_rating, v_prob.rating, 1.0, v_track_rated_count);
    select * into v_loss from public.compute_single_problem_elo_step(v_user_rating, v_prob.rating, 0.0, v_track_rated_count);
    return jsonb_build_object(
      'authenticated', true,
      'is_rated', true,
      'rating_track', v_track,
      'attempt_number', v_prev_count + 1,
      'user_rating', v_user_rating,
      'win_delta', v_win.delta,
      'loss_delta', v_loss.delta,
      'k_used', v_win.k_used,
      'is_provisional', (v_track_rated_count < 10),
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
    'k_used', 0,
    'is_provisional', false,
    'unrated_reason', v_reason,
    'author_daily_used', v_author_daily
  );
end;
$$;

grant execute on function public.get_problem_stakes(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Expand `public.public_submissions` for Financial Rating Charts & Mistake Notebook
--    (Appends columns at the END to keep CREATE OR REPLACE VIEW idempotent)
-- ---------------------------------------------------------------------------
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
    s.unrated_reason,
    s.attempt_number,
    s.rating_before,
    s.rating_after
  from public.submissions s
  join public.problems p on p.id = s.problem_id
  where p.status = 'published'
    and coalesce(s.unrated_reason, '') <> 'author_self_attempt';

grant select on public.public_submissions to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Bookmarks Table (`public.problem_bookmarks`) with Strict Owner RLS
-- ---------------------------------------------------------------------------
create table if not exists public.problem_bookmarks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, problem_id)
);

create index if not exists problem_bookmarks_user_created_idx
  on public.problem_bookmarks (user_id, created_at desc);

alter table public.problem_bookmarks enable row level security;

drop policy if exists problem_bookmarks_select_own on public.problem_bookmarks;
create policy problem_bookmarks_select_own on public.problem_bookmarks
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists problem_bookmarks_insert_own on public.problem_bookmarks;
create policy problem_bookmarks_insert_own on public.problem_bookmarks
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists problem_bookmarks_delete_own on public.problem_bookmarks;
create policy problem_bookmarks_delete_own on public.problem_bookmarks
  for delete to authenticated
  using (user_id = auth.uid());

grant select, insert, delete on public.problem_bookmarks to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Supabase Storage: `problem-media` Bucket + Owner-Scoped Setter/Admin RLS
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'problem-media',
  'problem-media',
  true,
  5242880,
  array['image/webp', 'image/jpeg', 'image/png', 'image/gif']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists problem_media_public_select on storage.objects;
create policy problem_media_public_select on storage.objects
  for select to public
  using (bucket_id = 'problem-media');

drop policy if exists problem_media_auth_insert on storage.objects;
create policy problem_media_auth_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'problem-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists problem_media_auth_update on storage.objects;
create policy problem_media_auth_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'problem-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'problem-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists problem_media_auth_delete on storage.objects;
create policy problem_media_auth_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'problem-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
