-- Peakconomics Migration 029:
--   Single-Hop Atomic Practice Objective Submission RPC (`public.submit_practice_answer`)
--   + `public.problems.solved_count` Backfill & Maintenance
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT alter Google OAuth, `auth.users`, `public.handle_new_user()`,
-- existing `profiles.role` values, Tab-Lock proctoring, or existing RPCs.

-- ============================================================================
-- 1. Ensure `public.problems.solved_count` exists and is backfilled cleanly
-- ============================================================================
alter table public.problems
  add column if not exists solved_count integer not null default 0;

do $$
begin
  perform set_config('peak.system_update', 'on', true);
  perform set_config('app.allow_problem_calibration', 'true', true);

  update public.problems p
  set solved_count = coalesce(ps.solved, 0)
  from public.problem_stats ps
  where ps.problem_id = p.id
    and p.solved_count is distinct from coalesce(ps.solved, 0);

  perform set_config('app.allow_problem_calibration', 'false', true);
  perform set_config('peak.system_update', 'off', true);
end
$$;

-- ============================================================================
-- 2. Single-Hop Atomic Practice Objective Submission RPC
-- ============================================================================
create or replace function public.submit_practice_answer(
  p_problem_id uuid,
  p_answer jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_prob record;
  v_prof record;
  v_secret record;
  v_key jsonb := null;
  v_is_admin boolean := false;
  v_is_private_contest boolean := false;
  v_is_official boolean := false;
  v_qf text := 'standard';

  v_last_practice_created timestamptz;
  v_max_attempt integer := 0;
  v_elapsed numeric;
  v_retry integer;
  v_attempt_number integer := 1;
  v_already_solved boolean := false;

  -- Grading state
  v_expected_norm text := '';
  v_submitted_seq text := '';
  v_tf record;
  v_expected_ids text[] := '{}'::text[];
  v_submitted_ids text[] := '{}'::text[];
  v_elem jsonb;
  v_raw_str text;

  v_is_correct boolean := false;
  v_status_resp text := 'incorrect';
  v_db_status text := 'incorrect';
  v_verdict text := 'WA';
  v_score integer := 0;
  v_max_score integer := 100;
  v_correct_count integer := 0;
  v_total_count integer := 1;
  v_score_ratio numeric(5,4) := 0.0000;
  v_stmt_results jsonb := null;
  v_diagnostic text := '';
  v_payload jsonb := '{}'::jsonb;
  v_answer_key_out jsonb := '{}'::jsonb;

  -- Rating & calibration state
  v_is_rated boolean := false;
  v_track text := 'unrated';
  v_unrated_reason text := null;
  v_elo_before integer := 1200;
  v_elo_after integer := 1200;
  v_elo_delta integer := 0;
  v_track_rated_count integer := 0;
  v_elo_step record;
  v_cal_step record;
  v_user_casual_after integer := 1200;
  v_user_comp_after integer := 1200;
  v_prob_rating_after integer := 1200;
  v_solved_count_after integer := 0;
  v_increment_solved boolean := false;

  -- Editorial & returned submission row
  v_sub public.submissions;
  v_ed_id text := '';
  v_ed_en text := '';
  v_ed_diag jsonb := null;
begin
  -- 1. Strict authenticated user resolution (never accept client-supplied user_id)
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  -- 2. Transaction-scoped advisory locks preventing concurrent double-submit races
  perform pg_advisory_xact_lock(hashtext(v_user_id::text || ':' || p_problem_id::text));
  perform pg_advisory_xact_lock(hashtext('submission:' || v_user_id::text || ':' || p_problem_id::text));
  perform pg_advisory_xact_lock(hashtext('user_sub:' || v_user_id::text));

  -- 3. Fetch explicit problem & caller profile columns with row locks
  select
    id,
    code,
    author_id,
    format,
    question_format,
    points,
    rating,
    rated_attempt_count,
    solved_count,
    status,
    is_official,
    problem_source,
    is_contest_only,
    is_released,
    is_released_to_archive,
    visibility,
    editorials,
    diagram_config
  into v_prob
  from public.problems
  where id = p_problem_id
  for update;

  if not found then
    raise exception 'PROBLEM_UNAVAILABLE' using errcode = 'P0002';
  end if;

  select
    id,
    rating,
    max_rating,
    casual_elo,
    competitive_rated_count,
    casual_rated_count,
    role
  into v_prof
  from public.profiles
  where id = v_user_id
  for update;

  if not found then
    raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_is_admin := (v_prof.role = 'admin');

  -- Exclude unreleased private contest problems while permitting public PKO-/PKC- & released archive rows
  v_is_private_contest := (
    coalesce(v_prob.is_contest_only, false) = true
    or coalesce(v_prob.visibility, 'public') = 'contest_only'
  )
  and coalesce(v_prob.is_released_to_archive, false) = false
  and coalesce(v_prob.is_released, false) = false;

  if v_is_private_contest and not v_is_admin then
    raise exception 'PROBLEM_UNAVAILABLE' using errcode = '42501';
  end if;

  if v_prob.status <> 'published' and v_prob.author_id <> v_user_id and not v_is_admin then
    raise exception 'PROBLEM_UNAVAILABLE' using errcode = '42501';
  end if;

  v_qf := coalesce(nullif(btrim(v_prob.question_format), ''), 'standard');
  if v_prob.format <> 'MCQ' or v_qf not in (
    'standard',
    'sebab_akibat',
    'kompleks_1234',
    'kompleks_bs',
    'multiple_choice',
    'cause_effect',
    'multi_statement',
    'true_false'
  ) then
    raise exception 'UNSUPPORTED_FORMAT' using errcode = 'P0001';
  end if;

  -- 4. Enforce 15-second per-question cooldown (zero writes on cooldown hit)
  select
    max(created_at) filter (where contest_id is null),
    coalesce(max(attempt_number), 0)
  into v_last_practice_created, v_max_attempt
  from public.submissions
  where user_id = v_user_id
    and problem_id = p_problem_id;

  if v_last_practice_created is not null then
    v_elapsed := extract(epoch from (now() - v_last_practice_created));
    if v_elapsed < 15 then
      v_retry := greatest(1, ceil(15 - v_elapsed)::integer);
      return jsonb_build_object(
        'error', 'ANSWER_COOLDOWN',
        'retry_after_seconds', v_retry
      );
    end if;
  end if;

  v_attempt_number := v_max_attempt + 1;
  v_max_score := greatest(1, coalesce(v_prob.points, 100));

  -- Check whether user already solved this problem previously (for strict first-pass solved_count increment)
  select exists (
    select 1
    from public.submissions
    where user_id = v_user_id
      and problem_id = p_problem_id
      and (score_ratio = 1 or verdict = 'AC' or status = 'solved')
  ) into v_already_solved;

  -- Load confidential answer key & editorial strictly server-side
  select
    correct_option,
    editorial_id,
    editorial_en,
    diagram_config
  into v_secret
  from public.problem_secrets
  where problem_id = p_problem_id;

  select answer_key into v_key
  from public.problem_keys
  where problem_id = p_problem_id;

  -- 5. Deterministic server-side grading
  if v_qf in ('kompleks_bs', 'true_false') then
    v_expected_norm := upper(btrim(coalesce(
      nullif(v_secret.correct_option, ''),
      nullif(v_key ->> 'bsSequence', ''),
      public.extract_secret_correct_option(v_key),
      ''
    )));

    if v_expected_norm !~ '^[TF]{3,5}$' then
      raise exception 'ANSWER_KEY_MISSING' using errcode = 'P0002';
    end if;

    -- Parse submitted True/False sequence from bsSequence, answers boolean array, selectedOptionIds, or bare string
    if jsonb_typeof(p_answer) = 'string' then
      v_submitted_seq := trim(both '"' from p_answer::text);
    elsif jsonb_typeof(p_answer) = 'array' then
      v_submitted_seq := '';
      for v_elem in select value from jsonb_array_elements(p_answer) loop
        if v_elem = 'true'::jsonb or upper(trim(both '"' from v_elem::text)) in ('T', 'TRUE', 'B', 'BENAR') then
          v_submitted_seq := v_submitted_seq || 'T';
        elsif v_elem = 'false'::jsonb or upper(trim(both '"' from v_elem::text)) in ('F', 'FALSE', 'S', 'SALAH') then
          v_submitted_seq := v_submitted_seq || 'F';
        end if;
      end loop;
    elsif jsonb_typeof(p_answer) = 'object' then
      if jsonb_typeof(p_answer -> 'answers') = 'array' then
        v_submitted_seq := '';
        for v_elem in select value from jsonb_array_elements(p_answer -> 'answers') loop
          if v_elem = 'true'::jsonb or upper(trim(both '"' from v_elem::text)) in ('T', 'TRUE', 'B', 'BENAR') then
            v_submitted_seq := v_submitted_seq || 'T';
          elsif v_elem = 'false'::jsonb or upper(trim(both '"' from v_elem::text)) in ('F', 'FALSE', 'S', 'SALAH') then
            v_submitted_seq := v_submitted_seq || 'F';
          end if;
        end loop;
      else
        v_submitted_seq := coalesce(
          nullif(btrim(p_answer ->> 'bsSequence'), ''),
          nullif(btrim(p_answer -> 'selectedOptionIds' ->> 0), ''),
          nullif(btrim(p_answer ->> 'answer'), ''),
          ''
        );
      end if;
    end if;

    select * into v_tf from public.grade_tf_sequence(v_expected_norm, v_submitted_seq);
    if not v_tf.valid then
      raise exception 'INVALID_ANSWER_PAYLOAD' using errcode = 'P0001';
    end if;

    v_is_correct := v_tf.is_correct;
    v_correct_count := v_tf.correct_count;
    v_total_count := v_tf.total_count;
    v_score_ratio := v_tf.score_ratio;
    v_stmt_results := v_tf.statement_results;
    v_verdict := case when v_tf.is_correct then 'AC' else 'WA' end;
    v_score := round(v_max_score * v_tf.score_ratio)::integer;

    if v_tf.correct_count = v_tf.total_count then
      v_status_resp := 'correct';
      v_db_status := 'solved';
    elsif v_tf.correct_count > 0 then
      v_status_resp := 'partial';
      v_db_status := 'partial';
    else
      v_status_resp := 'incorrect';
      v_db_status := 'incorrect';
    end if;

    v_diagnostic := format(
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
    v_answer_key_out := jsonb_build_object(
      'bsSequence', v_tf.expected_norm,
      'correctOptionIds', jsonb_build_array(v_tf.expected_norm)
    );
  else
    -- Standard MCQ / Cause-Effect / Multi-Statement (1-2-3-4)
    if v_key is not null and jsonb_typeof(v_key -> 'correctOptionIds') = 'array' then
      select coalesce(array_agg(distinct upper(btrim(val)) order by upper(btrim(val))), '{}'::text[])
      into v_expected_ids
      from jsonb_array_elements_text(v_key -> 'correctOptionIds') as val
      where btrim(val) <> '';
    end if;

    if coalesce(array_length(v_expected_ids, 1), 0) = 0 then
      v_expected_norm := upper(btrim(coalesce(
        nullif(v_secret.correct_option, ''),
        public.extract_secret_correct_option(v_key),
        ''
      )));
      if v_expected_norm <> '' then
        v_expected_ids := array[v_expected_norm];
      end if;
    end if;

    if coalesce(array_length(v_expected_ids, 1), 0) = 0 then
      raise exception 'ANSWER_KEY_MISSING' using errcode = 'P0002';
    end if;

    if jsonb_typeof(p_answer) = 'string' then
      v_raw_str := upper(btrim(trim(both '"' from p_answer::text)));
      if v_raw_str <> '' then
        v_submitted_ids := array[v_raw_str];
      end if;
    elsif jsonb_typeof(p_answer) = 'object' then
      if jsonb_typeof(p_answer -> 'selectedOptionIds') = 'array' then
        select coalesce(array_agg(distinct upper(btrim(val)) order by upper(btrim(val))), '{}'::text[])
        into v_submitted_ids
        from jsonb_array_elements_text(p_answer -> 'selectedOptionIds') as val
        where btrim(val) <> '';
      else
        v_raw_str := upper(btrim(coalesce(
          nullif(p_answer ->> 'option', ''),
          nullif(p_answer ->> 'selectedOption', ''),
          nullif(p_answer ->> 'answer', ''),
          ''
        )));
        if v_raw_str <> '' then
          v_submitted_ids := array[v_raw_str];
        end if;
      end if;
    end if;

    if coalesce(array_length(v_submitted_ids, 1), 0) = 0 then
      raise exception 'INVALID_ANSWER_PAYLOAD' using errcode = 'P0001';
    end if;

    v_is_correct := (v_submitted_ids = v_expected_ids);
    v_correct_count := case when v_is_correct then 1 else 0 end;
    v_total_count := 1;
    v_score_ratio := case when v_is_correct then 1.0000 else 0.0000 end;
    v_verdict := case when v_is_correct then 'AC' else 'WA' end;
    v_score := case when v_is_correct then v_max_score else 0 end;
    v_status_resp := case when v_is_correct then 'correct' else 'incorrect' end;
    v_db_status := case when v_is_correct then 'solved' else 'incorrect' end;
    v_diagnostic := case
      when v_is_correct then 'Correct option selected.'
      else 'Selected option does not match the official answer key.'
    end;
    v_payload := jsonb_build_object(
      'format', 'MCQ',
      'selectedOptionIds', to_jsonb(v_submitted_ids)
    );
    v_answer_key_out := jsonb_build_object(
      'correctOptionIds', to_jsonb(v_expected_ids)
    );
  end if;

  -- 6. Rating eligibility (First Attempt Only + Anti-Self-Farm + Preserved Competitive vs Casual split)
  v_is_official := coalesce(v_prob.is_official, false)
    or coalesce(v_prob.problem_source, 'community') = 'official';
  v_user_casual_after := greatest(100, coalesce(nullif(v_prof.casual_elo, 0), 1200));
  v_user_comp_after := greatest(100, coalesce(nullif(v_prof.rating, 0), 1200));
  v_prob_rating_after := greatest(600, least(2600, coalesce(nullif(v_prob.rating, 0), 1200)));
  v_solved_count_after := coalesce(v_prob.solved_count, 0);

  if v_prob.author_id = v_user_id then
    v_is_rated := false;
    v_track := 'unrated';
    v_unrated_reason := 'author_self_attempt';
  elsif v_prob.status <> 'published' then
    v_is_rated := false;
    v_track := 'unrated';
    v_unrated_reason := 'unpublished_problem';
  elsif v_attempt_number > 1 then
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

  v_increment_solved := (
    v_score_ratio = 1.0000
    and not v_already_solved
    and v_prob.author_id is distinct from v_user_id
  );

  if v_is_rated then
    if v_track = 'competitive' then
      v_elo_before := v_user_comp_after;
      v_track_rated_count := coalesce(v_prof.competitive_rated_count, 0);
    else
      v_elo_before := v_user_casual_after;
      v_track_rated_count := coalesce(v_prof.casual_rated_count, 0);
    end if;

    select * into v_elo_step
    from public.compute_single_problem_elo_step(
      v_elo_before,
      v_prob_rating_after,
      v_score_ratio,
      v_track_rated_count
    );

    v_elo_after := v_elo_step.new_rating;
    v_elo_delta := v_elo_step.delta;

    perform set_config('app.allow_rating_update', 'true', true);

    if v_track = 'competitive' then
      v_user_comp_after := v_elo_after;
      update public.profiles
      set
        rating = v_elo_after,
        max_rating = greatest(coalesce(max_rating, 1200), v_elo_after),
        competitive_rated_count = coalesce(competitive_rated_count, 0) + 1
      where id = v_user_id;
    else
      v_user_casual_after := v_elo_after;
      update public.profiles
      set
        casual_elo = v_elo_after,
        casual_rated_count = coalesce(casual_rated_count, 0) + 1
      where id = v_user_id;
    end if;

    -- Symmetric problem difficulty calibration (`S_problem = 1 - S_user`)
    select * into v_cal_step
    from public.compute_problem_calibration_step_fractional(
      v_prob_rating_after,
      v_elo_before,
      v_score_ratio,
      coalesce(v_prob.rated_attempt_count, 0)
    );
    v_prob_rating_after := v_cal_step.new_problem_rating;

    if v_increment_solved then
      v_solved_count_after := v_solved_count_after + 1;
    end if;

    perform set_config('peak.system_update', 'on', true);
    perform set_config('app.allow_problem_calibration', 'true', true);

    update public.problems
    set
      rating = v_prob_rating_after,
      rated_attempt_count = coalesce(rated_attempt_count, 0) + 1,
      solved_count = v_solved_count_after
    where id = p_problem_id;

    insert into public.rating_history (
      user_id,
      contest_id,
      contest_title,
      rank,
      old_rating,
      new_rating
    ) values (
      v_user_id,
      null,
      coalesce(v_prob.code, 'PROBLEM') || case when v_track = 'casual' then ' (Casual)' else '' end,
      case when v_is_correct then 1 else 0 end,
      v_elo_before,
      v_elo_after
    );
  else
    if v_is_official then
      v_elo_before := v_user_comp_after;
    else
      v_elo_before := v_user_casual_after;
    end if;
    v_elo_after := v_elo_before;
    v_elo_delta := 0;

    if v_increment_solved then
      v_solved_count_after := v_solved_count_after + 1;
      perform set_config('peak.system_update', 'on', true);
      perform set_config('app.allow_problem_calibration', 'true', true);
      update public.problems
      set solved_count = v_solved_count_after
      where id = p_problem_id;
    end if;
  end if;

  -- 7. Insert submission row atomically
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
    v_user_id,
    v_prob.format,
    v_verdict,
    v_score,
    v_max_score,
    round(v_score_ratio * 100.0, 2),
    v_is_correct,
    v_db_status,
    'none',
    case when v_qf in ('kompleks_bs', 'true_false') then v_correct_count else null end,
    case when v_qf in ('kompleks_bs', 'true_false') then v_total_count else null end,
    v_score_ratio,
    v_stmt_results,
    v_diagnostic,
    v_payload,
    null,
    null,
    v_attempt_number,
    v_is_rated,
    v_is_rated,
    v_track,
    v_elo_before,
    v_elo_after,
    v_elo_delta,
    v_unrated_reason
  )
  returning * into v_sub;

  v_ed_id := coalesce(nullif(v_secret.editorial_id, ''), coalesce(v_prob.editorials ->> 'id', ''));
  v_ed_en := coalesce(nullif(v_secret.editorial_en, ''), coalesce(v_prob.editorials ->> 'en', ''));
  v_ed_diag := coalesce(v_secret.diagram_config, v_prob.diagram_config);

  -- 8. Return ONE compact JSON payload (zero follow-up fetches needed)
  return jsonb_build_object(
    'submission_id', v_sub.id,
    'submission', to_jsonb(v_sub),
    'attempt_number', v_sub.attempt_number,
    'status', v_status_resp,
    'db_status', v_db_status,
    'verdict', v_verdict,
    'score', v_score,
    'max_score', v_max_score,
    'score_ratio', v_score_ratio,
    'correct_count', v_correct_count,
    'total_count', v_total_count,
    'statement_results', v_stmt_results,
    'diagnostic', v_diagnostic,
    'is_rated', v_is_rated,
    'rating_track', v_track,
    'unrated_reason', v_unrated_reason,
    'elo_before', v_elo_before,
    'elo_after', v_elo_after,
    'elo_delta', v_elo_delta,
    'user_casual_rating_after', v_user_casual_after,
    'user_competitive_rating_after', v_user_comp_after,
    'problem_rating_after', v_prob_rating_after,
    'solved_count_after', v_solved_count_after,
    'answer_key', v_answer_key_out,
    'editorial_id', v_ed_id,
    'editorial_en', v_ed_en,
    'editorial_diagram_config', v_ed_diag
  );
end;
$$;

revoke all on function public.submit_practice_answer(uuid, jsonb) from public, anon;
grant execute on function public.submit_practice_answer(uuid, jsonb) to authenticated;
