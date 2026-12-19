-- Peakconomics Migration 015: Structured Multi-Part Essays & Automated Gemini Essay Review
--
-- Backward-compatible, fully idempotent migration adding:
--   1. `public.problems.essay_parts` (public sub-question definitions; null/[] = legacy single-part essay)
--      exposed via column-level SELECT grants and `public.problems_public` view.
--   2. `public.problem_secrets.essay_part_keys` (private per-part grading references; strictly locked by RLS).
--   3. `essay_answers`, `ai_review`, `ai_reviewed_at` on `public.submissions` and `public.contest_submissions`.
--   4. `public.essay_review_logs` rate-limit audit table + indexes + strict RLS.
--   5. Updated `SECURITY DEFINER` RPCs:
--      - `public.save_problem_editorial` (adds optional `p_essay_part_keys jsonb default null`)
--      - `public.get_problem_editorial` (includes `essay_part_keys` once unlocked)
--      - `public._record_submission_atomic` (persists `essay_answers` and returns `essay_part_keys`)
--      - `public.submit_contest_answer` (persists structured `essay_answers` for multi-part & legacy essays)
--      - `public.get_contest_state` (returns `essay_answers` in saved_answers and `submission_id`,
--        `essay_answers`, `ai_review`, `ai_reviewed_at`, `essay_part_keys` in unlocked post-finish review)
--      - `public.save_essay_ai_review(p_target_table text, p_submission_id uuid, p_review jsonb)`
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, `public.is_admin()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Multi-Part Essay Columns (Public Prompts vs. Private Grading Keys)
-- ---------------------------------------------------------------------------
alter table public.problems
  add column if not exists essay_parts jsonb;

alter table public.problem_secrets
  add column if not exists essay_part_keys jsonb;

-- Keep `public.problem_secrets` strictly inaccessible to clients directly
revoke all on public.problem_secrets from public, anon, authenticated;
grant select, insert, update, delete on public.problem_secrets to service_role;

-- Re-assert strict column-level SELECT grants on `public.problems` (adding `essay_parts`,
-- still NEVER granting `editorials` or `diagram_config`)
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
  updated_at,
  rated_attempt_count,
  statement_diagram_config,
  hint_id,
  hint_en,
  numeric_tolerance,
  like_count,
  dislike_count,
  removed_reason,
  question_format,
  format_payload,
  visibility,
  contest_id,
  essay_parts
) on public.problems to anon, authenticated;

-- Append `essay_parts` at the END of `public.problems_public`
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
    numeric_tolerance,
    like_count,
    dislike_count,
    removed_reason,
    question_format,
    format_payload,
    visibility,
    contest_id,
    essay_parts
  from public.problems;

grant select on public.problems_public to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Essay Answers & Automated Review Persistence Columns
-- ---------------------------------------------------------------------------
alter table public.submissions
  add column if not exists essay_answers jsonb;

alter table public.submissions
  add column if not exists ai_review jsonb;

alter table public.submissions
  add column if not exists ai_reviewed_at timestamptz;

alter table public.contest_submissions
  add column if not exists essay_answers jsonb;

alter table public.contest_submissions
  add column if not exists ai_review jsonb;

alter table public.contest_submissions
  add column if not exists ai_reviewed_at timestamptz;

-- Verify RLS on `public.submissions`: users read their own (`essay_answers`, `ai_review`), admins read all
alter table public.submissions enable row level security;
drop policy if exists submissions_select_own_or_admin on public.submissions;
create policy submissions_select_own_or_admin on public.submissions
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_admin()
  );

-- Verify RLS on `public.contest_submissions`:
-- Column-level SELECT excludes `is_correct` and `score` so mid-exam correctness can NEVER leak directly,
-- while allowing users to read their own `essay_answers` and `ai_review`, Contest Hosts to read submissions
-- for their own contests, and Admins to read all. Full graded breakdown continues via `get_contest_state`.
alter table public.contest_submissions enable row level security;
revoke all on public.contest_submissions from public, anon, authenticated;
grant select (
  id,
  contest_id,
  user_id,
  problem_id,
  problem_label,
  answer_text,
  answer_payload,
  essay_answers,
  ai_review,
  ai_reviewed_at,
  created_at,
  updated_at
) on public.contest_submissions to authenticated;
grant select, insert, update, delete on public.contest_submissions to service_role;

drop policy if exists contest_submissions_select on public.contest_submissions;
create policy contest_submissions_select on public.contest_submissions
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1
      from public.contests c
      where c.id = contest_id
        and c.created_by = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Server-Side Rate-Limit Audit Table (`public.essay_review_logs`)
-- ---------------------------------------------------------------------------
create table if not exists public.essay_review_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  submission_id uuid,
  contest_id uuid references public.contests(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_essay_review_logs_user_created
  on public.essay_review_logs (user_id, created_at desc);

create index if not exists idx_essay_review_logs_user_problem
  on public.essay_review_logs (user_id, problem_id, created_at desc);

alter table public.essay_review_logs enable row level security;

revoke all on public.essay_review_logs from public, anon, authenticated;
grant select on public.essay_review_logs to authenticated;
grant select, insert, update, delete on public.essay_review_logs to service_role;

drop policy if exists essay_review_logs_select on public.essay_review_logs;
create policy essay_review_logs_select on public.essay_review_logs
  for select to authenticated
  using (
    auth.uid() = user_id
    or public.is_admin()
  );

drop policy if exists essay_review_logs_insert on public.essay_review_logs;
drop policy if exists essay_review_logs_update on public.essay_review_logs;
drop policy if exists essay_review_logs_delete on public.essay_review_logs;

-- ---------------------------------------------------------------------------
-- 4. Update `save_problem_editorial` to Persist Private `essay_part_keys`
-- ---------------------------------------------------------------------------
drop function if exists public.save_problem_editorial(uuid, text, text, jsonb, text, text);
drop function if exists public.save_problem_editorial(uuid, text, text, jsonb, text, text, jsonb);

create or replace function public.save_problem_editorial(
  p_problem_id uuid,
  p_editorial_id text default '',
  p_editorial_en text default '',
  p_diagram_config jsonb default null,
  p_model_answer_id text default null,
  p_model_answer_en text default null,
  p_essay_part_keys jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_prob record;
  v_is_admin boolean := false;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select id, author_id, status
  into v_prob
  from public.problems
  where id = p_problem_id;

  if not found then
    raise exception 'problem_not_found' using errcode = 'P0002';
  end if;

  v_is_admin := public.is_admin();

  if not v_is_admin and not (v_prob.author_id = v_uid and v_prob.status <> 'removed') then
    raise exception 'Forbidden: only the problem author or an admin can edit editorials.'
      using errcode = '42501';
  end if;

  insert into public.problem_secrets (
    problem_id,
    editorial_id,
    editorial_en,
    diagram_config,
    model_answer_id,
    model_answer_en,
    essay_part_keys
  ) values (
    p_problem_id,
    coalesce(p_editorial_id, ''),
    coalesce(p_editorial_en, ''),
    p_diagram_config,
    coalesce(p_model_answer_id, ''),
    coalesce(p_model_answer_en, ''),
    p_essay_part_keys
  )
  on conflict (problem_id) do update set
    editorial_id = excluded.editorial_id,
    editorial_en = excluded.editorial_en,
    diagram_config = excluded.diagram_config,
    model_answer_id = case
      when p_model_answer_id is not null then excluded.model_answer_id
      else public.problem_secrets.model_answer_id
    end,
    model_answer_en = case
      when p_model_answer_en is not null then excluded.model_answer_en
      else public.problem_secrets.model_answer_en
    end,
    essay_part_keys = case
      when p_essay_part_keys is not null then excluded.essay_part_keys
      else public.problem_secrets.essay_part_keys
    end,
    updated_at = now();

  return jsonb_build_object(
    'saved', true,
    'problem_id', p_problem_id
  );
end;
$$;

revoke all on function public.save_problem_editorial(uuid, text, text, jsonb, text, text, jsonb) from public, anon;
grant execute on function public.save_problem_editorial(uuid, text, text, jsonb, text, text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Update `get_problem_editorial` to Include `essay_part_keys` Once Unlocked
-- ---------------------------------------------------------------------------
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
  v_secret record;
  v_has_attempted boolean := false;
  v_is_admin boolean := false;
  v_is_author boolean := false;
  v_access_reason text := null;
  v_ed_id text := '';
  v_ed_en text := '';
  v_ma_id text := null;
  v_ma_en text := null;
begin
  if v_uid is null then
    return jsonb_build_object(
      'locked', true,
      'unlocked', false,
      'has_attempted', false,
      'is_author_or_admin_preview', false,
      'access_reason', null,
      'editorial_id', null,
      'editorial_en', null,
      'editorials', null,
      'diagram_config', null,
      'model_answer_id', null,
      'model_answer_en', null,
      'essay_part_keys', null
    );
  end if;

  select id, author_id, format, editorials, diagram_config, public_spec
  into v_prob
  from public.problems
  where id = p_problem_id;

  if not found then
    return jsonb_build_object(
      'locked', true,
      'unlocked', false,
      'has_attempted', false,
      'is_author_or_admin_preview', false,
      'access_reason', null,
      'editorial_id', null,
      'editorial_en', null,
      'editorials', null,
      'diagram_config', null,
      'model_answer_id', null,
      'model_answer_en', null,
      'essay_part_keys', null
    );
  end if;

  select exists (
    select 1 from public.submissions s
    where s.user_id = v_uid and s.problem_id = p_problem_id
  ) into v_has_attempted;

  v_is_author := (v_prob.author_id = v_uid);
  v_is_admin := public.is_admin();

  if not (v_has_attempted or v_is_author or v_is_admin) then
    return jsonb_build_object(
      'locked', true,
      'unlocked', false,
      'has_attempted', false,
      'is_author_or_admin_preview', false,
      'access_reason', null,
      'editorial_id', null,
      'editorial_en', null,
      'editorials', null,
      'diagram_config', null,
      'model_answer_id', null,
      'model_answer_en', null,
      'essay_part_keys', null
    );
  end if;

  select
    editorial_id,
    editorial_en,
    diagram_config,
    model_answer_id,
    model_answer_en,
    essay_part_keys
  into v_secret
  from public.problem_secrets
  where problem_id = p_problem_id;

  v_ed_id := coalesce(nullif(v_secret.editorial_id, ''), coalesce(v_prob.editorials ->> 'id', ''));
  v_ed_en := coalesce(nullif(v_secret.editorial_en, ''), coalesce(v_prob.editorials ->> 'en', ''));

  if v_prob.format = 'ESSAY' then
    v_ma_id := coalesce(nullif(v_secret.model_answer_id, ''), v_prob.public_spec ->> 'modelAnswerId');
    v_ma_en := coalesce(nullif(v_secret.model_answer_en, ''), v_prob.public_spec ->> 'modelAnswerEn');
  end if;

  v_access_reason := case
    when v_has_attempted then 'attempted'
    when v_is_author then 'author'
    else 'admin'
  end;

  return jsonb_build_object(
    'locked', false,
    'unlocked', true,
    'has_attempted', v_has_attempted,
    'is_author_or_admin_preview', (not v_has_attempted and (v_is_author or v_is_admin)),
    'access_reason', v_access_reason,
    'editorial_id', v_ed_id,
    'editorial_en', v_ed_en,
    'editorials', jsonb_build_object('id', v_ed_id, 'en', v_ed_en),
    'diagram_config', coalesce(v_secret.diagram_config, v_prob.diagram_config),
    'model_answer_id', v_ma_id,
    'model_answer_en', v_ma_en,
    'essay_part_keys', case
      when v_prob.format = 'ESSAY' then coalesce(v_secret.essay_part_keys, '[]'::jsonb)
      else null
    end
  );
end;
$$;

grant execute on function public.get_problem_editorial(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Update `_record_submission_atomic` to Persist `essay_answers` & Return `essay_part_keys`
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
  v_secret record;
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
  v_is_admin boolean := false;
  v_ed_id text := '';
  v_ed_en text := '';
  v_ma_id text := null;
  v_ma_en text := null;
  v_essay_answers jsonb := null;
begin
  if p_user_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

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

  v_is_admin := (v_prof.role = 'admin');

  if v_prob.status <> 'published' and v_prob.author_id <> p_user_id and not v_is_admin then
    raise exception 'problem_not_published' using errcode = '42501';
  end if;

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

  if v_prob.format = 'ESSAY' then
    if jsonb_typeof(p_payload -> 'responses') = 'object' then
      v_essay_answers := p_payload -> 'responses';
    elsif jsonb_typeof(p_payload -> 'essay_answers') = 'object' then
      v_essay_answers := p_payload -> 'essay_answers';
    else
      v_essay_answers := '{}'::jsonb;
    end if;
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
    essay_answers,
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
    v_essay_answers,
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

  select
    editorial_id,
    editorial_en,
    diagram_config,
    model_answer_id,
    model_answer_en,
    essay_part_keys
  into v_secret
  from public.problem_secrets
  where problem_id = p_problem_id;

  v_ed_id := coalesce(nullif(v_secret.editorial_id, ''), coalesce(v_prob.editorials ->> 'id', ''));
  v_ed_en := coalesce(nullif(v_secret.editorial_en, ''), coalesce(v_prob.editorials ->> 'en', ''));

  if v_prob.format = 'ESSAY' then
    v_ma_id := coalesce(nullif(v_secret.model_answer_id, ''), v_prob.public_spec ->> 'modelAnswerId');
    v_ma_en := coalesce(nullif(v_secret.model_answer_en, ''), v_prob.public_spec ->> 'modelAnswerEn');
  end if;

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
      'locked', false,
      'unlocked', true,
      'has_attempted', true,
      'is_author_or_admin_preview', false,
      'access_reason', 'attempted',
      'editorial_id', v_ed_id,
      'editorial_en', v_ed_en,
      'editorials', jsonb_build_object('id', v_ed_id, 'en', v_ed_en),
      'diagram_config', coalesce(v_secret.diagram_config, v_prob.diagram_config),
      'model_answer_id', v_ma_id,
      'model_answer_en', v_ma_en,
      'essay_part_keys', case
        when v_prob.format = 'ESSAY' then coalesce(v_secret.essay_part_keys, '[]'::jsonb)
        else null
      end
    )
  );
end;
$$;

revoke all on function public._record_submission_atomic(uuid, uuid, text, integer, integer, text, jsonb, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Update `submit_contest_answer` & `get_contest_state` for Multi-Part Essays & AI Review
-- ---------------------------------------------------------------------------
create or replace function public.submit_contest_answer(
  p_contest_id uuid,
  p_problem_id uuid,
  p_answer text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_contest record;
  v_part public.contest_participants;
  v_deadline_at timestamptz;
  v_prob record;
  v_slot jsonb;
  v_label text;
  v_max_score integer := 100;
  v_secret_opt text := null;
  v_key jsonb := null;
  v_answer_raw text := btrim(coalesce(p_answer, ''));
  v_submitted_norm text := '';
  v_expected_norm text := '';
  v_submitted_arr text[];
  v_expected_arr text[];
  v_submitted_num double precision;
  v_expected_num double precision;
  v_tol double precision;
  v_tol_mode text;
  v_allowed double precision;
  v_is_correct boolean := null;
  v_score integer := 0;
  v_payload jsonb := '{}'::jsonb;
  v_essay_answers jsonb := null;
  v_parsed_json jsonb := null;
  v_saved public.contest_submissions;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if v_answer_raw = '' then
    raise exception 'empty_answer' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('contest_attempt:' || p_contest_id::text || ':' || v_uid::text));

  select
    id, starts_at, ends_at, duration_minutes, schedule_mode, problems
  into v_contest
  from public.contests
  where id = p_contest_id;

  if not found then
    raise exception 'contest_not_found' using errcode = 'P0002';
  end if;

  if v_now < v_contest.starts_at then
    raise exception 'contest_not_started' using errcode = 'P0001';
  end if;

  select * into v_part
  from public.contest_participants
  where contest_id = p_contest_id and user_id = v_uid
  for update;

  if not found or v_part.started_at is null then
    if v_now >= v_contest.ends_at then
      raise exception 'contest_ended' using errcode = 'P0001';
    end if;

    insert into public.contest_registrations (contest_id, user_id)
    values (p_contest_id, v_uid)
    on conflict do nothing;

    insert into public.contest_participants (contest_id, user_id, started_at)
    values (p_contest_id, v_uid, v_now)
    on conflict (contest_id, user_id) do update set
      started_at = coalesce(public.contest_participants.started_at, v_now)
    returning * into v_part;
  end if;

  if v_part.finished_at is not null then
    raise exception 'attempt_already_finished' using errcode = 'P0001';
  end if;

  v_deadline_at := public._compute_contest_deadline(
    v_contest.schedule_mode,
    v_contest.ends_at,
    v_contest.duration_minutes,
    v_part.started_at
  );

  if v_now > v_deadline_at + interval '5 seconds' then
    perform public.finish_contest_attempt(p_contest_id, 'timeout');
    raise exception 'contest_time_expired' using errcode = 'P0001';
  end if;

  select id, code, format, question_format, points, numeric_tolerance, contest_id
  into v_prob
  from public.problems
  where id = p_problem_id;

  if not found then
    raise exception 'problem_not_found' using errcode = 'P0002';
  end if;

  v_slot := public._find_contest_slot(v_contest.problems, v_prob.id, v_prob.code);
  if v_slot is null and v_prob.contest_id is distinct from p_contest_id then
    raise exception 'problem_not_in_contest' using errcode = '42501';
  end if;

  v_label := coalesce(nullif(btrim(v_slot ->> 'label'), ''), v_prob.code);
  v_max_score := greatest(1, coalesce((v_slot ->> 'points')::integer, v_prob.points, 100));

  select correct_option into v_secret_opt
  from public.problem_secrets
  where problem_id = p_problem_id;

  select answer_key into v_key
  from public.problem_keys
  where problem_id = p_problem_id;

  if v_prob.format = 'MCQ' and coalesce(v_prob.question_format, 'standard') = 'kompleks_bs' then
    v_expected_norm := upper(btrim(coalesce(
      nullif(v_secret_opt, ''),
      public.extract_secret_correct_option(v_key),
      ''
    )));
    v_submitted_norm := upper(v_answer_raw);

    if v_expected_norm ~ '^[TF]{3,5}$' then
      v_is_correct := (v_submitted_norm = v_expected_norm);
      v_score := case when v_is_correct then v_max_score else 0 end;
    else
      v_is_correct := false;
      v_score := 0;
    end if;

    v_payload := jsonb_build_object(
      'format', 'MCQ',
      'selectedOptionIds', jsonb_build_array(v_submitted_norm),
      'bsSequence', v_submitted_norm
    );

  elsif v_prob.format = 'MCQ' then
    select array_agg(distinct upper(btrim(tok)) order by upper(btrim(tok)))
    into v_submitted_arr
    from unnest(string_to_array(v_answer_raw, ',')) as tok
    where btrim(tok) <> '';

    v_submitted_norm := coalesce(array_to_string(v_submitted_arr, ','), '');

    if v_key is not null and jsonb_typeof(v_key -> 'correctOptionIds') = 'array' and jsonb_array_length(v_key -> 'correctOptionIds') > 0 then
      select array_agg(distinct upper(btrim(val)) order by upper(btrim(val)))
      into v_expected_arr
      from jsonb_array_elements_text(v_key -> 'correctOptionIds') as val
      where btrim(val) <> '';
      v_is_correct := (v_submitted_arr = v_expected_arr);
    else
      v_expected_norm := upper(btrim(coalesce(v_secret_opt, '')));
      v_is_correct := (v_expected_norm <> '' and v_submitted_norm = v_expected_norm);
    end if;

    v_score := case when coalesce(v_is_correct, false) then v_max_score else 0 end;
    v_payload := jsonb_build_object(
      'format', 'MCQ',
      'selectedOptionIds', to_jsonb(coalesce(v_submitted_arr, array[]::text[]))
    );

  elsif v_prob.format = 'NUMERIC' then
    begin
      v_submitted_num := replace(replace(v_answer_raw, ',', ''), ' ', '')::double precision;
      v_expected_num := coalesce((v_key ->> 'expected')::double precision, 0);
      v_tol := greatest(0, coalesce(v_prob.numeric_tolerance, (v_key ->> 'tolerance')::double precision, 0.01));
      v_tol_mode := coalesce(v_key ->> 'toleranceMode', 'absolute');
      v_allowed := case
        when v_tol_mode = 'percent' then abs(v_expected_num) * (v_tol / 100.0)
        else v_tol
      end;
      v_is_correct := abs(v_submitted_num - v_expected_num) <= (v_allowed + 1e-9);
    exception when others then
      v_is_correct := false;
    end;
    v_score := case when coalesce(v_is_correct, false) then v_max_score else 0 end;
    v_payload := jsonb_build_object('format', 'NUMERIC', 'rawValue', v_answer_raw);

  elsif v_prob.format = 'ESSAY' then
    v_is_correct := null;
    v_score := 0;
    if left(v_answer_raw, 1) = '{' then
      begin
        v_parsed_json := v_answer_raw::jsonb;
      exception when others then
        v_parsed_json := null;
      end;
    end if;

    if v_parsed_json is not null and jsonb_typeof(v_parsed_json) = 'object' then
      v_essay_answers := v_parsed_json;
      v_payload := jsonb_build_object('format', 'ESSAY', 'responses', v_parsed_json);
    else
      v_essay_answers := jsonb_build_object('legacy', v_answer_raw);
      v_payload := jsonb_build_object('format', 'ESSAY', 'responses', v_essay_answers, 'responseText', v_answer_raw);
    end if;

  else
    v_is_correct := null;
    v_score := 0;
    v_payload := jsonb_build_object('format', v_prob.format, 'responseText', v_answer_raw);
  end if;

  insert into public.contest_submissions (
    contest_id,
    user_id,
    problem_id,
    problem_label,
    answer_text,
    answer_payload,
    essay_answers,
    is_correct,
    score,
    max_score,
    updated_at
  ) values (
    p_contest_id,
    v_uid,
    p_problem_id,
    v_label,
    v_answer_raw,
    v_payload,
    v_essay_answers,
    v_is_correct,
    v_score,
    v_max_score,
    v_now
  )
  on conflict (contest_id, user_id, problem_id) do update set
    problem_label = excluded.problem_label,
    answer_text = excluded.answer_text,
    answer_payload = excluded.answer_payload,
    essay_answers = excluded.essay_answers,
    is_correct = excluded.is_correct,
    score = excluded.score,
    max_score = excluded.max_score,
    updated_at = v_now
  returning * into v_saved;

  return jsonb_build_object(
    'saved', true,
    'contest_id', p_contest_id,
    'problem_id', p_problem_id,
    'problem_label', v_saved.problem_label,
    'answer_text', v_saved.answer_text,
    'essay_answers', v_saved.essay_answers,
    'updated_at', v_saved.updated_at,
    'server_now', v_now
  );
end;
$$;

revoke all on function public.submit_contest_answer(uuid, uuid, text) from public, anon;
grant execute on function public.submit_contest_answer(uuid, uuid, text) to authenticated, service_role;

create or replace function public.get_contest_state(p_contest_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_contest record;
  v_part public.contest_participants;
  v_has_part boolean := false;
  v_deadline_at timestamptz := null;
  v_saved jsonb := '[]'::jsonb;
  v_review jsonb := null;
  v_is_host_or_admin boolean := false;
  v_proctor_summary jsonb := null;
begin
  select
    id, starts_at, ends_at, duration_minutes, schedule_mode,
    tab_lock_enabled, max_tab_violations, show_results_after_finish, created_by
  into v_contest
  from public.contests
  where id = p_contest_id;

  if not found then
    return jsonb_build_object('found', false, 'server_now', v_now);
  end if;

  if v_uid is not null then
    v_is_host_or_admin := public.is_admin() or (v_contest.created_by = v_uid);

    select * into v_part
    from public.contest_participants
    where contest_id = p_contest_id and user_id = v_uid;

    v_has_part := found;

    if v_has_part then
      v_deadline_at := public._compute_contest_deadline(
        v_contest.schedule_mode,
        v_contest.ends_at,
        v_contest.duration_minutes,
        v_part.started_at
      );

      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'problem_id', cs.problem_id,
            'problem_label', cs.problem_label,
            'answer_text', cs.answer_text,
            'essay_answers', cs.essay_answers,
            'updated_at', cs.updated_at
          )
          order by cs.problem_label
        ),
        '[]'::jsonb
      )
      into v_saved
      from public.contest_submissions cs
      where cs.contest_id = p_contest_id
        and cs.user_id = v_uid;

      if v_part.finished_at is not null
         and (coalesce(v_contest.show_results_after_finish, true) or v_now >= v_contest.ends_at or v_is_host_or_admin) then
        select coalesce(
          jsonb_agg(
            jsonb_build_object(
              'submission_id', cs.id,
              'problem_id', cs.problem_id,
              'problem_label', cs.problem_label,
              'answer_text', cs.answer_text,
              'essay_answers', cs.essay_answers,
              'ai_review', cs.ai_review,
              'ai_reviewed_at', cs.ai_reviewed_at,
              'is_correct', cs.is_correct,
              'score', cs.score,
              'max_score', cs.max_score,
              'correct_option', coalesce(
                nullif(ps.correct_option, ''),
                public.extract_secret_correct_option(pk.answer_key),
                case
                  when pk.answer_key is not null and jsonb_typeof(pk.answer_key -> 'correctOptionIds') = 'array'
                  then (
                    select string_agg(upper(val), ',')
                    from jsonb_array_elements_text(pk.answer_key -> 'correctOptionIds') as val
                  )
                  else null
                end
              ),
              'editorial_id', coalesce(ps.editorial_id, ''),
              'editorial_en', coalesce(ps.editorial_en, ''),
              'essay_part_keys', coalesce(ps.essay_part_keys, '[]'::jsonb)
            )
            order by cs.problem_label
          ),
          '[]'::jsonb
        )
        into v_review
        from public.contest_submissions cs
        left join public.problem_secrets ps on ps.problem_id = cs.problem_id
        left join public.problem_keys pk on pk.problem_id = cs.problem_id
        where cs.contest_id = p_contest_id
          and cs.user_id = v_uid;
      end if;
    end if;

    if v_is_host_or_admin then
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'user_id', cp.user_id,
            'started_at', cp.started_at,
            'finished_at', cp.finished_at,
            'finish_reason', cp.finish_reason,
            'tab_switch_count', cp.tab_switch_count,
            'total_score', cp.total_score,
            'penalty_minutes', cp.penalty_minutes
          )
          order by cp.total_score desc, cp.penalty_minutes asc
        ),
        '[]'::jsonb
      )
      into v_proctor_summary
      from public.contest_participants cp
      where cp.contest_id = p_contest_id;
    end if;
  end if;

  return jsonb_build_object(
    'found', true,
    'server_now', v_now,
    'deadline_at', v_deadline_at,
    'participant', case when v_has_part then to_jsonb(v_part) else null end,
    'saved_answers', v_saved,
    'review', v_review,
    'host_proctor_summary', v_proctor_summary
  );
end;
$$;

grant execute on function public.get_contest_state(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Persist Automated Essay Review RPC (`public.save_essay_ai_review`)
-- ---------------------------------------------------------------------------
create or replace function public.save_essay_ai_review(
  p_target_table text,
  p_submission_id uuid,
  p_review jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(auth.role(), '');
  v_is_service boolean := (v_role = 'service_role');
  v_is_admin boolean := false;
  v_owner_id uuid;
  v_updated_id uuid;
begin
  if p_target_table not in ('submissions', 'contest_submissions') then
    raise exception 'invalid_target_table' using errcode = '22023';
  end if;

  if not v_is_service then
    if v_uid is null then
      raise exception 'not_authenticated' using errcode = '42501';
    end if;
    v_is_admin := public.is_admin();
  end if;

  if p_target_table = 'submissions' then
    select user_id into v_owner_id
    from public.submissions
    where id = p_submission_id;

    if not found then
      raise exception 'submission_not_found' using errcode = 'P0002';
    end if;

    if not v_is_service and not v_is_admin and v_owner_id <> v_uid then
      raise exception 'forbidden' using errcode = '42501';
    end if;

    update public.submissions
    set
      ai_review = p_review,
      ai_reviewed_at = now()
    where id = p_submission_id
    returning id into v_updated_id;
  else
    select user_id into v_owner_id
    from public.contest_submissions
    where id = p_submission_id;

    if not found then
      raise exception 'submission_not_found' using errcode = 'P0002';
    end if;

    if not v_is_service and not v_is_admin and v_owner_id <> v_uid then
      raise exception 'forbidden' using errcode = '42501';
    end if;

    update public.contest_submissions
    set
      ai_review = p_review,
      ai_reviewed_at = now()
    where id = p_submission_id
    returning id into v_updated_id;
  end if;

  return v_updated_id;
end;
$$;

revoke all on function public.save_essay_ai_review(text, uuid, jsonb) from public, anon;
grant execute on function public.save_essay_ai_review(text, uuid, jsonb) to authenticated, service_role;
