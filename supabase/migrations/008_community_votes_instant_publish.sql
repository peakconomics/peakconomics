-- Peakconomics Migration 008:
--   1. Remove Admin Review Queue & Enable Instant Community Publishing (`PKC-*`)
--      - Automatically publishes stuck Community problems (`in_review` / `revision_requested`)
--      - Adds `'removed'` status for soft-moderation (preserves past submissions & rating history)
--      - Updates RLS so authors can publish Community (`PKC-*`) directly while Official (`PKO-*`) stays admin-only
--   2. Community Like / Dislike Auto-Moderation (> 15 Dislikes)
--      - Creates `public.problem_votes` table with strict RLS (writes locked to atomic RPC)
--      - Adds `like_count`, `dislike_count`, `removed_reason` on `public.problems` (protected by trigger)
--      - Exposes vote/removal columns in `public.problems_public`
--      - Preserves past submissions of removed problems in `public.public_submissions`
--      - Creates `SECURITY DEFINER` RPC `public.vote_problem(p_problem_id uuid, p_vote smallint)`
--        with self-vote prevention, toggle/upsert, race-safe recount, and auto-removal at > 15 dislikes
--        strictly for Community problems (Official `PKO-*` problems are immune).
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Problems Status Transition, Unsticking & Vote/Removal Columns
-- ---------------------------------------------------------------------------
alter table public.problems
  add column if not exists like_count integer not null default 0;

alter table public.problems
  add column if not exists dislike_count integer not null default 0;

alter table public.problems
  add column if not exists removed_reason text;

do $$
declare
  v_conname text;
begin
  -- Drop any existing status check constraint on `public.problems` cleanly before updating
  for v_conname in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.problems'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ~* '\mstatus\M'
  loop
    execute format('alter table public.problems drop constraint if exists %I', v_conname);
  end loop;
end
$$;

-- Temporarily allow transition updates without triggering client-guard restrictions
-- Unstick any Community problems currently waiting in review -> publish immediately
update public.problems
set status = 'published'
where status in ('pending', 'in_review', 'review', 'revision_requested')
  and coalesce(problem_source, 'community') <> 'official';

-- Any legacy non-published Official drafts return cleanly to 'draft' (admin publishes explicitly)
update public.problems
set status = 'draft'
where status in ('pending', 'in_review', 'review', 'revision_requested')
  and coalesce(problem_source, 'community') = 'official';

alter table public.problems
  add constraint problems_status_check
  check (status in ('draft', 'published', 'removed'));

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'problems_vote_counts_nonneg'
      and conrelid = 'public.problems'::regclass
  ) then
    alter table public.problems
      add constraint problems_vote_counts_nonneg
      check (like_count >= 0 and dislike_count >= 0);
  end if;
end
$$;

create index if not exists problems_community_likes_idx
  on public.problems (problem_source, status, like_count desc, created_at desc);

-- Grant SELECT on new safe non-secret vote & moderation columns (still keeping `editorials` and `diagram_config` revoked)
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

-- Append `like_count`, `dislike_count`, `removed_reason` at the END of `public.problems_public`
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

-- Preserve past player submissions & rating charts even if a community problem is later soft-removed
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
    and coalesce(s.unrated_reason, '') <> 'author_self_attempt';

grant select on public.public_submissions to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. RLS & Guard Trigger: Instant Community Publish + Protected Vote/Removal Columns
-- ---------------------------------------------------------------------------
drop policy if exists problems_select on public.problems;
create policy problems_select on public.problems
  for select
  using (
    status = 'published'
    or author_id = auth.uid()
    or public.is_admin()
  );

drop policy if exists problems_insert on public.problems;
create policy problems_insert on public.problems
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and (
      (public.is_admin() and status in ('draft', 'published'))
      or (
        problem_source = 'community'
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
      problem_source = 'community'
      and author_id = auth.uid()
      and status <> 'removed'
    )
  )
  with check (
    public.is_admin()
    or (
      problem_source = 'community'
      and author_id = auth.uid()
      and status in ('draft', 'published')
    )
  );

drop policy if exists problems_delete on public.problems;
create policy problems_delete on public.problems
  for delete to authenticated
  using (
    (author_id = auth.uid() and status = 'draft')
    or public.is_admin()
  );

-- Allow authors to save/update answer keys on their own non-removed problems cleanly
-- (including immediately before or alongside publishing)
drop policy if exists keys_insert on public.problem_keys;
create policy keys_insert on public.problem_keys
  for insert to authenticated
  with check (
    public.is_admin()
    or exists (
      select 1 from public.problems p
      where p.id = problem_id
        and p.author_id = auth.uid()
        and p.status <> 'removed'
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
    )
  )
  with check (
    public.is_admin()
    or exists (
      select 1 from public.problems p
      where p.id = problem_id
        and p.author_id = auth.uid()
        and p.status <> 'removed'
    )
  );

-- Extend calibration guard trigger so clients can NEVER directly edit `like_count`,
-- `dislike_count`, `removed_reason`, or bypass `'removed'` soft-moderation.
create or replace function public.guard_problem_calibration_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allow_cal boolean := current_setting('app.allow_problem_calibration', true) = 'true';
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

drop trigger if exists trg_z_guard_problem_calibration on public.problems;
create trigger trg_z_guard_problem_calibration
  before update on public.problems
  for each row
  execute function public.guard_problem_calibration_columns();

-- ---------------------------------------------------------------------------
-- 3. Community Votes Table (`public.problem_votes`) & Atomic `vote_problem` RPC
-- ---------------------------------------------------------------------------
create table if not exists public.problem_votes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  vote smallint not null check (vote in (-1, 1)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, problem_id)
);

create index if not exists problem_votes_problem_vote_idx
  on public.problem_votes (problem_id, vote);

alter table public.problem_votes enable row level security;

-- Lock down direct client writes; authenticated users can read only their own vote rows
revoke insert, update, delete on public.problem_votes from anon, authenticated;
grant select on public.problem_votes to authenticated;

drop policy if exists problem_votes_select_own on public.problem_votes;
create policy problem_votes_select_own on public.problem_votes
  for select to authenticated
  using (user_id = auth.uid());

-- Atomic Like / Dislike RPC with self-vote block, toggle/upsert, race-safe recount,
-- and automatic soft-removal when `dislike_count > 15` on Community problems only.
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

  -- Serialize concurrent votes on the same problem for exact counts & threshold checks
  perform pg_advisory_xact_lock(hashtext('problem_vote:' || p_problem_id::text));

  select id, author_id, status, problem_source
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

  -- Strict auto-removal rule: strictly > 15 dislikes (16+) AND strictly Community problems
  -- Official problems (`problem_source = 'official'`) are NEVER auto-removed by user votes.
  v_removed := (v_dislike_count > 15 and coalesce(v_prob.problem_source, 'community') <> 'official');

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
