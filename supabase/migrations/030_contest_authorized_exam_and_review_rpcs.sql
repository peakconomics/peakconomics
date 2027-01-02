-- Peakconomics Migration 030:
--   Authorized Server-Side Contest Exam & Review RPCs (`SECURITY DEFINER`)
--
-- Keeps direct client `SELECT` RLS on `public.problems` STRICTLY closed for
-- unreleased `is_contest_only = true` (`CNT-`) rows while allowing authenticated
-- participants with active sessions (or completed participants / admins) to load
-- ALL `1..N` contest questions deterministically even when service-role key is absent.
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.

-- ===========================================================================
-- 1. Authorized Active Exam Payload RPC (Zero Answer Keys / Editorials)
-- ===========================================================================
create or replace function public.get_contest_exam_payload(
  p_contest_id uuid,
  p_virtual boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_is_admin boolean := false;
  v_contest record;
  v_part public.contest_participants;
  v_deadline_at timestamptz := null;
  v_remaining_seconds integer := 0;
  v_slots jsonb := '[]'::jsonb;
  v_questions jsonb := '[]'::jsonb;
  v_saved_answers jsonb := '{}'::jsonb;
  v_flagged_ids jsonb := '[]'::jsonb;
  v_has_solves boolean := false;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  v_is_admin := public.is_admin();

  select
    id,
    slug,
    starts_at,
    ends_at,
    duration_minutes,
    schedule_mode,
    tab_lock_enabled,
    max_tab_violations,
    show_results_after_finish,
    problems
  into v_contest
  from public.contests
  where id = p_contest_id;

  if not found then
    raise exception 'CONTEST_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_virtual then
    if not v_is_admin and (v_contest.ends_at is null or v_now < v_contest.ends_at) then
      raise exception 'CONTEST_WINDOW_CLOSED' using errcode = '42501';
    end if;
    v_remaining_seconds := greatest(1, coalesce(v_contest.duration_minutes, 60)) * 60;
    v_deadline_at := v_now + make_interval(secs => v_remaining_seconds);
  else
    select * into v_part
    from public.contest_participants
    where contest_id = p_contest_id
      and user_id = v_uid;

    select exists (
      select 1
      from public.contest_solves
      where contest_id = p_contest_id
        and user_id = v_uid
    ) into v_has_solves;

    if not v_is_admin then
      if v_part.finished_at is not null or v_has_solves then
        raise exception 'CONTEST_ALREADY_SUBMITTED' using errcode = '42501';
      end if;

      if v_part.started_at is null then
        if v_contest.ends_at is not null and v_now >= v_contest.ends_at then
          raise exception 'CONTEST_WINDOW_CLOSED' using errcode = '42501';
        end if;
        raise exception 'CONTEST_SESSION_NOT_ACTIVE' using errcode = '42501';
      end if;

      v_deadline_at := public._compute_contest_deadline(
        v_contest.schedule_mode,
        v_contest.ends_at,
        v_contest.duration_minutes,
        v_part.started_at
      );

      if (v_deadline_at is not null and v_now >= v_deadline_at)
         or (v_contest.ends_at is not null and v_now >= v_contest.ends_at) then
        raise exception 'CONTEST_WINDOW_CLOSED' using errcode = '42501';
      end if;

      v_remaining_seconds := greatest(
        0,
        floor(extract(epoch from (coalesce(v_deadline_at, v_contest.ends_at) - v_now)))::integer
      );
    else
      v_deadline_at := case
        when v_part.started_at is not null and v_part.finished_at is null
          then public._compute_contest_deadline(
            v_contest.schedule_mode,
            v_contest.ends_at,
            v_contest.duration_minutes,
            v_part.started_at
          )
        else v_now + make_interval(mins => greatest(1, coalesce(v_contest.duration_minutes, 60)))
      end;
      v_remaining_seconds := greatest(
        0,
        floor(extract(epoch from (coalesce(v_deadline_at, v_now) - v_now)))::integer
      );
    end if;

    select coalesce(
      jsonb_object_agg(cs.problem_id::text, cs.answer_text),
      '{}'::jsonb
    )
    into v_saved_answers
    from public.contest_submissions cs
    where cs.contest_id = p_contest_id
      and cs.user_id = v_uid
      and cs.answer_text is not null
      and btrim(cs.answer_text) <> '';

    v_flagged_ids := to_jsonb(coalesce(v_part.flagged_question_ids, array[]::text[]));
  end if;

  -- Exact ordered slots 1..N (supports mixed private CNT- and public PKO-/PKC- rows)
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'questionNumber', q.ord,
          'label', coalesce(nullif(btrim(q.slot_label), ''), q.ord::text),
          'problem_id', q.prob_id,
          'problem_code', coalesce(q.prob_code, q.slot_code),
          'points', greatest(1, coalesce(q.slot_points, q.prob_points, 100))
        )
        order by q.ord asc
      ),
      '[]'::jsonb
    ),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', q.prob_id,
          'code', q.prob_code,
          'author_id', q.author_id,
          'domain', q.domain,
          'tags', q.tags,
          'format', q.format,
          'question_format', q.question_format,
          'format_payload', q.format_payload,
          'essay_parts', q.essay_parts,
          'osn_level', q.osn_level,
          'rating', q.rating,
          'points', greatest(1, coalesce(q.slot_points, q.prob_points, 100)),
          'suggested_minutes', q.suggested_minutes,
          'source', q.source,
          'statements', q.statements,
          'public_spec', case
            when q.format = 'ESSAY' then (coalesce(q.public_spec, '{}'::jsonb) - 'modelAnswerId' - 'modelAnswerEn' - 'model_answer' - 'reference_key')
            else coalesce(q.public_spec, '{}'::jsonb)
          end,
          'status', q.status,
          'is_official', q.is_official,
          'is_contest_only', q.is_contest_only,
          'is_released', q.is_released,
          'is_released_to_archive', q.is_released_to_archive,
          'problem_source', q.problem_source,
          'visibility', q.visibility,
          'contest_id', q.contest_id,
          'statement_diagram_config', q.statement_diagram_config,
          'created_at', q.created_at,
          'updated_at', q.updated_at
        )
        order by q.ord asc
      ) filter (where q.prob_id is not null),
      '[]'::jsonb
    )
  into v_slots, v_questions
  from (
    select
      slot.ord::integer as ord,
      slot.val ->> 'label' as slot_label,
      slot.val ->> 'problem_code' as slot_code,
      nullif(slot.val ->> 'points', '')::integer as slot_points,
      p.id as prob_id,
      p.code as prob_code,
      p.author_id,
      p.domain,
      p.tags,
      p.format,
      p.question_format,
      p.format_payload,
      p.essay_parts,
      p.osn_level,
      p.rating,
      p.points as prob_points,
      p.suggested_minutes,
      p.source,
      p.statements,
      p.public_spec,
      p.status,
      p.is_official,
      p.is_contest_only,
      p.is_released,
      p.is_released_to_archive,
      p.problem_source,
      p.visibility,
      p.contest_id,
      p.statement_diagram_config,
      p.created_at,
      p.updated_at
    from jsonb_array_elements(coalesce(v_contest.problems, '[]'::jsonb)) with ordinality as slot(val, ord)
    left join public.problems p
      on (
        (coalesce(slot.val ->> 'problem_id', '') ~* '^[0-9a-f-]{36}$' and p.id = (slot.val ->> 'problem_id')::uuid)
        or upper(btrim(p.code)) = upper(btrim(coalesce(slot.val ->> 'problem_code', '')))
      )
  ) q;

  return jsonb_build_object(
    'session', jsonb_build_object(
      'startedAt', case when p_virtual then null else v_part.started_at end,
      'deadlineAt', v_deadline_at,
      'tabSwitchCount', case when p_virtual then 0 else coalesce(v_part.tab_switch_count, 0) end,
      'isVirtual', p_virtual
    ),
    'remainingSeconds', v_remaining_seconds,
    'serverNow', v_now,
    'slots', v_slots,
    'questions', v_questions,
    'savedAnswers', v_saved_answers,
    'flaggedIds', v_flagged_ids
  );
end;
$$;

revoke all on function public.get_contest_exam_payload(uuid, boolean) from public, anon;
grant execute on function public.get_contest_exam_payload(uuid, boolean) to authenticated, service_role;

-- ===========================================================================
-- 2. Authorized Post-Contest Review Payload RPC (Respects Spoiler Lock)
-- ===========================================================================
create or replace function public.get_contest_review_payload(
  p_contest_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_is_host_or_admin boolean := false;
  v_contest record;
  v_part public.contest_participants;
  v_has_solves boolean := false;
  v_unlocked boolean := false;
  v_reason text := null;
  v_total_weight numeric := 0;
  v_review jsonb := '[]'::jsonb;
  v_questions jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select
    id, slug, starts_at, ends_at, duration_minutes, schedule_mode,
    show_results_after_finish, created_by, rated, finalized, problems
  into v_contest
  from public.contests
  where id = p_contest_id;

  if not found then
    raise exception 'CONTEST_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_is_host_or_admin := public.is_admin() or (v_contest.created_by = v_uid);

  select * into v_part
  from public.contest_participants
  where contest_id = p_contest_id
    and user_id = v_uid;

  select exists (
    select 1
    from public.contest_solves
    where contest_id = p_contest_id
      and user_id = v_uid
  ) into v_has_solves;

  if not v_is_host_or_admin and v_part.finished_at is null and not v_has_solves then
    raise exception 'REVIEW_NOT_AVAILABLE' using errcode = '42501';
  end if;

  if v_is_host_or_admin then
    v_unlocked := true;
  elsif v_contest.ends_at is not null and v_now >= v_contest.ends_at then
    v_unlocked := true;
  elsif coalesce(v_contest.schedule_mode, 'synchronized') = 'open_window'
        and coalesce(v_contest.show_results_after_finish, true) then
    v_unlocked := true;
  else
    v_unlocked := false;
    v_reason := case
      when coalesce(v_contest.schedule_mode, 'synchronized') = 'synchronized'
        then 'synchronized_active_lock'
      else 'hidden_by_host'
    end;
  end if;

  if not v_unlocked then
    return jsonb_build_object(
      'unlocked', false,
      'reason', v_reason,
      'unlocksAt', v_contest.ends_at,
      'participant', case when v_part.user_id is not null then to_jsonb(v_part) else null end,
      'questions', '[]'::jsonb,
      'review', '[]'::jsonb,
      'serverNow', v_now
    );
  end if;

  select coalesce(
    sum(
      greatest(
        1::numeric,
        coalesce(nullif(slot.val ->> 'points', '')::numeric, p.points::numeric, 100::numeric)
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

  select
    coalesce(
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
          'editorial_diagram_config', q.editorial_diagram_config,
          'essay_part_keys', q.essay_part_keys
        )
        order by q.question_number asc
      ),
      '[]'::jsonb
    ),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', q.problem_id,
          'code', q.problem_code,
          'domain', q.domain,
          'format', q.format,
          'question_format', q.question_format,
          'rating', q.rating,
          'points', q.weight,
          'statements', q.statements,
          'public_spec', q.public_spec,
          'format_payload', q.format_payload,
          'essay_parts', q.essay_parts,
          'statement_diagram_config', q.statement_diagram_config
        )
        order by q.question_number asc
      ) filter (where q.problem_id is not null),
      '[]'::jsonb
    )
  into v_review, v_questions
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
      coalesce(ps.diagram_config, p.diagram_config) as editorial_diagram_config,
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

  return jsonb_build_object(
    'unlocked', true,
    'reason', null,
    'unlocksAt', null,
    'participant', case when v_part.user_id is not null then to_jsonb(v_part) else null end,
    'questions', v_questions,
    'review', v_review,
    'flaggedIds', to_jsonb(coalesce(v_part.flagged_question_ids, array[]::text[])),
    'questionTimings', v_part.question_timings,
    'serverNow', v_now
  );
end;
$$;

revoke all on function public.get_contest_review_payload(uuid) from public, anon;
grant execute on function public.get_contest_review_payload(uuid) to authenticated, service_role;
