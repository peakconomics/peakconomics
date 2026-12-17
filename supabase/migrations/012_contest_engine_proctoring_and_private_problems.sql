-- Peakconomics Migration 012:
--   Contest Engine Overhaul, Scheduling Modes (Synchronized vs. Open Window),
--   Tab-Lock Proctoring, Private Contest-Only Problems & Server-Side Contest RPCs
--
-- Includes:
--   1. `public.contests` columns: `schedule_mode`, `tab_lock_enabled`, `max_tab_violations`,
--      `show_results_after_finish`, `problems_released`, updated `duration_minutes` check (5..600),
--      and updated `set_contest_end()` trigger that preserves explicit window `ends_at` in `open_window` mode.
--   2. `public.problems` columns: `visibility` (`'public' | 'contest_only'`), `contest_id`,
--      strict anti-leak RLS hiding `contest_only` problems until the participant starts the active contest
--      (or admin releases them to the public archive), updated `problems_public` and `public_submissions`.
--   3. New server-managed tables with strict RLS:
--      - `public.contest_participants` (per-user `started_at`, `finished_at`, `finish_reason`, `tab_switch_count`, `total_score`)
--      - `public.contest_submissions` (per-problem saved & server-graded answers; zero client direct access during live exam)
--      - `public.contest_proctor_logs` (`tab_switch`, `window_blur`, `fullscreen_exit`, `copy_attempt`)
--   4. Atomic `SECURITY DEFINER` RPCs:
--      - `public.get_contest_state(p_contest_id uuid)`
--      - `public.start_contest_attempt(p_contest_id uuid)`
--      - `public.submit_contest_answer(p_contest_id uuid, p_problem_id uuid, p_answer text)`
--      - `public.finish_contest_attempt(p_contest_id uuid, p_reason text default 'manual')`
--      - `public.log_contest_violation(p_contest_id uuid, p_event_type text)`
--      - `public.release_contest_problems(p_contest_id uuid)`
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Contests: Schedule Modes, Proctoring Configuration & Trigger Fix
-- ---------------------------------------------------------------------------
alter table public.contests
  add column if not exists schedule_mode text not null default 'synchronized';

alter table public.contests
  add column if not exists tab_lock_enabled boolean not null default true;

alter table public.contests
  add column if not exists max_tab_violations integer not null default 3;

alter table public.contests
  add column if not exists show_results_after_finish boolean not null default true;

alter table public.contests
  add column if not exists problems_released boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'contests_schedule_mode_check'
      and conrelid = 'public.contests'::regclass
  ) then
    alter table public.contests
      add constraint contests_schedule_mode_check
      check (schedule_mode in ('synchronized', 'open_window'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'contests_max_tab_violations_check'
      and conrelid = 'public.contests'::regclass
  ) then
    alter table public.contests
      add constraint contests_max_tab_violations_check
      check (max_tab_violations between 1 and 10);
  end if;
end
$$;

-- Relax duration_minutes check safely from 10..600 to 5..600
do $$
declare
  v_conname text;
begin
  for v_conname in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.contests'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ~* '\mduration_minutes\M'
  loop
    execute format('alter table public.contests drop constraint if exists %I', v_conname);
  end loop;

  alter table public.contests
    add constraint contests_duration_minutes_check
    check (duration_minutes between 5 and 600);
end
$$;

-- Update `set_contest_end()` so `open_window` contests preserve explicit window closing `ends_at`,
-- while `synchronized` contests continue computing `ends_at = starts_at + duration_minutes`.
create or replace function public.set_contest_end()
returns trigger
language plpgsql
as $$
begin
  if coalesce(new.schedule_mode, 'synchronized') = 'open_window' then
    if new.ends_at is null or new.ends_at <= new.starts_at then
      new.ends_at := new.starts_at + (new.duration_minutes * interval '1 minute');
    end if;
  else
    new.ends_at := new.starts_at + (new.duration_minutes * interval '1 minute');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_contest_end on public.contests;
create trigger trg_contest_end
  before insert or update of starts_at, duration_minutes, schedule_mode, ends_at on public.contests
  for each row
  execute function public.set_contest_end();

-- ---------------------------------------------------------------------------
-- 2. Contest Participants, Contest Submissions & Proctoring Logs
-- ---------------------------------------------------------------------------
create table if not exists public.contest_participants (
  contest_id uuid not null references public.contests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  registered_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  finish_reason text check (
    finish_reason is null
    or finish_reason in ('manual', 'timeout', 'tab_violation')
  ),
  tab_switch_count integer not null default 0 check (tab_switch_count >= 0),
  total_score integer not null default 0,
  penalty_minutes integer not null default 0,
  primary key (contest_id, user_id)
);

create index if not exists contest_participants_contest_idx
  on public.contest_participants (contest_id, total_score desc, penalty_minutes asc);

create table if not exists public.contest_submissions (
  id uuid primary key default gen_random_uuid(),
  contest_id uuid not null references public.contests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  problem_label text not null default '',
  answer_text text not null default '',
  answer_payload jsonb not null default '{}'::jsonb,
  is_correct boolean,
  score integer not null default 0,
  max_score integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (contest_id, user_id, problem_id)
);

create index if not exists contest_submissions_contest_user_idx
  on public.contest_submissions (contest_id, user_id);

drop trigger if exists trg_contest_submissions_updated on public.contest_submissions;
create trigger trg_contest_submissions_updated
  before update on public.contest_submissions
  for each row
  execute function public.touch_updated_at();

create table if not exists public.contest_proctor_logs (
  id uuid primary key default gen_random_uuid(),
  contest_id uuid not null references public.contests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_type text not null check (
    event_type in ('tab_switch', 'window_blur', 'fullscreen_exit', 'copy_attempt')
  ),
  created_at timestamptz not null default now()
);

create index if not exists contest_proctor_logs_contest_user_idx
  on public.contest_proctor_logs (contest_id, user_id, created_at desc);

alter table public.contest_participants enable row level security;
alter table public.contest_submissions enable row level security;
alter table public.contest_proctor_logs enable row level security;

-- Contest participants: readable for standings/status; all writes strictly via RPCs
revoke all on public.contest_participants from public, anon, authenticated;
grant select on public.contest_participants to anon, authenticated;
grant select, insert, update, delete on public.contest_participants to service_role;

drop policy if exists contest_participants_select on public.contest_participants;
create policy contest_participants_select on public.contest_participants
  for select using (true);

-- Contest submissions: ZERO direct client SELECT/INSERT/UPDATE/DELETE (prevents leaking `is_correct` mid-exam)
revoke all on public.contest_submissions from public, anon, authenticated;
grant select, insert, update, delete on public.contest_submissions to service_role;

drop policy if exists contest_submissions_select on public.contest_submissions;
drop policy if exists contest_submissions_insert on public.contest_submissions;
drop policy if exists contest_submissions_update on public.contest_submissions;

-- Proctor logs: readable only by the participant, contest host, or admin; writes strictly via RPC
revoke all on public.contest_proctor_logs from public, anon, authenticated;
grant select on public.contest_proctor_logs to authenticated;
grant select, insert, update, delete on public.contest_proctor_logs to service_role;

drop policy if exists contest_proctor_logs_select on public.contest_proctor_logs;
create policy contest_proctor_logs_select on public.contest_proctor_logs
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.contests c
      where c.id = contest_id and c.created_by = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Private Contest-Only Problems (`visibility`, `contest_id`, Anti-Leak RLS)
-- ---------------------------------------------------------------------------
alter table public.problems
  add column if not exists visibility text not null default 'public';

alter table public.problems
  add column if not exists contest_id uuid references public.contests(id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'problems_visibility_check'
      and conrelid = 'public.problems'::regclass
  ) then
    alter table public.problems
      add constraint problems_visibility_check
      check (visibility in ('public', 'contest_only'));
  end if;
end
$$;

create index if not exists problems_visibility_status_idx
  on public.problems (visibility, status);

create index if not exists problems_contest_id_idx
  on public.problems (contest_id);

-- Helper: true ONLY when the caller is a started participant of an active (or finished-for-them) contest
create or replace function public.can_read_contest_problem(p_contest_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    p_contest_id is not null
    and auth.uid() is not null
    and exists (
      select 1
      from public.contests c
      join public.contest_participants cp
        on cp.contest_id = c.id
       and cp.user_id = auth.uid()
      where c.id = p_contest_id
        and now() >= c.starts_at
        and cp.started_at is not null
    );
$$;

grant execute on function public.can_read_contest_problem(uuid) to anon, authenticated;

-- Tighten `problems_select` so `contest_only` problems are NEVER leaked to non-participants
drop policy if exists problems_select on public.problems;
create policy problems_select on public.problems
  for select
  using (
    public.is_admin()
    or author_id = auth.uid()
    or (
      status = 'published'
      and coalesce(visibility, 'public') = 'public'
    )
    or (
      status = 'published'
      and visibility = 'contest_only'
      and public.can_read_contest_problem(contest_id)
    )
  );

-- Re-assert strict column-level SELECT grants on `public.problems` (including `visibility`, `contest_id`;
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
  contest_id
) on public.problems to anon, authenticated;

-- Append `visibility` and `contest_id` at the END of `public.problems_public`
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
    contest_id
  from public.problems;

grant select on public.problems_public to anon, authenticated;

-- Ensure `public_submissions` excludes unreleased `contest_only` problems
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
  where p.status in ('published', 'removed')
    and coalesce(p.visibility, 'public') = 'public'
    and coalesce(s.unrated_reason, '') <> 'author_self_attempt';

grant select on public.public_submissions to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Server-Side Contest Helpers & Atomic RPCs
-- ---------------------------------------------------------------------------
create or replace function public._compute_contest_deadline(
  p_schedule_mode text,
  p_ends_at timestamptz,
  p_duration_minutes integer,
  p_started_at timestamptz
)
returns timestamptz
language plpgsql
immutable
as $$
begin
  if coalesce(p_schedule_mode, 'synchronized') = 'open_window' and p_started_at is not null then
    return least(
      p_started_at + (greatest(5, coalesce(p_duration_minutes, 60)) * interval '1 minute'),
      p_ends_at
    );
  end if;
  return p_ends_at;
end;
$$;

-- Helper: returns the matching slot jsonb from `contests.problems` by problem_id or problem_code
create or replace function public._find_contest_slot(
  p_problems jsonb,
  p_problem_id uuid,
  p_problem_code text
)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_slot jsonb;
begin
  if p_problems is null or jsonb_typeof(p_problems) <> 'array' then
    return null;
  end if;

  for v_slot in select value from jsonb_array_elements(p_problems)
  loop
    if coalesce(v_slot ->> 'problem_id', '') = p_problem_id::text
       or upper(btrim(coalesce(v_slot ->> 'problem_code', ''))) = upper(btrim(coalesce(p_problem_code, ''))) then
      return v_slot;
    end if;
  end loop;

  return null;
end;
$$;

-- Finalize a participant's contest attempt (idempotent; computes score & syncs standings)
create or replace function public.finish_contest_attempt(
  p_contest_id uuid,
  p_reason text default 'manual'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_contest record;
  v_part public.contest_participants;
  v_reason text;
  v_now timestamptz := now();
  v_finished_at timestamptz;
  v_total_score integer := 0;
  v_penalty_minutes integer := 0;
  v_sub record;
  v_solved_min integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('contest_attempt:' || p_contest_id::text || ':' || v_uid::text));

  v_reason := case
    when p_reason in ('manual', 'timeout', 'tab_violation') then p_reason
    else 'manual'
  end;

  select id, starts_at, ends_at, duration_minutes, schedule_mode, problems, show_results_after_finish
  into v_contest
  from public.contests
  where id = p_contest_id;

  if not found then
    raise exception 'contest_not_found' using errcode = 'P0002';
  end if;

  insert into public.contest_registrations (contest_id, user_id)
  values (p_contest_id, v_uid)
  on conflict do nothing;

  insert into public.contest_participants (contest_id, user_id, started_at)
  values (p_contest_id, v_uid, coalesce(least(v_now, v_contest.ends_at), v_now))
  on conflict (contest_id, user_id) do nothing;

  select * into v_part
  from public.contest_participants
  where contest_id = p_contest_id and user_id = v_uid
  for update;

  v_finished_at := coalesce(v_part.finished_at, v_now);

  select coalesce(sum(score), 0)::integer
  into v_total_score
  from public.contest_submissions
  where contest_id = p_contest_id
    and user_id = v_uid;

  v_penalty_minutes := greatest(
    0,
    round(extract(epoch from (v_finished_at - coalesce(v_part.started_at, v_contest.starts_at))) / 60.0)::integer
  );

  update public.contest_participants
  set
    finished_at = v_finished_at,
    finish_reason = coalesce(finish_reason, v_reason),
    total_score = v_total_score,
    penalty_minutes = v_penalty_minutes
  where contest_id = p_contest_id and user_id = v_uid
  returning * into v_part;

  -- Sync per-problem results into `public.contest_solves` for live standings compatibility
  for v_sub in
    select problem_label, is_correct, score, updated_at
    from public.contest_submissions
    where contest_id = p_contest_id
      and user_id = v_uid
      and btrim(problem_label) <> ''
  loop
    v_solved_min := greatest(
      1,
      round(extract(epoch from (v_sub.updated_at - coalesce(v_part.started_at, v_contest.starts_at))) / 60.0)::integer
    );

    insert into public.contest_solves (
      contest_id,
      user_id,
      label,
      solved,
      attempts,
      score,
      solved_minute,
      updated_at
    ) values (
      p_contest_id,
      v_uid,
      v_sub.problem_label,
      coalesce(v_sub.is_correct, false),
      1,
      v_sub.score,
      case when coalesce(v_sub.is_correct, false) then v_solved_min else null end,
      v_now
    )
    on conflict (contest_id, user_id, label) do update set
      solved = excluded.solved,
      attempts = greatest(public.contest_solves.attempts, 1),
      score = excluded.score,
      solved_minute = excluded.solved_minute,
      updated_at = v_now;
  end loop;

  return jsonb_build_object(
    'finished', true,
    'contest_id', p_contest_id,
    'finished_at', v_part.finished_at,
    'finish_reason', v_part.finish_reason,
    'total_score', v_part.total_score,
    'penalty_minutes', v_part.penalty_minutes,
    'tab_switch_count', v_part.tab_switch_count,
    'server_now', v_now
  );
end;
$$;

revoke all on function public.finish_contest_attempt(uuid, text) from public, anon;
grant execute on function public.finish_contest_attempt(uuid, text) to authenticated, service_role;

-- Start or resume a participant's contest attempt (idempotent; server-anchored timer)
create or replace function public.start_contest_attempt(p_contest_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_contest record;
  v_part public.contest_participants;
  v_now timestamptz := now();
  v_deadline_at timestamptz;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('contest_attempt:' || p_contest_id::text || ':' || v_uid::text));

  select
    id, starts_at, ends_at, duration_minutes, schedule_mode,
    tab_lock_enabled, max_tab_violations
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

  if not found then
    if v_now >= v_contest.ends_at then
      raise exception 'contest_ended' using errcode = 'P0001';
    end if;

    insert into public.contest_registrations (contest_id, user_id)
    values (p_contest_id, v_uid)
    on conflict do nothing;

    insert into public.contest_participants (contest_id, user_id, started_at)
    values (p_contest_id, v_uid, v_now)
    returning * into v_part;
  elsif v_part.started_at is null then
    if v_now >= v_contest.ends_at then
      raise exception 'contest_ended' using errcode = 'P0001';
    end if;

    update public.contest_participants
    set started_at = v_now
    where contest_id = p_contest_id and user_id = v_uid
    returning * into v_part;
  end if;

  v_deadline_at := public._compute_contest_deadline(
    v_contest.schedule_mode,
    v_contest.ends_at,
    v_contest.duration_minutes,
    v_part.started_at
  );

  if v_part.finished_at is null and v_now >= v_deadline_at then
    perform public.finish_contest_attempt(p_contest_id, 'timeout');
    select * into v_part
    from public.contest_participants
    where contest_id = p_contest_id and user_id = v_uid;
  end if;

  return jsonb_build_object(
    'contest_id', p_contest_id,
    'server_now', v_now,
    'started_at', v_part.started_at,
    'deadline_at', v_deadline_at,
    'finished_at', v_part.finished_at,
    'finish_reason', v_part.finish_reason,
    'tab_switch_count', v_part.tab_switch_count,
    'max_tab_violations', v_contest.max_tab_violations,
    'tab_lock_enabled', v_contest.tab_lock_enabled,
    'total_score', v_part.total_score
  );
end;
$$;

revoke all on function public.start_contest_attempt(uuid) from public, anon;
grant execute on function public.start_contest_attempt(uuid) to authenticated, service_role;

-- Save/upsert a single contest answer atomically, grade server-side, NEVER leak key during live exam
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

  -- Allow a tiny 5-second network grace margin; beyond that auto-finalize on timeout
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

  -- Grade strictly server-side (supporting standard, sebab_akibat, kompleks_1234, kompleks_bs, multi-select, legacy numeric, essay)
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
    -- Support single letter ('A') or comma-separated multi-select ('A,C')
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

  else
    -- ESSAY or other free-response: saved cleanly without fake auto-grading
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
    v_is_correct,
    v_score,
    v_max_score,
    v_now
  )
  on conflict (contest_id, user_id, problem_id) do update set
    problem_label = excluded.problem_label,
    answer_text = excluded.answer_text,
    answer_payload = excluded.answer_payload,
    is_correct = excluded.is_correct,
    score = excluded.score,
    max_score = excluded.max_score,
    updated_at = v_now
  returning * into v_saved;

  -- Strictly NEVER return `is_correct` or answer key during the live exam
  return jsonb_build_object(
    'saved', true,
    'contest_id', p_contest_id,
    'problem_id', p_problem_id,
    'problem_label', v_saved.problem_label,
    'answer_text', v_saved.answer_text,
    'updated_at', v_saved.updated_at,
    'server_now', v_now
  );
end;
$$;

revoke all on function public.submit_contest_answer(uuid, uuid, text) from public, anon;
grant execute on function public.submit_contest_answer(uuid, uuid, text) to authenticated, service_role;

-- Log a tab-lock proctoring violation & auto-submit if strike limit is reached
create or replace function public.log_contest_violation(
  p_contest_id uuid,
  p_event_type text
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
  v_new_count integer := 0;
  v_auto_submitted boolean := false;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_event_type not in ('tab_switch', 'window_blur', 'fullscreen_exit', 'copy_attempt') then
    raise exception 'invalid_violation_type' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('contest_attempt:' || p_contest_id::text || ':' || v_uid::text));

  select id, tab_lock_enabled, max_tab_violations
  into v_contest
  from public.contests
  where id = p_contest_id;

  if not found then
    raise exception 'contest_not_found' using errcode = 'P0002';
  end if;

  select * into v_part
  from public.contest_participants
  where contest_id = p_contest_id and user_id = v_uid
  for update;

  if not found or v_part.started_at is null or v_part.finished_at is not null or not coalesce(v_contest.tab_lock_enabled, true) then
    return jsonb_build_object(
      'violations', coalesce(v_part.tab_switch_count, 0),
      'max_violations', v_contest.max_tab_violations,
      'auto_submitted', (v_part.finished_at is not null and v_part.finish_reason = 'tab_violation'),
      'finished_at', v_part.finished_at,
      'server_now', v_now
    );
  end if;

  insert into public.contest_proctor_logs (contest_id, user_id, event_type, created_at)
  values (p_contest_id, v_uid, p_event_type, v_now);

  -- Copy attempts are logged for audit without burning a tab-leave strike; tab/blur/fullscreen count as strikes
  if p_event_type in ('tab_switch', 'window_blur', 'fullscreen_exit') then
    v_new_count := coalesce(v_part.tab_switch_count, 0) + 1;
    update public.contest_participants
    set tab_switch_count = v_new_count
    where contest_id = p_contest_id and user_id = v_uid
    returning * into v_part;

    if v_new_count >= v_contest.max_tab_violations then
      perform public.finish_contest_attempt(p_contest_id, 'tab_violation');
      v_auto_submitted := true;
      select * into v_part
      from public.contest_participants
      where contest_id = p_contest_id and user_id = v_uid;
    end if;
  else
    v_new_count := coalesce(v_part.tab_switch_count, 0);
  end if;

  return jsonb_build_object(
    'violations', v_new_count,
    'max_violations', v_contest.max_tab_violations,
    'auto_submitted', v_auto_submitted,
    'finished_at', v_part.finished_at,
    'finish_reason', v_part.finish_reason,
    'server_now', v_now
  );
end;
$$;

revoke all on function public.log_contest_violation(uuid, text) from public, anon;
grant execute on function public.log_contest_violation(uuid, text) to authenticated, service_role;

-- Read complete server-anchored contest state for the caller (sanitized mid-exam, full review post-finish)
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

      -- Reveal graded breakdown + expected keys ONLY after the participant finishes (and results allowed) or contest ended
      if v_part.finished_at is not null
         and (coalesce(v_contest.show_results_after_finish, true) or v_now >= v_contest.ends_at or v_is_host_or_admin) then
        select coalesce(
          jsonb_agg(
            jsonb_build_object(
              'problem_id', cs.problem_id,
              'problem_label', cs.problem_label,
              'answer_text', cs.answer_text,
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
              'editorial_en', coalesce(ps.editorial_en, '')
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

-- Admin-only RPC: release all contest-only questions into the public Problem Archive post-contest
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

  perform set_config('app.allow_problem_calibration', 'false', true);

  return jsonb_build_object(
    'released', true,
    'contest_id', p_contest_id,
    'released_count', v_count
  );
end;
$$;

revoke all on function public.release_contest_problems(uuid) from public, anon;
grant execute on function public.release_contest_problems(uuid) to authenticated, service_role;
