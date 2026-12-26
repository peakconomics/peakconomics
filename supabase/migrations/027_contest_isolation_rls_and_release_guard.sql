-- Peakconomics Migration 027: Contest Data-Isolation Repair, Three-Tier Exclusivity,
-- Strict `public.problems` RLS Hardening, Early-Release Guard & Unrelease RPCs,
-- Community 3/Day Quota Isolation & Owner-Only Contest Mistake Notebook Table
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT alter Google OAuth, `auth.users`, `public.handle_new_user()`, or Tab-Lock proctoring.

-- ===========================================================================
-- 1. Add Canonical `is_contest_only` & `is_released` Columns + Safe Defaults
-- ===========================================================================
alter table public.problems
  add column if not exists is_contest_only boolean not null default false,
  add column if not exists is_released boolean not null default false;

alter table public.contests
  alter column problems_released set default false;

update public.contests
set problems_released = false
where problems_released is null;

alter table public.contests
  alter column problems_released set not null;

-- ===========================================================================
-- 2. Upgrade Classification Trigger BEFORE Data Repair (3 Mutually Exclusive Tiers)
--    Tier 1: Official Public (`is_official = true`, `is_contest_only = false`, `PKO-`)
--    Tier 2: Community Public (`is_official = false`, `is_contest_only = false`, `PKC-`)
--    Tier 3: Private Contest-Only (`is_contest_only = true`, `is_official = false`, `CNT-`)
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

  -- Determine whether row belongs to Tier 3 (Private Contest-Only)
  v_want_contest_only := (
    coalesce(new.is_contest_only, false) = true
    or coalesce(new.visibility, 'public') = 'contest_only'
    or v_clean_code like 'CNT-%'
  );

  if v_want_contest_only then
    new.is_contest_only := true;
    new.is_official := false;
    new.problem_source := 'community';
    new.is_released := coalesce(new.is_released, false);
    new.visibility := case when new.is_released then 'public' else 'contest_only' end;
    if v_clean_code <> '' then
      new.code := v_clean_code;
    end if;
    return new;
  end if;

  -- Public Archive tiers (Official PKO- vs Community PKC-)
  new.is_contest_only := false;
  new.is_released := false;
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
-- 3. Transactional Cleanup & Collision-Safe Repair of Leaked `CNT-` Rows
-- ===========================================================================
do $$
declare
  v_row record;
  v_target text;
  v_next_num bigint := 1;
  v_final_code text;
  v_stmt_id_title text;
  v_stmt_en_title text;
  v_id_polluted boolean;
  v_en_polluted boolean;
  v_new_stmts jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('peakconomics_cnt_repair'));
  perform set_config('peak.system_update', 'on', true);
  perform set_config('app.allow_problem_calibration', 'true', true);
  perform set_config('peak.admin_locked_edit_confirmed', 'on', true);

  -- 3A. Reset premature release flags on active / upcoming contests (`ends_at > now()`)
  update public.contests
  set problems_released = false
  where ends_at > now()
    and problems_released = true;

  -- Compute next numeric `CNT-xxxx` counter above existing max
  select coalesce(
    max((regexp_match(upper(btrim(code)), '^(?:PKC-|PKO-)?CNT-([0-9]+)$'))[1]::bigint),
    0
  ) + 1
  into v_next_num
  from public.problems
  where upper(btrim(code)) ~ '^(?:PKC-|PKO-)?CNT-[0-9]+$';

  -- 3B. Collision-safe rename of `PKC-CNT-%` / `PKO-CNT-%` back to `CNT-%`
  --     (Does NOT touch genuine public `PKO-`/`PKC-` archive questions!)
  for v_row in
    select id, code, contest_id, statements
    from public.problems
    where code ~* '^(PKC-|PKO-)+CNT-'
    order by created_at asc, id asc
  loop
    v_target := regexp_replace(upper(btrim(v_row.code)), '^(PKC-|PKO-)+', '');

    if exists (
      select 1 from public.problems p
      where upper(btrim(p.code)) = v_target
        and p.id <> v_row.id
    ) then
      loop
        v_final_code := 'CNT-' || lpad(v_next_num::text, greatest(4, length(v_next_num::text)), '0');
        v_next_num := v_next_num + 1;
        exit when not exists (
          select 1 from public.problems p where upper(btrim(p.code)) = v_final_code
        );
      end loop;
    else
      v_final_code := v_target;
    end if;

    update public.problems
    set
      code = v_final_code,
      is_contest_only = true,
      is_official = false,
      problem_source = 'community'
    where id = v_row.id;

    -- Keep JSONB slot references in `public.contests.problems` synchronized with renamed code
    update public.contests c
    set problems = (
      select coalesce(
        jsonb_agg(
          case
            when (elem ->> 'problem_id') = v_row.id::text
                 or upper(btrim(coalesce(elem ->> 'problem_code', ''))) = upper(btrim(v_row.code))
            then jsonb_set(elem, '{problem_code}', to_jsonb(v_final_code), true)
            else elem
          end
        ),
        '[]'::jsonb
      )
      from jsonb_array_elements(coalesce(c.problems, '[]'::jsonb)) as elem
    )
    where exists (
      select 1
      from jsonb_array_elements(coalesce(c.problems, '[]'::jsonb)) as elem
      where (elem ->> 'problem_id') = v_row.id::text
         or upper(btrim(coalesce(elem ->> 'problem_code', ''))) = upper(btrim(v_row.code))
    );
  end loop;

  -- 3C. Backfill `is_contest_only` strictly on `CNT-%` and `visibility = 'contest_only'` rows
  --     (NEVER flips genuine public `PKO-` / `PKC-` archive questions!)
  update public.problems
  set
    is_contest_only = true,
    is_official = false,
    problem_source = 'community'
  where (
    code ~* '^CNT-'
    or visibility = 'contest_only'
    or is_contest_only = true
  );

  -- Backfill `contest_id` on any `is_contest_only = true` row missing `contest_id` from `contests.problems`
  update public.problems p
  set contest_id = c_match.contest_id
  from (
    select distinct on (matched_pid)
      c.id as contest_id,
      (slot ->> 'problem_id')::uuid as matched_pid
    from public.contests c,
         jsonb_array_elements(coalesce(c.problems, '[]'::jsonb)) as slot
    where coalesce(slot ->> 'problem_id', '') ~* '^[0-9a-f-]{36}$'
    order by matched_pid, c.created_at desc
  ) c_match
  where p.id = c_match.matched_pid
    and p.is_contest_only = true
    and p.contest_id is null;

  -- 3D. Sync `is_released` & `visibility` on contest-only rows strictly from parent contest `problems_released`
  --     (Active/upcoming contests with `ends_at > now()` were already reset to `problems_released = false`)
  update public.problems p
  set
    is_released = coalesce(
      (
        select (c.problems_released = true and c.ends_at <= now())
        from public.contests c
        where c.id = p.contest_id
      ),
      false
    ),
    visibility = case
      when coalesce(
        (
          select (c.problems_released = true and c.ends_at <= now())
          from public.contests c
          where c.id = p.contest_id
        ),
        false
      ) then 'public'
      else 'contest_only'
    end
  where p.is_contest_only = true;

  -- 3E. Repair polluted titles inside `statements` JSONB (where one language slot has a raw CNT/PKC-CNT code
  --     while the opposite language slot holds a real title)
  for v_row in
    select id, code, statements
    from public.problems
    where is_contest_only = true or code ~* '^CNT-'
  loop
    v_stmt_id_title := btrim(coalesce(v_row.statements -> 'id' ->> 'title', ''));
    v_stmt_en_title := btrim(coalesce(v_row.statements -> 'en' ->> 'title', ''));

    v_id_polluted := (
      v_stmt_id_title <> ''
      and (
        upper(v_stmt_id_title) ~ '^(PKC-|PKO-)?CNT-'
        or upper(v_stmt_id_title) = upper(btrim(v_row.code))
      )
    );
    v_en_polluted := (
      v_stmt_en_title <> ''
      and (
        upper(v_stmt_en_title) ~ '^(PKC-|PKO-)?CNT-'
        or upper(v_stmt_en_title) = upper(btrim(v_row.code))
      )
    );

    if (v_id_polluted and v_stmt_en_title <> '' and not v_en_polluted)
       or (v_en_polluted and v_stmt_id_title <> '' and not v_id_polluted) then
      v_new_stmts := v_row.statements;
      if v_id_polluted and not v_en_polluted then
        v_new_stmts := jsonb_set(v_new_stmts, '{id,title}', to_jsonb(''::text), true);
      end if;
      if v_en_polluted and not v_id_polluted then
        v_new_stmts := jsonb_set(v_new_stmts, '{en,title}', to_jsonb(''::text), true);
      end if;
      update public.problems
      set statements = v_new_stmts
      where id = v_row.id;
    end if;
  end loop;
end
$$;

-- ===========================================================================
-- 4. Regression-Proof `CHECK` Constraints & Supporting Indexes
-- ===========================================================================
alter table public.problems
  drop constraint if exists problems_no_double_prefix_cnt,
  add constraint problems_no_double_prefix_cnt
    check (code !~* '^(PKC|PKO)-CNT-');

alter table public.problems
  drop constraint if exists problems_tier_exclusivity,
  add constraint problems_tier_exclusivity
    check (not (is_official = true and is_contest_only = true));

create index if not exists idx_problems_isolation_lookup
  on public.problems (is_contest_only, is_released, status, created_at desc);

-- ===========================================================================
-- 5. Hardened `SELECT` RLS on `public.problems` + Column Grants + Safe Views
--    Direct non-admin client REST queries NEVER return unreleased `is_contest_only = true` rows.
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
        or (coalesce(is_contest_only, false) = true and coalesce(is_released, false) = true)
      )
    )
    or (
      author_id = auth.uid()
      and coalesce(is_contest_only, false) = false
    )
  );

grant select (is_contest_only, is_released) on public.problems to anon, authenticated;

-- Append `is_contest_only` and `is_released` at the END of `public.problems_public`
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
    is_released
  from public.problems;

grant select on public.problems_public to anon, authenticated;

-- Tighten `public.public_submissions` so unreleased `is_contest_only = true` rows NEVER appear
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
    and (
      (coalesce(p.is_contest_only, false) = false and coalesce(p.visibility, 'public') = 'public')
      or (coalesce(p.is_contest_only, false) = true and coalesce(p.is_released, false) = true)
    )
    and coalesce(s.unrated_reason, '') <> 'author_self_attempt'
    and s.attempt_number = 1;

grant select on public.public_submissions to anon, authenticated;

-- ===========================================================================
-- 6. Exclude Contest-Only Rows from 3/Day Community Quota, Peer Review & Profiles
-- ===========================================================================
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
  if auth.uid() is null
     and v_jwt_role <> 'service_role'
     and current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  if current_setting('peak.system_update', true) = 'on' then
    return new;
  end if;

  -- Strictly exclude Official (`is_official`), Contest-Only (`is_contest_only` / `CNT-%`), and drafts
  if coalesce(new.is_official, false) = true
     or coalesce(new.problem_source, 'community') = 'official'
     or coalesce(new.is_contest_only, false) = true
     or upper(btrim(coalesce(new.code, ''))) like 'CNT-%'
     or coalesce(new.visibility, 'public') <> 'public'
     or coalesce(new.status, 'published') <> 'published' then
    return new;
  end if;

  if tg_op = 'UPDATE' and coalesce(old.status, '') = 'published' then
    return new;
  end if;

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

  perform pg_advisory_xact_lock(hashtext('author_quota:' || new.author_id::text));

  v_day_start := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';

  if tg_op = 'UPDATE' and coalesce(old.status, '') <> 'published' and coalesce(new.created_at, now()) < v_day_start then
    new.created_at := now();
  end if;

  select count(*)::integer
  into v_count
  from public.problems p
  where p.author_id = new.author_id
    and coalesce(p.is_official, false) = false
    and coalesce(p.problem_source, 'community') <> 'official'
    and coalesce(p.is_contest_only, false) = false
    and upper(btrim(p.code)) not like 'CNT-%'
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
    and coalesce(p.is_contest_only, false) = false
    and upper(btrim(p.code)) not like 'CNT-%'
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

-- Tighten Profile Authored / Solved / Pins RPCs to strictly require `is_contest_only = false OR is_released = true`
create or replace function public.get_public_profile_authored(
  p_profile_id uuid,
  p_sort text default 'newest',
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  id uuid,
  code text,
  title_id text,
  title_en text,
  domain text,
  type text,
  question_format text,
  rating integer,
  is_official boolean,
  solved_count integer,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    p.code,
    coalesce(nullif(trim(p.statements->'id'->>'title'), ''), nullif(trim(p.statements->'en'->>'title'), ''), p.code) as title_id,
    coalesce(nullif(trim(p.statements->'en'->>'title'), ''), nullif(trim(p.statements->'id'->>'title'), ''), p.code) as title_en,
    p.domain,
    p.format as type,
    coalesce(p.question_format, 'standard') as question_format,
    p.rating,
    (coalesce(p.is_official, false) or coalesce(p.problem_source, 'community') = 'official') as is_official,
    coalesce(ps.solved, 0)::integer as solved_count,
    p.created_at
  from public.problems p
  left join public.problem_stats ps on ps.problem_id = p.id
  where p.author_id = p_profile_id
    and p.status = 'published'
    and coalesce(p.is_contest_only, false) = false
    and coalesce(p.visibility, 'public') = 'public'
    and upper(p.code) not like 'CNT-%'
  order by
    case when p_sort = 'rating' then p.rating end desc nulls last,
    case when p_sort = 'solved' then coalesce(ps.solved, 0) end desc nulls last,
    p.created_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 25)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.get_public_profile_solved(
  p_profile_id uuid,
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  problem_id uuid,
  code text,
  title_id text,
  title_en text,
  domain text,
  question_format text,
  rating integer,
  solved_at timestamptz,
  is_first_try boolean,
  correct_count integer,
  total_count integer,
  score_ratio numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with first_solves as (
    select distinct on (s.problem_id)
      s.problem_id,
      p.code,
      coalesce(nullif(trim(p.statements->'id'->>'title'), ''), nullif(trim(p.statements->'en'->>'title'), ''), p.code) as title_id,
      coalesce(nullif(trim(p.statements->'en'->>'title'), ''), nullif(trim(p.statements->'id'->>'title'), ''), p.code) as title_en,
      p.domain,
      coalesce(p.question_format, 'standard') as question_format,
      p.rating,
      s.created_at as solved_at,
      (coalesce(s.attempt_number, 1) = 1) as is_first_try,
      s.correct_count,
      s.total_count,
      s.score_ratio
    from public.submissions s
    join public.problems p on p.id = s.problem_id
    where s.user_id = p_profile_id
      and (s.verdict = 'AC' or s.is_correct = true or s.status = 'solved')
      and p.status = 'published'
      and (
        (coalesce(p.is_contest_only, false) = false and coalesce(p.visibility, 'public') = 'public')
        or (coalesce(p.is_contest_only, false) = true and coalesce(p.is_released, false) = true)
      )
    order by s.problem_id, s.created_at asc
  )
  select
    fs.problem_id,
    fs.code,
    fs.title_id,
    fs.title_en,
    fs.domain,
    fs.question_format,
    fs.rating,
    fs.solved_at,
    fs.is_first_try,
    fs.correct_count,
    fs.total_count,
    fs.score_ratio
  from first_solves fs
  order by fs.solved_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 25)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

-- Tighten Peer Review queue to explicitly check `is_contest_only = false OR is_released = true`
create or replace function public.get_peer_review_queue(
  p_limit integer default 15,
  p_offset integer default 0
)
returns table (
  submission_id uuid,
  problem_id uuid,
  problem_code text,
  title_id text,
  title_en text,
  domain text,
  submitted_at timestamptz,
  solver_alias text,
  existing_review_count integer,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(50, greatest(1, coalesce(p_limit, 15)));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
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
    s.created_at as submitted_at,
    'Solver #' || upper(substring(md5(s.user_id::text || s.id::text) from 1 for 4)) as solver_alias,
    (
      select count(*)::integer
      from public.essay_peer_reviews r
      where r.submission_id = s.id
    ) as existing_review_count,
    count(*) over()::bigint as total_count
  from public.submissions s
  join public.problems p on p.id = s.problem_id
  where s.peer_review_status = 'open'
    and s.contest_id is null
    and p.format = 'ESSAY'
    and p.status = 'published'
    and coalesce(p.is_contest_only, false) = false
    and coalesce(p.visibility, 'public') = 'public'
    and upper(p.code) not like 'CNT-%'
    and s.user_id <> v_uid
    and not exists (
      select 1
      from public.essay_peer_reviews r
      where r.submission_id = s.id
        and r.reviewer_id = v_uid
    )
  order by s.created_at desc
  limit v_limit
  offset v_offset;
end;
$$;

create or replace function public.get_peer_review_queue_count()
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_total bigint := 0;
begin
  if v_uid is null then
    return 0;
  end if;

  select count(*)::bigint
  into v_total
  from public.submissions s
  join public.problems p on p.id = s.problem_id
  where s.peer_review_status = 'open'
    and s.contest_id is null
    and p.format = 'ESSAY'
    and p.status = 'published'
    and coalesce(p.is_contest_only, false) = false
    and coalesce(p.visibility, 'public') = 'public'
    and upper(p.code) not like 'CNT-%'
    and s.user_id <> v_uid
    and not exists (
      select 1
      from public.essay_peer_reviews r
      where r.submission_id = s.id
        and r.reviewer_id = v_uid
    );

  return coalesce(v_total, 0);
end;
$$;

-- ===========================================================================
-- 7. Guarded Admin Release & Unrelease RPCs (`release_contest_problems` &
--    `unrelease_contest_problems`) — Preserves `CNT-` Codes & Protects Public Rows
-- ===========================================================================
drop function if exists public.release_contest_problems(uuid);

create or replace function public.release_contest_problems(
  p_contest_id uuid,
  p_force_early boolean default false,
  p_confirm_slug text default null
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

  select id, slug, ends_at, problems
  into v_contest
  from public.contests
  where id = p_contest_id
  for update;

  if not found then
    raise exception 'contest_not_found' using errcode = 'P0002';
  end if;

  -- Block premature release while `now() < ends_at` unless Admin explicitly typed `contest.slug`
  if now() < v_contest.ends_at then
    if not coalesce(p_force_early, false)
       or lower(btrim(coalesce(p_confirm_slug, ''))) <> lower(btrim(v_contest.slug)) then
      raise exception 'EARLY_RELEASE_BLOCKED' using errcode = 'P0001';
    end if;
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

  -- Release ONLY contest-only (`is_contest_only = true`) questions; keep `code` as `CNT-`
  update public.problems
  set
    is_released = true,
    visibility = 'public',
    status = 'published',
    contest_id = coalesce(contest_id, p_contest_id)
  where is_contest_only = true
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
    'slug', v_contest.slug,
    'released_count', v_count
  );
end;
$$;

revoke all on function public.release_contest_problems(uuid, boolean, text) from public, anon;
grant execute on function public.release_contest_problems(uuid, boolean, text) to authenticated, service_role;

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

  -- Revert ONLY `is_contest_only = true` questions back to private; NEVER touch public PKO-/PKC- rows
  update public.problems
  set
    is_released = false,
    visibility = 'contest_only'
  where is_contest_only = true
    and (
      contest_id = p_contest_id
      or (v_codes is not null and code = any(v_codes))
      or (v_ids is not null and id = any(v_ids))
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
-- 8. Owner-Only Saved Contest Mistakes Table (`public.user_mistake_notebook`)
-- ===========================================================================
create table if not exists public.user_mistake_notebook (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  problem_code text not null,
  title_id text not null default '',
  title_en text not null default '',
  domain text not null default 'microeconomics',
  rating integer not null default 1200,
  source_contest_id uuid references public.contests(id) on delete set null,
  source_contest_slug text,
  source_contest_title text,
  is_contest_only boolean not null default false,
  created_at timestamptz not null default now(),
  constraint user_mistake_notebook_user_problem_unique unique (user_id, problem_id)
);

create index if not exists idx_user_mistake_notebook_user_created
  on public.user_mistake_notebook (user_id, created_at desc);

alter table public.user_mistake_notebook enable row level security;

drop policy if exists user_mistake_notebook_select_own on public.user_mistake_notebook;
create policy user_mistake_notebook_select_own on public.user_mistake_notebook
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists user_mistake_notebook_insert_own on public.user_mistake_notebook;
create policy user_mistake_notebook_insert_own on public.user_mistake_notebook
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists user_mistake_notebook_update_own on public.user_mistake_notebook;
create policy user_mistake_notebook_update_own on public.user_mistake_notebook
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists user_mistake_notebook_delete_own on public.user_mistake_notebook;
create policy user_mistake_notebook_delete_own on public.user_mistake_notebook
  for delete to authenticated
  using (auth.uid() = user_id);

grant select, insert, update, delete on public.user_mistake_notebook to authenticated;
grant all on public.user_mistake_notebook to service_role;

-- ===========================================================================
-- 9. Read-Only Diagnostic Queries (Run Manually in Supabase SQL Editor)
-- ===========================================================================
-- Diagnostic A: Non-`CNT-` problems attached exclusively to an unreleased contest
-- (for manual Admin review — migration 027 intentionally does NOT auto-flip public PKO-/PKC- rows):
--
-- SELECT DISTINCT p.id, p.code, p.is_official, p.is_contest_only, p.visibility, c.slug AS contest_slug, c.ends_at
-- FROM public.contests c
-- CROSS JOIN LATERAL jsonb_array_elements(coalesce(c.problems, '[]'::jsonb)) AS slot
-- JOIN public.problems p
--   ON ((coalesce(slot->>'problem_id', '') ~* '^[0-9a-f-]{36}$' AND p.id = (slot->>'problem_id')::uuid)
--       OR upper(btrim(p.code)) = upper(btrim(coalesce(slot->>'problem_code', ''))))
-- WHERE c.problems_released = false
--   AND upper(btrim(p.code)) NOT LIKE 'CNT-%'
--   AND p.is_contest_only = false
-- ORDER BY c.ends_at DESC, p.code;
--
-- Diagnostic B: Problems where BOTH `title_id` and `title_en` are null, blank, or raw codes:
--
-- SELECT id, code, is_contest_only, visibility,
--        statements -> 'id' ->> 'title' AS title_id,
--        statements -> 'en' ->> 'title' AS title_en
-- FROM public.problems
-- WHERE (
--   btrim(coalesce(statements -> 'id' ->> 'title', '')) = ''
--   OR upper(btrim(coalesce(statements -> 'id' ->> 'title', ''))) ~ '^(PKC-|PKO-)?CNT-'
--   OR upper(btrim(coalesce(statements -> 'id' ->> 'title', ''))) = upper(btrim(code))
-- ) AND (
--   btrim(coalesce(statements -> 'en' ->> 'title', '')) = ''
--   OR upper(btrim(coalesce(statements -> 'en' ->> 'title', ''))) ~ '^(PKC-|PKO-)?CNT-'
--   OR upper(btrim(coalesce(statements -> 'en' ->> 'title', ''))) = upper(btrim(code))
-- )
-- ORDER BY created_at DESC;
