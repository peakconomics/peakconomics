-- Peakconomics Migration 020: Economist's Dossier Profile Personalization & Public Tab RPCs
--
-- Creates:
--   1. Profile dossier personalization columns & constraints on `public.profiles`
--      (`track`, `track_goal`, `school_of_thought`, `favorite_quote`, `quote_author`,
--       `accent_ink`, `social_links`, `pinned_items`, `show_activity_grid`)
--   2. Column-level UPDATE grants & updated `public.public_profiles` view (appended at end)
--   3. Supporting partial indexes on `public.problems` and `public.submissions`
--   4. Defense-in-depth `BEFORE UPDATE` trigger `public.validate_profile_dossier_fields()`
--   5. Four read-only `STABLE SECURITY DEFINER` public profile RPCs:
--      - `public.get_public_profile_pins_and_fallback(uuid)`
--      - `public.get_public_profile_authored(uuid, text, integer, integer)`
--      - `public.get_public_profile_solved(uuid, integer, integer)`
--      - `public.get_public_profile_milestones(uuid, integer)`
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, `public.is_admin()`,
-- `public.problem_secrets`, or the 30-day `school`/`province` leaderboard cooldown.

-- ---------------------------------------------------------------------------
-- 1. Columns & Constraints on `public.profiles`
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS track text
    CHECK (track IS NULL OR track IN ('OSN-K', 'OSN-P', 'OSN-N', 'IEO', 'University', 'General')),
  ADD COLUMN IF NOT EXISTS track_goal text
    CHECK (track_goal IS NULL OR char_length(trim(track_goal)) <= 60),
  ADD COLUMN IF NOT EXISTS school_of_thought text
    CHECK (school_of_thought IS NULL OR school_of_thought IN (
      'Keynesian', 'Monetarist', 'Austrian', 'New Keynesian',
      'Behavioral', 'Game Theory', 'Development', 'Empirical', 'Undecided'
    )),
  ADD COLUMN IF NOT EXISTS favorite_quote text
    CHECK (favorite_quote IS NULL OR char_length(trim(favorite_quote)) <= 140),
  ADD COLUMN IF NOT EXISTS quote_author text
    CHECK (quote_author IS NULL OR char_length(trim(quote_author)) <= 60),
  ADD COLUMN IF NOT EXISTS accent_ink text NOT NULL DEFAULT 'olive'
    CHECK (accent_ink IN ('olive', 'ochre', 'oxblood', 'slate')),
  ADD COLUMN IF NOT EXISTS social_links jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(social_links) = 'array' AND jsonb_array_length(social_links) <= 2),
  ADD COLUMN IF NOT EXISTS pinned_items jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(pinned_items) = 'array' AND jsonb_array_length(pinned_items) <= 3),
  ADD COLUMN IF NOT EXISTS show_activity_grid boolean NOT NULL DEFAULT true;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_quote_author_requires_quote;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_quote_author_requires_quote
    CHECK (
      quote_author IS NULL
      OR (favorite_quote IS NOT NULL AND char_length(trim(favorite_quote)) > 0)
    );

-- Preserve strict column-level UPDATE grants (adds only the new safe personalization columns)
GRANT UPDATE (
  track,
  track_goal,
  school_of_thought,
  favorite_quote,
  quote_author,
  accent_ink,
  social_links,
  pinned_items,
  show_activity_grid
) ON public.profiles TO authenticated;

-- Append new public dossier columns at the END of `public.public_profiles` so CREATE OR REPLACE VIEW stays idempotent
CREATE OR REPLACE VIEW public.public_profiles AS
  SELECT
    id,
    handle,
    avatar_url,
    school,
    province,
    rating,
    max_rating,
    role,
    created_at,
    coalesce(school_name, school) AS school_name,
    school_name_normalized,
    coalesce(display_name, full_name) AS display_name,
    bio,
    casual_elo,
    competitive_rated_count,
    casual_rated_count,
    daily_streak,
    best_daily_streak,
    last_daily_date,
    track,
    track_goal,
    school_of_thought,
    favorite_quote,
    quote_author,
    accent_ink,
    social_links,
    pinned_items,
    show_activity_grid
  FROM public.profiles
  WHERE handle IS NOT NULL;

GRANT SELECT ON public.public_profiles TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Indexes for Profile Tab Queries
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_problems_author_public_created
  ON public.problems (author_id, created_at DESC)
  WHERE coalesce(visibility, 'public') = 'public' AND status = 'published';

CREATE INDEX IF NOT EXISTS idx_problems_author_public_rating
  ON public.problems (author_id, rating DESC)
  WHERE coalesce(visibility, 'public') = 'public' AND status = 'published';

-- Solve counts are derived via `public.problem_stats` on `public.submissions`;
-- indexing solved submissions per problem accelerates `Most Solved` sorting.
CREATE INDEX IF NOT EXISTS idx_submissions_problem_public_solved
  ON public.submissions (problem_id, user_id)
  WHERE verdict = 'AC' OR is_correct = true OR status = 'solved';

CREATE INDEX IF NOT EXISTS idx_submissions_user_public_solved
  ON public.submissions (user_id, problem_id, created_at DESC)
  WHERE verdict = 'AC' OR is_correct = true OR status = 'solved';

-- ---------------------------------------------------------------------------
-- 3. Safe `BEFORE UPDATE` Validation Trigger (`public.profiles`)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_profile_dossier_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_elem jsonb;
  v_platform text;
  v_value text;
  v_seen_platforms text[] := ARRAY[]::text[];
  v_pin_type text;
  v_note text;
  v_contest_pin_count integer := 0;
  v_seen_problems uuid[] := ARRAY[]::uuid[];
  v_seen_contests uuid[] := ARRAY[]::uuid[];
  v_target_uuid uuid;
  v_is_valid boolean;
BEGIN
  -- 1. Normalize blank quote / attribution cleanly
  IF NEW.favorite_quote IS NULL OR char_length(trim(NEW.favorite_quote)) = 0 THEN
    NEW.favorite_quote := NULL;
    NEW.quote_author := NULL;
  ELSE
    NEW.favorite_quote := trim(NEW.favorite_quote);
    IF NEW.quote_author IS NOT NULL AND char_length(trim(NEW.quote_author)) = 0 THEN
      NEW.quote_author := NULL;
    ELSIF NEW.quote_author IS NOT NULL THEN
      NEW.quote_author := trim(NEW.quote_author);
    END IF;
  END IF;

  IF NEW.track_goal IS NOT NULL THEN
    IF char_length(trim(NEW.track_goal)) = 0 THEN
      NEW.track_goal := NULL;
    ELSE
      NEW.track_goal := trim(NEW.track_goal);
    END IF;
  END IF;

  -- 2. Validate `social_links` whenever modified
  IF NEW.social_links IS DISTINCT FROM OLD.social_links THEN
    IF NEW.social_links IS NULL OR jsonb_typeof(NEW.social_links) <> 'array' OR jsonb_array_length(NEW.social_links) > 2 THEN
      RAISE EXCEPTION 'INVALID_SOCIAL_LINKS' USING ERRCODE = '22023';
    END IF;

    FOR v_elem IN SELECT value FROM jsonb_array_elements(NEW.social_links)
    LOOP
      IF jsonb_typeof(v_elem) <> 'object' THEN
        RAISE EXCEPTION 'INVALID_SOCIAL_LINKS' USING ERRCODE = '22023';
      END IF;

      v_platform := lower(trim(coalesce(v_elem->>'platform', '')));
      v_value := trim(coalesce(v_elem->>'value', ''));

      IF v_platform NOT IN ('discord', 'x', 'github', 'website') OR v_value = '' THEN
        RAISE EXCEPTION 'INVALID_SOCIAL_LINKS' USING ERRCODE = '22023';
      END IF;

      IF v_platform = ANY(v_seen_platforms) THEN
        RAISE EXCEPTION 'INVALID_SOCIAL_LINKS' USING ERRCODE = '22023';
      END IF;
      v_seen_platforms := array_append(v_seen_platforms, v_platform);

      IF v_platform = 'website' THEN
        IF char_length(v_value) > 200 OR v_value !~ '^https://[^[:space:]]+\.[^[:space:]]+$' THEN
          RAISE EXCEPTION 'INVALID_SOCIAL_LINKS' USING ERRCODE = '22023';
        END IF;
      ELSE
        IF v_value !~ '^[A-Za-z0-9._-]{2,40}$' THEN
          RAISE EXCEPTION 'INVALID_SOCIAL_LINKS' USING ERRCODE = '22023';
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- 3. Validate `pinned_items` whenever modified
  IF NEW.pinned_items IS DISTINCT FROM OLD.pinned_items THEN
    IF NEW.pinned_items IS NULL OR jsonb_typeof(NEW.pinned_items) <> 'array' OR jsonb_array_length(NEW.pinned_items) > 3 THEN
      RAISE EXCEPTION 'INVALID_PINNED_ITEMS' USING ERRCODE = '22023';
    END IF;

    FOR v_elem IN SELECT value FROM jsonb_array_elements(NEW.pinned_items)
    LOOP
      IF jsonb_typeof(v_elem) <> 'object' THEN
        RAISE EXCEPTION 'INVALID_PINNED_ITEMS' USING ERRCODE = '22023';
      END IF;

      v_pin_type := coalesce(v_elem->>'type', '');
      v_note := trim(coalesce(v_elem->>'note', ''));

      IF char_length(v_note) > 100 THEN
        RAISE EXCEPTION 'INVALID_PINNED_ITEMS' USING ERRCODE = '22023';
      END IF;

      IF v_pin_type = 'problem' THEN
        BEGIN
          v_target_uuid := (v_elem->>'id')::uuid;
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'INVALID_PINNED_ITEMS' USING ERRCODE = '22023';
        END;

        IF v_target_uuid IS NULL OR v_target_uuid = ANY(v_seen_problems) THEN
          RAISE EXCEPTION 'INVALID_PINNED_ITEMS' USING ERRCODE = '22023';
        END IF;
        v_seen_problems := array_append(v_seen_problems, v_target_uuid);

        SELECT EXISTS (
          SELECT 1
          FROM public.problems p
          WHERE p.id = v_target_uuid
            AND coalesce(p.visibility, 'public') = 'public'
            AND p.status = 'published'
            AND upper(p.code) NOT LIKE 'CNT-%'
            AND (
              p.author_id = NEW.id
              OR EXISTS (
                SELECT 1
                FROM public.submissions s
                WHERE s.user_id = NEW.id
                  AND s.problem_id = p.id
              )
            )
        ) INTO v_is_valid;

        IF NOT v_is_valid THEN
          RAISE EXCEPTION 'PIN_FORBIDDEN' USING ERRCODE = '42501';
        END IF;

      ELSIF v_pin_type = 'contest_result' THEN
        v_contest_pin_count := v_contest_pin_count + 1;
        IF v_contest_pin_count > 1 THEN
          RAISE EXCEPTION 'INVALID_PINNED_ITEMS' USING ERRCODE = '22023';
        END IF;

        BEGIN
          v_target_uuid := (v_elem->>'contest_id')::uuid;
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'INVALID_PINNED_ITEMS' USING ERRCODE = '22023';
        END;

        IF v_target_uuid IS NULL OR v_target_uuid = ANY(v_seen_contests) THEN
          RAISE EXCEPTION 'INVALID_PINNED_ITEMS' USING ERRCODE = '22023';
        END IF;
        v_seen_contests := array_append(v_seen_contests, v_target_uuid);

        SELECT EXISTS (
          SELECT 1
          FROM public.contests c
          JOIN public.contest_participants cp
            ON cp.contest_id = c.id
           AND cp.user_id = NEW.id
          WHERE c.id = v_target_uuid
            AND (c.ends_at < now() OR cp.finished_at IS NOT NULL)
        ) INTO v_is_valid;

        IF NOT v_is_valid THEN
          RAISE EXCEPTION 'PIN_FORBIDDEN' USING ERRCODE = '42501';
        END IF;

      ELSE
        RAISE EXCEPTION 'INVALID_PINNED_ITEMS' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_profile_dossier_fields ON public.profiles;
CREATE TRIGGER trg_validate_profile_dossier_fields
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_profile_dossier_fields();

-- ---------------------------------------------------------------------------
-- 4. Public Read-Only `STABLE SECURITY DEFINER` RPCs
-- ---------------------------------------------------------------------------

-- 4A. Resolved Pinned Shelf + Public Fallback (zero private CNT- or deleted leaks)
CREATE OR REPLACE FUNCTION public.get_public_profile_pins_and_fallback(p_profile_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw_pins jsonb;
  v_elem jsonb;
  v_resolved jsonb := '[]'::jsonb;
  v_fallback jsonb := '[]'::jsonb;
  v_pin_type text;
  v_note text;
  v_target_uuid uuid;
  v_item jsonb;
  v_first_fallback_id uuid := NULL;
BEGIN
  SELECT coalesce(p.pinned_items, '[]'::jsonb)
  INTO v_raw_pins
  FROM public.profiles p
  WHERE p.id = p_profile_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('is_fallback', true, 'items', '[]'::jsonb);
  END IF;

  IF jsonb_typeof(v_raw_pins) = 'array' THEN
    FOR v_elem IN SELECT value FROM jsonb_array_elements(v_raw_pins)
    LOOP
      v_pin_type := coalesce(v_elem->>'type', '');
      v_note := left(trim(coalesce(v_elem->>'note', '')), 100);

      IF v_pin_type = 'problem' THEN
        BEGIN
          v_target_uuid := (v_elem->>'id')::uuid;
        EXCEPTION WHEN OTHERS THEN
          CONTINUE;
        END;

        SELECT jsonb_build_object(
          'type', 'problem',
          'id', pr.id,
          'code', pr.code,
          'title_id', coalesce(nullif(trim(pr.statements->'id'->>'title'), ''), nullif(trim(pr.statements->'en'->>'title'), ''), pr.code),
          'title_en', coalesce(nullif(trim(pr.statements->'en'->>'title'), ''), nullif(trim(pr.statements->'id'->>'title'), ''), pr.code),
          'domain', pr.domain,
          'rating', pr.rating,
          'relation', CASE WHEN pr.author_id = p_profile_id THEN 'authored' ELSE 'solved' END,
          'note', v_note
        )
        INTO v_item
        FROM public.problems pr
        WHERE pr.id = v_target_uuid
          AND coalesce(pr.visibility, 'public') = 'public'
          AND pr.status = 'published'
          AND upper(pr.code) NOT LIKE 'CNT-%'
          AND (
            pr.author_id = p_profile_id
            OR EXISTS (
              SELECT 1
              FROM public.submissions s
              WHERE s.user_id = p_profile_id
                AND s.problem_id = pr.id
            )
          );

        IF v_item IS NOT NULL THEN
          v_resolved := v_resolved || jsonb_build_array(v_item);
        END IF;

      ELSIF v_pin_type = 'contest_result' THEN
        BEGIN
          v_target_uuid := (v_elem->>'contest_id')::uuid;
        EXCEPTION WHEN OTHERS THEN
          CONTINUE;
        END;

        SELECT jsonb_build_object(
          'type', 'contest_result',
          'contest_id', c.id,
          'slug', c.slug,
          'title_id', c.title_id,
          'title_en', c.title_en,
          'rank', coalesce(
            (
              SELECT rh.rank
              FROM public.rating_history rh
              WHERE rh.contest_id = c.id AND rh.user_id = p_profile_id
              ORDER BY rh.created_at DESC
              LIMIT 1
            ),
            (
              SELECT (1 + count(*))::integer
              FROM public.contest_participants other_cp
              WHERE other_cp.contest_id = c.id
                AND (
                  other_cp.total_score > cp.total_score
                  OR (other_cp.total_score = cp.total_score AND other_cp.penalty_minutes < cp.penalty_minutes)
                )
            )
          ),
          'score', cp.total_score,
          'participant_count', (
            SELECT count(*)::integer
            FROM public.contest_participants all_cp
            WHERE all_cp.contest_id = c.id
          ),
          'note', v_note
        )
        INTO v_item
        FROM public.contests c
        JOIN public.contest_participants cp
          ON cp.contest_id = c.id
         AND cp.user_id = p_profile_id
        WHERE c.id = v_target_uuid
          AND (c.ends_at < now() OR cp.finished_at IS NOT NULL);

        IF v_item IS NOT NULL THEN
          v_resolved := v_resolved || jsonb_build_array(v_item);
        END IF;
      END IF;
    END LOOP;
  END IF;

  IF jsonb_array_length(v_resolved) > 0 THEN
    RETURN jsonb_build_object('is_fallback', false, 'items', v_resolved);
  END IF;

  -- Fallback: up to 2 recent public items (latest authored + latest solved)
  SELECT
    pr.id,
    jsonb_build_object(
      'type', 'problem',
      'id', pr.id,
      'code', pr.code,
      'title_id', coalesce(nullif(trim(pr.statements->'id'->>'title'), ''), nullif(trim(pr.statements->'en'->>'title'), ''), pr.code),
      'title_en', coalesce(nullif(trim(pr.statements->'en'->>'title'), ''), nullif(trim(pr.statements->'id'->>'title'), ''), pr.code),
      'domain', pr.domain,
      'rating', pr.rating,
      'relation', 'authored',
      'note', ''
    )
  INTO v_first_fallback_id, v_item
  FROM public.problems pr
  WHERE pr.author_id = p_profile_id
    AND coalesce(pr.visibility, 'public') = 'public'
    AND pr.status = 'published'
    AND upper(pr.code) NOT LIKE 'CNT-%'
  ORDER BY pr.created_at DESC
  LIMIT 1;

  IF v_item IS NOT NULL THEN
    v_fallback := v_fallback || jsonb_build_array(v_item);
  END IF;

  v_item := NULL;
  SELECT jsonb_build_object(
    'type', 'problem',
    'id', pr.id,
    'code', pr.code,
    'title_id', coalesce(nullif(trim(pr.statements->'id'->>'title'), ''), nullif(trim(pr.statements->'en'->>'title'), ''), pr.code),
    'title_en', coalesce(nullif(trim(pr.statements->'en'->>'title'), ''), nullif(trim(pr.statements->'id'->>'title'), ''), pr.code),
    'domain', pr.domain,
    'rating', pr.rating,
    'relation', 'solved',
    'note', ''
  )
  INTO v_item
  FROM public.submissions s
  JOIN public.problems pr ON pr.id = s.problem_id
  WHERE s.user_id = p_profile_id
    AND (s.verdict = 'AC' OR s.is_correct = true OR s.status = 'solved')
    AND coalesce(pr.visibility, 'public') = 'public'
    AND pr.status = 'published'
    AND upper(pr.code) NOT LIKE 'CNT-%'
    AND (v_first_fallback_id IS NULL OR pr.id <> v_first_fallback_id)
  ORDER BY s.created_at DESC
  LIMIT 1;

  IF v_item IS NOT NULL THEN
    v_fallback := v_fallback || jsonb_build_array(v_item);
  END IF;

  RETURN jsonb_build_object('is_fallback', true, 'items', v_fallback);
END;
$$;

-- 4B. Paginated Public Authored Problems (safe CASE sort allowlist)
CREATE OR REPLACE FUNCTION public.get_public_profile_authored(
  p_profile_id uuid,
  p_sort text DEFAULT 'newest',
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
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
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id,
    p.code,
    coalesce(nullif(trim(p.statements->'id'->>'title'), ''), nullif(trim(p.statements->'en'->>'title'), ''), p.code) AS title_id,
    coalesce(nullif(trim(p.statements->'en'->>'title'), ''), nullif(trim(p.statements->'id'->>'title'), ''), p.code) AS title_en,
    p.domain,
    p.format AS type,
    coalesce(p.question_format, 'standard') AS question_format,
    p.rating,
    (coalesce(p.is_official, false) OR coalesce(p.problem_source, 'community') = 'official') AS is_official,
    coalesce(ps.solved, 0)::integer AS solved_count,
    p.created_at
  FROM public.problems p
  LEFT JOIN public.problem_stats ps ON ps.problem_id = p.id
  WHERE p.author_id = p_profile_id
    AND coalesce(p.visibility, 'public') = 'public'
    AND p.status = 'published'
    AND upper(p.code) NOT LIKE 'CNT-%'
  ORDER BY
    CASE WHEN p_sort = 'rating' THEN p.rating END DESC NULLS LAST,
    CASE WHEN p_sort = 'solved' THEN coalesce(ps.solved, 0) END DESC NULLS LAST,
    p.created_at DESC
  LIMIT LEAST(GREATEST(coalesce(p_limit, 20), 1), 25)
  OFFSET GREATEST(coalesce(p_offset, 0), 0);
$$;

-- 4C. Paginated Distinct Public Solved Problems (zero private payload / essay leaks)
CREATE OR REPLACE FUNCTION public.get_public_profile_solved(
  p_profile_id uuid,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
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
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH first_solves AS (
    SELECT DISTINCT ON (s.problem_id)
      s.problem_id,
      p.code,
      coalesce(nullif(trim(p.statements->'id'->>'title'), ''), nullif(trim(p.statements->'en'->>'title'), ''), p.code) AS title_id,
      coalesce(nullif(trim(p.statements->'en'->>'title'), ''), nullif(trim(p.statements->'id'->>'title'), ''), p.code) AS title_en,
      p.domain,
      coalesce(p.question_format, 'standard') AS question_format,
      p.rating,
      s.created_at AS solved_at,
      (coalesce(s.attempt_number, 1) = 1) AS is_first_try,
      s.correct_count,
      s.total_count,
      s.score_ratio
    FROM public.submissions s
    JOIN public.problems p ON p.id = s.problem_id
    WHERE s.user_id = p_profile_id
      AND (s.verdict = 'AC' OR s.is_correct = true OR s.status = 'solved')
      AND coalesce(p.visibility, 'public') = 'public'
      AND p.status = 'published'
      AND upper(p.code) NOT LIKE 'CNT-%'
    ORDER BY s.problem_id, s.created_at ASC
  )
  SELECT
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
  FROM first_solves fs
  ORDER BY fs.solved_at DESC
  LIMIT LEAST(GREATEST(coalesce(p_limit, 20), 1), 25)
  OFFSET GREATEST(coalesce(p_offset, 0), 0);
$$;

-- 4D. Dynamically Derived Public Milestones (zero new tables)
CREATE OR REPLACE FUNCTION public.get_public_profile_milestones(
  p_profile_id uuid,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  event_type text,
  ref_id uuid,
  ref_code text,
  title_id text,
  title_en text,
  numeric_value integer,
  secondary_value integer,
  occurred_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH distinct_public_solves AS (
    SELECT
      s.problem_id,
      min(s.created_at) AS first_solved_at
    FROM public.submissions s
    JOIN public.problems p ON p.id = s.problem_id
    WHERE s.user_id = p_profile_id
      AND (s.verdict = 'AC' OR s.is_correct = true OR s.status = 'solved')
      AND coalesce(p.visibility, 'public') = 'public'
      AND p.status = 'published'
      AND upper(p.code) NOT LIKE 'CNT-%'
    GROUP BY s.problem_id
  ),
  numbered_solves AS (
    SELECT
      problem_id,
      first_solved_at,
      row_number() OVER (ORDER BY first_solved_at ASC, problem_id ASC)::integer AS solve_num
    FROM distinct_public_solves
  ),
  first_rated AS (
    SELECT
      ev.ref_id,
      ev.ref_code,
      ev.title_id,
      ev.title_en,
      ev.delta AS numeric_value,
      ev.occurred_at
    FROM (
      SELECT
        s.problem_id AS ref_id,
        p.code AS ref_code,
        coalesce(nullif(trim(p.statements->'id'->>'title'), ''), p.code) AS title_id,
        coalesce(nullif(trim(p.statements->'en'->>'title'), ''), p.code) AS title_en,
        s.rating_delta::integer AS delta,
        s.created_at AS occurred_at
      FROM public.submissions s
      JOIN public.problems p ON p.id = s.problem_id
      WHERE s.user_id = p_profile_id
        AND s.rating_delta IS NOT NULL
        AND s.rating_delta <> 0
        AND coalesce(p.visibility, 'public') = 'public'
        AND p.status = 'published'
        AND upper(p.code) NOT LIKE 'CNT-%'
      UNION ALL
      SELECT
        rh.contest_id AS ref_id,
        coalesce(c.slug, '') AS ref_code,
        coalesce(c.title_id, rh.contest_title) AS title_id,
        coalesce(c.title_en, rh.contest_title) AS title_en,
        (rh.new_rating - rh.old_rating)::integer AS delta,
        rh.created_at AS occurred_at
      FROM public.rating_history rh
      LEFT JOIN public.contests c ON c.id = rh.contest_id
      WHERE rh.user_id = p_profile_id
        AND (rh.new_rating - rh.old_rating) <> 0
    ) ev
    ORDER BY ev.occurred_at ASC
    LIMIT 1
  ),
  all_events AS (
    -- 1. Published public problems authored by this user
    SELECT
      'published_problem'::text AS event_type,
      p.id AS ref_id,
      p.code AS ref_code,
      coalesce(nullif(trim(p.statements->'id'->>'title'), ''), nullif(trim(p.statements->'en'->>'title'), ''), p.code) AS title_id,
      coalesce(nullif(trim(p.statements->'en'->>'title'), ''), nullif(trim(p.statements->'id'->>'title'), ''), p.code) AS title_en,
      p.rating::integer AS numeric_value,
      NULL::integer AS secondary_value,
      p.created_at AS occurred_at
    FROM public.problems p
    WHERE p.author_id = p_profile_id
      AND coalesce(p.visibility, 'public') = 'public'
      AND p.status = 'published'
      AND upper(p.code) NOT LIKE 'CNT-%'

    UNION ALL

    -- 2. First rated attempt
    SELECT
      'first_rated_attempt'::text AS event_type,
      fr.ref_id,
      fr.ref_code,
      fr.title_id,
      fr.title_en,
      fr.numeric_value,
      NULL::integer AS secondary_value,
      fr.occurred_at
    FROM first_rated fr

    UNION ALL

    -- 3. Public unique solve count thresholds (1, 5, 10, 25, 50, 100)
    SELECT
      'solved_threshold'::text AS event_type,
      ns.problem_id AS ref_id,
      ''::text AS ref_code,
      ''::text AS title_id,
      ''::text AS title_en,
      ns.solve_num AS numeric_value,
      NULL::integer AS secondary_value,
      ns.first_solved_at AS occurred_at
    FROM numbered_solves ns
    WHERE ns.solve_num IN (1, 5, 10, 25, 50, 100)

    UNION ALL

    -- 4. Completed contests
    SELECT
      'contest_completed'::text AS event_type,
      c.id AS ref_id,
      c.slug AS ref_code,
      c.title_id,
      c.title_en,
      coalesce(
        (
          SELECT rh.rank
          FROM public.rating_history rh
          WHERE rh.contest_id = c.id AND rh.user_id = p_profile_id
          ORDER BY rh.created_at DESC
          LIMIT 1
        ),
        (
          SELECT (1 + count(*))::integer
          FROM public.contest_participants other_cp
          WHERE other_cp.contest_id = c.id
            AND (
              other_cp.total_score > cp.total_score
              OR (other_cp.total_score = cp.total_score AND other_cp.penalty_minutes < cp.penalty_minutes)
            )
        )
      ) AS numeric_value,
      cp.total_score::integer AS secondary_value,
      coalesce(cp.finished_at, c.ends_at) AS occurred_at
    FROM public.contest_participants cp
    JOIN public.contests c ON c.id = cp.contest_id
    WHERE cp.user_id = p_profile_id
      AND (cp.finished_at IS NOT NULL OR c.ends_at < now())
  )
  SELECT
    ae.event_type,
    ae.ref_id,
    ae.ref_code,
    ae.title_id,
    ae.title_en,
    ae.numeric_value,
    ae.secondary_value,
    ae.occurred_at
  FROM all_events ae
  ORDER BY ae.occurred_at DESC
  LIMIT LEAST(GREATEST(coalesce(p_limit, 20), 1), 20);
$$;

REVOKE ALL ON FUNCTION public.get_public_profile_pins_and_fallback(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_public_profile_authored(uuid, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_public_profile_solved(uuid, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_public_profile_milestones(uuid, integer) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.get_public_profile_pins_and_fallback(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_profile_authored(uuid, text, integer, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_profile_solved(uuid, integer, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_profile_milestones(uuid, integer) TO anon, authenticated;
