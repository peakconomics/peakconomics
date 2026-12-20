-- Peakconomics Migration 018:
--   A. `attempt_number` Backfill & Supporting Indexes (`public.submissions`, `public.problems`)
--   B. Proportional True/False Score Columns & Expanded `status` Check Constraint
--      (`public.submissions`, `public.contest_submissions`, `public.public_submissions`)
--   C. Atomic 15-Second Per-Question Cooldown & `attempt_number` Assignment Trigger (`public.submissions` ONLY)
--   D. Post-Submission Anti-Fraud Edit Lock (`public.problems`, `public.problem_secrets`, `public.problem_keys`),
--      `public.problem_edit_audit_logs`, System Update Bypass (`peak.system_update`), and `admin_update_locked_problem`
--   E. Strict 3-Problems/Day Community Author Creation Limit Trigger & `get_daily_author_quota()` RPC
--   F. Remove Misapplied 3/Day Answering Cap + Upgrade Proportional T/F Grading & Symmetric Elo
--      Across `_record_submission_atomic`, `record_graded_submission`, `submit_problem_answer`,
--      `get_problem_stakes`, `finalize_essay_grade`, `grade_problem_guest`, `submit_contest_answer`, and `get_contest_state`
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, `public.is_admin()`,
-- existing `profiles.role` values, or Peak Trillion / Tab-Lock / Peer Review systems.

-- ============================================================================
-- A. `attempt_number` Column, Historical Backfill & Supporting Indexes
-- ============================================================================

alter table public.submissions
  add column if not exists attempt_number integer not null default 1;

with ranked as (
  select
    id,
    row_number() over (
      partition by user_id, problem_id
      order by created_at asc, id asc
    ) as rn
  from public.submissions
)
update public.submissions s
set attempt_number = r.rn
from ranked r
where s.id = r.id
  and s.attempt_number is distinct from r.rn;

create index if not exists idx_submissions_problem_attempt_created
  on public.submissions (problem_id, attempt_number, created_at desc);

create index if not exists idx_submissions_user_problem_created
  on public.submissions (user_id, problem_id, created_at desc);

create index if not exists idx_problems_author_created
  on public.problems (author_id, created_at desc);

-- ============================================================================
-- B. Proportional True/False Score Columns & `status` Constraint
-- ============================================================================

alter table public.submissions
  add column if not exists correct_count integer;

alter table public.submissions
  add column if not exists total_count integer;

alter table public.submissions
  add column if not exists score_ratio numeric(5,4);

alter table public.submissions
  add column if not exists statement_results jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'submissions_score_ratio_check'
      and conrelid = 'public.submissions'::regclass
  ) then
    alter table public.submissions
      add constraint submissions_score_ratio_check
      check (score_ratio is null or (score_ratio >= 0 and score_ratio <= 1));
  end if;
end
$$;

alter table public.contest_submissions
  add column if not exists correct_count integer;

alter table public.contest_submissions
  add column if not exists total_count integer;

alter table public.contest_submissions
  add column if not exists score_ratio numeric(5,4);

alter table public.contest_submissions
  add column if not exists statement_results jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'contest_submissions_score_ratio_check'
      and conrelid = 'public.contest_submissions'::regclass
  ) then
    alter table public.contest_submissions
      add constraint contest_submissions_score_ratio_check
      check (score_ratio is null or (score_ratio >= 0 and score_ratio <= 1));
  end if;
end
$$;

-- Expand `public.submissions.status` check constraint cleanly to include `'partial'` and `'incorrect'`
do $$
declare
  v_conname text;
begin
  for v_conname in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.submissions'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ~* '\mstatus\M'
      and c.conname <> 'submissions_peer_review_status_check'
  loop
    execute format('alter table public.submissions drop constraint if exists %I', v_conname);
  end loop;

  alter table public.submissions
    add constraint submissions_status_check
    check (status in ('solved', 'partial', 'incorrect', 'attempted', 'pending_review'));
end
$$;

-- Enforce First-Try-Only (`attempt_number = 1`) on `public.public_submissions` and append T/F columns at END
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
    s.is_correct,
    s.correct_count,
    s.total_count,
    s.score_ratio,
    s.statement_results
  from public.submissions s
  join public.problems p on p.id = s.problem_id
  where p.status in ('published', 'removed')
    and coalesce(p.visibility, 'public') = 'public'
    and coalesce(s.unrated_reason, '') <> 'author_self_attempt'
    and s.attempt_number = 1;

grant select on public.public_submissions to anon, authenticated;

-- Confirm `public.problem_stats` counts distinct solved users strictly when `verdict = 'AC' OR status = 'solved' OR is_correct = true`
-- (so `partial` and `incorrect` T/F submissions NEVER increment `solved`)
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

-- ============================================================================
-- C. Atomic 15-Second Per-Question Cooldown & `attempt_number` Trigger (`public.submissions` ONLY)
-- ============================================================================

create or replace function public.enforce_submission_cooldown_and_attempt()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last_created timestamptz;
  v_max_attempt integer := 0;
  v_elapsed numeric;
  v_retry integer;
begin
  -- Serialize concurrent submits for the exact `(user_id, problem_id)` pair only.
  -- Submitting Problem A NEVER blocks submitting Problem B.
  perform pg_advisory_xact_lock(
    hashtext('submission:' || new.user_id::text || ':' || new.problem_id::text)
  );

  select max(created_at), coalesce(max(attempt_number), 0)
  into v_last_created, v_max_attempt
  from public.submissions
  where user_id = new.user_id
    and problem_id = new.problem_id;

  -- Never apply 15s cooldown to contest submissions
  if new.contest_id is null and v_last_created is not null then
    v_elapsed := extract(epoch from (now() - v_last_created));
    if v_elapsed < 15 then
      v_retry := greatest(1, ceil(15 - v_elapsed)::integer);
      raise exception 'ANSWER_COOLDOWN:%', v_retry using errcode = 'P0001';
    end if;
  end if;

  new.attempt_number := v_max_attempt + 1;
  return new;
end;
$$;

drop trigger if exists trg_enforce_submission_cooldown_and_attempt on public.submissions;
create trigger trg_enforce_submission_cooldown_and_attempt
  before insert on public.submissions
  for each row
  execute function public.enforce_submission_cooldown_and_attempt();

-- ============================================================================
-- D. Post-Submission Anti-Fraud Edit Lock & Admin Audit Trail
-- ============================================================================

create or replace function public.problem_has_submissions(p_problem_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    exists (
      select 1 from public.submissions s where s.problem_id = p_problem_id
    )
    or exists (
      select 1 from public.contest_submissions cs where cs.problem_id = p_problem_id
    );
$$;

grant execute on function public.problem_has_submissions(uuid) to anon, authenticated, service_role;

create table if not exists public.problem_edit_audit_logs (
  id uuid primary key default gen_random_uuid(),
  problem_id uuid not null references public.problems(id) on delete cascade,
  admin_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (length(btrim(reason)) >= 5),
  changed_fields text[] not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_problem_edit_audit_logs_problem_created
  on public.problem_edit_audit_logs (problem_id, created_at desc);

alter table public.problem_edit_audit_logs enable row level security;

revoke all on public.problem_edit_audit_logs from public, anon, authenticated;
grant select, insert on public.problem_edit_audit_logs to authenticated;
grant select, insert, update, delete on public.problem_edit_audit_logs to service_role;

drop policy if exists problem_edit_audit_logs_select on public.problem_edit_audit_logs;
create policy problem_edit_audit_logs_select on public.problem_edit_audit_logs
  for select to authenticated
  using (public.is_admin());

drop policy if exists problem_edit_audit_logs_insert on public.problem_edit_audit_logs;
create policy problem_edit_audit_logs_insert on public.problem_edit_audit_logs
  for insert to authenticated
  with check (public.is_admin());

-- Lock protected content edits on `public.problems` once >= 1 submission exists.
-- Automated system updates (`peak.system_update = 'on'`, votes, Elo calibration) pass cleanly.
create or replace function public.enforce_problem_edit_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_system_update boolean :=
    current_setting('peak.system_update', true) = 'on'
    or current_setting('app.allow_problem_calibration', true) = 'true'
    or current_setting('app.allow_problem_vote_update', true) = 'true';
  v_admin_confirmed boolean := current_setting('peak.admin_locked_edit_confirmed', true) = 'on';
  v_content_changed boolean := false;
begin
  if v_system_update then
    return new;
  end if;

  -- Direct SQL Editor superuser migration runs (no JWT / auth.uid) remain unblocked
  if auth.uid() is null
     and coalesce(auth.role(), '') <> 'service_role'
     and current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  v_content_changed :=
    (new.code is distinct from old.code)
    or (new.domain is distinct from old.domain)
    or (new.format is distinct from old.format)
    or (new.question_format is distinct from old.question_format)
    or (new.format_payload is distinct from old.format_payload)
    or (new.essay_parts is distinct from old.essay_parts)
    or (new.statements is distinct from old.statements)
    or (new.public_spec is distinct from old.public_spec)
    or (new.statement_diagram_config is distinct from old.statement_diagram_config)
    or (new.diagram_config is distinct from old.diagram_config)
    or (new.editorials is distinct from old.editorials)
    or (new.hint_id is distinct from old.hint_id)
    or (new.hint_en is distinct from old.hint_en)
    or (new.numeric_tolerance is distinct from old.numeric_tolerance)
    or (new.points is distinct from old.points)
    or (new.source is distinct from old.source)
    or (new.is_official is distinct from old.is_official)
    or (new.problem_source is distinct from old.problem_source)
    or (new.rating is distinct from old.rating);

  -- Non-content metadata updates (votes, counters, timestamps) are never blocked
  if not v_content_changed then
    return new;
  end if;

  if public.problem_has_submissions(old.id) then
    if coalesce(auth.role(), '') = 'service_role' then
      if not v_admin_confirmed then
        raise exception 'PROBLEM_LOCKED_HAS_SUBMISSIONS' using errcode = 'P0001';
      end if;
    elsif not public.is_admin() then
      raise exception 'PROBLEM_LOCKED_HAS_SUBMISSIONS' using errcode = 'P0001';
    elsif not v_admin_confirmed then
      raise exception 'PROBLEM_LOCKED_HAS_SUBMISSIONS' using errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_problem_edit_lock on public.problems;
create trigger trg_enforce_problem_edit_lock
  before update on public.problems
  for each row
  execute function public.enforce_problem_edit_lock();

-- Matching edit-lock trigger on `public.problem_secrets`
create or replace function public.enforce_problem_secrets_edit_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_system_update boolean := current_setting('peak.system_update', true) = 'on';
  v_admin_confirmed boolean := current_setting('peak.admin_locked_edit_confirmed', true) = 'on';
  v_changed boolean := false;
begin
  if v_system_update then
    return new;
  end if;

  if auth.uid() is null
     and coalesce(auth.role(), '') <> 'service_role'
     and current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  v_changed :=
    (new.correct_option is distinct from old.correct_option)
    or (new.essay_part_keys is distinct from old.essay_part_keys)
    or (new.editorial_id is distinct from old.editorial_id)
    or (new.editorial_en is distinct from old.editorial_en)
    or (new.diagram_config is distinct from old.diagram_config)
    or (new.model_answer_id is distinct from old.model_answer_id)
    or (new.model_answer_en is distinct from old.model_answer_en);

  if not v_changed then
    return new;
  end if;

  if public.problem_has_submissions(old.problem_id) then
    if coalesce(auth.role(), '') = 'service_role' then
      if not v_admin_confirmed then
        raise exception 'PROBLEM_LOCKED_HAS_SUBMISSIONS' using errcode = 'P0001';
      end if;
    elsif not public.is_admin() or not v_admin_confirmed then
      raise exception 'PROBLEM_LOCKED_HAS_SUBMISSIONS' using errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_problem_secrets_edit_lock on public.problem_secrets;
create trigger trg_enforce_problem_secrets_edit_lock
  before update on public.problem_secrets
  for each row
  execute function public.enforce_problem_secrets_edit_lock();

-- Matching edit-lock trigger on `public.problem_keys` (defense-in-depth against direct key edits)
create or replace function public.enforce_problem_keys_edit_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_system_update boolean := current_setting('peak.system_update', true) = 'on';
  v_admin_confirmed boolean := current_setting('peak.admin_locked_edit_confirmed', true) = 'on';
begin
  if v_system_update then
    return new;
  end if;

  if auth.uid() is null
     and coalesce(auth.role(), '') <> 'service_role'
     and current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  if new.answer_key is not distinct from old.answer_key then
    return new;
  end if;

  if public.problem_has_submissions(old.problem_id) then
    if coalesce(auth.role(), '') = 'service_role' then
      if not v_admin_confirmed then
        raise exception 'PROBLEM_LOCKED_HAS_SUBMISSIONS' using errcode = 'P0001';
      end if;
    elsif not public.is_admin() or not v_admin_confirmed then
      raise exception 'PROBLEM_LOCKED_HAS_SUBMISSIONS' using errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_problem_keys_edit_lock on public.problem_keys;
create trigger trg_enforce_problem_keys_edit_lock
  before update on public.problem_keys
  for each row
  execute function public.enforce_problem_keys_edit_lock();

-- Ensure `sync_and_scrub_problem_secrets` marks its internal scrub as a system update
create or replace function public.sync_and_scrub_problem_secrets()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ed_id text := coalesce(new.editorials ->> 'id', '');
  v_ed_en text := coalesce(new.editorials ->> 'en', '');
  v_has_ed boolean := (btrim(v_ed_id) <> '' or btrim(v_ed_en) <> '');
  v_has_diag boolean := (new.diagram_config is not null);
  v_ma_id text := case when new.format = 'ESSAY' then coalesce(new.public_spec ->> 'modelAnswerId', '') else '' end;
  v_ma_en text := case when new.format = 'ESSAY' then coalesce(new.public_spec ->> 'modelAnswerEn', '') else '' end;
  v_has_ma boolean := (
    new.format = 'ESSAY'
    and (new.public_spec ? 'modelAnswerId' or new.public_spec ? 'modelAnswerEn')
  );
begin
  if pg_trigger_depth() > 1 then
    return new;
  end if;

  if tg_op = 'INSERT' then
    insert into public.problem_secrets (
      problem_id,
      editorial_id,
      editorial_en,
      diagram_config,
      model_answer_id,
      model_answer_en
    ) values (
      new.id,
      v_ed_id,
      v_ed_en,
      new.diagram_config,
      v_ma_id,
      v_ma_en
    )
    on conflict (problem_id) do update set
      editorial_id = case when btrim(excluded.editorial_id) <> '' then excluded.editorial_id else public.problem_secrets.editorial_id end,
      editorial_en = case when btrim(excluded.editorial_en) <> '' then excluded.editorial_en else public.problem_secrets.editorial_en end,
      diagram_config = coalesce(excluded.diagram_config, public.problem_secrets.diagram_config),
      model_answer_id = case when btrim(excluded.model_answer_id) <> '' then excluded.model_answer_id else public.problem_secrets.model_answer_id end,
      model_answer_en = case when btrim(excluded.model_answer_en) <> '' then excluded.model_answer_en else public.problem_secrets.model_answer_en end,
      updated_at = now();
  elsif v_has_ed or v_has_diag or (btrim(v_ma_id) <> '' or btrim(v_ma_en) <> '') then
    insert into public.problem_secrets (
      problem_id,
      editorial_id,
      editorial_en,
      diagram_config,
      model_answer_id,
      model_answer_en
    ) values (
      new.id,
      v_ed_id,
      v_ed_en,
      new.diagram_config,
      v_ma_id,
      v_ma_en
    )
    on conflict (problem_id) do update set
      editorial_id = case when v_has_ed then excluded.editorial_id else public.problem_secrets.editorial_id end,
      editorial_en = case when v_has_ed then excluded.editorial_en else public.problem_secrets.editorial_en end,
      diagram_config = case when v_has_diag then excluded.diagram_config else public.problem_secrets.diagram_config end,
      model_answer_id = case when btrim(v_ma_id) <> '' then excluded.model_answer_id else public.problem_secrets.model_answer_id end,
      model_answer_en = case when btrim(v_ma_en) <> '' then excluded.model_answer_en else public.problem_secrets.model_answer_en end,
      updated_at = now();
  end if;

  if new.editorials <> '{}'::jsonb or new.diagram_config is not null or v_has_ma then
    perform set_config('peak.system_update', 'on', true);
    perform set_config('app.allow_problem_calibration', 'true', true);
    update public.problems
    set
      editorials = '{}'::jsonb,
      diagram_config = null,
      public_spec = case
        when format = 'ESSAY' then (public_spec - 'modelAnswerId' - 'modelAnswerEn')
        else public_spec
      end
    where id = new.id;
    perform set_config('app.allow_problem_calibration', 'false', true);
    perform set_config('peak.system_update', 'off', true);
  end if;

  return new;
end;
$$;

-- Ensure `guard_problem_calibration_columns` honors `peak.system_update = 'on'`
create or replace function public.guard_problem_calibration_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allow_cal boolean :=
    current_setting('peak.system_update', true) = 'on'
    or current_setting('app.allow_problem_calibration', true) = 'true';
  v_allow_vote boolean := current_setting('app.allow_problem_vote_update', true) = 'true';
  v_jwt_role text := coalesce(auth.role(), '');
  v_caller_is_admin boolean := false;
begin
  if v_allow_cal or v_allow_vote or v_jwt_role = 'service_role' or (auth.uid() is null and current_user in ('postgres', 'supabase_admin')) then
    return new;
  end if;

  if auth.uid() is not null then
    select exists (
      select 1 from public.profiles where id = auth.uid() and role = 'admin'
    ) into v_caller_is_admin;
  end if;

  if new.rated_attempt_count is distinct from old.rated_attempt_count then
    raise exception 'protected_problem_column: rated_attempt_count can only be updated by the server.'
      using errcode = '42501';
  end if;

  if new.like_count is distinct from old.like_count
     or new.dislike_count is distinct from old.dislike_count then
    raise exception 'protected_problem_column: Vote counts can only be updated via vote_problem().'
      using errcode = '42501';
  end if;

  if new.removed_reason is distinct from old.removed_reason and not v_caller_is_admin then
    raise exception 'protected_problem_column: removed_reason can only be updated by moderation or admins.'
      using errcode = '42501';
  end if;

  if old.status = 'removed' and new.status is distinct from old.status and not v_caller_is_admin then
    raise exception 'protected_problem_status: Removed problems can only be restored by administrators.'
      using errcode = '42501';
  end if;

  if old.status = 'published' and new.rating is distinct from old.rating and not v_caller_is_admin then
    raise exception 'protected_problem_column: Published problem ratings are calibrated by the server.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

-- Update `vote_problem` to set `peak.system_update = 'on'` before updating counters/status
create or replace function public.vote_problem(
  p_problem_id uuid,
  p_vote smallint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_prob record;
  v_existing smallint;
  v_user_vote smallint := 0;
  v_like_count integer := 0;
  v_dislike_count integer := 0;
  v_removed boolean := false;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_vote is null or p_vote not in (-1, 0, 1) then
    raise exception 'invalid_vote: Vote must be -1, 0, or 1.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('problem_vote:' || p_problem_id::text));

  select id, author_id, status, problem_source, is_official
  into v_prob
  from public.problems
  where id = p_problem_id
  for update;

  if not found or v_prob.status <> 'published' then
    raise exception 'problem_not_available: Only published problems can receive votes.'
      using errcode = 'P0002';
  end if;

  if v_prob.author_id = v_uid then
    raise exception 'self_vote_forbidden: You cannot vote on your own problem.'
      using errcode = '42501';
  end if;

  select vote into v_existing
  from public.problem_votes
  where user_id = v_uid and problem_id = p_problem_id;

  if p_vote = 0 or (v_existing is not null and v_existing = p_vote) then
    delete from public.problem_votes
    where user_id = v_uid and problem_id = p_problem_id;
    v_user_vote := 0;
  else
    insert into public.problem_votes (user_id, problem_id, vote, updated_at)
    values (v_uid, p_problem_id, p_vote, now())
    on conflict (user_id, problem_id) do update
      set vote = excluded.vote,
          updated_at = now();
    v_user_vote := p_vote;
  end if;

  select
    count(*) filter (where vote = 1)::integer,
    count(*) filter (where vote = -1)::integer
  into v_like_count, v_dislike_count
  from public.problem_votes
  where problem_id = p_problem_id;

  v_removed := (
    v_dislike_count > 15
    and not coalesce(v_prob.is_official, false)
    and coalesce(v_prob.problem_source, 'community') <> 'official'
  );

  perform set_config('peak.system_update', 'on', true);
  perform set_config('app.allow_problem_vote_update', 'true', true);

  if v_removed then
    update public.problems
    set
      like_count = v_like_count,
      dislike_count = v_dislike_count,
      status = 'removed',
      removed_reason = 'community_dislikes'
    where id = p_problem_id;
  else
    update public.problems
    set
      like_count = v_like_count,
      dislike_count = v_dislike_count
    where id = p_problem_id;
  end if;

  return jsonb_build_object(
    'likeCount', v_like_count,
    'dislikeCount', v_dislike_count,
    'userVote', v_user_vote,
    'removed', v_removed
  );
end;
$$;

grant execute on function public.vote_problem(uuid, smallint) to authenticated;

-- Update `release_contest_problems` to set `peak.system_update = 'on'`
create or replace function public.release_contest_problems(p_contest_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contest record;
  v_codes text[];
  v_ids uuid[];
  v_count integer := 0;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Forbidden: admin access required.' using errcode = '42501';
  end if;

  select id, problems into v_contest
  from public.contests
  where id = p_contest_id;

  if not found then
    raise exception 'contest_not_found' using errcode = 'P0002';
  end if;

  select array_agg(slot ->> 'problem_code')
  into v_codes
  from jsonb_array_elements(coalesce(v_contest.problems, '[]'::jsonb)) as slot
  where coalesce(slot ->> 'problem_code', '') <> '';

  select array_agg((slot ->> 'problem_id')::uuid)
  into v_ids
  from jsonb_array_elements(coalesce(v_contest.problems, '[]'::jsonb)) as slot
  where coalesce(slot ->> 'problem_id', '') ~* '^[0-9a-f-]{36}$';

  perform set_config('peak.system_update', 'on', true);
  perform set_config('app.allow_problem_calibration', 'true', true);

  update public.problems
  set
    visibility = 'public',
    status = 'published'
  where visibility = 'contest_only'
    and (
      contest_id = p_contest_id
      or (v_codes is not null and code = any(v_codes))
      or (v_ids is not null and id = any(v_ids))
    );

  get diagnostics v_count = row_count;

  update public.contests
  set problems_released = true
  where id = p_contest_id;

  return jsonb_build_object(
    'released', true,
    'contest_id', p_contest_id,
    'released_count', v_count
  );
end;
$$;

-- Tighten RLS UPDATE policy on `public.problems` & `public.problem_keys` as defense-in-depth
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
      and not public.problem_has_submissions(id)
    )
  )
  with check (
    public.is_admin()
    or (
      is_official = false
      and problem_source = 'community'
      and author_id = auth.uid()
      and status in ('draft', 'published')
      and not public.problem_has_submissions(id)
    )
  );

drop policy if exists keys_update on public.problem_keys;
create policy keys_update on public.problem_keys
  for update to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.problems p
      where p.id = problem_id
        and p.author_id = auth.uid()
        and p.status <> 'removed'
        and not public.problem_has_submissions(p.id)
    )
  )
  with check (
    public.is_admin()
    or exists (
      select 1 from public.problems p
      where p.id = problem_id
        and p.author_id = auth.uid()
        and p.status <> 'removed'
        and not public.problem_has_submissions(p.id)
    )
  );

-- Update `save_problem_editorial` to respect post-submission edit lock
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
  v_locked boolean := false;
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

  v_locked := public.problem_has_submissions(p_problem_id);
  if v_locked then
    if not v_is_admin or current_setting('peak.admin_locked_edit_confirmed', true) <> 'on' then
      raise exception 'PROBLEM_LOCKED_HAS_SUBMISSIONS' using errcode = 'P0001';
    end if;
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

-- Audited Admin Override RPC for editing a locked problem (sets `peak.admin_locked_edit_confirmed = 'on'` transaction-locally)
create or replace function public.admin_update_locked_problem(
  p_problem_id uuid,
  p_admin_id uuid,
  p_reason text,
  p_problem_patch jsonb default '{}'::jsonb,
  p_answer_key jsonb default null,
  p_editorial_id text default null,
  p_editorial_en text default null,
  p_editorial_diagram jsonb default null,
  p_has_editorial_diagram boolean default false,
  p_model_answer_id text default null,
  p_model_answer_en text default null,
  p_essay_part_keys jsonb default null,
  p_has_essay_part_keys boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_jwt_role text := coalesce(auth.role(), '');
  v_actor_id uuid;
  v_is_actor_admin boolean := false;
  v_old_prob public.problems;
  v_old_secret public.problem_secrets;
  v_old_key jsonb;
  v_changed text[] := array[]::text[];
  v_patch jsonb := coalesce(p_problem_patch, '{}'::jsonb);
  v_clean_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_jwt_role = 'service_role' then
    v_actor_id := p_admin_id;
  else
    v_actor_id := auth.uid();
  end if;

  if v_actor_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select exists (
    select 1 from public.profiles where id = v_actor_id and role = 'admin'
  ) into v_is_actor_admin;

  if not v_is_actor_admin then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;

  if length(v_clean_reason) < 5 then
    raise exception 'AUDIT_REASON_REQUIRED' using errcode = 'P0001';
  end if;

  select * into v_old_prob
  from public.problems
  where id = p_problem_id
  for update;

  if not found then
    raise exception 'problem_not_found' using errcode = 'P0002';
  end if;

  select * into v_old_secret
  from public.problem_secrets
  where problem_id = p_problem_id;

  select answer_key into v_old_key
  from public.problem_keys
  where problem_id = p_problem_id;

  -- Record every modified field for the audit log
  if v_patch ? 'code' and (v_patch ->> 'code') is distinct from v_old_prob.code then v_changed := array_append(v_changed, 'code'); end if;
  if v_patch ? 'domain' and (v_patch ->> 'domain') is distinct from v_old_prob.domain then v_changed := array_append(v_changed, 'domain'); end if;
  if v_patch ? 'format' and (v_patch ->> 'format') is distinct from v_old_prob.format then v_changed := array_append(v_changed, 'format'); end if;
  if v_patch ? 'question_format' and (v_patch ->> 'question_format') is distinct from v_old_prob.question_format then v_changed := array_append(v_changed, 'question_format'); end if;
  if v_patch ? 'format_payload' and (v_patch -> 'format_payload') is distinct from v_old_prob.format_payload then v_changed := array_append(v_changed, 'format_payload'); end if;
  if v_patch ? 'essay_parts' and (v_patch -> 'essay_parts') is distinct from v_old_prob.essay_parts then v_changed := array_append(v_changed, 'essay_parts'); end if;
  if v_patch ? 'statements' and (v_patch -> 'statements') is distinct from v_old_prob.statements then v_changed := array_append(v_changed, 'statements'); end if;
  if v_patch ? 'public_spec' and (v_patch -> 'public_spec') is distinct from v_old_prob.public_spec then v_changed := array_append(v_changed, 'public_spec'); end if;
  if v_patch ? 'statement_diagram_config' and (v_patch -> 'statement_diagram_config') is distinct from v_old_prob.statement_diagram_config then v_changed := array_append(v_changed, 'statement_diagram_config'); end if;
  if v_patch ? 'hint_id' and (v_patch ->> 'hint_id') is distinct from v_old_prob.hint_id then v_changed := array_append(v_changed, 'hint_id'); end if;
  if v_patch ? 'hint_en' and (v_patch ->> 'hint_en') is distinct from v_old_prob.hint_en then v_changed := array_append(v_changed, 'hint_en'); end if;
  if v_patch ? 'rating' and (v_patch ->> 'rating')::integer is distinct from v_old_prob.rating then v_changed := array_append(v_changed, 'rating'); end if;
  if v_patch ? 'points' and (v_patch ->> 'points')::integer is distinct from v_old_prob.points then v_changed := array_append(v_changed, 'points'); end if;
  if v_patch ? 'source' and (v_patch ->> 'source') is distinct from v_old_prob.source then v_changed := array_append(v_changed, 'source'); end if;
  if v_patch ? 'is_official' and (v_patch ->> 'is_official')::boolean is distinct from v_old_prob.is_official then v_changed := array_append(v_changed, 'is_official'); end if;
  if v_patch ? 'status' and (v_patch ->> 'status') is distinct from v_old_prob.status then v_changed := array_append(v_changed, 'status'); end if;
  if p_answer_key is not null and p_answer_key is distinct from v_old_key then v_changed := array_append(v_changed, 'answer_key'); end if;
  if p_editorial_id is not null and p_editorial_id is distinct from coalesce(v_old_secret.editorial_id, '') then v_changed := array_append(v_changed, 'editorial_id'); end if;
  if p_editorial_en is not null and p_editorial_en is distinct from coalesce(v_old_secret.editorial_en, '') then v_changed := array_append(v_changed, 'editorial_en'); end if;
  if p_has_editorial_diagram and p_editorial_diagram is distinct from v_old_secret.diagram_config then v_changed := array_append(v_changed, 'editorial_diagram_config'); end if;
  if p_model_answer_id is not null and p_model_answer_id is distinct from coalesce(v_old_secret.model_answer_id, '') then v_changed := array_append(v_changed, 'model_answer_id'); end if;
  if p_model_answer_en is not null and p_model_answer_en is distinct from coalesce(v_old_secret.model_answer_en, '') then v_changed := array_append(v_changed, 'model_answer_en'); end if;
  if p_has_essay_part_keys and p_essay_part_keys is distinct from v_old_secret.essay_part_keys then v_changed := array_append(v_changed, 'essay_part_keys'); end if;

  -- Strictly transaction-local confirmation flag
  perform set_config('peak.admin_locked_edit_confirmed', 'on', true);
  perform set_config('app.allow_problem_calibration', 'true', true);

  update public.problems
  set
    code = case when v_patch ? 'code' then (v_patch ->> 'code') else code end,
    domain = case when v_patch ? 'domain' then (v_patch ->> 'domain') else domain end,
    format = case when v_patch ? 'format' then (v_patch ->> 'format') else format end,
    question_format = case when v_patch ? 'question_format' then (v_patch ->> 'question_format') else question_format end,
    format_payload = case when v_patch ? 'format_payload' then (v_patch -> 'format_payload') else format_payload end,
    essay_parts = case when v_patch ? 'essay_parts' then (v_patch -> 'essay_parts') else essay_parts end,
    osn_level = case when v_patch ? 'osn_level' then (v_patch ->> 'osn_level') else osn_level end,
    rating = case when v_patch ? 'rating' then (v_patch ->> 'rating')::integer else rating end,
    points = case when v_patch ? 'points' then (v_patch ->> 'points')::integer else points end,
    suggested_minutes = case when v_patch ? 'suggested_minutes' then (v_patch ->> 'suggested_minutes')::integer else suggested_minutes end,
    source = case when v_patch ? 'source' then (v_patch ->> 'source') else source end,
    statements = case when v_patch ? 'statements' then (v_patch -> 'statements') else statements end,
    public_spec = case when v_patch ? 'public_spec' then (v_patch -> 'public_spec') else public_spec end,
    statement_diagram_config = case when v_patch ? 'statement_diagram_config' then (v_patch -> 'statement_diagram_config') else statement_diagram_config end,
    hint_id = case when v_patch ? 'hint_id' then (v_patch ->> 'hint_id') else hint_id end,
    hint_en = case when v_patch ? 'hint_en' then (v_patch ->> 'hint_en') else hint_en end,
    is_official = case when v_patch ? 'is_official' then (v_patch ->> 'is_official')::boolean else is_official end,
    problem_source = case when v_patch ? 'problem_source' then (v_patch ->> 'problem_source') else problem_source end,
    status = case when v_patch ? 'status' then (v_patch ->> 'status') else status end,
    updated_at = now()
  where id = p_problem_id;

  if p_answer_key is not null then
    insert into public.problem_keys (problem_id, answer_key)
    values (p_problem_id, p_answer_key)
    on conflict (problem_id) do update set
      answer_key = excluded.answer_key;
  end if;

  if p_editorial_id is not null
     or p_editorial_en is not null
     or p_has_editorial_diagram
     or p_model_answer_id is not null
     or p_model_answer_en is not null
     or p_has_essay_part_keys then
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
      coalesce(p_editorial_id, coalesce(v_old_secret.editorial_id, '')),
      coalesce(p_editorial_en, coalesce(v_old_secret.editorial_en, '')),
      case when p_has_editorial_diagram then p_editorial_diagram else v_old_secret.diagram_config end,
      coalesce(p_model_answer_id, coalesce(v_old_secret.model_answer_id, '')),
      coalesce(p_model_answer_en, coalesce(v_old_secret.model_answer_en, '')),
      case when p_has_essay_part_keys then p_essay_part_keys else v_old_secret.essay_part_keys end
    )
    on conflict (problem_id) do update set
      editorial_id = excluded.editorial_id,
      editorial_en = excluded.editorial_en,
      diagram_config = excluded.diagram_config,
      model_answer_id = excluded.model_answer_id,
      model_answer_en = excluded.model_answer_en,
      essay_part_keys = excluded.essay_part_keys,
      updated_at = now();
  end if;

  insert into public.problem_edit_audit_logs (
    problem_id,
    admin_id,
    reason,
    changed_fields
  ) values (
    p_problem_id,
    v_actor_id,
    v_clean_reason,
    case when coalesce(array_length(v_changed, 1), 0) > 0 then v_changed else array['metadata']::text[] end
  );

  return jsonb_build_object(
    'ok', true,
    'problem_id', p_problem_id,
    'changed_fields', to_jsonb(v_changed)
  );
end;
$$;

revoke all on function public.admin_update_locked_problem(uuid, uuid, text, jsonb, jsonb, text, text, jsonb, boolean, text, text, jsonb, boolean) from public, anon;
grant execute on function public.admin_update_locked_problem(uuid, uuid, text, jsonb, jsonb, text, text, jsonb, boolean, text, text, jsonb, boolean) to authenticated, service_role;

-- ============================================================================
-- E. Strict 3-Problems/Day Community Author Creation Limit (`public.problems`)
-- ============================================================================

create or replace function public.enforce_daily_community_author_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_jwt_role text := coalesce(auth.role(), '');
  v_is_admin boolean := false;
  v_day_start timestamptz;
  v_count integer := 0;
begin
  -- Skip direct superuser SQL Editor migrations
  if auth.uid() is null
     and v_jwt_role <> 'service_role'
     and current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  -- Skip system updates (e.g. Elo calibration, vote moderation)
  if current_setting('peak.system_update', true) = 'on' then
    return new;
  end if;

  -- Only enforce when publishing a public Community problem (new insert or draft -> published transition)
  if coalesce(new.is_official, false) = true
     or coalesce(new.problem_source, 'community') = 'official'
     or coalesce(new.visibility, 'public') <> 'public'
     or coalesce(new.status, 'published') <> 'published' then
    return new;
  end if;

  if tg_op = 'UPDATE' and coalesce(old.status, '') = 'published' then
    return new;
  end if;

  -- Verified Admins bypass the 3/day creation limit completely
  if v_jwt_role = 'service_role' then
    select exists (
      select 1 from public.profiles where id = new.author_id and role = 'admin'
    ) into v_is_admin;
  else
    v_is_admin := public.is_admin();
  end if;

  if v_is_admin then
    return new;
  end if;

  -- Serialize concurrent publishes for the same author to block double-submit races
  perform pg_advisory_xact_lock(hashtext('author_quota:' || new.author_id::text));

  v_day_start := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';

  -- When transitioning an older draft to published today, stamp created_at to now()
  -- so pre-staging drafts from prior days cannot bypass the daily publishing cap.
  if tg_op = 'UPDATE' and coalesce(old.status, '') <> 'published' and coalesce(new.created_at, now()) < v_day_start then
    new.created_at := now();
  end if;

  select count(*)::integer
  into v_count
  from public.problems p
  where p.author_id = new.author_id
    and coalesce(p.is_official, false) = false
    and coalesce(p.problem_source, 'community') <> 'official'
    and coalesce(p.visibility, 'public') = 'public'
    and p.status = 'published'
    and p.created_at >= v_day_start
    and (tg_op = 'INSERT' or p.id <> new.id);

  if v_count >= 3 then
    raise exception 'DAILY_AUTHOR_LIMIT_REACHED' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_daily_community_author_limit on public.problems;
create trigger trg_enforce_daily_community_author_limit
  before insert or update on public.problems
  for each row
  execute function public.enforce_daily_community_author_limit();

-- Quota Inspection RPC (`public.get_daily_author_quota`)
drop function if exists public.get_daily_author_quota();
drop function if exists public.get_daily_author_quota(uuid);

create or replace function public.get_daily_author_quota(p_user_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_is_admin boolean := false;
  v_day_start timestamptz;
  v_resets_at timestamptz;
  v_used integer := 0;
begin
  if coalesce(auth.role(), '') = 'service_role' and p_user_id is not null then
    v_uid := p_user_id;
  else
    v_uid := auth.uid();
  end if;

  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  v_day_start := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  v_resets_at := v_day_start + interval '1 day';

  select exists (
    select 1 from public.profiles where id = v_uid and role = 'admin'
  ) into v_is_admin;

  if v_is_admin then
    return jsonb_build_object(
      'used', 0,
      'limit', 3,
      'remaining', 3,
      'is_exempt', true,
      'resets_at_utc', v_resets_at
    );
  end if;

  select count(*)::integer
  into v_used
  from public.problems p
  where p.author_id = v_uid
    and coalesce(p.is_official, false) = false
    and coalesce(p.problem_source, 'community') <> 'official'
    and coalesce(p.visibility, 'public') = 'public'
    and p.status = 'published'
    and p.created_at >= v_day_start;

  return jsonb_build_object(
    'used', v_used,
    'limit', 3,
    'remaining', greatest(0, 3 - v_used),
    'is_exempt', false,
    'resets_at_utc', v_resets_at
  );
end;
$$;

revoke all on function public.get_daily_author_quota(uuid) from public, anon;
grant execute on function public.get_daily_author_quota(uuid) to authenticated, service_role;

-- ============================================================================
-- F. Remove Misapplied 3/Day Answering Cap + Proportional T/F Grading & Elo
-- ============================================================================

-- Pure immutable helper for proportional True/False (`kompleks_bs`) grading
create or replace function public.grade_tf_sequence(
  p_expected text,
  p_submitted text
)
returns table (
  valid boolean,
  expected_norm text,
  submitted_norm text,
  correct_count integer,
  total_count integer,
  score_ratio numeric(5,4),
  statement_results jsonb,
  status text,
  is_correct boolean
)
language plpgsql
immutable
as $$
declare
  v_exp text := replace(replace(upper(btrim(coalesce(p_expected, ''))), 'B', 'T'), 'S', 'F');
  v_sub text := replace(replace(upper(btrim(coalesce(p_submitted, ''))), 'B', 'T'), 'S', 'F');
  v_len integer;
  v_i integer;
  v_matched boolean;
  v_correct integer := 0;
  v_results jsonb := '[]'::jsonb;
  v_ratio numeric(5,4) := 0;
  v_status text := 'incorrect';
begin
  if v_exp !~ '^[TF]{3,5}$' or v_sub !~ '^[TF]{3,5}$' or length(v_exp) <> length(v_sub) then
    return query select false, v_exp, v_sub, 0, length(v_exp), 0::numeric(5,4), '[]'::jsonb, 'incorrect'::text, false;
    return;
  end if;

  v_len := length(v_exp);
  for v_i in 1..v_len loop
    v_matched := (substr(v_sub, v_i, 1) = substr(v_exp, v_i, 1));
    if v_matched then
      v_correct := v_correct + 1;
    end if;
    v_results := v_results || to_jsonb(v_matched);
  end loop;

  v_ratio := least(1.0, greatest(0.0, round((v_correct::numeric / v_len::numeric), 4)))::numeric(5,4);
  if v_correct = v_len then
    v_status := 'solved';
  elsif v_correct > 0 then
    v_status := 'partial';
  else
    v_status := 'incorrect';
  end if;

  return query select true, v_exp, v_sub, v_correct, v_len, v_ratio, v_results, v_status, (v_correct = v_len);
end;
$$;

grant execute on function public.grade_tf_sequence(text, text) to anon, authenticated, service_role;

-- Symmetric fractional Problem Difficulty calibration (`S_problem = 1 - S_user`)
create or replace function public.compute_problem_calibration_step_fractional(
  p_problem_rating integer,
  p_user_rating integer,
  p_user_score_ratio numeric,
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
  v_s numeric := least(1.0, greatest(0.0, coalesce(p_user_score_ratio, 0.0)));
  v_exp_user_raw numeric;
  v_exp_prob numeric;
  v_actual_prob numeric;
  v_k_prob integer;
  v_new integer;
begin
  v_exp_user_raw := 1.0 / (1.0 + power(10.0, (v_prob - v_user)::numeric / 600.0));
  v_exp_prob := 1.0 - v_exp_user_raw;
  v_actual_prob := 1.0 - v_s;
  v_k_prob := case when coalesce(p_rated_attempt_count, 0) < 15 then 8 else 4 end;

  v_new := greatest(
    600,
    least(2600, round(v_prob + v_k_prob * (v_actual_prob - v_exp_prob))::integer)
  );
  return query select v_new, (v_new - v_prob);
end;
$$;

-- Preserve backwards-compatible boolean signature delegating cleanly to fractional implementation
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
language sql
immutable
as $$
  select * from public.compute_problem_calibration_step_fractional(
    p_problem_rating,
    p_user_rating,
    case when p_user_solved then 1.0 else 0.0 end,
    p_rated_attempt_count
  );
$$;

-- Upgrade `_record_submission_atomic`:
--   1. Removes misapplied 3/day community answering cap (`author_daily_cap`)
--   2. Replaces 5s per-user cooldown with 15s per-question `(user_id, problem_id)` cooldown (`ANSWER_COOLDOWN:N`)
--   3. Supports fractional `p_score_ratio` (`S = correctCount / totalCount`) for proportional T/F Elo & calibration
--   4. Marks system calibration update with `peak.system_update = 'on'` so edit-lock never blocks Elo updates
drop function if exists public._record_submission_atomic(uuid, uuid, text, integer, integer, text, jsonb, uuid, text);
drop function if exists public._record_submission_atomic(uuid, uuid, text, integer, integer, text, jsonb, uuid, text, integer, integer, numeric, jsonb, text);

create or replace function public._record_submission_atomic(
  p_user_id uuid,
  p_problem_id uuid,
  p_verdict text,
  p_score integer,
  p_max_score integer,
  p_diagnostic text,
  p_payload jsonb,
  p_contest_id uuid default null,
  p_room_code text default null,
  p_correct_count integer default null,
  p_total_count integer default null,
  p_score_ratio numeric default null,
  p_statement_results jsonb default null,
  p_status_override text default null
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
  v_elapsed numeric;
  v_wait_sec integer;
  v_prev_count integer := 0;
  v_attempt_num integer := 1;
  v_is_rated boolean := false;
  v_track text := 'unrated';
  v_unrated_reason text := null;
  v_before integer := null;
  v_after integer := null;
  v_delta integer := 0;
  v_track_rated_count integer := 0;
  v_k_used integer := 20;
  v_actual_score numeric := 0.0;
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
  v_clamped_ratio numeric(5,4) := null;
begin
  if p_user_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- Serialize per-(user, problem) for cooldown & attempt numbering, and per-user for Elo math
  perform pg_advisory_xact_lock(hashtext('submission:' || p_user_id::text || ':' || p_problem_id::text));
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

  -- Enforce 15-second PER-QUESTION cooldown BEFORE mutating any rating or stats
  -- (Strictly scoped to `(user_id, problem_id)` for non-contest practice so Problem A NEVER blocks Problem B.)
  select max(created_at), count(*)::integer
  into v_last_sub_at, v_prev_count
  from public.submissions
  where user_id = p_user_id
    and problem_id = p_problem_id;

  if p_contest_id is null and v_last_sub_at is not null then
    v_elapsed := extract(epoch from (now() - v_last_sub_at));
    if v_elapsed < 15 then
      v_wait_sec := greatest(1, ceil(15 - v_elapsed)::integer);
      raise exception 'ANSWER_COOLDOWN:%', v_wait_sec using errcode = 'P0001';
    end if;
  end if;

  v_attempt_num := v_prev_count + 1;

  if p_score_ratio is not null then
    v_clamped_ratio := least(1.0, greatest(0.0, p_score_ratio))::numeric(5,4);
  end if;

  -- Rating eligibility (NO daily answering cap on community problems; keeps author self-attempt & repeat guards)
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
    v_is_rated := true;
    v_track := 'casual';
  end if;

  v_prob_rating_after := coalesce(nullif(v_prob.rating, 0), 1200);

  v_actual_score := case
    when v_clamped_ratio is not null then v_clamped_ratio
    when p_verdict = 'AC' then 1.0
    else 0.0
  end;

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
      v_actual_score,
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

    -- Symmetric problem difficulty calibration using `1 - S`
    select * into v_cal_step
    from public.compute_problem_calibration_step_fractional(
      v_prob.rating,
      v_before,
      v_actual_score,
      coalesce(v_prob.rated_attempt_count, 0)
    );
    v_prob_rating_after := v_cal_step.new_problem_rating;

    perform set_config('peak.system_update', 'on', true);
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

  if p_status_override in ('solved', 'partial', 'incorrect', 'attempted', 'pending_review') then
    v_status := p_status_override;
  else
    v_status := case
      when p_verdict = 'AC' then 'solved'
      when p_verdict = 'PR' then 'pending_review'
      else 'attempted'
    end;
  end if;

  v_is_correct := case
    when p_verdict = 'AC' or v_status = 'solved' then true
    when p_verdict = 'WA' or v_status in ('partial', 'incorrect', 'attempted') then false
    else null
  end;

  v_score_pct := case
    when v_clamped_ratio is not null then round(v_clamped_ratio * 100.0, 2)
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
    correct_count,
    total_count,
    score_ratio,
    statement_results,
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
    p_correct_count,
    p_total_count,
    v_clamped_ratio,
    p_statement_results,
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
    'is_correct', coalesce(v_is_correct, false),
    'status', v_status,
    'correct_count', p_correct_count,
    'total_count', p_total_count,
    'score_ratio', v_clamped_ratio,
    'statement_results', p_statement_results,
    'attempt_number', v_sub.attempt_number,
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

revoke all on function public._record_submission_atomic(uuid, uuid, text, integer, integer, text, jsonb, uuid, text, integer, integer, numeric, jsonb, text) from public, anon, authenticated;

-- Upgrade service-role `record_graded_submission` wrapper with optional fractional T/F fields
drop function if exists public.record_graded_submission(uuid, uuid, text, integer, integer, text, jsonb, uuid, text);
drop function if exists public.record_graded_submission(uuid, uuid, text, integer, integer, text, jsonb, uuid, text, integer, integer, numeric, jsonb, text);

create or replace function public.record_graded_submission(
  p_user_id uuid,
  p_problem_id uuid,
  p_verdict text,
  p_score integer,
  p_max_score integer,
  p_diagnostic text,
  p_payload jsonb,
  p_contest_id uuid default null,
  p_room_code text default null,
  p_correct_count integer default null,
  p_total_count integer default null,
  p_score_ratio numeric default null,
  p_statement_results jsonb default null,
  p_status_override text default null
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
    p_room_code,
    p_correct_count,
    p_total_count,
    p_score_ratio,
    p_statement_results,
    p_status_override
  );
end;
$$;

revoke all on function public.record_graded_submission(uuid, uuid, text, integer, integer, text, jsonb, uuid, text, integer, integer, numeric, jsonb, text) from public, anon, authenticated;
grant execute on function public.record_graded_submission(uuid, uuid, text, integer, integer, text, jsonb, uuid, text, integer, integer, numeric, jsonb, text) to service_role;

-- Upgrade `submit_problem_answer` to use proportional T/F grading for `kompleks_bs`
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
  v_secret_opt text := null;
  v_key jsonb := null;
  v_correct_ids text[];
  v_submitted_norm text := '';
  v_expected_norm text := '';
  v_is_correct boolean := false;
  v_verdict text := 'WA';
  v_score integer := 0;
  v_diag text := '';
  v_payload jsonb;
  v_tf record;
  v_correct_count integer := null;
  v_total_count integer := null;
  v_score_ratio numeric(5,4) := null;
  v_stmt_results jsonb := null;
  v_status_override text := null;
  v_submitted_num double precision;
  v_expected_num double precision;
  v_tol double precision;
  v_tol_mode text;
  v_allowed double precision;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select id, format, question_format, points, numeric_tolerance
  into v_prob
  from public.problems
  where id = p_problem_id;

  if not found then
    raise exception 'problem_not_found' using errcode = 'P0002';
  end if;

  select correct_option into v_secret_opt
  from public.problem_secrets
  where problem_id = p_problem_id;

  select answer_key into v_key
  from public.problem_keys
  where problem_id = p_problem_id;

  if v_prob.format = 'MCQ' and v_prob.question_format = 'kompleks_bs' then
    v_expected_norm := upper(btrim(coalesce(
      nullif(v_secret_opt, ''),
      public.extract_secret_correct_option(v_key),
      ''
    )));

    if v_expected_norm !~ '^[TF]{3,5}$' then
      raise exception 'answer_key_missing' using errcode = 'P0002';
    end if;

    select * into v_tf from public.grade_tf_sequence(v_expected_norm, p_selected_option);
    if not v_tf.valid then
      raise exception 'invalid_bs_sequence' using errcode = 'P0001';
    end if;

    v_is_correct := v_tf.is_correct;
    v_verdict := case when v_tf.is_correct then 'AC' else 'WA' end;
    v_score := round(v_prob.points * v_tf.score_ratio)::integer;
    v_correct_count := v_tf.correct_count;
    v_total_count := v_tf.total_count;
    v_score_ratio := v_tf.score_ratio;
    v_stmt_results := v_tf.statement_results;
    v_status_override := v_tf.status;
    v_diag := format(
      '%s / %s statements correct (%s%%).',
      v_tf.correct_count,
      v_tf.total_count,
      round(v_tf.score_ratio * 100)::integer
    );

    v_payload := jsonb_build_object(
      'format', 'MCQ',
      'selectedOptionIds', jsonb_build_array(v_tf.submitted_norm),
      'bsSequence', v_tf.submitted_norm
    );

  elsif v_prob.format = 'MCQ' then
    v_submitted_norm := upper(btrim(coalesce(p_selected_option, '')));
    v_expected_norm := upper(btrim(coalesce(
      nullif(v_secret_opt, ''),
      public.extract_secret_correct_option(v_key),
      ''
    )));

    if v_expected_norm <> '' then
      v_is_correct := (v_submitted_norm = v_expected_norm);
    elsif v_key is not null then
      select array_agg(upper(btrim(val)) order by val) into v_correct_ids
      from jsonb_array_elements_text(coalesce(v_key -> 'correctOptionIds', '[]'::jsonb)) as val;
      v_is_correct := (array_length(v_correct_ids, 1) = 1 and v_correct_ids[1] = v_submitted_norm);
    else
      raise exception 'answer_key_missing' using errcode = 'P0002';
    end if;

    if v_is_correct then
      v_verdict := 'AC';
      v_score := v_prob.points;
      v_diag := 'Correct option selected.';
    else
      v_verdict := 'WA';
      v_score := 0;
      v_diag := 'Selected option does not match the official answer key.';
    end if;

    v_payload := jsonb_build_object(
      'format', 'MCQ',
      'selectedOptionIds', jsonb_build_array(v_submitted_norm)
    );

  elsif v_prob.format = 'NUMERIC' then
    if v_key is null then
      raise exception 'answer_key_missing' using errcode = 'P0002';
    end if;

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
    null,
    v_correct_count,
    v_total_count,
    v_score_ratio,
    v_stmt_results,
    v_status_override
  );
end;
$$;

grant execute on function public.submit_problem_answer(uuid, text) to authenticated;

-- Upgrade `get_problem_stakes`: REMOVE misapplied 3/day answering cap & use canonical `is_official`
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
  v_is_official boolean := false;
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

  select id, author_id, format, rating, status, problem_source, is_official
  into v_prob
  from public.problems
  where id = p_problem_id;

  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;

  v_is_official := coalesce(v_prob.is_official, false) or coalesce(v_prob.problem_source, 'community') = 'official';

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
  elsif v_is_official then
    v_track := 'competitive';
    v_user_rating := greatest(100, coalesce(v_prof.rating, 1200));
    v_track_rated_count := coalesce(v_prof.competitive_rated_count, 0);
  else
    v_track := 'casual';
    v_user_rating := greatest(100, coalesce(v_prof.casual_elo, 1200));
    v_track_rated_count := coalesce(v_prof.casual_rated_count, 0);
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
      'unrated_reason', null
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
    'unrated_reason', v_reason
  );
end;
$$;

grant execute on function public.get_problem_stakes(uuid) to authenticated;

-- Upgrade `finalize_essay_grade`: REMOVE misapplied 3/day answering cap & set `peak.system_update = 'on'`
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

  select exists (
    select 1
    from public.submissions s
    where s.user_id = v_sub.user_id
      and s.problem_id = v_sub.problem_id
      and s.id <> v_sub.id
      and (s.is_rated = true or s.rating_applied = true)
  ) into v_has_other_rated;

  if v_is_official then
    v_before := greatest(100, coalesce(v_prof.rating, 1200));
  else
    v_before := greatest(100, coalesce(v_prof.casual_elo, 1200));
  end if;
  v_after := v_before;
  v_delta := 0;

  if coalesce(v_sub.rating_applied, false) = true or coalesce(v_sub.is_rated, false) = true then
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
    v_should_apply_elo := true;
    v_track := 'casual';
  end if;

  if v_should_apply_elo then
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

    select * into v_cal_step
    from public.compute_problem_calibration_step_fractional(
      v_prob.rating,
      v_before,
      case when v_passed then 1.0 else 0.0 end,
      coalesce(v_prob.rated_attempt_count, 0)
    );
    v_prob_rating_after := v_cal_step.new_problem_rating;

    perform set_config('peak.system_update', 'on', true);
    perform set_config('app.allow_problem_calibration', 'true', true);
    update public.problems
    set
      rating = v_prob_rating_after,
      rated_attempt_count = coalesce(rated_attempt_count, 0) + 1
    where id = v_prob.id;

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
      unrated_reason = coalesce(unrated_reason, v_unrated_reason)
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
    'rating_after', v_after,
    'rating_delta', v_delta,
    'new_rating', case when v_should_apply_elo then v_after else null end,
    'solved_incremented', v_solved_incremented,
    'unrated_reason', case when v_should_apply_elo then null else v_unrated_reason end
  );
end;
$$;

revoke all on function public.finalize_essay_grade(uuid, numeric, numeric, jsonb, numeric) from public, anon;
grant execute on function public.finalize_essay_grade(uuid, numeric, numeric, jsonb, numeric) to authenticated, service_role;

-- Upgrade read-only `grade_problem_guest` to return proportional T/F breakdown for `kompleks_bs`
create or replace function public.grade_problem_guest(
  p_problem_id uuid,
  p_answer text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_prob record;
  v_submitted_norm text := '';
  v_expected_norm text := '';
  v_secret_opt text := null;
  v_editorial_id text := '';
  v_editorial_en text := '';
  v_editorial_diagram jsonb := null;
  v_key jsonb := null;
  v_correct_ids text[];
  v_is_correct boolean := false;
  v_question_format text := 'standard';
  v_tf record;
  v_correct_count integer := null;
  v_total_count integer := null;
  v_score_ratio numeric(5,4) := null;
  v_stmt_results jsonb := null;
  v_status text := null;
begin
  if p_problem_id is null then
    raise exception 'invalid_answer' using errcode = 'P0001';
  end if;

  v_submitted_norm := upper(btrim(coalesce(p_answer, '')));
  if v_submitted_norm = '' or length(v_submitted_norm) > 64 then
    raise exception 'invalid_answer' using errcode = 'P0001';
  end if;

  select
    id,
    format,
    coalesce(question_format, 'standard') as question_format,
    status,
    coalesce(visibility, 'public') as visibility
  into v_prob
  from public.problems
  where id = p_problem_id;

  if not found
     or v_prob.status <> 'published'
     or v_prob.visibility <> 'public' then
    raise exception 'problem_not_available' using errcode = 'P0002';
  end if;

  v_question_format := v_prob.question_format;
  if v_prob.format <> 'MCQ'
     or v_question_format not in ('standard', 'sebab_akibat', 'kompleks_1234', 'kompleks_bs') then
    raise exception 'format_not_supported_for_guest' using errcode = 'P0001';
  end if;

  select
    ps.correct_option,
    coalesce(ps.editorial_id, ''),
    coalesce(ps.editorial_en, ''),
    ps.diagram_config
  into
    v_secret_opt,
    v_editorial_id,
    v_editorial_en,
    v_editorial_diagram
  from public.problem_secrets ps
  where ps.problem_id = p_problem_id;

  select pk.answer_key
  into v_key
  from public.problem_keys pk
  where pk.problem_id = p_problem_id;

  if v_question_format = 'kompleks_bs' then
    v_expected_norm := upper(btrim(coalesce(
      nullif(v_secret_opt, ''),
      public.extract_secret_correct_option(v_key),
      ''
    )));

    if v_expected_norm !~ '^[TF]{3,5}$' then
      raise exception 'answer_key_missing' using errcode = 'P0002';
    end if;

    select * into v_tf from public.grade_tf_sequence(v_expected_norm, v_submitted_norm);
    if not v_tf.valid then
      raise exception 'invalid_bs_sequence' using errcode = 'P0001';
    end if;

    v_is_correct := v_tf.is_correct;
    v_correct_count := v_tf.correct_count;
    v_total_count := v_tf.total_count;
    v_score_ratio := v_tf.score_ratio;
    v_stmt_results := v_tf.statement_results;
    v_status := v_tf.status;
  else
    v_expected_norm := upper(btrim(coalesce(
      nullif(v_secret_opt, ''),
      public.extract_secret_correct_option(v_key),
      ''
    )));

    if v_expected_norm = '' and v_key is not null then
      select array_agg(upper(btrim(val)) order by val)
      into v_correct_ids
      from jsonb_array_elements_text(coalesce(v_key -> 'correctOptionIds', '[]'::jsonb)) as val;

      if array_length(v_correct_ids, 1) = 1 then
        v_expected_norm := v_correct_ids[1];
      end if;
    end if;

    if v_expected_norm = '' then
      raise exception 'answer_key_missing' using errcode = 'P0002';
    end if;

    v_is_correct := (v_submitted_norm = v_expected_norm);
    v_status := case when v_is_correct then 'solved' else 'incorrect' end;
  end if;

  return jsonb_build_object(
    'is_correct', v_is_correct,
    'correct_option', v_expected_norm,
    'correct_count', v_correct_count,
    'total_count', v_total_count,
    'score_ratio', v_score_ratio,
    'statement_results', v_stmt_results,
    'status', v_status,
    'editorial_id', coalesce(v_editorial_id, ''),
    'editorial_en', coalesce(v_editorial_en, ''),
    'editorial_diagram_config', v_editorial_diagram
  );
end;
$$;

revoke all on function public.grade_problem_guest(uuid, text) from public, anon, authenticated;
grant execute on function public.grade_problem_guest(uuid, text) to service_role;

-- Upgrade `submit_contest_answer` & `get_contest_state` for proportional `kompleks_bs` scoring in Contests
-- (NOTE: 15-second cooldown is NEVER applied to `contest_submissions`!)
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
  v_tf record;
  v_correct_count integer := null;
  v_total_count integer := null;
  v_score_ratio numeric(5,4) := null;
  v_stmt_results jsonb := null;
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

    select * into v_tf from public.grade_tf_sequence(v_expected_norm, v_submitted_norm);
    if v_tf.valid then
      v_is_correct := v_tf.is_correct;
      v_score := round(v_max_score * v_tf.score_ratio)::integer;
      v_correct_count := v_tf.correct_count;
      v_total_count := v_tf.total_count;
      v_score_ratio := v_tf.score_ratio;
      v_stmt_results := v_tf.statement_results;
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
    correct_count,
    total_count,
    score_ratio,
    statement_results,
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
    v_correct_count,
    v_total_count,
    v_score_ratio,
    v_stmt_results,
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
    correct_count = excluded.correct_count,
    total_count = excluded.total_count,
    score_ratio = excluded.score_ratio,
    statement_results = excluded.statement_results,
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
              'correct_count', cs.correct_count,
              'total_count', cs.total_count,
              'score_ratio', cs.score_ratio,
              'statement_results', cs.statement_results,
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
