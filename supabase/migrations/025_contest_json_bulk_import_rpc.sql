-- Peakconomics Migration 025: Admin-Only Bulk Contest JSON Import & Guarded Undo RPCs
--
-- Adds:
--   1. `public._contest_slot_label(p_index integer)` — deterministic Excel-style labels
--      (`A`..`Z`, `AA`..`CV`) supporting contests with > 26 attached questions cleanly.
--   2. `public.bulk_import_contest_questions(p_items, p_contest_id, p_auto_generate_codes, p_overwrite_codes)`:
--      - Admin-only (`IF NOT public.is_admin() THEN RAISE EXCEPTION 'FORBIDDEN'`).
--      - Transaction-scoped advisory lock (`peakconomics_cnt_code_alloc`) preventing concurrent
--        `CNT-xxxx` code collisions across simultaneous Admin imports.
--      - Hardcodes private contest-only flags (`visibility = 'contest_only'`, `is_official = false`,
--        `problem_source = 'community'`, `status = 'published'`, `author_id = auth.uid()`) so
--        untrusted JSON flags can never publish into the public archive.
--      - Inserts into `public.problems`, `public.problem_keys`, and `public.problem_secrets`,
--        and atomically appends slots onto `public.contests.problems` when `p_contest_id IS NOT NULL`
--        without modifying contest slug, title, schedule, Tab-Lock rules, or existing questions.
--      - Full transaction rollback on any constraint error (zero partial orphan rows).
--   3. `public.undo_contest_json_import(p_problem_ids uuid[], p_contest_id uuid DEFAULT NULL)`:
--      - Admin-only guarded batch undo.
--      - Verifies EVERY target ID has `code LIKE 'CNT-%'`, `visibility = 'contest_only'`,
--        and ZERO rows in both `public.submissions` and `public.contest_submissions`;
--        otherwise raises `UNDO_CONFLICT` without deleting anything.
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, `public.is_admin()`,
-- existing `profiles.role` values, or public PKO-/PKC- archive rows.

-- ---------------------------------------------------------------------------
-- 1. Alphabetic Contest Slot Label Helper (`A`..`Z`, `AA`..`CV`)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._contest_slot_label(p_index integer)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_n integer := GREATEST(0, COALESCE(p_index, 0));
  v_out text := '';
BEGIN
  LOOP
    v_out := chr(65 + (v_n % 26)) || v_out;
    v_n := (v_n / 26) - 1;
    EXIT WHEN v_n < 0;
  END LOOP;
  RETURN v_out;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Atomic Admin Bulk Contest-Only Question Importer RPC
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bulk_import_contest_questions(
  p_items jsonb,
  p_contest_id uuid DEFAULT NULL,
  p_auto_generate_codes boolean DEFAULT true,
  p_overwrite_codes boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_author_id uuid := auth.uid();
  v_len integer;
  v_contest record;
  v_existing_slots jsonb := '[]'::jsonb;
  v_new_slots jsonb := '[]'::jsonb;
  v_slot_index integer := 0;
  v_next_num bigint := 1;
  v_used_codes text[] := ARRAY[]::text[];
  v_batch_ids uuid[] := ARRAY[]::uuid[];
  v_questions_out jsonb := '[]'::jsonb;

  i integer;
  v_elem jsonb;
  v_raw_code text;
  v_code text;
  v_domain text;
  v_format text;
  v_question_format text;
  v_format_payload jsonb;
  v_essay_parts jsonb;
  v_rating integer;
  v_points integer;
  v_contest_points integer;
  v_source text;
  v_hint_id text;
  v_hint_en text;
  v_title_id text;
  v_title_en text;
  v_body_id text;
  v_body_en text;
  v_statements jsonb;
  v_public_spec jsonb;
  v_answer_key jsonb;
  v_editorial_id text;
  v_editorial_en text;
  v_essay_part_keys jsonb;
  v_problem_id uuid;
  v_label text;
BEGIN
  -- Strict Admin-only guard (authenticated Admin JWT required)
  IF v_author_id IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  -- Validate batch shape & size (1..100)
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_ITEMS' USING ERRCODE = '22023';
  END IF;

  v_len := jsonb_array_length(p_items);
  IF v_len < 1 OR v_len > 100 THEN
    RAISE EXCEPTION 'BATCH_SIZE_OUT_OF_RANGE' USING ERRCODE = '22023';
  END IF;

  -- Transaction-scoped advisory lock preventing concurrent CNT-xxxx code collisions
  PERFORM pg_advisory_xact_lock(hashtext('peakconomics_cnt_code_alloc'));

  -- Lock target contest if importing into an existing saved contest
  IF p_contest_id IS NOT NULL THEN
    SELECT id, slug, problems
    INTO v_contest
    FROM public.contests
    WHERE id = p_contest_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'CONTEST_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    v_existing_slots := CASE
      WHEN v_contest.problems IS NOT NULL AND jsonb_typeof(v_contest.problems) = 'array'
        THEN v_contest.problems
      ELSE '[]'::jsonb
    END;
    v_slot_index := jsonb_array_length(v_existing_slots);
  END IF;

  -- Start sequential CNT-xxxx counter above the current max numeric CNT- code
  SELECT COALESCE(
    MAX((regexp_match(upper(btrim(code)), '^CNT-([0-9]+)$'))[1]::bigint),
    0
  ) + 1
  INTO v_next_num
  FROM public.problems
  WHERE upper(btrim(code)) ~ '^CNT-[0-9]+$';

  FOR i IN 0 .. (v_len - 1) LOOP
    v_elem := p_items -> i;
    IF v_elem IS NULL OR jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_ITEM:%', i USING ERRCODE = '22023';
    END IF;

    -- 1. Allocate or validate strictly CNT- contest code
    v_raw_code := upper(btrim(COALESCE(v_elem ->> 'code', '')));
    IF COALESCE(p_auto_generate_codes, true)
       AND (COALESCE(p_overwrite_codes, false) OR v_raw_code = '') THEN
      LOOP
        v_code := 'CNT-' || lpad(v_next_num::text, GREATEST(4, length(v_next_num::text)), '0');
        v_next_num := v_next_num + 1;
        EXIT WHEN NOT (v_code = ANY(v_used_codes))
              AND NOT EXISTS (
                SELECT 1 FROM public.problems p WHERE upper(btrim(p.code)) = v_code
              );
      END LOOP;
    ELSE
      IF v_raw_code !~ '^CNT-[A-Z0-9-]{2,16}$' THEN
        RAISE EXCEPTION 'INVALID_CODE_PREFIX:%:%', i, v_raw_code USING ERRCODE = '23514';
      END IF;
      IF v_raw_code = ANY(v_used_codes)
         OR EXISTS (SELECT 1 FROM public.problems p WHERE upper(btrim(p.code)) = v_raw_code) THEN
        RAISE EXCEPTION 'CODE_CONFLICT:%:%', i, v_raw_code USING ERRCODE = '23505';
      END IF;
      v_code := v_raw_code;
    END IF;

    v_used_codes := array_append(v_used_codes, v_code);

    -- 2. Validate canonical DB domain, format, question_format, rating, and points
    v_domain := btrim(COALESCE(v_elem ->> 'domain', ''));
    IF v_domain NOT IN (
      'microeconomics',
      'macroeconomics',
      'international',
      'financial_literacy',
      'mathematical_economics'
    ) THEN
      RAISE EXCEPTION 'INVALID_DOMAIN:%:%', i, v_domain USING ERRCODE = '23514';
    END IF;

    v_format := upper(btrim(COALESCE(v_elem ->> 'format', '')));
    IF v_format NOT IN ('MCQ', 'ESSAY') THEN
      RAISE EXCEPTION 'INVALID_FORMAT:%:%', i, v_format USING ERRCODE = '23514';
    END IF;

    v_question_format := btrim(COALESCE(v_elem ->> 'question_format', ''));
    IF v_question_format NOT IN (
      'standard',
      'sebab_akibat',
      'kompleks_1234',
      'kompleks_bs',
      'case_analysis',
      'derivation'
    ) THEN
      RAISE EXCEPTION 'INVALID_QUESTION_FORMAT:%:%', i, v_question_format USING ERRCODE = '23514';
    END IF;

    v_rating := COALESCE((v_elem ->> 'rating')::integer, 1300);
    IF v_rating < 600 OR v_rating > 2600 THEN
      RAISE EXCEPTION 'INVALID_RATING:%', i USING ERRCODE = '23514';
    END IF;

    v_contest_points := COALESCE((v_elem ->> 'contest_points')::integer, (v_elem ->> 'points')::integer, 100);
    IF v_contest_points < 1 OR v_contest_points > 1000 THEN
      RAISE EXCEPTION 'INVALID_POINTS:%', i USING ERRCODE = '23514';
    END IF;
    v_points := v_contest_points;

    -- 3. Enforce code-placeholder title guard (never write `v_code` into blank title slot)
    v_title_id := btrim(COALESCE(v_elem -> 'statements' -> 'id' ->> 'title', ''));
    v_title_en := btrim(COALESCE(v_elem -> 'statements' -> 'en' ->> 'title', ''));
    IF upper(v_title_id) = v_code THEN
      v_title_id := '';
    END IF;
    IF upper(v_title_en) = v_code THEN
      v_title_en := '';
    END IF;
    IF v_title_id = '' AND v_title_en = '' THEN
      RAISE EXCEPTION 'TITLE_REQUIRED:%', i USING ERRCODE = '23514';
    END IF;

    v_body_id := COALESCE(v_elem -> 'statements' -> 'id' ->> 'body', '');
    v_body_en := COALESCE(v_elem -> 'statements' -> 'en' ->> 'body', '');
    v_statements := jsonb_build_object(
      'id', jsonb_build_object('title', v_title_id, 'body', v_body_id),
      'en', jsonb_build_object('title', v_title_en, 'body', v_body_en)
    );

    v_source := NULLIF(btrim(COALESCE(v_elem ->> 'source', '')), '');
    v_hint_id := NULLIF(btrim(COALESCE(v_elem ->> 'hint_id', '')), '');
    v_hint_en := NULLIF(btrim(COALESCE(v_elem ->> 'hint_en', '')), '');

    v_format_payload := CASE
      WHEN v_elem ? 'format_payload' AND jsonb_typeof(v_elem -> 'format_payload') <> 'null'
        THEN v_elem -> 'format_payload'
      ELSE NULL
    END;
    v_essay_parts := CASE
      WHEN v_elem ? 'essay_parts' AND jsonb_typeof(v_elem -> 'essay_parts') = 'array'
        THEN v_elem -> 'essay_parts'
      ELSE NULL
    END;

    v_public_spec := v_elem -> 'public_spec';
    IF v_public_spec IS NULL OR jsonb_typeof(v_public_spec) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_PUBLIC_SPEC:%', i USING ERRCODE = '23514';
    END IF;

    v_answer_key := v_elem -> 'answer_key';
    IF v_answer_key IS NULL OR jsonb_typeof(v_answer_key) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_ANSWER_KEY:%', i USING ERRCODE = '23514';
    END IF;

    v_editorial_id := COALESCE(v_elem ->> 'editorial_id', '');
    v_editorial_en := COALESCE(v_elem ->> 'editorial_en', '');
    v_essay_part_keys := CASE
      WHEN v_elem ? 'essay_part_keys' AND jsonb_typeof(v_elem -> 'essay_part_keys') = 'array'
        THEN v_elem -> 'essay_part_keys'
      ELSE NULL
    END;

    -- 4. Insert strictly private contest-only row (flags hardcoded, never trusted from JSON)
    INSERT INTO public.problems (
      code,
      author_id,
      domain,
      tags,
      format,
      question_format,
      format_payload,
      essay_parts,
      osn_level,
      rating,
      points,
      suggested_minutes,
      source,
      hint_id,
      hint_en,
      statements,
      editorials,
      public_spec,
      status,
      is_official,
      problem_source,
      visibility,
      contest_id
    )
    VALUES (
      v_code,
      v_author_id,
      v_domain,
      '{}'::text[],
      v_format,
      v_question_format,
      v_format_payload,
      v_essay_parts,
      'OSN-P',
      v_rating,
      v_points,
      5,
      v_source,
      v_hint_id,
      v_hint_en,
      v_statements,
      '{}'::jsonb,
      v_public_spec,
      'published',
      false,
      'community',
      'contest_only',
      p_contest_id
    )
    RETURNING id INTO v_problem_id;

    -- 5. Store secret answer key (triggers automatic `problem_secrets.correct_option` sync)
    INSERT INTO public.problem_keys (problem_id, answer_key)
    VALUES (v_problem_id, v_answer_key)
    ON CONFLICT (problem_id) DO UPDATE SET
      answer_key = EXCLUDED.answer_key;

    -- 6. Store secret editorial, essay keys, and synced `correct_option`
    INSERT INTO public.problem_secrets (
      problem_id,
      editorial_id,
      editorial_en,
      diagram_config,
      model_answer_id,
      model_answer_en,
      essay_part_keys,
      correct_option
    )
    VALUES (
      v_problem_id,
      v_editorial_id,
      v_editorial_en,
      NULL,
      '',
      '',
      v_essay_part_keys,
      public.extract_secret_correct_option(v_answer_key)
    )
    ON CONFLICT (problem_id) DO UPDATE SET
      editorial_id = EXCLUDED.editorial_id,
      editorial_en = EXCLUDED.editorial_en,
      essay_part_keys = EXCLUDED.essay_part_keys,
      correct_option = COALESCE(EXCLUDED.correct_option, public.problem_secrets.correct_option),
      updated_at = now();

    v_batch_ids := array_append(v_batch_ids, v_problem_id);

    IF p_contest_id IS NOT NULL THEN
      v_label := public._contest_slot_label(v_slot_index);
      v_new_slots := v_new_slots || jsonb_build_array(
        jsonb_build_object(
          'label', v_label,
          'problem_code', v_code,
          'problem_id', v_problem_id,
          'points', v_contest_points
        )
      );
      v_slot_index := v_slot_index + 1;
    END IF;

    v_questions_out := v_questions_out || jsonb_build_array(
      jsonb_build_object(
        'id', v_problem_id,
        'code', v_code,
        'titleId', v_title_id,
        'titleEn', v_title_en,
        'format', v_format,
        'questionFormat', v_question_format,
        'domain', v_domain,
        'rating', v_rating,
        'points', v_contest_points,
        'visibility', 'contest_only'
      )
    );
  END LOOP;

  -- 7. Append newly imported questions onto saved contest without touching metadata or prior slots
  IF p_contest_id IS NOT NULL THEN
    UPDATE public.contests
    SET problems = v_existing_slots || v_new_slots
    WHERE id = p_contest_id;
  END IF;

  RETURN jsonb_build_object(
    'inserted_count', v_len,
    'contest_id', p_contest_id,
    'batch_ids', to_jsonb(v_batch_ids),
    'questions', v_questions_out
  );
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_import_contest_questions(jsonb, uuid, boolean, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.bulk_import_contest_questions(jsonb, uuid, boolean, boolean) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Guarded Atomic Undo RPC for Last Imported Contest Batch
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.undo_contest_json_import(
  p_problem_ids uuid[],
  p_contest_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ids uuid[];
  v_expected_count integer;
  v_eligible_ids uuid[];
  v_eligible_codes text[];
  v_contest record;
  v_kept_slots jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_idx integer := 0;
  v_elem_pid text;
  v_elem_code text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF p_problem_ids IS NULL OR COALESCE(array_length(p_problem_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'INVALID_IDS' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(DISTINCT x)
  INTO v_ids
  FROM unnest(p_problem_ids) AS x
  WHERE x IS NOT NULL;

  v_expected_count := COALESCE(array_length(v_ids, 1), 0);
  IF v_expected_count < 1 OR v_expected_count > 100 THEN
    RAISE EXCEPTION 'INVALID_IDS' USING ERRCODE = '22023';
  END IF;

  -- Lock candidate rows and verify EVERY single ID is strictly contest-only CNT- with zero submissions
  PERFORM id
  FROM public.problems
  WHERE id = ANY(v_ids)
  FOR UPDATE;

  SELECT
    COALESCE(array_agg(p.id), ARRAY[]::uuid[]),
    COALESCE(array_agg(upper(btrim(p.code))), ARRAY[]::text[])
  INTO v_eligible_ids, v_eligible_codes
  FROM public.problems p
  WHERE p.id = ANY(v_ids)
    AND upper(btrim(p.code)) LIKE 'CNT-%'
    AND COALESCE(p.visibility, 'public') = 'contest_only'
    AND NOT EXISTS (
      SELECT 1 FROM public.submissions s WHERE s.problem_id = p.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.contest_submissions cs WHERE cs.problem_id = p.id
    );

  IF COALESCE(array_length(v_eligible_ids, 1), 0) <> v_expected_count THEN
    RAISE EXCEPTION 'UNDO_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  -- Detach deleted rows from saved contest JSONB without touching contest metadata or other questions
  IF p_contest_id IS NOT NULL THEN
    SELECT id, problems
    INTO v_contest
    FROM public.contests
    WHERE id = p_contest_id
    FOR UPDATE;

    IF FOUND AND v_contest.problems IS NOT NULL AND jsonb_typeof(v_contest.problems) = 'array' THEN
      FOR v_elem IN SELECT value FROM jsonb_array_elements(v_contest.problems) LOOP
        v_elem_pid := COALESCE(v_elem ->> 'problem_id', '');
        v_elem_code := upper(btrim(COALESCE(v_elem ->> 'problem_code', '')));
        IF (v_elem_pid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND v_elem_pid::uuid = ANY(v_eligible_ids))
           OR (v_elem_code <> '' AND v_elem_code = ANY(v_eligible_codes)) THEN
          CONTINUE;
        END IF;

        v_kept_slots := v_kept_slots || jsonb_build_array(
          jsonb_set(v_elem, '{label}', to_jsonb(public._contest_slot_label(v_idx)), true)
        );
        v_idx := v_idx + 1;
      END LOOP;

      UPDATE public.contests
      SET problems = v_kept_slots
      WHERE id = p_contest_id;
    END IF;
  END IF;

  -- Delete atomically in strict FK order
  DELETE FROM public.problem_secrets WHERE problem_id = ANY(v_eligible_ids);
  DELETE FROM public.problem_keys WHERE problem_id = ANY(v_eligible_ids);
  DELETE FROM public.problems
  WHERE id = ANY(v_eligible_ids)
    AND upper(btrim(code)) LIKE 'CNT-%'
    AND COALESCE(visibility, 'public') = 'contest_only';

  RETURN jsonb_build_object(
    'deleted_ids', to_jsonb(v_eligible_ids),
    'deleted_count', v_expected_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.undo_contest_json_import(uuid[], uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.undo_contest_json_import(uuid[], uuid) TO authenticated;
