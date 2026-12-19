-- Peakconomics Migration 017:
--   A. SHA-256 Essay Review Cache (`public.essay_review_cache`) & `review_input_hash` Columns
--   B. Slim Paginated Peer Review Queue (`get_peer_review_queue(p_limit, p_offset)`)
--      & Lazy Detail Loader (`get_peer_review_submission_detail(p_submission_id)`)
--   C. Orphan `problem-media` Reference Checker (`find_unreferenced_problem_media`)
--   D. Safe & Complete Admin Contest Deletion:
--      - Guarantees `rating_history.contest_id` uses `ON DELETE SET NULL`
--      - `public.admin_get_contest_delete_summary(p_contest_id uuid)`
--      - `public.admin_delete_contest(p_contest_id uuid)` (atomic FK-ordered delete preserving public PKO/PKC & rating history)
--      - Re-asserts admin-only `DELETE` RLS on `public.contests`
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, `public.is_admin()`,
-- existing `profiles.role` values, or existing Elo / Tab-Lock / Daily Trillion rules.

-- ============================================================================
-- A. SHA-256 Essay Review Cache & Input Hash Tracking
-- ============================================================================

alter table public.submissions
  add column if not exists review_input_hash text;

alter table public.contest_submissions
  add column if not exists review_input_hash text;

create table if not exists public.essay_review_cache (
  input_hash text primary key,
  problem_id uuid not null references public.problems(id) on delete cascade,
  language text not null check (language in ('id', 'en')),
  review_payload jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_essay_review_cache_problem_created
  on public.essay_review_cache (problem_id, created_at desc);

-- Strictly server-only cache: zero public client RLS policies
alter table public.essay_review_cache enable row level security;
revoke all on public.essay_review_cache from public, anon, authenticated;
grant select, insert, update, delete on public.essay_review_cache to service_role;

drop policy if exists essay_review_cache_select on public.essay_review_cache;
drop policy if exists essay_review_cache_insert on public.essay_review_cache;
drop policy if exists essay_review_cache_update on public.essay_review_cache;
drop policy if exists essay_review_cache_delete on public.essay_review_cache;

-- ============================================================================
-- B. Slim Paginated Peer Review Queue + Lazy Submission Detail RPC
-- ============================================================================

-- Replace 1-arg signature from migration 016 with slim paginated `(p_limit, p_offset)` queue
drop function if exists public.get_peer_review_queue(integer);
drop function if exists public.get_peer_review_queue(integer, integer);

create or replace function public.get_peer_review_queue(
  p_limit integer default 25,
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
  existing_review_count integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(100, greatest(1, coalesce(p_limit, 25)));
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
  limit v_limit
  offset v_offset;
end;
$$;

revoke all on function public.get_peer_review_queue(integer, integer) from public, anon;
grant execute on function public.get_peer_review_queue(integer, integer) to authenticated, service_role;

-- Lazy detail loader called ONLY when a reviewer clicks "Review Essay"
create or replace function public.get_peer_review_submission_detail(p_submission_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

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
  into v_row
  from public.submissions s
  join public.problems p on p.id = s.problem_id
  where s.id = p_submission_id
    and s.peer_review_status = 'open'
    and s.contest_id is null
    and p.format = 'ESSAY'
    and p.status = 'published'
    and coalesce(p.visibility, 'public') <> 'contest_only'
    and (s.user_id <> v_uid or public.is_admin());

  if not found then
    raise exception 'SUBMISSION_NOT_OPEN' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'submission_id', v_row.submission_id,
    'problem_id', v_row.problem_id,
    'problem_code', v_row.problem_code,
    'title_id', v_row.title_id,
    'title_en', v_row.title_en,
    'domain', v_row.domain,
    'statement_id', v_row.statement_id,
    'statement_en', v_row.statement_en,
    'essay_parts', coalesce(v_row.essay_parts, '[]'::jsonb),
    'rubric_criteria', coalesce(v_row.rubric_criteria, '[]'::jsonb),
    'essay_answers', coalesce(v_row.essay_answers, '{}'::jsonb),
    'submitted_at', v_row.submitted_at,
    'solver_alias', v_row.solver_alias,
    'existing_review_count', v_row.existing_review_count
  );
end;
$$;

revoke all on function public.get_peer_review_submission_detail(uuid) from public, anon;
grant execute on function public.get_peer_review_submission_detail(uuid) to authenticated, service_role;

-- ============================================================================
-- C. Orphan Storage Asset Reference Checker (Server-Only)
-- ============================================================================

create or replace function public.find_unreferenced_problem_media(p_paths text[])
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_path text;
  v_safe text[] := array[]::text[];
  v_referenced boolean;
begin
  if p_paths is null or coalesce(array_length(p_paths, 1), 0) = 0 then
    return v_safe;
  end if;

  foreach v_path in array p_paths
  loop
    if v_path is null or btrim(v_path) = '' or v_path like '%..%' then
      continue;
    end if;

    select (
      exists (
        select 1
        from public.problems pr
        where position(v_path in coalesce(pr.statements::text, '')) > 0
           or position(v_path in coalesce(pr.editorials::text, '')) > 0
           or position(v_path in coalesce(pr.essay_parts::text, '')) > 0
           or position(v_path in coalesce(pr.format_payload::text, '')) > 0
           or position(v_path in coalesce(pr.public_spec::text, '')) > 0
      )
      or exists (
        select 1
        from public.problem_secrets ps
        where position(v_path in coalesce(ps.editorial_id, '')) > 0
           or position(v_path in coalesce(ps.editorial_en, '')) > 0
           or position(v_path in coalesce(ps.model_answer_id, '')) > 0
           or position(v_path in coalesce(ps.model_answer_en, '')) > 0
           or position(v_path in coalesce(ps.essay_part_keys::text, '')) > 0
      )
    ) into v_referenced;

    if not v_referenced then
      v_safe := array_append(v_safe, v_path);
    end if;
  end loop;

  return v_safe;
end;
$$;

revoke all on function public.find_unreferenced_problem_media(text[]) from public, anon, authenticated;
grant execute on function public.find_unreferenced_problem_media(text[]) to service_role;

-- ============================================================================
-- D. Safe & Complete Admin Contest Deletion
-- ============================================================================

-- Ensure `public.rating_history.contest_id` is nullable and strictly uses `ON DELETE SET NULL`
-- so deleting a rated contest NEVER cascades and breaks historical profile rating charts.
do $$
declare
  v_conname text;
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'rating_history'
      and column_name = 'contest_id'
  ) then
    alter table public.rating_history
      alter column contest_id drop not null;

    for v_conname in
      select c.conname
      from pg_constraint c
      where c.conrelid = 'public.rating_history'::regclass
        and c.contype = 'f'
        and c.confrelid = 'public.contests'::regclass
    loop
      execute format('alter table public.rating_history drop constraint if exists %I', v_conname);
    end loop;

    alter table public.rating_history
      add constraint rating_history_contest_id_fkey
      foreign key (contest_id) references public.contests(id) on delete set null;
  end if;
end
$$;

-- Re-assert strict admin-only DELETE policy on `public.contests`
alter table public.contests enable row level security;
drop policy if exists contests_delete on public.contests;
create policy contests_delete on public.contests
  for delete to authenticated
  using (public.is_admin());

-- RPC 1: `public.admin_get_contest_delete_summary`
create or replace function public.admin_get_contest_delete_summary(p_contest_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_jwt_role text := coalesce(auth.role(), '');
  v_contest record;
  v_participant_count integer := 0;
  v_submission_count integer := 0;
  v_private_question_count integer := 0;
  v_linked_public_question_count integer := 0;
  v_has_finalized_ratings boolean := false;
  v_slot_ids uuid[] := array[]::uuid[];
  v_slot_codes text[] := array[]::text[];
begin
  if v_jwt_role <> 'service_role' and not public.is_admin() then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;

  select id, slug, title_id, title_en, finalized, problems
  into v_contest
  from public.contests
  where id = p_contest_id;

  if not found then
    raise exception 'CONTEST_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Extract linked slot problem IDs and codes from `contests.problems` JSONB
  if v_contest.problems is not null and jsonb_typeof(v_contest.problems) = 'array' then
    select
      coalesce(array_agg(distinct (elem ->> 'problem_id')::uuid) filter (
        where (elem ->> 'problem_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ), array[]::uuid[]),
      coalesce(array_agg(distinct upper(btrim(elem ->> 'problem_code'))) filter (
        where btrim(coalesce(elem ->> 'problem_code', '')) <> ''
      ), array[]::text[])
    into v_slot_ids, v_slot_codes
    from jsonb_array_elements(v_contest.problems) as elem;
  end if;

  -- Distinct participants across registrations & active/completed attempts
  select count(distinct u_id)::integer
  into v_participant_count
  from (
    select user_id as u_id from public.contest_participants where contest_id = p_contest_id
    union
    select user_id as u_id from public.contest_registrations where contest_id = p_contest_id
  ) combined;

  -- Contest submissions count
  select count(*)::integer
  into v_submission_count
  from public.contest_submissions
  where contest_id = p_contest_id;

  -- Private contest questions (`visibility = 'contest_only'`, strictly excluding public `PKO-`/`PKC-`)
  select count(distinct p.id)::integer
  into v_private_question_count
  from public.problems p
  where (
    p.contest_id = p_contest_id
    or p.id = any(v_slot_ids)
    or upper(p.code) = any(v_slot_codes)
  )
    and coalesce(p.visibility, 'public') = 'contest_only'
    and upper(p.code) not like 'PKO-%'
    and upper(p.code) not like 'PKC-%';

  -- Linked public archive problems (`visibility = 'public'`) — preserved intact!
  select count(distinct p.id)::integer
  into v_linked_public_question_count
  from public.problems p
  where (
    p.id = any(v_slot_ids)
    or upper(p.code) = any(v_slot_codes)
  )
    and coalesce(p.visibility, 'public') = 'public';

  -- Detect whether Elo ratings were already recorded for this contest
  select (
    coalesce(v_contest.finalized, false)
    or exists (
      select 1
      from public.rating_history rh
      where rh.contest_id = p_contest_id
    )
  ) into v_has_finalized_ratings;

  return jsonb_build_object(
    'id', v_contest.id,
    'slug', v_contest.slug,
    'title_id', v_contest.title_id,
    'title_en', v_contest.title_en,
    'participant_count', v_participant_count,
    'submission_count', v_submission_count,
    'private_question_count', v_private_question_count,
    'linked_public_question_count', v_linked_public_question_count,
    'has_finalized_ratings', v_has_finalized_ratings
  );
end;
$$;

revoke all on function public.admin_get_contest_delete_summary(uuid) from public, anon;
grant execute on function public.admin_get_contest_delete_summary(uuid) to authenticated, service_role;

-- RPC 2: `public.admin_delete_contest`
create or replace function public.admin_delete_contest(p_contest_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_jwt_role text := coalesce(auth.role(), '');
  v_contest record;
  v_slot_ids uuid[] := array[]::uuid[];
  v_slot_codes text[] := array[]::text[];
  v_private_problem_ids uuid[] := array[]::uuid[];
  v_private_media_texts text[] := array[]::text[];
  v_deleted_private_count integer := 0;
begin
  if v_jwt_role <> 'service_role' and not public.is_admin() then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;

  select id, slug, problems
  into v_contest
  from public.contests
  where id = p_contest_id
  for update;

  if not found then
    raise exception 'CONTEST_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_contest.problems is not null and jsonb_typeof(v_contest.problems) = 'array' then
    select
      coalesce(array_agg(distinct (elem ->> 'problem_id')::uuid) filter (
        where (elem ->> 'problem_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ), array[]::uuid[]),
      coalesce(array_agg(distinct upper(btrim(elem ->> 'problem_code'))) filter (
        where btrim(coalesce(elem ->> 'problem_code', '')) <> ''
      ), array[]::text[])
    into v_slot_ids, v_slot_codes
    from jsonb_array_elements(v_contest.problems) as elem;
  end if;

  -- 1. Identify strictly private `contest_only` problems attached to this contest (double-guarding `PKO-`/`PKC-`)
  select coalesce(array_agg(distinct p.id), array[]::uuid[])
  into v_private_problem_ids
  from public.problems p
  where (
    p.contest_id = p_contest_id
    or p.id = any(v_slot_ids)
    or upper(p.code) = any(v_slot_codes)
  )
    and coalesce(p.visibility, 'public') = 'contest_only'
    and upper(p.code) not like 'PKO-%'
    and upper(p.code) not like 'PKC-%';

  -- 2. Collect text fields from private problems + their `problem_secrets` for orphan media cleanup
  if coalesce(array_length(v_private_problem_ids, 1), 0) > 0 then
    select coalesce(array_agg(txt) filter (where txt is not null and txt <> ''), array[]::text[])
    into v_private_media_texts
    from (
      select coalesce(p.statements::text, '') as txt from public.problems p where p.id = any(v_private_problem_ids)
      union all
      select coalesce(p.editorials::text, '') as txt from public.problems p where p.id = any(v_private_problem_ids)
      union all
      select coalesce(p.essay_parts::text, '') as txt from public.problems p where p.id = any(v_private_problem_ids)
      union all
      select coalesce(p.format_payload::text, '') as txt from public.problems p where p.id = any(v_private_problem_ids)
      union all
      select coalesce(ps.editorial_id, '') as txt from public.problem_secrets ps where ps.problem_id = any(v_private_problem_ids)
      union all
      select coalesce(ps.editorial_en, '') as txt from public.problem_secrets ps where ps.problem_id = any(v_private_problem_ids)
      union all
      select coalesce(ps.model_answer_id, '') as txt from public.problem_secrets ps where ps.problem_id = any(v_private_problem_ids)
      union all
      select coalesce(ps.model_answer_en, '') as txt from public.problem_secrets ps where ps.problem_id = any(v_private_problem_ids)
      union all
      select coalesce(ps.essay_part_keys::text, '') as txt from public.problem_secrets ps where ps.problem_id = any(v_private_problem_ids)
    ) collected;
  end if;

  -- 3. Preserve historical profile rating snapshots & audit records cleanly
  update public.rating_history
  set contest_id = null
  where contest_id = p_contest_id;

  update public.submissions
  set contest_id = null
  where contest_id = p_contest_id;

  update public.essay_review_logs
  set contest_id = null
  where contest_id = p_contest_id;

  -- Detach any remaining public archive problems that happened to reference this contest_id
  update public.problems
  set contest_id = null
  where contest_id = p_contest_id
    and coalesce(visibility, 'public') <> 'contest_only';

  -- 4. Delete contest-scoped rows in strict FK order
  delete from public.contest_proctor_logs where contest_id = p_contest_id;
  delete from public.contest_submissions where contest_id = p_contest_id;
  delete from public.contest_solves where contest_id = p_contest_id;
  delete from public.contest_clarifications where contest_id = p_contest_id;
  delete from public.contest_participants where contest_id = p_contest_id;
  delete from public.contest_registrations where contest_id = p_contest_id;

  if coalesce(array_length(v_private_problem_ids, 1), 0) > 0 then
    delete from public.problem_secrets where problem_id = any(v_private_problem_ids);
    delete from public.problem_keys where problem_id = any(v_private_problem_ids);

    delete from public.problems
    where id = any(v_private_problem_ids)
      and coalesce(visibility, 'public') = 'contest_only'
      and upper(code) not like 'PKO-%'
      and upper(code) not like 'PKC-%';

    get diagnostics v_deleted_private_count = row_count;
  end if;

  delete from public.contests where id = p_contest_id;

  return jsonb_build_object(
    'deleted_contest_id', p_contest_id,
    'deleted_slug', v_contest.slug,
    'deleted_private_problem_count', v_deleted_private_count,
    'private_media_texts', to_jsonb(v_private_media_texts)
  );
end;
$$;

revoke all on function public.admin_delete_contest(uuid) from public, anon;
grant execute on function public.admin_delete_contest(uuid) to authenticated, service_role;
