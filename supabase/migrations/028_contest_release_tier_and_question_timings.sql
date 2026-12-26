-- Peakconomics Migration 028:
--   Guided Archive Release Tiers (`official` / `community`) with Clean `CNT-` Codes,
--   Safe Reverse Unrelease (`released_from_contest_id`), Per-Question Active Timings
--   (`question_timings jsonb`), Explicit Participant RLS Hardening, and Admin Settings Bounds
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT alter Google OAuth, `auth.users`, `public.handle_new_user()`, or Tab-Lock proctoring.
-- Preserves migration 027 constraints (`problems_no_double_prefix_cnt` and `problems_tier_exclusivity`).

-- ===========================================================================
-- 1. Archive Release Metadata Columns on `public.problems`
-- ===========================================================================
alter table public.problems
  add column if not exists is_released_to_archive boolean not null default false,
  add column if not exists released_from_contest_id uuid references public.contests(id) on delete set null,
  add column if not exists released_at timestamptz,
  add column if not exists released_tier text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'problems_released_tier_check'
      and conrelid = 'public.problems'::regclass
  ) then
    alter table public.problems
      add constraint problems_released_tier_check
      check (released_tier is null or released_tier in ('official', 'community'));
  end if;
end
$$;

create index if not exists idx_problems_released_from_contest
  on public.problems (released_from_contest_id)
  where released_from_contest_id is not null;

-- ===========================================================================
-- 2. Per-Question Active Time Telemetry on `public.contest_participants`
-- ===========================================================================
alter table public.contest_participants
  add column if not exists question_timings jsonb;

-- ===========================================================================
-- 3. Align Contest Settings Check Constraints (duration 1..600, max_tab_violations 0..20)
-- ===========================================================================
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
    check (duration_minutes between 1 and 600);

  for v_conname in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.contests'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ~* '\mmax_tab_violations\M'
  loop
    execute format('alter table public.contests drop constraint if exists %I', v_conname);
  end loop;

  alter table public.contests
    add constraint contests_max_tab_violations_check
    check (max_tab_violations between 0 and 20);
end
$$;

-- ===========================================================================
-- 4. Confirm Strict Participant RLS (`auth.uid() = user_id OR is_admin()`)
--    Preserves public standings visibility on finished rows while keeping
--    active in-progress sessions strictly private to owner and Admins.
-- ===========================================================================
drop policy if exists contest_participants_select on public.contest_participants;
create policy contest_participants_select on public.contest_participants
  for select
  using (
    auth.uid() = user_id
    or public.is_admin()
    or finished_at is not null
  );

-- ===========================================================================
-- 5. Upgrade Classification Trigger for Clean `CNT-` Archive Releases
--    - Unreleased `CNT-` rows stay strictly private (`is_contest_only = true, is_official = false`).
--    - Released `CNT-` rows (`is_released_to_archive = true`) keep clean `CNT-xxxx` code
--      (NEVER adding `PKO-` or `PKC-`), set `is_contest_only = false`, and honor
--      `released_tier` (`official` -> `is_official = true`; `community` -> `is_official = false`).
--    - Satisfies both `problems_no_double_prefix_cnt` and `problems_tier_exclusivity`.
-- ===========================================================================
create or replace function public.enforce_problem_official_classification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.role(), '');
  v_is_privileged boolean := (
    v_jwt_role = 'service_role'
    or current_setting('peak.system_update', true) = 'on'
    or (v_uid is null and current_user in ('postgres', 'supabase_admin'))
  );
  v_is_admin boolean := false;
  v_want_official boolean := false;
  v_want_contest_only boolean := false;
  v_clean_code text;
begin
  if not v_is_privileged and v_uid is not null then
    select exists (
      select 1 from public.profiles where id = v_uid and role = 'admin'
    ) into v_is_admin;
  end if;

  v_clean_code := upper(btrim(coalesce(new.code, '')));

  -- Strip accidental double-prefix `PKC-CNT-` or `PKO-CNT-` immediately
  if v_clean_code ~ '^(PKC|PKO)-CNT-' then
    v_clean_code := regexp_replace(v_clean_code, '^(PKC-|PKO-)+', '');
  end if;

  -- Case A: Contest-origin problem explicitly released to the public Problem Archive
  if coalesce(new.is_released_to_archive, false) = true then
    if not (v_is_privileged or v_is_admin) then
      raise exception 'Forbidden: only admins may release contest problems to the public archive.'
        using errcode = '42501';
    end if;

    new.is_contest_only := false;
    new.is_released := true;
    new.is_released_to_archive := true;
    new.visibility := 'public';
    if new.released_tier = 'official' then
      new.is_official := true;
      new.problem_source := 'official';
    elsif new.released_tier = 'community' then
      new.is_official := false;
      new.problem_source := 'community';
    else
      new.is_official := coalesce(new.is_official, false);
      new.problem_source := case when new.is_official then 'official' else 'community' end;
      new.released_tier := case when new.is_official then 'official' else 'community' end;
    end if;
    -- Preserve clean `CNT-xxxx` code without stacking `PKO-` or `PKC-`
    if v_clean_code <> '' then
      new.code := v_clean_code;
    end if;
    return new;
  end if;

  -- Case B: Private Contest-Only Tier (`CNT-`, `is_contest_only = true`, or `visibility = 'contest_only'`)
  v_want_contest_only := (
    coalesce(new.is_contest_only, false) = true
    or coalesce(new.visibility, 'public') = 'contest_only'
    or v_clean_code like 'CNT-%'
  );

  if v_want_contest_only then
    new.is_contest_only := true;
    new.is_official := false;
    new.problem_source := 'community';
    new.is_released := false;
    new.is_released_to_archive := false;
    new.released_at := null;
    new.released_tier := null;
    new.visibility := 'contest_only';
    if v_clean_code <> '' then
      new.code := v_clean_code;
    end if;
    return new;
  end if;

  -- Case C: Standard Public Archive Tiers (`PKO-` Official vs `PKC-` Community)
  new.is_contest_only := false;
  new.is_released := false;
  new.is_released_to_archive := false;
  new.visibility := 'public';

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

  if v_is_privileged or v_is_admin then
    new.is_official := v_want_official;
    new.problem_source := case when new.is_official then 'official' else 'community' end;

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
  else
    new.is_official := false;
    new.problem_source := 'community';

    if v_clean_code like 'PKO-%' then
      new.code := 'PKC-' || substr(v_clean_code, 5);
    elsif v_clean_code <> '' then
      new.code := v_clean_code;
    end if;
  end if;

  return new;
end;
$$;

-- ===========================================================================
-- 6. Guarded Backfill for Already-Released Ended Contests (`CNT-` Origin Only)
--    Organically linked public `PKO-` / `PKC-` rows are NEVER modified.
-- ===========================================================================
do $$
begin
  perform set_config('peak.system_update', 'on', true);
  perform set_config('app.allow_problem_calibration', 'true', true);
  perform set_config('peak.admin_locked_edit_confirmed', 'on', true);

  update public.problems p
  set
    is_contest_only = false,
    is_released = true,
    is_released_to_archive = true,
    released_from_contest_id = c.id,
    released_at = coalesce(p.released_at, now()),
    released_tier = coalesce(
      p.released_tier,
      case when coalesce(p.is_official, false) then 'official' else 'community' end
    ),
    visibility = 'public'
  from public.contests c
  where c.id = p.contest_id
    and c.problems_released = true
    and c.ends_at <= now()
    and upper(btrim(p.code)) like 'CNT-%'
    and p.released_from_contest_id is null;
end
$$;

-- ===========================================================================
-- 7. Update `problems_select` RLS, Column Grants & `public.problems_public` View
-- ===========================================================================
drop policy if exists problems_select on public.problems;
create policy problems_select on public.problems
  for select
  using (
    public.is_admin()
    or (
      status = 'published'
      and (
        (coalesce(is_contest_only, false) = false and coalesce(visibility, 'public') = 'public')
        or (coalesce(is_released, false) = true)
        or (coalesce(is_released_to_archive, false) = true)
      )
    )
    or (
      author_id = auth.uid()
      and coalesce(is_contest_only, false) = false
    )
  );

grant select (
  is_released_to_archive,
  released_from_contest_id,
  released_at,
  released_tier
) on public.problems to anon, authenticated;

-- Append the 4 new archive-release columns at the END of `public.problems_public`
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
    is_official,
    is_contest_only,
    is_released,
    is_released_to_archive,
    released_from_contest_id,
    released_at,
    released_tier
  from public.problems;

grant select on public.problems_public to anon, authenticated;

-- ===========================================================================
-- 8. Guided Tier-Aware `release_contest_problems` & `unrelease_contest_problems` RPCs
-- ===========================================================================
drop function if exists public.release_contest_problems(uuid, boolean, text);

create or replace function public.release_contest_problems(
  p_contest_id uuid,
  p_tier text default 'official',
  p_force_early boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_jwt_role text := coalesce(auth.role(), '');
  v_is_admin boolean := (
    v_jwt_role = 'service_role'
    or public.is_admin()
    or (auth.uid() is null and current_user in ('postgres', 'supabase_admin'))
  );
  v_contest record;
  v_tier text;
  v_codes text[];
  v_ids uuid[];
  v_count integer := 0;
  v_now timestamptz := now();
begin
  if not v_is_admin then
    raise exception 'Forbidden: admin access required.' using errcode = '42501';
  end if;

  v_tier := case
    when lower(btrim(coalesce(p_tier, 'official'))) = 'community' then 'community'
    else 'official'
  end;

  select id, slug, ends_at, problems
  into v_contest
  from public.contests
  where id = p_contest_id
  for update;

  if not found then
    raise exception 'contest_not_found' using errcode = 'P0002';
  end if;

  -- Early-release guard: require explicit `p_force_early = true` when `now() < ends_at`
  if v_now < v_contest.ends_at and not coalesce(p_force_early, false) then
    raise exception 'EARLY_RELEASE_BLOCKED' using errcode = 'P0001';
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
  perform set_config('peak.admin_locked_edit_confirmed', 'on', true);

  -- Release ONLY contest-origin attached questions (`CNT-` / `is_contest_only` / `released_from_contest_id = p_contest_id`);
  -- NEVER alter pre-existing linked public `PKO-` / `PKC-` archive questions!
  update public.problems
  set
    is_contest_only = false,
    is_official = (v_tier = 'official'),
    problem_source = v_tier,
    is_released = true,
    is_released_to_archive = true,
    released_from_contest_id = p_contest_id,
    released_at = v_now,
    released_tier = v_tier,
    visibility = 'public',
    status = 'published',
    contest_id = coalesce(contest_id, p_contest_id)
  where (
      is_contest_only = true
      or upper(btrim(code)) like 'CNT-%'
      or released_from_contest_id = p_contest_id
    )
    and (
      contest_id = p_contest_id
      or released_from_contest_id = p_contest_id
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
    'slug', v_contest.slug,
    'tier', v_tier,
    'released_count', v_count
  );
end;
$$;

revoke all on function public.release_contest_problems(uuid, text, boolean) from public, anon;
grant execute on function public.release_contest_problems(uuid, text, boolean) to authenticated, service_role;

create or replace function public.unrelease_contest_problems(
  p_contest_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_jwt_role text := coalesce(auth.role(), '');
  v_is_admin boolean := (
    v_jwt_role = 'service_role'
    or public.is_admin()
    or (auth.uid() is null and current_user in ('postgres', 'supabase_admin'))
  );
  v_contest record;
  v_codes text[];
  v_ids uuid[];
  v_count integer := 0;
begin
  if not v_is_admin then
    raise exception 'Forbidden: admin access required.' using errcode = '42501';
  end if;

  select id, slug, problems
  into v_contest
  from public.contests
  where id = p_contest_id
  for update;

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
  perform set_config('peak.admin_locked_edit_confirmed', 'on', true);

  -- Revert ONLY rows released from this contest (`released_from_contest_id = p_contest_id`)
  -- or legacy pre-028 contest-origin `CNT-` rows attached to this contest.
  -- NEVER hide organically linked public `PKO-` / `PKC-` problems!
  update public.problems
  set
    is_contest_only = true,
    is_official = false,
    problem_source = 'community',
    is_released = false,
    is_released_to_archive = false,
    released_at = null,
    released_tier = null,
    visibility = 'contest_only'
  where released_from_contest_id = p_contest_id
     or (
       released_from_contest_id is null
       and (is_contest_only = true or upper(btrim(code)) like 'CNT-%')
       and (
         contest_id = p_contest_id
         or (v_codes is not null and code = any(v_codes))
         or (v_ids is not null and id = any(v_ids))
       )
     );

  get diagnostics v_count = row_count;

  update public.contests
  set problems_released = false
  where id = p_contest_id;

  return jsonb_build_object(
    'released', false,
    'contest_id', p_contest_id,
    'slug', v_contest.slug,
    'unreleased_count', v_count
  );
end;
$$;

revoke all on function public.unrelease_contest_problems(uuid) from public, anon;
grant execute on function public.unrelease_contest_problems(uuid) to authenticated, service_role;

-- ===========================================================================
-- 9. Upgrade `finish_contest_attempt` to Persist Sanitized `question_timings`
-- ===========================================================================
drop function if exists public.finish_contest_attempt(uuid, text, text[]);

create or replace function public.finish_contest_attempt(
  p_contest_id uuid,
  p_reason text default 'manual',
  p_flagged_question_ids text[] default null,
  p_question_timings jsonb default null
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
  v_sum jsonb;
  v_sub record;
  v_solved_min integer;
  v_has_pending boolean := false;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('contest_attempt:' || p_contest_id::text || ':' || v_uid::text));

  v_reason := case
    when p_reason in ('manual', 'timeout', 'tab_violation') then p_reason
    else 'manual'
  end;

  select
    id, starts_at, ends_at, duration_minutes, schedule_mode,
    problems, show_results_after_finish, rated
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

  update public.contest_participants
  set
    finished_at = v_finished_at,
    finish_reason = coalesce(finish_reason, v_reason),
    flagged_question_ids = case
      when p_flagged_question_ids is not null then p_flagged_question_ids
      else flagged_question_ids
    end,
    question_timings = case
      when p_question_timings is not null and jsonb_typeof(p_question_timings) = 'object'
        then p_question_timings
      else question_timings
    end
  where contest_id = p_contest_id and user_id = v_uid;

  v_sum := public._recompute_contest_attempt_summary(p_contest_id, v_uid);
  v_has_pending := coalesce((v_sum ->> 'has_pending_essays')::boolean, false);

  if not coalesce(v_contest.rated, false) then
    update public.contest_participants
    set elo_status = 'unrated'
    where contest_id = p_contest_id and user_id = v_uid and elo_finalized_at is null;
  elsif v_has_pending then
    update public.contest_participants
    set elo_status = 'pending_essay'
    where contest_id = p_contest_id and user_id = v_uid and elo_finalized_at is null;
  elsif coalesce(v_contest.schedule_mode, 'synchronized') = 'open_window' then
    perform public.apply_contest_elo_finalization(p_contest_id, v_uid, false);
  elsif v_now >= v_contest.ends_at then
    perform public.apply_contest_elo_finalization(p_contest_id, null, false);
  else
    update public.contest_participants
    set elo_status = 'pending_window'
    where contest_id = p_contest_id and user_id = v_uid and elo_finalized_at is null;
  end if;

  select * into v_part
  from public.contest_participants
  where contest_id = p_contest_id and user_id = v_uid;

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
    'normalized_score', v_part.normalized_score,
    'correct_count', v_part.correct_count,
    'wrong_count', v_part.wrong_count,
    'partial_count', v_part.partial_count,
    'unanswered_count', v_part.unanswered_count,
    'duration_seconds', v_part.duration_seconds,
    'penalty_minutes', v_part.penalty_minutes,
    'tab_switch_count', v_part.tab_switch_count,
    'elo_before', v_part.elo_before,
    'elo_after', v_part.elo_after,
    'elo_delta', v_part.elo_delta,
    'elo_status', v_part.elo_status,
    'elo_breakdown', v_part.elo_breakdown,
    'flagged_question_ids', to_jsonb(coalesce(v_part.flagged_question_ids, array[]::text[])),
    'question_timings', v_part.question_timings,
    'server_now', v_now
  );
end;
$$;

revoke all on function public.finish_contest_attempt(uuid, text, text[], jsonb) from public, anon;
grant execute on function public.finish_contest_attempt(uuid, text, text[], jsonb) to authenticated, service_role;
