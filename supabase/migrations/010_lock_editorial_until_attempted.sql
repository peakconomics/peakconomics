-- Peakconomics Migration 010: Server-Side Editorial & Answer Key Lock (Zero Pre-Solve Leaks)
--
-- Seals every pre-solve editorial & answer-key leak at the PostgreSQL layer:
--   1. Creates `public.problem_secrets` (storing `editorial_id`, `editorial_en`,
--      editorial `diagram_config`, and ESSAY `model_answer_id` / `model_answer_en`)
--      with RLS enabled and ZERO direct client policies (`REVOKE ALL` from `anon`, `authenticated`).
--   2. Backfills all existing editorial data from `public.problems` (and ESSAY model answers
--      from `public.problem_keys`) into `public.problem_secrets`, then scrubs those columns
--      from `public.problems` so public queries can NEVER leak editorials or model answers.
--   3. Adds a safety-net `AFTER INSERT OR UPDATE` trigger on `public.problems` so any legacy
--      write to `problems.editorials`, `problems.diagram_config`, or ESSAY `public_spec` model
--      answers is synced into `public.problem_secrets` and immediately scrubbed from `problems`.
--   4. Re-asserts strict column-level SELECT revocation on `public.problems` and tightens
--      `public.problem_keys` SELECT RLS strictly to `public.is_admin()` or `author_id = auth.uid()`.
--   5. Adds `SECURITY DEFINER` RPC `public.save_problem_editorial(...)` for Setter Studio
--      (author or admin only) to save/clear editorials and editorial diagrams cleanly.
--   6. Tightens `SECURITY DEFINER` RPC `public.get_problem_editorial(p_problem_id uuid)` to
--      allow access ONLY when caller has >= 1 submission on `p_problem_id`, OR is `admin`,
--      OR is the problem's `author_id` (removing non-admin `is_reviewer()` bypass).
--   7. Updates `public._record_submission_atomic(...)` (used by both `submit_problem_answer`
--      and `/api/submissions/grade`) to return the unlocked editorial payload from
--      `public.problem_secrets` right upon submission.
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Create Strictly Locked `public.problem_secrets` Table
-- ---------------------------------------------------------------------------
create table if not exists public.problem_secrets (
  problem_id uuid primary key references public.problems(id) on delete cascade,
  editorial_id text not null default '',
  editorial_en text not null default '',
  diagram_config jsonb,
  model_answer_id text not null default '',
  model_answer_en text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_problem_secrets_updated on public.problem_secrets;
create trigger trg_problem_secrets_updated
  before update on public.problem_secrets
  for each row execute function public.touch_updated_at();

alter table public.problem_secrets enable row level security;

-- Lock `public.problem_secrets` completely against direct client access:
-- NO client SELECT/INSERT/UPDATE/DELETE policies and NO table grants for anon/authenticated.
drop policy if exists problem_secrets_select on public.problem_secrets;
drop policy if exists problem_secrets_insert on public.problem_secrets;
drop policy if exists problem_secrets_update on public.problem_secrets;
drop policy if exists problem_secrets_delete on public.problem_secrets;

revoke all on public.problem_secrets from public, anon, authenticated;
grant select, insert, update, delete on public.problem_secrets to service_role;

-- Also tighten `public.problem_keys` so non-admin reviewers cannot read other authors' keys
revoke all on public.problem_keys from public, anon;
drop policy if exists keys_select on public.problem_keys;
create policy keys_select on public.problem_keys
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.problems p
      where p.id = problem_id
        and p.author_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- 2. Backfill Existing Editorials & Diagrams into `problem_secrets`, Then Scrub `problems`
-- ---------------------------------------------------------------------------
do $$
begin
  perform set_config('app.allow_problem_calibration', 'true', true);

  insert into public.problem_secrets (
    problem_id,
    editorial_id,
    editorial_en,
    diagram_config,
    model_answer_id,
    model_answer_en
  )
  select
    p.id,
    coalesce(nullif(btrim(coalesce(p.editorials ->> 'id', '')), ''), ''),
    coalesce(nullif(btrim(coalesce(p.editorials ->> 'en', '')), ''), ''),
    p.diagram_config,
    coalesce(
      nullif(btrim(coalesce(p.public_spec ->> 'modelAnswerId', '')), ''),
      case when p.format = 'ESSAY' then coalesce(pk.answer_key ->> 'modelAnswerId', '') else '' end,
      ''
    ),
    coalesce(
      nullif(btrim(coalesce(p.public_spec ->> 'modelAnswerEn', '')), ''),
      case when p.format = 'ESSAY' then coalesce(pk.answer_key ->> 'modelAnswerEn', '') else '' end,
      ''
    )
  from public.problems p
  left join public.problem_keys pk on pk.problem_id = p.id
  on conflict (problem_id) do update set
    editorial_id = case
      when btrim(excluded.editorial_id) <> '' then excluded.editorial_id
      else public.problem_secrets.editorial_id
    end,
    editorial_en = case
      when btrim(excluded.editorial_en) <> '' then excluded.editorial_en
      else public.problem_secrets.editorial_en
    end,
    diagram_config = coalesce(excluded.diagram_config, public.problem_secrets.diagram_config),
    model_answer_id = case
      when btrim(excluded.model_answer_id) <> '' then excluded.model_answer_id
      else public.problem_secrets.model_answer_id
    end,
    model_answer_en = case
      when btrim(excluded.model_answer_en) <> '' then excluded.model_answer_en
      else public.problem_secrets.model_answer_en
    end,
    updated_at = now();

  -- Scrub editorial text, editorial diagrams, and ESSAY model answers off `public.problems`
  update public.problems
  set
    editorials = '{}'::jsonb,
    diagram_config = null,
    public_spec = case
      when format = 'ESSAY' then (public_spec - 'modelAnswerId' - 'modelAnswerEn')
      else public_spec
    end
  where editorials <> '{}'::jsonb
     or diagram_config is not null
     or (format = 'ESSAY' and (public_spec ? 'modelAnswerId' or public_spec ? 'modelAnswerEn'));
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Safety-Net Trigger: Sync Any Direct Editorial Write to `problem_secrets` & Scrub `problems`
-- ---------------------------------------------------------------------------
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

  -- Ensure a matching `problem_secrets` row always exists for newly created problems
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

  -- Immediately scrub any secret fields from `public.problems` so they never persist publicly
  if new.editorials <> '{}'::jsonb or new.diagram_config is not null or v_has_ma then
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
  end if;

  return new;
end;
$$;

drop trigger if exists trg_z_sync_and_scrub_problem_secrets on public.problems;
create trigger trg_z_sync_and_scrub_problem_secrets
  after insert or update of editorials, diagram_config, public_spec on public.problems
  for each row
  execute function public.sync_and_scrub_problem_secrets();

-- Re-assert strict column-level SELECT revocation on `public.problems` (NO `editorials`, NO `diagram_config`)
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
  removed_reason
) on public.problems to anon, authenticated;

-- Re-affirm `public.problems_public` strips editorial columns & ESSAY model answers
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
    removed_reason
  from public.problems;

grant select on public.problems_public to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Author / Admin Editorial Save RPC (`public.save_problem_editorial`)
-- ---------------------------------------------------------------------------
create or replace function public.save_problem_editorial(
  p_problem_id uuid,
  p_editorial_id text default '',
  p_editorial_en text default '',
  p_diagram_config jsonb default null,
  p_model_answer_id text default null,
  p_model_answer_en text default null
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
    model_answer_en
  ) values (
    p_problem_id,
    coalesce(p_editorial_id, ''),
    coalesce(p_editorial_en, ''),
    p_diagram_config,
    coalesce(p_model_answer_id, ''),
    coalesce(p_model_answer_en, '')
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
    updated_at = now();

  return jsonb_build_object(
    'saved', true,
    'problem_id', p_problem_id
  );
end;
$$;

revoke all on function public.save_problem_editorial(uuid, text, text, jsonb, text, text) from public, anon;
grant execute on function public.save_problem_editorial(uuid, text, text, jsonb, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Strictly Sealed Editorial Reader RPC (`public.get_problem_editorial`)
--    Allows ONLY: (1) signed-in user with >= 1 submission on `p_problem_id`,
--                 (2) `public.is_admin()`, OR
--                 (3) problem's `author_id = auth.uid()`.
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
      'model_answer_en', null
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
      'model_answer_en', null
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
      'model_answer_en', null
    );
  end if;

  select
    editorial_id,
    editorial_en,
    diagram_config,
    model_answer_id,
    model_answer_en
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
    'model_answer_en', v_ma_en
  );
end;
$$;

grant execute on function public.get_problem_editorial(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Update `_record_submission_atomic` (Used by `submit_problem_answer` & `/api/submissions/grade`)
--    Reads unlocked editorial + editorial diagram strictly from `public.problem_secrets`
--    so Attempt #1 unlocks seamlessly in the same response.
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

  v_is_admin := (v_prof.role = 'admin');

  if v_prob.status <> 'published' and v_prob.author_id <> p_user_id and not v_is_admin then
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

  -- Unlock editorial payload from `public.problem_secrets` immediately after recording submission
  select
    editorial_id,
    editorial_en,
    diagram_config,
    model_answer_id,
    model_answer_en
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
      'model_answer_en', v_ma_en
    )
  );
end;
$$;

revoke all on function public._record_submission_atomic(uuid, uuid, text, integer, integer, text, jsonb, uuid, text) from public, anon, authenticated;
