-- Peakconomics Migration 016:
--   A. Canonical Official vs. Community Classification (`problems.is_official`) & `PKO-` Repair
--   B. Unified Essay Submissions (`submit_essay_attempt`), 60% Pass Threshold (`finalize_essay_grade`),
--      Unique-User `SOLVED` Deduplication (`problem_stats`), and Idempotent First-Attempt Rating
--   C. Peer Review Table (`public.essay_peer_reviews`), Anti-Self-Review Trigger, Strict RLS,
--      and `SECURITY DEFINER` RPCs (`get_peer_review_queue`, `submit_peer_review`,
--      `toggle_submission_peer_review`)
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, `public.is_admin()`,
-- existing `profiles.role` values, or existing MCQ Elo / Tab-Lock / Daily Trillion systems.

-- ============================================================================
-- A. Canonical Official vs. Community Classification & `PKO-` Repair
-- ============================================================================

alter table public.problems
  add column if not exists is_official boolean not null default false;

-- Replace legacy `trg_enforce_problem_source` (from 002) with canonical trigger
drop trigger if exists trg_enforce_problem_source on public.problems;

create or replace function public.enforce_problem_official_classification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_jwt_role text := coalesce(auth.role(), '');
  v_is_privileged boolean := false;
  v_is_admin boolean := false;
  v_want_official boolean := false;
  v_clean_code text;
  v_vis text := coalesce(new.visibility, 'public');
begin
  -- Direct service_role or SQL Editor migrations (auth.uid() is null) keep full authority
  if v_jwt_role = 'service_role'
     or (auth.uid() is null and current_user in ('postgres', 'supabase_admin')) then
    v_is_privileged := true;
  else
    v_is_admin := public.is_admin();
  end if;

  -- Determine intended classification cleanly from both `is_official` and legacy `problem_source`
  if tg_op = 'INSERT' then
    v_want_official := coalesce(new.is_official, false) or coalesce(new.problem_source, 'community') = 'official';
  else
    if new.is_official is distinct from old.is_official then
      v_want_official := coalesce(new.is_official, false);
    elsif new.problem_source is distinct from old.problem_source then
      v_want_official := (coalesce(new.problem_source, 'community') = 'official');
    else
      v_want_official := coalesce(new.is_official, false) or coalesce(new.problem_source, 'community') = 'official';
    end if;
  end if;

  v_clean_code := upper(btrim(coalesce(new.code, '')));

  if v_is_privileged or v_is_admin then
    new.is_official := v_want_official;
    new.problem_source := case when new.is_official then 'official' else 'community' end;

    if v_vis = 'contest_only' then
      -- Preserve `CNT-` (or host-assigned contest code) on private contest-only problems
      if v_clean_code <> '' then
        new.code := v_clean_code;
      end if;
    else
      -- Public visibility: enforce `PKO-` when official, `PKC-` when community
      if new.is_official then
        if v_clean_code like 'PKO-%' then
          new.code := v_clean_code;
        elsif v_clean_code like 'PKC-%' then
          new.code := 'PKO-' || substr(v_clean_code, 5);
        elsif v_clean_code <> '' then
          new.code := 'PKO-' || v_clean_code;
        end if;
      else
        if v_clean_code like 'PKC-%' then
          new.code := v_clean_code;
        elsif v_clean_code like 'PKO-%' then
          new.code := 'PKC-' || substr(v_clean_code, 5);
        elsif v_clean_code <> '' then
          new.code := 'PKC-' || v_clean_code;
        end if;
      end if;
    end if;
  else
    -- Non-admin authors are strictly Community (`is_official = false`, `problem_source = 'community'`)
    new.is_official := false;
    new.problem_source := 'community';

    if v_clean_code like 'PKO-%' then
      new.code := 'PKC-' || substr(v_clean_code, 5);
    elsif v_clean_code like 'CNT-%' and v_vis <> 'contest_only' then
      new.code := 'PKC-' || substr(v_clean_code, 5);
    elsif v_clean_code <> '' then
      new.code := v_clean_code;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_problem_official_classification on public.problems;
create trigger trg_enforce_problem_official_classification
  before insert or update on public.problems
  for each row
  execute function public.enforce_problem_official_classification();

-- Repair existing misclassified rows idempotently (fixes PKO-7607 and any similar admin PKO-% rows)
do $$
begin
  perform set_config('app.allow_problem_calibration', 'true', true);

  -- 1. Any `PKO-%` row authored by an admin is canonically Official
  update public.problems p
  set
    is_official = true,
    problem_source = 'official'
  where upper(p.code) like 'PKO-%'
    and exists (
      select 1
      from public.profiles pr
      where pr.id = p.author_id
        and pr.role = 'admin'
    )
    and (p.is_official is distinct from true or p.problem_source is distinct from 'official');

  -- 2. Sync any already-marked `problem_source = 'official'` rows to `is_official = true`
  update public.problems p
  set is_official = true
  where p.problem_source = 'official'
    and p.is_official is distinct from true;

  -- 3. Ensure all remaining non-official rows are synchronized to `is_official = false, problem_source = 'community'`
  update public.problems p
  set
    is_official = false,
    problem_source = 'community'
  where coalesce(p.is_official, false) = false
    and p.problem_source is distinct from 'community';
end
$$;

create index if not exists idx_problems_public_official
  on public.problems (is_official, visibility, status, created_at desc);

-- Re-assert column-level SELECT grants on `public.problems` (adding `is_official`,
-- still NEVER exposing `editorials` or `diagram_config`)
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
  essay_parts,
  is_official
) on public.problems to anon, authenticated;

-- Append `is_official` at the END of `public.problems_public` so view replacement stays idempotent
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
    essay_parts,
    is_official
  from public.problems;

grant select on public.problems_public to anon, authenticated;

-- Keep `problems` RLS aligned with canonical `is_official`
drop policy if exists problems_insert on public.problems;
create policy problems_insert on public.problems
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and (
      (public.is_admin() and status in ('draft', 'published'))
      or (
        is_official = false
        and problem_source = 'community'
        and status in ('draft', 'published')
      )
    )
  );

drop policy if exists problems_update on public.problems;
create policy problems_update on public.problems
  for update to authenticated
  using (
    public.is_admin()
    or (
      is_official = false
      and problem_source = 'community'
      and author_id = auth.uid()
      and status <> 'removed'
    )
  )
  with check (
    public.is_admin()
    or (
      is_official = false
      and problem_source = 'community'
      and author_id = auth.uid()
      and status in ('draft', 'published')
    )
  );

-- ============================================================================
-- B. Unified Essay Submissions, 60% Pass Threshold, `SOLVED` Deduplication
--    and Idempotent First-Attempt Rating
-- ============================================================================

alter table public.submissions
  add column if not exists essay_answers jsonb;

alter table public.submissions
  add column if not exists ai_review jsonb;

alter table public.submissions
  add column if not exists ai_reviewed_at timestamptz;

alter table public.submissions
  add column if not exists score numeric;

alter table public.submissions
  add column if not exists max_score numeric default 100;

alter table public.submissions
  add column if not exists score_pct numeric;

alter table public.submissions
  add column if not exists is_correct boolean;

alter table public.submissions
  add column if not exists status text not null default 'attempted';

alter table public.submissions
  add column if not exists peer_review_status text not null default 'none';

alter table public.submissions
  add column if not exists rating_applied boolean not null default false;

alter table public.submissions
  add column if not exists rating_delta integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'submissions_status_check' and conrelid = 'public.submissions'::regclass
  ) then
    alter table public.submissions
      add constraint submissions_status_check
      check (status in ('solved', 'attempted', 'pending_review'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'submissions_peer_review_status_check' and conrelid = 'public.submissions'::regclass
  ) then
    alter table public.submissions
      add constraint submissions_peer_review_status_check
      check (peer_review_status in ('none', 'open', 'reviewed', 'closed'));
  end if;
end
$$;

-- Backfill existing submissions rows cleanly without disturbing history
update public.submissions
set
  is_correct = case
    when is_correct is not null then is_correct
    when verdict = 'AC' then true
    when verdict = 'WA' then false
    else null
  end,
  status = case
    when verdict = 'AC' or is_correct = true then 'solved'
    when verdict = 'PR' and format = 'ESSAY' and ai_review is null then 'pending_review'
    when verdict = 'PR' then 'pending_review'
    else 'attempted'
  end,
  score_pct = case
    when score_pct is not null then score_pct
    when max_score > 0 and verdict in ('AC', 'WA') then round((score::numeric / max_score::numeric) * 100.0, 2)
    else score_pct
  end,
  rating_applied = case
    when rating_applied = true or coalesce(is_rated, false) = true then true
    else false
  end
where is_correct is null
   or status not in ('solved', 'attempted', 'pending_review')
   or (verdict = 'AC' and status <> 'solved')
   or (verdict = 'PR' and status <> 'pending_review')
   or (coalesce(is_rated, false) = true and rating_applied = false);

-- Unique-User `SOLVED` Deduplication in `public.problem_stats`
-- Counts distinct `user_id` per `problem_id` across both MCQ (`verdict = 'AC'`) and passing Essays (`status = 'solved'` / `is_correct = true`)
create or replace view public.problem_stats as
  select
    problem_id,
    count(*)::int as attempts,
    count(distinct user_id) filter (
      where verdict = 'AC' or status = 'solved' or is_correct = true
    )::int as solved
  from public.submissions
  where coalesce(unrated_reason, '') <> 'author_self_attempt'
  group by problem_id;

grant select on public.problem_stats to anon, authenticated;

-- Append new status/score columns at the END of `public.public_submissions`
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
    s.rating_after,
    s.score_pct,
    s.status,
    s.peer_review_status,
    s.rating_applied,
    s.is_correct
  from public.submissions s
  join public.problems p on p.id = s.problem_id
  where p.status in ('published', 'removed')
    and coalesce(s.unrated_reason, '') <> 'author_self_attempt';

grant select on public.public_submissions to anon, authenticated;

-- Verify `public.submissions` SELECT RLS so users always see all their own MCQ & Essay rows
alter table public.submissions enable row level security;
grant select on public.submissions to authenticated;
drop policy if exists submissions_select on public.submissions;
drop policy if exists submissions_select_own_or_admin on public.submissions;
create policy submissions_select_own_or_admin on public.submissions
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_admin()
  );

-- Keep `_record_submission_atomic` synced with `is_official`, `status`, `is_correct`, `score_pct`, and `rating_applied`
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
  v_is_official boolean := false;
  v_ed_id text := '';
  v_ed_en text := '';
  v_ma_id text := null;
  v_ma_en text := null;
  v_essay_answers jsonb := null;
  v_status text := 'attempted';
  v_is_correct boolean := null;
  v_score_pct numeric := null;
begin
  if p_user_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_user_id::text || ':' || p_problem_id::text));
  perform pg_advisory_xact_lock(hashtext('user_sub:' || p_user_id::text));

  select
    id, code, author_id, format, rating, rated_attempt_count, points, status,
    problem_source, is_official, editorials, diagram_config, public_spec
  into v_prob
  from public.problems
  where id = p_problem_id
  for update;

  if not found then
    raise exception 'problem_not_found' using errcode = 'P0002';
  end if;

  v_is_official := coalesce(v_prob.is_official, false) or coalesce(v_prob.problem_source, 'community') = 'official';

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
  elsif v_is_official then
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
    if v_is_official then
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

  v_status := case
    when p_verdict = 'AC' then 'solved'
    when p_verdict = 'PR' then 'pending_review'
    else 'attempted'
  end;
  v_is_correct := case
    when p_verdict = 'AC' then true
    when p_verdict = 'WA' then false
    else null
  end;
  v_score_pct := case
    when p_max_score > 0 and p_verdict in ('AC', 'WA') then round((p_score::numeric / p_max_score::numeric) * 100.0, 2)
    else null
  end;

  insert into public.submissions (
    problem_id,
    user_id,
    format,
    verdict,
    score,
    max_score,
    score_pct,
    is_correct,
    status,
    peer_review_status,
    diagnostic,
    payload,
    essay_answers,
    contest_id,
    room_code,
    attempt_number,
    is_rated,
    rating_applied,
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
    v_score_pct,
    v_is_correct,
    v_status,
    'none',
    coalesce(p_diagnostic, ''),
    coalesce(p_payload, '{}'::jsonb),
    v_essay_answers,
    p_contest_id,
    case when p_room_code is not null then upper(p_room_code) else null end,
    v_attempt_num,
    v_is_rated,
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
-- RPC 1: `public.submit_essay_attempt`
-- Persists practice essay submission (`status = 'pending_review'`, opt-in peer review)
-- or delegates cleanly to `submit_contest_answer` during active contests (never opening peer review).
-- ---------------------------------------------------------------------------
create or replace function public.submit_essay_attempt(
  p_problem_id uuid,
  p_essay_answers jsonb,
  p_request_peer_review boolean default true,
  p_contest_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_prob record;
  v_secret record;
  v_is_admin boolean := false;
  v_attempt_number integer := 1;
  v_peer_status text := 'none';
  v_max_score integer := 100;
  v_parts_sum integer := 0;
  v_criteria_sum integer := 0;
  v_unrated_reason text := null;
  v_sub public.submissions;
  v_contest_res jsonb;
  v_ed_id text := '';
  v_ed_en text := '';
  v_ma_id text := null;
  v_ma_en text := null;
  v_clean_answers jsonb := case
    when p_essay_answers is not null and jsonb_typeof(p_essay_answers) = 'object' then p_essay_answers
    else '{}'::jsonb
  end;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select
    id, code, author_id, format, status, visibility, contest_id,
    points, public_spec, essay_parts, editorials, diagram_config
  into v_prob
  from public.problems
  where id = p_problem_id;

  if not found then
    raise exception 'problem_not_found' using errcode = 'P0002';
  end if;

  if v_prob.format <> 'ESSAY' then
    raise exception 'invalid_problem_format: submit_essay_attempt only supports ESSAY problems.'
      using errcode = '22023';
  end if;

  -- Contest Mode: persist into `contest_submissions` using active-contest rules, NEVER enabling peer review
  if p_contest_id is not null then
    v_contest_res := public.submit_contest_answer(
      p_contest_id,
      p_problem_id,
      v_clean_answers::text
    );
    return jsonb_build_object(
      'contest_mode', true,
      'contest_id', p_contest_id,
      'problem_id', p_problem_id,
      'peer_review_status', 'none',
      'saved', true,
      'result', v_contest_res
    );
  end if;

  v_is_admin := public.is_admin();
  if v_prob.status <> 'published' and v_prob.author_id <> v_uid and not v_is_admin then
    raise exception 'problem_not_published' using errcode = '42501';
  end if;
  if coalesce(v_prob.visibility, 'public') = 'contest_only' and v_prob.author_id <> v_uid and not v_is_admin then
    raise exception 'problem_not_accessible' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('essay_sub:' || v_uid::text || ':' || p_problem_id::text));

  select coalesce(max(attempt_number), 0) + 1
  into v_attempt_number
  from public.submissions
  where user_id = v_uid
    and problem_id = p_problem_id;

  -- Compute authoritative max score from structured essay_parts -> rubric criteria -> problem points
  if v_prob.essay_parts is not null
     and jsonb_typeof(v_prob.essay_parts) = 'array'
     and jsonb_array_length(v_prob.essay_parts) > 0 then
    select coalesce(sum(greatest(1, coalesce((elem ->> 'max_points')::integer, 0))), 0)::integer
    into v_parts_sum
    from jsonb_array_elements(v_prob.essay_parts) as elem;
  end if;

  if v_prob.public_spec is not null
     and jsonb_typeof(v_prob.public_spec -> 'criteria') = 'array'
     and jsonb_array_length(v_prob.public_spec -> 'criteria') > 0 then
    select coalesce(sum(greatest(1, coalesce((elem ->> 'maxPoints')::integer, 0))), 0)::integer
    into v_criteria_sum
    from jsonb_array_elements(v_prob.public_spec -> 'criteria') as elem;
  end if;

  v_max_score := case
    when v_parts_sum > 0 then v_parts_sum
    when v_criteria_sum > 0 then v_criteria_sum
    else greatest(1, coalesce(v_prob.points, 100))
  end;

  v_peer_status := case
    when coalesce(p_request_peer_review, true) and v_prob.status = 'published' then 'open'
    else 'none'
  end;

  v_unrated_reason := case
    when v_prob.author_id = v_uid then 'author_self_attempt'
    when v_prob.status <> 'published' then 'unpublished_problem'
    when v_attempt_number > 1 then 'repeat_attempt'
    else null
  end;

  insert into public.submissions (
    problem_id,
    user_id,
    format,
    verdict,
    score,
    max_score,
    score_pct,
    is_correct,
    status,
    peer_review_status,
    diagnostic,
    payload,
    essay_answers,
    contest_id,
    room_code,
    attempt_number,
    is_rated,
    rating_applied,
    rating_track,
    rating_delta,
    unrated_reason
  ) values (
    p_problem_id,
    v_uid,
    'ESSAY',
    'PR',
    0,
    v_max_score,
    null,
    null,
    'pending_review',
    v_peer_status,
    'Pending automated essay review.',
    jsonb_build_object('format', 'ESSAY', 'responses', v_clean_answers),
    v_clean_answers,
    null,
    null,
    v_attempt_number,
    false,
    false,
    'unrated',
    0,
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
  v_ma_id := coalesce(nullif(v_secret.model_answer_id, ''), v_prob.public_spec ->> 'modelAnswerId');
  v_ma_en := coalesce(nullif(v_secret.model_answer_en, ''), v_prob.public_spec ->> 'modelAnswerEn');

  return jsonb_build_object(
    'submission_id', v_sub.id,
    'submission', to_jsonb(v_sub),
    'attempt_number', v_attempt_number,
    'status', 'pending_review',
    'peer_review_status', v_peer_status,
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
      'essay_part_keys', coalesce(v_secret.essay_part_keys, '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.submit_essay_attempt(uuid, jsonb, boolean, uuid) from public, anon;
grant execute on function public.submit_essay_attempt(uuid, jsonb, boolean, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RPC 2: `public.finalize_essay_grade`
-- Applies 60% pass threshold, unique-user `SOLVED` deduplication, and idempotent
-- 1st-attempt Competitive / Casual Elo + Problem Calibration + `rating_history`.
-- ---------------------------------------------------------------------------
create or replace function public.finalize_essay_grade(
  p_submission_id uuid,
  p_earned_points numeric,
  p_max_points numeric,
  p_review_payload jsonb default null,
  p_pass_threshold numeric default 60
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(auth.role(), '');
  v_is_service boolean := (v_role = 'service_role');
  v_sub public.submissions;
  v_prob record;
  v_prof record;
  v_is_official boolean := false;
  v_max_pts numeric := 100;
  v_earned numeric := 0;
  v_pct numeric := 0;
  v_passed boolean := false;
  v_had_prior_solve boolean := false;
  v_solved_incremented boolean := false;
  v_has_other_rated boolean := false;
  v_author_daily_count integer := 0;
  v_should_apply_elo boolean := false;
  v_track text := 'unrated';
  v_unrated_reason text := null;
  v_before integer := null;
  v_after integer := null;
  v_delta integer := 0;
  v_track_rated_count integer := 0;
  v_elo_step record;
  v_cal_step record;
  v_prob_rating_after integer := null;
  v_new_status text := 'attempted';
  v_new_verdict text := 'WA';
begin
  select *
  into v_sub
  from public.submissions
  where id = p_submission_id
  for update;

  if not found then
    raise exception 'submission_not_found' using errcode = 'P0002';
  end if;

  if not v_is_service then
    if v_uid is null then
      raise exception 'not_authenticated' using errcode = '42501';
    end if;
    if v_sub.user_id <> v_uid and not public.is_admin() then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  end if;

  -- Serialize concurrent finalize calls for the same user
  perform pg_advisory_xact_lock(hashtext('user_sub:' || v_sub.user_id::text));

  select
    id, code, author_id, format, rating, rated_attempt_count, status,
    problem_source, is_official
  into v_prob
  from public.problems
  where id = v_sub.problem_id
  for update;

  if not found then
    raise exception 'problem_not_found' using errcode = 'P0002';
  end if;

  select
    id, rating, max_rating, casual_elo, competitive_rated_count, casual_rated_count
  into v_prof
  from public.profiles
  where id = v_sub.user_id
  for update;

  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  v_is_official := coalesce(v_prob.is_official, false) or coalesce(v_prob.problem_source, 'community') = 'official';
  v_max_pts := greatest(1, coalesce(p_max_points, v_sub.max_score, 100));
  v_earned := least(v_max_pts, greatest(0, coalesce(p_earned_points, 0)));
  v_pct := round((v_earned / v_max_pts) * 100.0, 2);
  v_passed := (v_pct >= coalesce(p_pass_threshold, 60));
  v_new_status := case when v_passed then 'solved' else 'attempted' end;
  v_new_verdict := case when v_passed then 'AC' else 'WA' end;

  -- Unique-User `SOLVED` Deduplication check (prior passing submission for same `(user_id, problem_id)`)
  select exists (
    select 1
    from public.submissions s
    where s.user_id = v_sub.user_id
      and s.problem_id = v_sub.problem_id
      and s.id <> v_sub.id
      and (s.status = 'solved' or s.is_correct = true or s.verdict = 'AC')
  ) into v_had_prior_solve;

  v_solved_incremented := (
    v_passed
    and not v_had_prior_solve
    and v_sub.user_id <> v_prob.author_id
    and v_sub.status <> 'solved'
    and coalesce(v_sub.is_correct, false) = false
  );

  -- Check if any OTHER submission already received a rating for this `(user_id, problem_id)`
  select exists (
    select 1
    from public.submissions s
    where s.user_id = v_sub.user_id
      and s.problem_id = v_sub.problem_id
      and s.id <> v_sub.id
      and (s.is_rated = true or s.rating_applied = true)
  ) into v_has_other_rated;

  -- Default current rating snapshot
  if v_is_official then
    v_before := greatest(100, coalesce(v_prof.rating, 1200));
  else
    v_before := greatest(100, coalesce(v_prof.casual_elo, 1200));
  end if;
  v_after := v_before;
  v_delta := 0;

  -- Idempotent 1st-attempt Elo eligibility (mirrors MCQ first-attempt rule strictly)
  if coalesce(v_sub.rating_applied, false) = true or coalesce(v_sub.is_rated, false) = true then
    -- Already rated previously (e.g., user clicked Re-run AI Review) — never double-apply Elo!
    v_should_apply_elo := false;
    v_track := coalesce(v_sub.rating_track, 'unrated');
    v_before := coalesce(v_sub.rating_before, v_before);
    v_after := coalesce(v_sub.rating_after, v_after);
    v_delta := 0;
    v_unrated_reason := v_sub.unrated_reason;
  elsif v_sub.contest_id is not null then
    v_unrated_reason := 'contest_submission';
  elsif v_sub.room_code is not null then
    v_unrated_reason := 'arena_match';
  elsif v_sub.user_id = v_prob.author_id then
    v_unrated_reason := 'author_self_attempt';
  elsif v_prob.status <> 'published' then
    v_unrated_reason := 'unpublished_problem';
  elsif v_sub.attempt_number > 1 or v_has_other_rated then
    v_unrated_reason := 'repeat_attempt';
  elsif v_is_official then
    v_should_apply_elo := true;
    v_track := 'competitive';
  else
    select count(*)::integer into v_author_daily_count
    from public.submissions s
    join public.problems pr on pr.id = s.problem_id
    where s.user_id = v_sub.user_id
      and s.is_rated = true
      and s.rating_track = 'casual'
      and pr.author_id = v_prob.author_id
      and s.created_at > now() - interval '24 hours';

    if v_author_daily_count >= 3 then
      v_should_apply_elo := false;
      v_track := 'unrated';
      v_unrated_reason := 'author_daily_cap';
    else
      v_should_apply_elo := true;
      v_track := 'casual';
    end if;
  end if;

  if v_should_apply_elo then
    if v_track = 'competitive' then
      v_before := greatest(100, coalesce(v_prof.rating, 1200));
      v_track_rated_count := coalesce(v_prof.competitive_rated_count, 0);
    else
      v_before := greatest(100, coalesce(v_prof.casual_elo, 1200));
      v_track_rated_count := coalesce(v_prof.casual_rated_count, 0);
    end if;

    -- Exact same balanced single-problem Elo formula (`spread = 600`, clamped `[0.20, 0.65]`, K=30 / K=20)
    select * into v_elo_step
    from public.compute_single_problem_elo_step(
      v_before,
      v_prob.rating,
      case when v_passed then 1.0 else 0.0 end,
      v_track_rated_count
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
      where id = v_sub.user_id;
    else
      update public.profiles
      set
        casual_elo = v_after,
        casual_rated_count = coalesce(casual_rated_count, 0) + 1
      where id = v_sub.user_id;
    end if;

    -- Auto-calibrate problem difficulty symmetrically with MCQ grading
    select * into v_cal_step
    from public.compute_problem_calibration_step(
      v_prob.rating,
      v_before,
      v_passed,
      coalesce(v_prob.rated_attempt_count, 0)
    );
    v_prob_rating_after := v_cal_step.new_problem_rating;

    perform set_config('app.allow_problem_calibration', 'true', true);
    update public.problems
    set
      rating = v_prob_rating_after,
      rated_attempt_count = coalesce(rated_attempt_count, 0) + 1
    where id = v_prob.id;

    -- Record audit point in `public.rating_history` (matching existing non-null columns)
    insert into public.rating_history (
      user_id,
      contest_id,
      contest_title,
      rank,
      old_rating,
      new_rating
    ) values (
      v_sub.user_id,
      null,
      coalesce(v_prob.code, 'ESSAY') || case when v_track = 'casual' then ' (Casual Essay)' else ' (Essay)' end,
      case when v_passed then 1 else 0 end,
      v_before,
      v_after
    );

    update public.submissions
    set
      score = round(v_earned)::integer,
      max_score = greatest(1, round(v_max_pts)::integer),
      score_pct = v_pct,
      is_correct = v_passed,
      verdict = v_new_verdict,
      status = v_new_status,
      ai_review = coalesce(p_review_payload, ai_review),
      ai_reviewed_at = case when p_review_payload is not null then now() else ai_reviewed_at end,
      diagnostic = case
        when v_passed then format('Solved · %s/%s (%s%%)', round(v_earned)::integer, greatest(1, round(v_max_pts)::integer), round(v_pct)::integer)
        else format('Attempted · %s/%s (%s%%)', round(v_earned)::integer, greatest(1, round(v_max_pts)::integer), round(v_pct)::integer)
      end,
      is_rated = true,
      rating_applied = true,
      rating_track = v_track,
      rating_before = v_before,
      rating_after = v_after,
      rating_delta = v_delta,
      unrated_reason = null
    where id = p_submission_id;
  else
    update public.submissions
    set
      score = round(v_earned)::integer,
      max_score = greatest(1, round(v_max_pts)::integer),
      score_pct = v_pct,
      is_correct = v_passed,
      verdict = v_new_verdict,
      status = v_new_status,
      ai_review = coalesce(p_review_payload, ai_review),
      ai_reviewed_at = case when p_review_payload is not null then now() else ai_reviewed_at end,
      diagnostic = case
        when v_passed then format('Solved · %s/%s (%s%%)', round(v_earned)::integer, greatest(1, round(v_max_pts)::integer), round(v_pct)::integer)
        else format('Attempted · %s/%s (%s%%)', round(v_earned)::integer, greatest(1, round(v_max_pts)::integer), round(v_pct)::integer)
      end,
      unrated_reason = case
        when coalesce(rating_applied, false) = true or coalesce(is_rated, false) = true then unrated_reason
        else v_unrated_reason
      end
    where id = p_submission_id;
  end if;

  return jsonb_build_object(
    'submission_id', p_submission_id,
    'status', v_new_status,
    'verdict', v_new_verdict,
    'score', round(v_earned)::integer,
    'max_score', greatest(1, round(v_max_pts)::integer),
    'score_pct', v_pct,
    'is_correct', v_passed,
    'attempt_number', v_sub.attempt_number,
    'rating_applied', v_should_apply_elo,
    'rating_track', v_track,
    'rating_before', v_before,
    'rating_delta', v_delta,
    'new_rating', v_after,
    'unrated_reason', case when v_should_apply_elo then null else v_unrated_reason end,
    'solved_incremented', v_solved_incremented
  );
end;
$$;

revoke all on function public.finalize_essay_grade(uuid, numeric, numeric, jsonb, numeric) from public, anon;
grant execute on function public.finalize_essay_grade(uuid, numeric, numeric, jsonb, numeric) to authenticated, service_role;

-- ============================================================================
-- C. Peer Review Table, Anti-Self-Review Trigger, Strict RLS & RPCs
-- ============================================================================

create table if not exists public.essay_peer_reviews (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  reviewer_id uuid not null references auth.users(id) on delete cascade,
  rubric_scores jsonb not null,
  total_score numeric not null check (total_score >= 0),
  max_score numeric not null check (max_score > 0),
  feedback text not null check (length(trim(feedback)) >= 10),
  created_at timestamptz not null default now(),
  constraint essay_peer_reviews_unique_reviewer unique (submission_id, reviewer_id)
);

create index if not exists idx_submissions_peer_queue
  on public.submissions (peer_review_status, created_at desc);

create index if not exists idx_peer_reviews_submission
  on public.essay_peer_reviews (submission_id, created_at desc);

create or replace function public.validate_peer_review_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_id uuid;
  v_status text;
begin
  select user_id, peer_review_status
  into v_owner_id, v_status
  from public.submissions
  where id = new.submission_id;

  if not found then
    raise exception 'SUBMISSION_NOT_OPEN' using errcode = 'P0002';
  end if;

  if v_owner_id = new.reviewer_id then
    raise exception 'SELF_REVIEW_FORBIDDEN' using errcode = '42501';
  end if;

  if v_status <> 'open' then
    raise exception 'SUBMISSION_NOT_OPEN' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_peer_review_insert on public.essay_peer_reviews;
create trigger trg_validate_peer_review_insert
  before insert on public.essay_peer_reviews
  for each row
  execute function public.validate_peer_review_insert();

alter table public.essay_peer_reviews enable row level security;

revoke all on public.essay_peer_reviews from public, anon;
grant select, insert on public.essay_peer_reviews to authenticated;
grant select, insert, update, delete on public.essay_peer_reviews to service_role;

drop policy if exists essay_peer_reviews_select on public.essay_peer_reviews;
create policy essay_peer_reviews_select on public.essay_peer_reviews
  for select to authenticated
  using (
    auth.uid() = reviewer_id
    or auth.uid() = (
      select s.user_id
      from public.submissions s
      where s.id = submission_id
    )
    or public.is_admin()
  );

drop policy if exists essay_peer_reviews_insert on public.essay_peer_reviews;
create policy essay_peer_reviews_insert on public.essay_peer_reviews
  for insert to authenticated
  with check (auth.uid() = reviewer_id);

drop policy if exists essay_peer_reviews_update on public.essay_peer_reviews;
create policy essay_peer_reviews_update on public.essay_peer_reviews
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists essay_peer_reviews_delete on public.essay_peer_reviews;
create policy essay_peer_reviews_delete on public.essay_peer_reviews
  for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- RPC 3: `public.get_peer_review_queue`
-- Returns anonymized open practice essays excluding caller's own & already-reviewed rows.
-- ---------------------------------------------------------------------------
create or replace function public.get_peer_review_queue(p_limit integer default 30)
returns table (
  submission_id uuid,
  problem_id uuid,
  problem_code text,
  title_id text,
  title_en text,
  domain text,
  statement_id text,
  statement_en text,
  essay_parts jsonb,
  rubric_criteria jsonb,
  essay_answers jsonb,
  submitted_at timestamptz,
  solver_alias text,
  existing_review_count integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(100, greatest(1, coalesce(p_limit, 30)));
begin
  if v_uid is null then
    return;
  end if;

  return query
  select
    s.id as submission_id,
    p.id as problem_id,
    p.code as problem_code,
    coalesce(p.statements -> 'id' ->> 'title', '') as title_id,
    coalesce(p.statements -> 'en' ->> 'title', '') as title_en,
    p.domain::text as domain,
    coalesce(p.statements -> 'id' ->> 'body', '') as statement_id,
    coalesce(p.statements -> 'en' ->> 'body', '') as statement_en,
    p.essay_parts as essay_parts,
    coalesce(p.public_spec -> 'criteria', '[]'::jsonb) as rubric_criteria,
    coalesce(s.essay_answers, s.payload -> 'responses', '{}'::jsonb) as essay_answers,
    s.created_at as submitted_at,
    'Solver #' || upper(substring(md5(s.user_id::text || s.id::text) from 1 for 4)) as solver_alias,
    (
      select count(*)::integer
      from public.essay_peer_reviews r
      where r.submission_id = s.id
    ) as existing_review_count
  from public.submissions s
  join public.problems p on p.id = s.problem_id
  where s.peer_review_status = 'open'
    and s.contest_id is null
    and p.format = 'ESSAY'
    and p.status = 'published'
    and coalesce(p.visibility, 'public') <> 'contest_only'
    and s.user_id <> v_uid
    and not exists (
      select 1
      from public.essay_peer_reviews r
      where r.submission_id = s.id
        and r.reviewer_id = v_uid
    )
  order by s.created_at desc
  limit v_limit;
end;
$$;

revoke all on function public.get_peer_review_queue(integer) from public, anon;
grant execute on function public.get_peer_review_queue(integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RPC 4: `public.submit_peer_review`
-- Server-side validates feedback & rubric bounds, computes totals, inserts review,
-- and transitions `peer_review_status` -> `'reviewed'` once >= 3 reviews exist.
-- ---------------------------------------------------------------------------
create or replace function public.submit_peer_review(
  p_submission_id uuid,
  p_rubric_scores jsonb,
  p_feedback text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sub record;
  v_feedback text := btrim(coalesce(p_feedback, ''));
  v_elem jsonb;
  v_awarded numeric;
  v_max numeric;
  v_total_score numeric := 0;
  v_max_score numeric := 0;
  v_review_id uuid;
  v_review_count integer := 0;
  v_new_peer_status text := 'open';
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if length(v_feedback) < 10 then
    raise exception 'FEEDBACK_TOO_SHORT: Feedback must be at least 10 characters.'
      using errcode = '22023';
  end if;

  if p_rubric_scores is null
     or jsonb_typeof(p_rubric_scores) <> 'array'
     or jsonb_array_length(p_rubric_scores) = 0 then
    raise exception 'INVALID_RUBRIC_SCORES: Rubric scores must be a non-empty array.'
      using errcode = '22023';
  end if;

  for v_elem in select * from jsonb_array_elements(p_rubric_scores)
  loop
    begin
      v_awarded := (v_elem ->> 'awarded_points')::numeric;
      v_max := (v_elem ->> 'max_points')::numeric;
    exception when others then
      raise exception 'INVALID_RUBRIC_SCORES: Rubric scores must contain numeric awarded_points and max_points.'
        using errcode = '22023';
    end;

    if v_awarded is null or v_max is null or v_max <= 0 or v_awarded < 0 or v_awarded > v_max then
      raise exception 'INVALID_RUBRIC_SCORES: Each criterion score must satisfy 0 <= awarded_points <= max_points.'
        using errcode = '22023';
    end if;

    v_total_score := v_total_score + v_awarded;
    v_max_score := v_max_score + v_max;
  end loop;

  if v_max_score <= 0 then
    raise exception 'INVALID_RUBRIC_SCORES: Total rubric max_score must be positive.'
      using errcode = '22023';
  end if;

  select id, problem_id, user_id, peer_review_status
  into v_sub
  from public.submissions
  where id = p_submission_id
  for update;

  if not found then
    raise exception 'SUBMISSION_NOT_OPEN' using errcode = 'P0002';
  end if;

  -- Insert triggers `validate_peer_review_insert()` (SELF_REVIEW_FORBIDDEN / SUBMISSION_NOT_OPEN)
  -- and unique constraint `essay_peer_reviews_unique_reviewer` (duplicate reviewer protection)
  insert into public.essay_peer_reviews (
    submission_id,
    problem_id,
    reviewer_id,
    rubric_scores,
    total_score,
    max_score,
    feedback
  ) values (
    v_sub.id,
    v_sub.problem_id,
    v_uid,
    p_rubric_scores,
    v_total_score,
    v_max_score,
    v_feedback
  )
  returning id into v_review_id;

  select count(*)::integer
  into v_review_count
  from public.essay_peer_reviews
  where submission_id = v_sub.id;

  if v_review_count >= 3 then
    v_new_peer_status := 'reviewed';
    update public.submissions
    set peer_review_status = 'reviewed'
    where id = v_sub.id;
  else
    v_new_peer_status := v_sub.peer_review_status;
  end if;

  return jsonb_build_object(
    'review_id', v_review_id,
    'total_score', v_total_score,
    'max_score', v_max_score,
    'submission_peer_status', v_new_peer_status
  );
end;
$$;

revoke all on function public.submit_peer_review(uuid, jsonb, text) from public, anon;
grant execute on function public.submit_peer_review(uuid, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RPC 5: `public.toggle_submission_peer_review`
-- Allows submission owner to opt in (`'open'`) or close (`'none'`) peer review.
-- ---------------------------------------------------------------------------
create or replace function public.toggle_submission_peer_review(
  p_submission_id uuid,
  p_enabled boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sub record;
  v_next_status text := case when coalesce(p_enabled, false) then 'open' else 'none' end;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select id, user_id, format, contest_id
  into v_sub
  from public.submissions
  where id = p_submission_id
  for update;

  if not found then
    raise exception 'submission_not_found' using errcode = 'P0002';
  end if;

  if v_sub.user_id <> v_uid and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_sub.format <> 'ESSAY' or v_sub.contest_id is not null then
    raise exception 'peer_review_not_supported' using errcode = '22023';
  end if;

  update public.submissions
  set peer_review_status = v_next_status
  where id = p_submission_id;

  return jsonb_build_object(
    'submission_id', p_submission_id,
    'peer_review_status', v_next_status
  );
end;
$$;

revoke all on function public.toggle_submission_peer_review(uuid, boolean) from public, anon;
grant execute on function public.toggle_submission_peer_review(uuid, boolean) to authenticated, service_role;
