-- Peakconomics Migration 014: Read-Only Guest Grading RPC for Public Published Problems
--
-- Adds:
--   `public.grade_problem_guest(p_problem_id uuid, p_answer text)`
--     - Strictly READ-ONLY (`STABLE SECURITY DEFINER`, zero writes to any table).
--     - Only grades problems with `status = 'published'` and `coalesce(visibility, 'public') = 'public'`.
--     - Supports MCQ formats (`standard`, `sebab_akibat`, `kompleks_1234`, `kompleks_bs`).
--     - Returns `{ is_correct, correct_option, editorial_id, editorial_en, editorial_diagram_config }`.
--     - Execution is restricted strictly to `service_role` so browser clients cannot invoke
--       PostgREST directly to bypass authenticated first-attempt rating rules.
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, RLS policies, or existing rating logic.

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

    if v_submitted_norm !~ '^[TF]{3,5}$' or length(v_submitted_norm) <> length(v_expected_norm) then
      raise exception 'invalid_bs_sequence' using errcode = 'P0001';
    end if;

    v_is_correct := (v_submitted_norm = v_expected_norm);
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
  end if;

  return jsonb_build_object(
    'is_correct', v_is_correct,
    'correct_option', v_expected_norm,
    'editorial_id', coalesce(v_editorial_id, ''),
    'editorial_en', coalesce(v_editorial_en, ''),
    'editorial_diagram_config', v_editorial_diagram
  );
end;
$$;

revoke all on function public.grade_problem_guest(uuid, text) from public, anon, authenticated;
grant execute on function public.grade_problem_guest(uuid, text) to service_role;
