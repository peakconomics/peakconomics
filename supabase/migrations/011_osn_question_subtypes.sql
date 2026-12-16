-- Peakconomics Migration 011: Authentic OSN Question Subtypes & Kompleks Benar-Salah Grading
--
-- Adds:
--   1. `question_format` (`standard`, `sebab_akibat`, `kompleks_1234`, `kompleks_bs`,
--      `case_analysis`, `derivation`) and `format_payload` (jsonb) on `public.problems`,
--      exposed cleanly through `public.problems_public` and column-level SELECT grants
--      (keeping `editorials` and `diagram_config` strictly revoked).
--   2. `correct_option` column on `public.problem_secrets` (strictly locked by RLS + REVOKE ALL),
--      backfilled from `public.problem_keys` and kept synchronized via trigger on `public.problem_keys`.
--   3. Upgrades `public.submit_problem_answer(p_problem_id uuid, p_selected_option text)` to grade:
--      - `standard`, `sebab_akibat`, `kompleks_1234` via single-letter `correct_option` ('A'..'F')
--        in `public.problem_secrets`,
--      - `kompleks_bs` (True/False statement table) via case-insensitive exact match against
--        normalized uppercase sequence (e.g. 'TFTF', 'TTFF') stored in `public.problem_secrets`,
--      - legacy `NUMERIC` rows preserved read-only so existing records never crash.
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Problems: OSN Subsection Columns (`question_format`, `format_payload`)
-- ---------------------------------------------------------------------------
alter table public.problems
  add column if not exists question_format text not null default 'standard';

alter table public.problems
  add column if not exists format_payload jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'problems_question_format_check'
      and conrelid = 'public.problems'::regclass
  ) then
    alter table public.problems
      add constraint problems_question_format_check
      check (
        question_format in (
          'standard',
          'sebab_akibat',
          'kompleks_1234',
          'kompleks_bs',
          'case_analysis',
          'derivation'
        )
      );
  end if;
end
$$;

-- Backfill existing ESSAY rows from default 'standard' to 'case_analysis'
do $$
begin
  perform set_config('app.allow_problem_calibration', 'true', true);
  update public.problems
  set question_format = 'case_analysis'
  where format = 'ESSAY'
    and question_format = 'standard';
  perform set_config('app.allow_problem_calibration', 'false', true);
end
$$;

create index if not exists problems_question_format_idx
  on public.problems (question_format, status);

-- Re-assert strict column-level SELECT grants on `public.problems` (still NEVER granting `editorials` or `diagram_config`)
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
  format_payload
) on public.problems to anon, authenticated;

-- Append `question_format` and `format_payload` at the END of `public.problems_public`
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
    format_payload
  from public.problems;

grant select on public.problems_public to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Seal `correct_option` Inside `public.problem_secrets` & Sync From `problem_keys`
-- ---------------------------------------------------------------------------
-- Ensure `public.problem_secrets` exists even if 011 is run before 010
create table if not exists public.problem_secrets (
  problem_id uuid primary key references public.problems(id) on delete cascade,
  editorial_id text not null default '',
  editorial_en text not null default '',
  diagram_config jsonb,
  model_answer_id text not null default '',
  model_answer_en text not null default '',
  correct_option text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.problem_secrets enable row level security;

alter table public.problem_secrets
  add column if not exists correct_option text;

-- Ensure `public.problem_secrets` remains strictly inaccessible to clients directly
revoke all on public.problem_secrets from public, anon, authenticated;
grant select, insert, update, delete on public.problem_secrets to service_role;

-- Helper extracting deterministic `correct_option` ('A'..'F' or normalized 'TFTF' sequence) from an `answer_key` jsonb
create or replace function public.extract_secret_correct_option(p_answer_key jsonb)
returns text
language plpgsql
immutable
as $$
declare
  v_bs text;
  v_first text;
begin
  if p_answer_key is null then
    return null;
  end if;

  if coalesce(p_answer_key ->> 'format', '') <> 'MCQ' then
    return null;
  end if;

  -- Kompleks Benar-Salah deterministic sequence ('TFTF', 'TTFF', etc.)
  v_bs := upper(btrim(coalesce(p_answer_key ->> 'bsSequence', '')));
  if v_bs ~ '^[TF]{3,5}$' then
    return v_bs;
  end if;

  -- Standard / Sebab-Akibat / Kompleks 1-2-3-4 single-letter or single-entry token
  if jsonb_typeof(p_answer_key -> 'correctOptionIds') = 'array'
     and jsonb_array_length(p_answer_key -> 'correctOptionIds') = 1 then
    v_first := upper(btrim(coalesce(p_answer_key -> 'correctOptionIds' ->> 0, '')));
    if v_first <> '' then
      return v_first;
    end if;
  end if;

  return null;
end;
$$;

-- Backfill `problem_secrets.correct_option` for all existing MCQ problems
insert into public.problem_secrets (problem_id, correct_option)
select
  pk.problem_id,
  public.extract_secret_correct_option(pk.answer_key)
from public.problem_keys pk
where public.extract_secret_correct_option(pk.answer_key) is not null
on conflict (problem_id) do update set
  correct_option = excluded.correct_option,
  updated_at = now();

-- Keep `problem_secrets.correct_option` automatically synced whenever `problem_keys` is written
create or replace function public.sync_problem_secrets_correct_option()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_opt text := public.extract_secret_correct_option(new.answer_key);
begin
  insert into public.problem_secrets (problem_id, correct_option)
  values (new.problem_id, v_opt)
  on conflict (problem_id) do update set
    correct_option = excluded.correct_option,
    updated_at = now();

  return new;
end;
$$;

drop trigger if exists trg_sync_problem_secrets_correct_option on public.problem_keys;
create trigger trg_sync_problem_secrets_correct_option
  after insert or update of answer_key on public.problem_keys
  for each row
  execute function public.sync_problem_secrets_correct_option();

-- ---------------------------------------------------------------------------
-- 3. Upgrade `submit_problem_answer` for OSN Subtypes (Including `kompleks_bs`)
-- ---------------------------------------------------------------------------
create or replace function public.submit_problem_answer(
  p_problem_id uuid,
  p_selected_option text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_prob record;
  v_secret_opt text := null;
  v_key jsonb := null;
  v_correct_ids text[];
  v_submitted_norm text := '';
  v_expected_norm text := '';
  v_is_correct boolean := false;
  v_verdict text := 'WA';
  v_score integer := 0;
  v_diag text := '';
  v_payload jsonb;
  v_submitted_num double precision;
  v_expected_num double precision;
  v_tol double precision;
  v_tol_mode text;
  v_allowed double precision;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select id, format, question_format, points, numeric_tolerance
  into v_prob
  from public.problems
  where id = p_problem_id;

  if not found then
    raise exception 'problem_not_found' using errcode = 'P0002';
  end if;

  select correct_option into v_secret_opt
  from public.problem_secrets
  where problem_id = p_problem_id;

  select answer_key into v_key
  from public.problem_keys
  where problem_id = p_problem_id;

  if v_prob.format = 'MCQ' and v_prob.question_format = 'kompleks_bs' then
    v_expected_norm := upper(btrim(coalesce(
      nullif(v_secret_opt, ''),
      public.extract_secret_correct_option(v_key),
      ''
    )));

    if v_expected_norm !~ '^[TF]{3,5}$' then
      raise exception 'answer_key_missing' using errcode = 'P0002';
    end if;

    v_submitted_norm := upper(btrim(coalesce(p_selected_option, '')));
    if v_submitted_norm !~ '^[TF]{3,5}$' or length(v_submitted_norm) <> length(v_expected_norm) then
      raise exception 'invalid_bs_sequence' using errcode = 'P0001';
    end if;

    v_is_correct := (v_submitted_norm = v_expected_norm);
    if v_is_correct then
      v_verdict := 'AC';
      v_score := v_prob.points;
      v_diag := 'All True/False statements matched the official key.';
    else
      v_verdict := 'WA';
      v_score := 0;
      v_diag := 'One or more True/False selections did not match the official key.';
    end if;

    v_payload := jsonb_build_object(
      'format', 'MCQ',
      'selectedOptionIds', jsonb_build_array(v_submitted_norm),
      'bsSequence', v_submitted_norm
    );

  elsif v_prob.format = 'MCQ' then
    v_submitted_norm := upper(btrim(coalesce(p_selected_option, '')));
    v_expected_norm := upper(btrim(coalesce(
      nullif(v_secret_opt, ''),
      public.extract_secret_correct_option(v_key),
      ''
    )));

    if v_expected_norm <> '' then
      v_is_correct := (v_submitted_norm = v_expected_norm);
    elsif v_key is not null then
      select array_agg(upper(btrim(val)) order by val) into v_correct_ids
      from jsonb_array_elements_text(coalesce(v_key -> 'correctOptionIds', '[]'::jsonb)) as val;
      v_is_correct := (array_length(v_correct_ids, 1) = 1 and v_correct_ids[1] = v_submitted_norm);
    else
      raise exception 'answer_key_missing' using errcode = 'P0002';
    end if;

    if v_is_correct then
      v_verdict := 'AC';
      v_score := v_prob.points;
      v_diag := 'Correct option selected.';
    else
      v_verdict := 'WA';
      v_score := 0;
      v_diag := 'Selected option does not match the official answer key.';
    end if;

    v_payload := jsonb_build_object(
      'format', 'MCQ',
      'selectedOptionIds', jsonb_build_array(v_submitted_norm)
    );

  elsif v_prob.format = 'NUMERIC' then
    -- Legacy read-only compatibility for existing database rows
    if v_key is null then
      raise exception 'answer_key_missing' using errcode = 'P0002';
    end if;

    begin
      v_submitted_num := replace(replace(btrim(coalesce(p_selected_option, '')), ',', ''), ' ', '')::double precision;
    exception when others then
      raise exception 'invalid_numeric_input' using errcode = 'P0001';
    end;

    v_expected_num := coalesce((v_key ->> 'expected')::double precision, 0);
    v_tol := greatest(0, coalesce(v_prob.numeric_tolerance, (v_key ->> 'tolerance')::double precision, 0.01));
    v_tol_mode := coalesce(v_key ->> 'toleranceMode', 'absolute');
    v_allowed := case
      when v_tol_mode = 'percent' then abs(v_expected_num) * (v_tol / 100.0)
      else v_tol
    end;

    v_is_correct := abs(v_submitted_num - v_expected_num) <= (v_allowed + 1e-9);
    if v_is_correct then
      v_verdict := 'AC';
      v_score := v_prob.points;
      v_diag := 'Numeric answer is within accepted tolerance.';
    else
      v_verdict := 'WA';
      v_score := 0;
      v_diag := 'Numeric answer is outside accepted tolerance.';
    end if;

    v_payload := jsonb_build_object('format', 'NUMERIC', 'rawValue', coalesce(p_selected_option, ''));

  else
    raise exception 'use_grade_api_for_format' using errcode = 'P0001';
  end if;

  return public._record_submission_atomic(
    v_uid,
    p_problem_id,
    v_verdict,
    v_score,
    v_prob.points,
    v_diag,
    v_payload,
    null,
    null
  );
end;
$$;

grant execute on function public.submit_problem_answer(uuid, text) to authenticated;
