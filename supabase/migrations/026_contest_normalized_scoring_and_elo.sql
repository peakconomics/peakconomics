-- Peakconomics Migration 026: Normalized 100-Point Contest Scoring,
-- Deterministic Hybrid Competitive Elo Engine (`hybrid-v1`), Complete Post-Contest Review,
-- Clean Summary Standings, `Ragu-Ragu` Flag Persistence & `CNT-` Double-Prefix Fix
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT alter Google OAuth, `auth.users`, `public.handle_new_user()`, or Tab-Lock proctoring.

-- ===========================================================================
-- 1. Summary, Normalized Score, Elo & Flag Columns on `public.contest_participants`
-- ===========================================================================
alter table public.contest_participants
  add column if not exists normalized_score numeric(5,2),
  add column if not exists correct_count integer not null default 0,
  add column if not exists wrong_count integer not null default 0,
  add column if not exists partial_count integer not null default 0,
  add column if not exists unanswered_count integer not null default 0,
  add column if not exists duration_seconds integer,
  add column if not exists elo_before integer,
  add column if not exists elo_after integer,
  add column if not exists elo_delta integer,
  add column if not exists elo_breakdown jsonb,
  add column if not exists elo_status text not null default 'unrated',
  add column if not exists elo_finalized_at timestamptz,
  add column if not exists flagged_question_ids text[] not null default '{}';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'contest_participants_normalized_score_check'
      and conrelid = 'public.contest_participants'::regclass
  ) then
    alter table public.contest_participants
      add constraint contest_participants_normalized_score_check
      check (normalized_score is null or (normalized_score >= 0 and normalized_score <= 100));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'contest_participants_elo_status_check'
      and conrelid = 'public.contest_participants'::regclass
  ) then
    alter table public.contest_participants
      add constraint contest_participants_elo_status_check
      check (elo_status in ('unrated', 'pending_window', 'pending_essay', 'finalized'));
  end if;
end
$$;

create index if not exists idx_contest_attempts_elo_pending
  on public.contest_participants (contest_id)
  where elo_finalized_at is null;

create index if not exists idx_contest_participants_standings
  on public.contest_participants (
    contest_id,
    normalized_score desc nulls last,
    correct_count desc,
    duration_seconds asc nulls last,
    finished_at asc nulls last
  );

-- ===========================================================================
-- 2. Competitive Elo Ledger (`public.competitive_elo_history`) — Strict Idempotency
-- ===========================================================================
create table if not exists public.competitive_elo_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  contest_id uuid not null references public.contests(id) on delete cascade,
  elo_before integer not null,
  elo_after integer not null,
  elo_delta integer not null,
  breakdown jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint competitive_elo_history_contest_user_unique unique (contest_id, user_id)
);

create index if not exists idx_competitive_elo_history_user
  on public.competitive_elo_history (user_id, created_at desc);

create index if not exists idx_competitive_elo_history_contest
  on public.competitive_elo_history (contest_id);

alter table public.competitive_elo_history enable row level security;

drop policy if exists competitive_elo_history_select on public.competitive_elo_history;
create policy competitive_elo_history_select on public.competitive_elo_history
  for select to anon, authenticated
  using (true);

revoke insert, update, delete on public.competitive_elo_history from anon, authenticated;
grant select on public.competitive_elo_history to anon, authenticated;
grant all on public.competitive_elo_history to service_role;

-- ===========================================================================
-- 3. Fix `PKC-CNT-0001` Double-Prefix Bug in `enforce_problem_official_classification`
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
  v_clean_code text;
  v_vis text := coalesce(new.visibility, 'public');
begin
  if not v_is_privileged and v_uid is not null then
    select exists (
      select 1 from public.profiles where id = v_uid and role = 'admin'
    ) into v_is_admin;
  end if;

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

    -- NEVER double-prefix `CNT-` codes (whether contest_only or released to public archive)
    if v_vis = 'contest_only' or v_clean_code like 'CNT-%' then
      if v_clean_code <> '' then
        new.code := v_clean_code;
      end if;
    elsif v_clean_code ~ '^(PKC|PKO)-CNT-' then
      -- Preserve existing legacy code without stacking another prefix
      new.code := v_clean_code;
    else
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
    new.is_official := false;
    new.problem_source := 'community';

    if v_clean_code like 'PKO-%' and v_clean_code not like 'PKO-CNT-%' then
      new.code := 'PKC-' || substr(v_clean_code, 5);
    elsif v_clean_code like 'CNT-%' then
      new.code := v_clean_code;
    elsif v_clean_code <> '' then
      new.code := v_clean_code;
    end if;
  end if;

  return new;
end;
$$;

-- ===========================================================================
-- 4. Internal Helper: Compute & Persist Normalized 100-Pt Attempt Summary
-- ===========================================================================
create or replace function public._recompute_contest_attempt_summary(
  p_contest_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contest record;
  v_part public.contest_participants;
  v_total_weight numeric := 0;
  v_earned_norm numeric := 0;
  v_normalized_score numeric(5,2) := 0;
  v_raw_total_score integer := 0;
  v_correct_count integer := 0;
  v_wrong_count integer := 0;
  v_partial_count integer := 0;
  v_unanswered_count integer := 0;
  v_pending_essays integer := 0;
  v_duration_seconds integer := null;
  v_penalty_minutes integer := 0;
  v_row record;
  v_acc numeric;
  v_overall numeric;
  v_max_pts numeric;
begin
  select id, starts_at, ends_at, problems
  into v_contest
  from public.contests
  where id = p_contest_id;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  select * into v_part
  from public.contest_participants
  where contest_id = p_contest_id and user_id = p_user_id;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  -- Compute total relative weight across all attached contest questions
  select coalesce(
    sum(
      greatest(
        1::numeric,
        coalesce(
          nullif(slot.val ->> 'points', '')::numeric,
          p.points::numeric,
          100::numeric
        )
      )
    ),
    0::numeric
  )
  into v_total_weight
  from jsonb_array_elements(coalesce(v_contest.problems, '[]'::jsonb)) with ordinality as slot(val, ord)
  left join public.problems p
    on (
      (coalesce(slot.val ->> 'problem_id', '') ~* '^[0-9a-f-]{36}$' and p.id = (slot.val ->> 'problem_id')::uuid)
      or upper(btrim(p.code)) = upper(btrim(coalesce(slot.val ->> 'problem_code', '')))
    );

  for v_row in
    select
      slot.ord::integer as question_number,
      p.id as problem_id,
      coalesce(p.format, 'MCQ') as format,
      coalesce(p.question_format, 'standard') as question_format,
      greatest(
        1::numeric,
        coalesce(
          nullif(slot.val ->> 'points', '')::numeric,
          p.points::numeric,
          100::numeric
        )
      ) as weight,
      cs.id as submission_id,
      cs.answer_text,
      cs.essay_answers,
      cs.is_correct,
      cs.score,
      cs.max_score,
      cs.correct_count as tf_correct,
      cs.total_count as tf_total,
      cs.score_ratio,
      cs.ai_review,
      cs.ai_reviewed_at
    from jsonb_array_elements(coalesce(v_contest.problems, '[]'::jsonb)) with ordinality as slot(val, ord)
    left join public.problems p
      on (
        (coalesce(slot.val ->> 'problem_id', '') ~* '^[0-9a-f-]{36}$' and p.id = (slot.val ->> 'problem_id')::uuid)
        or upper(btrim(p.code)) = upper(btrim(coalesce(slot.val ->> 'problem_code', '')))
      )
    left join public.contest_submissions cs
      on cs.contest_id = p_contest_id
     and cs.user_id = p_user_id
     and cs.problem_id = p.id
    order by slot.ord
  loop
    if v_row.submission_id is null
       or (btrim(coalesce(v_row.answer_text, '')) = '' and (v_row.essay_answers is null or v_row.essay_answers = '{}'::jsonb)) then
      v_unanswered_count := v_unanswered_count + 1;
      continue;
    end if;

    v_raw_total_score := v_raw_total_score + coalesce(v_row.score, 0);

    if v_row.format = 'ESSAY' then
      if v_row.ai_review is null and v_row.ai_reviewed_at is null then
        v_pending_essays := v_pending_essays + 1;
        continue;
      end if;
      v_overall := coalesce(
        nullif(v_row.ai_review ->> 'overall_score', '')::numeric,
        v_row.score::numeric,
        0::numeric
      );
      v_max_pts := greatest(
        1::numeric,
        coalesce(
          nullif(v_row.ai_review ->> 'max_score', '')::numeric,
          v_row.max_score::numeric,
          100::numeric
        )
      );
      v_acc := least(1::numeric, greatest(0::numeric, v_overall / v_max_pts));
    elsif v_row.format = 'MCQ' and v_row.question_format = 'kompleks_bs' then
      if v_row.tf_total is not null and v_row.tf_total > 0 then
        v_acc := least(1::numeric, greatest(0::numeric, coalesce(v_row.tf_correct, 0)::numeric / v_row.tf_total::numeric));
      elsif v_row.score_ratio is not null then
        v_acc := least(1::numeric, greatest(0::numeric, v_row.score_ratio::numeric));
      else
        v_acc := case when coalesce(v_row.is_correct, false) then 1::numeric else 0::numeric end;
      end if;
    else
      v_acc := case when coalesce(v_row.is_correct, false) then 1::numeric else 0::numeric end;
    end if;

    if v_acc >= 0.999999 then
      v_correct_count := v_correct_count + 1;
    elsif v_acc > 0.000001 then
      v_partial_count := v_partial_count + 1;
    else
      v_wrong_count := v_wrong_count + 1;
    end if;

    if v_total_weight > 0 then
      v_earned_norm := v_earned_norm + (v_acc * (v_row.weight / v_total_weight) * 100.0);
    end if;
  end loop;

  v_normalized_score := least(100::numeric, greatest(0::numeric, round(v_earned_norm, 2)));

  if v_part.finished_at is not null then
    v_duration_seconds := greatest(
      0,
      round(extract(epoch from (v_part.finished_at - coalesce(v_part.started_at, v_contest.starts_at))))::integer
    );
    v_penalty_minutes := greatest(0, round(v_duration_seconds / 60.0)::integer);
  else
    v_duration_seconds := v_part.duration_seconds;
    v_penalty_minutes := coalesce(v_part.penalty_minutes, 0);
  end if;

  update public.contest_participants
  set
    normalized_score = v_normalized_score,
    correct_count = v_correct_count,
    wrong_count = v_wrong_count,
    partial_count = v_partial_count,
    unanswered_count = v_unanswered_count,
    total_score = v_raw_total_score,
    duration_seconds = v_duration_seconds,
    penalty_minutes = v_penalty_minutes
  where contest_id = p_contest_id and user_id = p_user_id;

  return jsonb_build_object(
    'found', true,
    'normalized_score', v_normalized_score,
    'total_score', v_raw_total_score,
    'correct_count', v_correct_count,
    'wrong_count', v_wrong_count,
    'partial_count', v_partial_count,
    'unanswered_count', v_unanswered_count,
    'pending_essays', v_pending_essays,
    'has_pending_essays', (v_pending_essays > 0),
    'duration_seconds', v_duration_seconds
  );
end;
$$;

revoke all on function public._recompute_contest_attempt_summary(uuid, uuid) from public, anon, authenticated;
grant execute on function public._recompute_contest_attempt_summary(uuid, uuid) to service_role;

-- ===========================================================================
-- 5. Atomic Hybrid Competitive Elo Finalization RPC (`hybrid-v1`)
-- ===========================================================================
create or replace function public.apply_contest_elo_finalization(
  p_contest_id uuid,
  p_user_id uuid default null,
  p_force_recalculate boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_jwt_role text := coalesce(auth.role(), '');
  v_is_admin_or_service boolean := (
    v_jwt_role = 'service_role'
    or public.is_admin()
    or (auth.uid() is null and current_user in ('postgres', 'supabase_admin'))
  );
  v_contest record;
  v_mode text;
  v_r_exam numeric := 1300;
  v_w_sum numeric := 0;
  v_wr_sum numeric := 0;
  v_part_rec record;
  v_sum_res jsonb;
  v_any_pending_essay boolean := false;
  v_n integer := 0;
  v_use_field boolean := false;
  v_w_field numeric := 0;
  v_hist_rec record;
  v_s_exam numeric;
  v_e_exam numeric;
  v_s_field numeric;
  v_e_field numeric;
  v_s_total numeric;
  v_e_total numeric;
  v_k integer;
  v_raw_delta integer;
  v_clamped_delta integer;
  v_elo_after integer;
  v_effective_delta integer;
  v_breakdown jsonb;
  v_inserted_id uuid;
  v_finalized_count integer := 0;
  v_contest_title text;
begin
  if p_force_recalculate and not v_is_admin_or_service then
    raise exception 'Forbidden: admin access required to recalculate finalized Elo.'
      using errcode = '42501';
  end if;

  -- Serialize all Elo mutations for this contest inside one transaction
  perform pg_advisory_xact_lock(hashtext('peakconomics_elo_' || p_contest_id::text));

  select
    id, title_en, title_id, schedule_mode, rated, starts_at, ends_at, problems
  into v_contest
  from public.contests
  where id = p_contest_id;

  if not found then
    raise exception 'contest_not_found' using errcode = 'P0002';
  end if;

  v_mode := case when v_contest.schedule_mode = 'open_window' then 'open_window' else 'synchronized' end;
  v_contest_title := coalesce(nullif(btrim(v_contest.title_en), ''), nullif(btrim(v_contest.title_id), ''), 'Contest');

  -- 1. Unrated contest -> mark finished participants unrated, never touch profiles
  if not coalesce(v_contest.rated, false) then
    update public.contest_participants
    set elo_status = 'unrated'
    where contest_id = p_contest_id
      and finished_at is not null
      and (p_user_id is null or user_id = p_user_id)
      and elo_finalized_at is null;

    return jsonb_build_object(
      'status', 'unrated',
      'contest_id', p_contest_id,
      'finalized_count', 0
    );
  end if;

  -- 2. Synchronized contest still inside active window -> defer until ends_at
  if v_mode = 'synchronized' and v_now < v_contest.ends_at and not p_force_recalculate then
    update public.contest_participants
    set elo_status = 'pending_window'
    where contest_id = p_contest_id
      and finished_at is not null
      and (p_user_id is null or user_id = p_user_id)
      and elo_finalized_at is null;

    return jsonb_build_object(
      'status', 'pending_window',
      'contest_id', p_contest_id,
      'finalized_count', 0
    );
  end if;

  -- 3. Strict Admin-Only Reversal when p_force_recalculate = true
  if p_force_recalculate then
    perform set_config('app.allow_rating_update', 'true', true);

    for v_hist_rec in
      select id, user_id, elo_delta
      from public.competitive_elo_history
      where contest_id = p_contest_id
        and (p_user_id is null or user_id = p_user_id)
    loop
      update public.profiles
      set
        rating = greatest(100, coalesce(rating, 1200) - v_hist_rec.elo_delta),
        competitive_rated_count = greatest(0, coalesce(competitive_rated_count, 0) - 1)
      where id = v_hist_rec.user_id;

      delete from public.rating_history
      where contest_id = p_contest_id and user_id = v_hist_rec.user_id;

      delete from public.competitive_elo_history
      where id = v_hist_rec.id;
    end loop;

    update public.contest_participants
    set
      elo_before = null,
      elo_after = null,
      elo_delta = null,
      elo_breakdown = null,
      elo_finalized_at = null,
      elo_status = 'pending_window'
    where contest_id = p_contest_id
      and finished_at is not null
      and (p_user_id is null or user_id = p_user_id);
  end if;

  -- 4. Refresh normalized 100-pt summaries & check pending essay status across eligible participants
  for v_part_rec in
    select user_id
    from public.contest_participants
    where contest_id = p_contest_id
      and finished_at is not null
      and (v_mode = 'synchronized' or p_user_id is null or user_id = p_user_id)
  loop
    v_sum_res := public._recompute_contest_attempt_summary(p_contest_id, v_part_rec.user_id);
    if coalesce((v_sum_res ->> 'has_pending_essays')::boolean, false) then
      if v_mode = 'synchronized' then
        v_any_pending_essay := true;
      else
        update public.contest_participants
        set elo_status = 'pending_essay'
        where contest_id = p_contest_id
          and user_id = v_part_rec.user_id
          and elo_finalized_at is null;
      end if;
    end if;
  end loop;

  if v_mode = 'synchronized' and v_any_pending_essay then
    update public.contest_participants
    set elo_status = 'pending_essay'
    where contest_id = p_contest_id
      and finished_at is not null
      and elo_finalized_at is null;

    return jsonb_build_object(
      'status', 'pending_essay',
      'contest_id', p_contest_id,
      'finalized_count', 0
    );
  end if;

  -- 5. Compute weighted Exam Difficulty Anchor `R_exam` (fallback 1300)
  select
    coalesce(
      sum(
        greatest(1::numeric, coalesce(nullif(slot.val ->> 'points', '')::numeric, p.points::numeric, 100::numeric))
        * coalesce(nullif(p.rating, 0)::numeric, 1300::numeric)
      ),
      0::numeric
    ),
    coalesce(
      sum(
        greatest(1::numeric, coalesce(nullif(slot.val ->> 'points', '')::numeric, p.points::numeric, 100::numeric))
      ),
      0::numeric
    )
  into v_wr_sum, v_w_sum
  from jsonb_array_elements(coalesce(v_contest.problems, '[]'::jsonb)) as slot(val)
  left join public.problems p
    on (
      (coalesce(slot.val ->> 'problem_id', '') ~* '^[0-9a-f-]{36}$' and p.id = (slot.val ->> 'problem_id')::uuid)
      or upper(btrim(p.code)) = upper(btrim(coalesce(slot.val ->> 'problem_code', '')))
    );

  v_r_exam := case when v_w_sum > 0 then v_wr_sum / v_w_sum else 1300::numeric end;

  -- 6. Build deterministic participant snapshot table in memory (temp table dropped on commit)
  create temp table if not exists _pkc_elo_field (
    user_id uuid primary key,
    current_rating integer not null,
    contests_completed integer not null,
    normalized_score numeric(5,2) not null,
    tie_rank numeric,
    already_finalized boolean not null,
    has_pending_essay boolean not null
  ) on commit drop;

  truncate _pkc_elo_field;

  insert into _pkc_elo_field (
    user_id,
    current_rating,
    contests_completed,
    normalized_score,
    already_finalized,
    has_pending_essay
  )
  select
    cp.user_id,
    greatest(100, coalesce(pr.rating, 1200))::integer as current_rating,
    (
      select count(distinct cid)::integer
      from (
        select ceh.contest_id as cid
        from public.competitive_elo_history ceh
        where ceh.user_id = cp.user_id
          and ceh.contest_id <> p_contest_id
        union
        select rh.contest_id as cid
        from public.rating_history rh
        where rh.user_id = cp.user_id
          and rh.contest_id is not null
          and rh.contest_id <> p_contest_id
      ) past_contests
    ) as contests_completed,
    least(100::numeric, greatest(0::numeric, coalesce(cp.normalized_score, 0::numeric))) as normalized_score,
    (cp.elo_finalized_at is not null) as already_finalized,
    (cp.elo_status = 'pending_essay') as has_pending_essay
  from public.contest_participants cp
  join public.profiles pr on pr.id = cp.user_id
  where cp.contest_id = p_contest_id
    and cp.finished_at is not null
    and (v_mode = 'synchronized' or p_user_id is null or cp.user_id = p_user_id);

  select count(*)::integer into v_n from _pkc_elo_field;

  if v_n = 0 then
    return jsonb_build_object(
      'status', 'finalized',
      'contest_id', p_contest_id,
      'finalized_count', 0,
      'exam_difficulty', round(v_r_exam, 4)
    );
  end if;

  v_use_field := (v_n >= 4 and v_mode = 'synchronized');
  v_w_field := case
    when v_use_field then least(0.6::numeric, (v_n - 3)::numeric / (v_n + 5)::numeric)
    else 0::numeric
  end;

  if v_use_field then
    -- Tie-averaged 1-based rank ordered by 2-decimal rounded normalized_score DESC
    with ranked as (
      select
        user_id,
        round(normalized_score, 2) as score_key,
        row_number() over (order by round(normalized_score, 2) desc, user_id asc) as rn
      from _pkc_elo_field
    ),
    tie_avg as (
      select
        score_key,
        avg(rn)::numeric as avg_rank
      from ranked
      group by score_key
    )
    update _pkc_elo_field f
    set tie_rank = ta.avg_rank
    from ranked r
    join tie_avg ta on ta.score_key = r.score_key
    where f.user_id = r.user_id;
  end if;

  -- 7. Apply hybrid-v1 Elo updates strictly ONCE per (contest_id, user_id)
  perform set_config('app.allow_rating_update', 'true', true);

  for v_part_rec in
    select *
    from _pkc_elo_field
    where not already_finalized
      and not has_pending_essay
      and (p_user_id is null or user_id = p_user_id)
    order by normalized_score desc, user_id asc
  loop
    v_s_exam := least(1::numeric, greatest(0::numeric, v_part_rec.normalized_score / 100.0));
    v_e_exam := 1.0 / (1.0 + power(10.0::double precision, ((v_r_exam - v_part_rec.current_rating)::double precision / 400.0)))::numeric;

    if v_use_field and v_part_rec.tie_rank is not null then
      v_s_field := (v_n - v_part_rec.tie_rank) / (v_n - 1)::numeric;
      select
        coalesce(
          sum(
            1.0 / (1.0 + power(10.0::double precision, ((opp.current_rating - v_part_rec.current_rating)::double precision / 400.0)))
          ),
          0
        )::numeric / (v_n - 1)::numeric
      into v_e_field
      from _pkc_elo_field opp
      where opp.user_id <> v_part_rec.user_id;
    else
      v_s_field := null;
      v_e_field := null;
    end if;

    if v_w_field = 0 then
      v_s_total := v_s_exam;
      v_e_total := v_e_exam;
    else
      v_s_total := (1.0 - v_w_field) * v_s_exam + v_w_field * coalesce(v_s_field, 0);
      v_e_total := (1.0 - v_w_field) * v_e_exam + v_w_field * coalesce(v_e_field, 0);
    end if;

    v_k := case
      when v_part_rec.contests_completed < 5 then 64
      when v_part_rec.contests_completed < 15 then 48
      else 32
    end;

    v_raw_delta := round(v_k * (v_s_total - v_e_total))::integer;
    v_clamped_delta := greatest(-150, least(150, v_raw_delta));
    v_elo_after := greatest(100, v_part_rec.current_rating + v_clamped_delta);
    v_effective_delta := v_elo_after - v_part_rec.current_rating;

    v_breakdown := jsonb_build_object(
      'S_exam', round(v_s_exam, 4),
      'E_exam', round(v_e_exam, 4),
      'R_exam', round(v_r_exam, 4),
      'S_field', case when v_s_field is null then null else round(v_s_field, 4) end,
      'E_field', case when v_e_field is null then null else round(v_e_field, 4) end,
      'w_field', round(v_w_field, 4),
      'S_total', round(v_s_total, 4),
      'E_total', round(v_e_total, 4),
      'K', v_k,
      'rank', v_part_rec.tie_rank,
      'participant_count', v_n,
      'contests_completed_before', v_part_rec.contests_completed,
      'mode', v_mode,
      'formula_version', 'hybrid-v1'
    );

    v_inserted_id := null;
    insert into public.competitive_elo_history (
      user_id,
      contest_id,
      elo_before,
      elo_after,
      elo_delta,
      breakdown,
      created_at
    ) values (
      v_part_rec.user_id,
      p_contest_id,
      v_part_rec.current_rating,
      v_elo_after,
      v_effective_delta,
      v_breakdown,
      v_now
    )
    on conflict (contest_id, user_id) do nothing
    returning id into v_inserted_id;

    if v_inserted_id is not null then
      update public.profiles
      set
        rating = v_elo_after,
        max_rating = greatest(coalesce(max_rating, 1200), v_elo_after),
        competitive_rated_count = coalesce(competitive_rated_count, 0) + 1
      where id = v_part_rec.user_id;

      insert into public.rating_history (
        user_id,
        contest_id,
        contest_title,
        rank,
        old_rating,
        new_rating,
        created_at
      ) values (
        v_part_rec.user_id,
        p_contest_id,
        v_contest_title,
        coalesce(round(v_part_rec.tie_rank)::integer, 1),
        v_part_rec.current_rating,
        v_elo_after,
        v_now
      );

      update public.contest_participants
      set
        elo_before = v_part_rec.current_rating,
        elo_after = v_elo_after,
        elo_delta = v_effective_delta,
        elo_breakdown = v_breakdown,
        elo_status = 'finalized',
        elo_finalized_at = v_now
      where contest_id = p_contest_id
        and user_id = v_part_rec.user_id;

      v_finalized_count := v_finalized_count + 1;
    end if;
  end loop;

  if v_mode = 'synchronized' and v_now >= v_contest.ends_at then
    update public.contests
    set finalized = true
    where id = p_contest_id;
  end if;

  return jsonb_build_object(
    'status', 'finalized',
    'contest_id', p_contest_id,
    'finalized_count', v_finalized_count,
    'participant_count', v_n,
    'exam_difficulty', round(v_r_exam, 4),
    'formula_version', 'hybrid-v1'
  );
end;
$$;

revoke all on function public.apply_contest_elo_finalization(uuid, uuid, boolean) from public, anon;
grant execute on function public.apply_contest_elo_finalization(uuid, uuid, boolean) to authenticated, service_role;

-- ===========================================================================
-- 6. Clear Active Contest Answer RPC (`Hapus Pilihan` in CBT Zen Mode)
-- ===========================================================================
create or replace function public.clear_contest_answer(
  p_contest_id uuid,
  p_problem_id uuid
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
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('contest_attempt:' || p_contest_id::text || ':' || v_uid::text));

  select id, starts_at, ends_at, duration_minutes, schedule_mode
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

  if not found or v_part.started_at is null then
    return jsonb_build_object('cleared', true, 'server_now', v_now);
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

  delete from public.contest_submissions
  where contest_id = p_contest_id
    and user_id = v_uid
    and problem_id = p_problem_id;

  return jsonb_build_object(
    'cleared', true,
    'contest_id', p_contest_id,
    'problem_id', p_problem_id,
    'server_now', v_now
  );
end;
$$;

revoke all on function public.clear_contest_answer(uuid, uuid) from public, anon;
grant execute on function public.clear_contest_answer(uuid, uuid) to authenticated, service_role;

-- ===========================================================================
-- 7. Upgrade `finish_contest_attempt` (Normalized 100-Pt, `Ragu-Ragu` & Elo Hook)
-- ===========================================================================
drop function if exists public.finish_contest_attempt(uuid, text);

create or replace function public.finish_contest_attempt(
  p_contest_id uuid,
  p_reason text default 'manual',
  p_flagged_question_ids text[] default null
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
    end
  where contest_id = p_contest_id and user_id = v_uid;

  -- Compute normalized 100-point score, verdict tallies & duration
  v_sum := public._recompute_contest_attempt_summary(p_contest_id, v_uid);
  v_has_pending := coalesce((v_sum ->> 'has_pending_essays')::boolean, false);

  -- Set Elo status & finalize immediately for Open Window rated contests without pending essays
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

  -- Sync per-problem results into `public.contest_solves` for legacy compatibility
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
    'server_now', v_now
  );
end;
$$;

revoke all on function public.finish_contest_attempt(uuid, text, text[]) from public, anon;
grant execute on function public.finish_contest_attempt(uuid, text, text[]) to authenticated, service_role;

-- ===========================================================================
-- 8. Upgrade `get_contest_state` (Server Integrity Gate, Full 1..N Review,
--    Clean Summary Standings & Automatic Post-End Synchronized Elo Finalization)
-- ===========================================================================
create or replace function public.get_contest_state(p_contest_id uuid)
returns jsonb
language plpgsql
volatile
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
  v_review_locked_reason text := null;
  v_can_see_review boolean := false;
  v_is_host_or_admin boolean := false;
  v_proctor_summary jsonb := null;
  v_standings jsonb := '[]'::jsonb;
  v_total_weight numeric := 0;
  v_needs_sync_elo boolean := false;
  v_legacy_rec record;
begin
  select
    id, starts_at, ends_at, duration_minutes, schedule_mode,
    tab_lock_enabled, max_tab_violations, show_results_after_finish,
    created_by, rated, finalized, problems
  into v_contest
  from public.contests
  where id = p_contest_id;

  if not found then
    return jsonb_build_object('found', false, 'server_now', v_now);
  end if;

  if v_uid is not null then
    v_is_host_or_admin := public.is_admin() or (v_contest.created_by = v_uid);
  end if;

  -- Backfill legacy completed rows lazily when `normalized_score IS NULL`
  for v_legacy_rec in
    select user_id
    from public.contest_participants
    where contest_id = p_contest_id
      and finished_at is not null
      and normalized_score is null
    limit 200
  loop
    perform public._recompute_contest_attempt_summary(p_contest_id, v_legacy_rec.user_id);
  end loop;

  -- Auto-finalize Synchronized rated contest idempotently on first post-end fetch
  if coalesce(v_contest.rated, false)
     and coalesce(v_contest.schedule_mode, 'synchronized') = 'synchronized'
     and v_now >= v_contest.ends_at then
    select exists (
      select 1
      from public.contest_participants
      where contest_id = p_contest_id
        and finished_at is not null
        and elo_finalized_at is null
    ) into v_needs_sync_elo;

    if v_needs_sync_elo then
      perform public.apply_contest_elo_finalization(p_contest_id, null, false);
    end if;
  end if;

  -- Total relative weight for normalizing per-question review points
  select coalesce(
    sum(
      greatest(
        1::numeric,
        coalesce(
          nullif(slot.val ->> 'points', '')::numeric,
          p.points::numeric,
          100::numeric
        )
      )
    ),
    0::numeric
  )
  into v_total_weight
  from jsonb_array_elements(coalesce(v_contest.problems, '[]'::jsonb)) as slot(val)
  left join public.problems p
    on (
      (coalesce(slot.val ->> 'problem_id', '') ~* '^[0-9a-f-]{36}$' and p.id = (slot.val ->> 'problem_id')::uuid)
      or upper(btrim(p.code)) = upper(btrim(coalesce(slot.val ->> 'problem_code', '')))
    );

  if v_uid is not null then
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

      -- STRICT SERVER-SIDE EXAM INTEGRITY GATE:
      -- Never return keys, correctOption, isTrue, rubrics, or editorials while attempt is active
      -- OR before Synchronized contest `ends_at` (for non-host/non-admin participants).
      if v_part.finished_at is not null then
        if v_is_host_or_admin then
          v_can_see_review := true;
        elsif coalesce(v_contest.schedule_mode, 'synchronized') = 'synchronized' then
          if v_now < v_contest.ends_at then
            v_can_see_review := false;
            v_review_locked_reason := 'contest_still_running';
          elsif coalesce(v_contest.show_results_after_finish, true) then
            v_can_see_review := true;
          else
            v_can_see_review := false;
            v_review_locked_reason := 'hidden_by_host';
          end if;
        else
          -- Open Window contest
          if coalesce(v_contest.show_results_after_finish, true) or v_now >= v_contest.ends_at then
            v_can_see_review := true;
          else
            v_can_see_review := false;
            v_review_locked_reason := 'hidden_by_host';
          end if;
        end if;
      end if;

      if v_can_see_review then
        -- Return ALL questions 1..N (including unanswered items) via LEFT JOIN
        select coalesce(
          jsonb_agg(
            jsonb_build_object(
              'question_number', q.question_number,
              'submission_id', q.submission_id,
              'problem_id', q.problem_id,
              'problem_code', q.problem_code,
              'problem_label', q.problem_label,
              'domain', q.domain,
              'format', q.format,
              'question_format', q.question_format,
              'rating', q.rating,
              'statements', q.statements,
              'public_spec', q.public_spec,
              'format_payload', q.format_payload,
              'essay_parts', q.essay_parts,
              'statement_diagram_config', q.statement_diagram_config,
              'weight', q.weight,
              'max_normalized_points', round(q.max_norm, 2),
              'earned_normalized_points', round(q.earned_norm, 2),
              'status', q.item_status,
              'is_flagged', q.is_flagged,
              'answer_text', q.answer_text,
              'essay_answers', q.essay_answers,
              'ai_review', q.ai_review,
              'ai_reviewed_at', q.ai_reviewed_at,
              'is_correct', q.is_correct,
              'score', q.score,
              'max_score', q.max_score,
              'correct_count', q.correct_count,
              'total_count', q.total_count,
              'score_ratio', q.score_ratio,
              'statement_results', q.statement_results,
              'correct_option', q.correct_option,
              'editorial_id', q.editorial_id,
              'editorial_en', q.editorial_en,
              'essay_part_keys', q.essay_part_keys
            )
            order by q.question_number
          ),
          '[]'::jsonb
        )
        into v_review
        from (
          select
            slot.ord::integer as question_number,
            cs.id as submission_id,
            p.id as problem_id,
            coalesce(p.code, slot.val ->> 'problem_code', '') as problem_code,
            coalesce(nullif(btrim(slot.val ->> 'label'), ''), slot.ord::text) as problem_label,
            p.domain,
            coalesce(p.format, 'MCQ') as format,
            coalesce(p.question_format, 'standard') as question_format,
            p.rating,
            p.statements,
            p.public_spec,
            p.format_payload,
            p.essay_parts,
            p.statement_diagram_config,
            greatest(
              1::numeric,
              coalesce(nullif(slot.val ->> 'points', '')::numeric, p.points::numeric, 100::numeric)
            ) as weight,
            case
              when v_total_weight > 0 then
                (greatest(1::numeric, coalesce(nullif(slot.val ->> 'points', '')::numeric, p.points::numeric, 100::numeric)) / v_total_weight) * 100.0
              else 0::numeric
            end as max_norm,
            case
              when cs.id is null
                   or (btrim(coalesce(cs.answer_text, '')) = '' and (cs.essay_answers is null or cs.essay_answers = '{}'::jsonb)) then 0::numeric
              when p.format = 'ESSAY' and cs.ai_review is null and cs.ai_reviewed_at is null then 0::numeric
              when p.format = 'ESSAY' then
                least(1::numeric, greatest(0::numeric,
                  coalesce(nullif(cs.ai_review ->> 'overall_score', '')::numeric, cs.score::numeric, 0::numeric)
                  / greatest(1::numeric, coalesce(nullif(cs.ai_review ->> 'max_score', '')::numeric, cs.max_score::numeric, 100::numeric))
                ))
                * (case when v_total_weight > 0 then (greatest(1::numeric, coalesce(nullif(slot.val ->> 'points', '')::numeric, p.points::numeric, 100::numeric)) / v_total_weight) * 100.0 else 0::numeric end)
              when p.format = 'MCQ' and coalesce(p.question_format, 'standard') = 'kompleks_bs' then
                least(1::numeric, greatest(0::numeric,
                  coalesce(
                    case when cs.total_count > 0 then cs.correct_count::numeric / cs.total_count::numeric else null end,
                    cs.score_ratio::numeric,
                    case when coalesce(cs.is_correct, false) then 1::numeric else 0::numeric end
                  )
                ))
                * (case when v_total_weight > 0 then (greatest(1::numeric, coalesce(nullif(slot.val ->> 'points', '')::numeric, p.points::numeric, 100::numeric)) / v_total_weight) * 100.0 else 0::numeric end)
              when coalesce(cs.is_correct, false) then
                (case when v_total_weight > 0 then (greatest(1::numeric, coalesce(nullif(slot.val ->> 'points', '')::numeric, p.points::numeric, 100::numeric)) / v_total_weight) * 100.0 else 0::numeric end)
              else 0::numeric
            end as earned_norm,
            case
              when cs.id is null
                   or (btrim(coalesce(cs.answer_text, '')) = '' and (cs.essay_answers is null or cs.essay_answers = '{}'::jsonb)) then 'unanswered'
              when p.format = 'ESSAY' and cs.ai_review is null and cs.ai_reviewed_at is null then 'pending'
              when p.format = 'ESSAY' then
                case
                  when coalesce(nullif(cs.ai_review ->> 'overall_score', '')::numeric, cs.score::numeric, 0::numeric)
                       >= greatest(1::numeric, coalesce(nullif(cs.ai_review ->> 'max_score', '')::numeric, cs.max_score::numeric, 100::numeric)) * 0.999999 then 'correct'
                  when coalesce(nullif(cs.ai_review ->> 'overall_score', '')::numeric, cs.score::numeric, 0::numeric) > 0 then 'partial'
                  else 'wrong'
                end
              when p.format = 'MCQ' and coalesce(p.question_format, 'standard') = 'kompleks_bs' then
                case
                  when coalesce(cs.score_ratio, case when coalesce(cs.is_correct, false) then 1 else 0 end) >= 0.999999 then 'correct'
                  when coalesce(cs.score_ratio, 0) > 0.000001 then 'partial'
                  else 'wrong'
                end
              when coalesce(cs.is_correct, false) then 'correct'
              else 'wrong'
            end as item_status,
            (p.id::text = any(coalesce(v_part.flagged_question_ids, array[]::text[]))) as is_flagged,
            cs.answer_text,
            cs.essay_answers,
            cs.ai_review,
            cs.ai_reviewed_at,
            cs.is_correct,
            coalesce(cs.score, 0) as score,
            coalesce(cs.max_score, greatest(1, coalesce((slot.val ->> 'points')::integer, p.points, 100))) as max_score,
            cs.correct_count,
            cs.total_count,
            cs.score_ratio,
            cs.statement_results,
            coalesce(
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
            ) as correct_option,
            coalesce(ps.editorial_id, '') as editorial_id,
            coalesce(ps.editorial_en, '') as editorial_en,
            coalesce(ps.essay_part_keys, '[]'::jsonb) as essay_part_keys
          from jsonb_array_elements(coalesce(v_contest.problems, '[]'::jsonb)) with ordinality as slot(val, ord)
          left join public.problems p
            on (
              (coalesce(slot.val ->> 'problem_id', '') ~* '^[0-9a-f-]{36}$' and p.id = (slot.val ->> 'problem_id')::uuid)
              or upper(btrim(p.code)) = upper(btrim(coalesce(slot.val ->> 'problem_code', '')))
            )
          left join public.contest_submissions cs
            on cs.contest_id = p_contest_id
           and cs.user_id = v_uid
           and cs.problem_id = p.id
          left join public.problem_secrets ps on ps.problem_id = p.id
          left join public.problem_keys pk on pk.problem_id = p.id
        ) q;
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
            'normalized_score', cp.normalized_score,
            'correct_count', cp.correct_count,
            'wrong_count', cp.wrong_count,
            'partial_count', cp.partial_count,
            'unanswered_count', cp.unanswered_count,
            'duration_seconds', cp.duration_seconds,
            'penalty_minutes', cp.penalty_minutes,
            'elo_before', cp.elo_before,
            'elo_after', cp.elo_after,
            'elo_delta', cp.elo_delta,
            'elo_status', cp.elo_status
          )
          order by
            coalesce(cp.normalized_score, 0) desc,
            cp.correct_count desc,
            coalesce(cp.duration_seconds, cp.penalty_minutes * 60, 9999999) asc,
            cp.finished_at asc nulls last
        ),
        '[]'::jsonb
      )
      into v_proctor_summary
      from public.contest_participants cp
      where cp.contest_id = p_contest_id;
    end if;
  end if;

  -- Clean Summary Standings (zero per-question matrix; strict tie-breaking order)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'user_id', s.user_id,
        'handle', s.handle,
        'display_name', s.display_name,
        'school_name', s.school_name,
        'normalized_score', s.normalized_score,
        'total_score', s.total_score,
        'correct_count', s.correct_count,
        'wrong_count', s.wrong_count,
        'partial_count', s.partial_count,
        'unanswered_count', s.unanswered_count,
        'duration_seconds', s.duration_seconds,
        'started_at', s.started_at,
        'finished_at', s.finished_at,
        'elo_before', s.elo_before,
        'elo_after', s.elo_after,
        'elo_delta', s.elo_delta,
        'elo_status', s.elo_status,
        'tab_switch_count', case when v_is_host_or_admin then s.tab_switch_count else null end,
        'finish_reason', case when v_is_host_or_admin then s.finish_reason else null end
      )
      order by
        coalesce(s.normalized_score, -1) desc,
        s.correct_count desc,
        coalesce(s.duration_seconds, 99999999) asc,
        s.finished_at asc nulls last
    ),
    '[]'::jsonb
  )
  into v_standings
  from (
    select
      cp.user_id,
      pr.handle,
      coalesce(pr.display_name, pr.full_name, pr.handle) as display_name,
      coalesce(pr.school_name, pr.school) as school_name,
      coalesce(cp.normalized_score, 0::numeric(5,2)) as normalized_score,
      cp.total_score,
      cp.correct_count,
      cp.wrong_count,
      cp.partial_count,
      cp.unanswered_count,
      coalesce(
        cp.duration_seconds,
        case
          when cp.finished_at is not null then
            greatest(0, round(extract(epoch from (cp.finished_at - coalesce(cp.started_at, v_contest.starts_at))))::integer)
          else null
        end
      ) as duration_seconds,
      cp.started_at,
      cp.finished_at,
      cp.elo_before,
      cp.elo_after,
      cp.elo_delta,
      cp.elo_status,
      cp.tab_switch_count,
      cp.finish_reason
    from public.contest_participants cp
    join public.profiles pr on pr.id = cp.user_id
    where cp.contest_id = p_contest_id
      and cp.finished_at is not null
  ) s;

  return jsonb_build_object(
    'found', true,
    'server_now', v_now,
    'deadline_at', v_deadline_at,
    'participant', case when v_has_part then to_jsonb(v_part) else null end,
    'saved_answers', v_saved,
    'review', v_review,
    'review_locked_reason', v_review_locked_reason,
    'standings', v_standings,
    'host_proctor_summary', v_proctor_summary
  );
end;
$$;

grant execute on function public.get_contest_state(uuid) to anon, authenticated, service_role;

-- ===========================================================================
-- 9. Read-Only Diagnostic Query (Inspect Legacy Double-Prefixed `CNT-` Codes)
-- ===========================================================================
-- Run this read-only query manually in the Supabase SQL Editor to check if any
-- historical rows were saved with a double prefix (`PKC-CNT-...` or `PKO-CNT-...`)
-- before deciding on any manual cleanup (kept read-only to protect unique keys):
--
-- SELECT id, code, visibility, is_official, status, contest_id, created_at
-- FROM public.problems
-- WHERE code ~* '^(PKC|PKO)-CNT-'
-- ORDER BY created_at DESC;
