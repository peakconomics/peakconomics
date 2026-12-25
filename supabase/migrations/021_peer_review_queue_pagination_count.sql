-- Peakconomics Migration 021: Exact Total Count for Paginated Peer Review Queue
--
-- Updates:
--   1. `public.get_peer_review_queue(p_limit integer default 15, p_offset integer default 0)`
--      Adds `total_count bigint` via `count(*) over()` while keeping rows strictly slim
--      (essay bodies and rubrics continue to load lazily via `get_peer_review_submission_detail`).
--   2. `public.get_peer_review_queue_count() returns bigint`
--      Companion count RPC for out-of-range offset clamping and tab badge counts.
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.

DROP FUNCTION IF EXISTS public.get_peer_review_queue(integer);
DROP FUNCTION IF EXISTS public.get_peer_review_queue(integer, integer);

CREATE OR REPLACE FUNCTION public.get_peer_review_queue(
  p_limit integer DEFAULT 15,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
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
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_limit integer := LEAST(50, GREATEST(1, coalesce(p_limit, 15)));
  v_offset integer := GREATEST(0, coalesce(p_offset, 0));
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    s.id AS submission_id,
    p.id AS problem_id,
    p.code AS problem_code,
    coalesce(p.statements -> 'id' ->> 'title', '') AS title_id,
    coalesce(p.statements -> 'en' ->> 'title', '') AS title_en,
    p.domain::text AS domain,
    s.created_at AS submitted_at,
    'Solver #' || upper(substring(md5(s.user_id::text || s.id::text) FROM 1 FOR 4)) AS solver_alias,
    (
      SELECT count(*)::integer
      FROM public.essay_peer_reviews r
      WHERE r.submission_id = s.id
    ) AS existing_review_count,
    count(*) OVER()::bigint AS total_count
  FROM public.submissions s
  JOIN public.problems p ON p.id = s.problem_id
  WHERE s.peer_review_status = 'open'
    AND s.contest_id IS NULL
    AND p.format = 'ESSAY'
    AND p.status = 'published'
    AND coalesce(p.visibility, 'public') <> 'contest_only'
    AND upper(p.code) NOT LIKE 'CNT-%'
    AND s.user_id <> v_uid
    AND NOT EXISTS (
      SELECT 1
      FROM public.essay_peer_reviews r
      WHERE r.submission_id = s.id
        AND r.reviewer_id = v_uid
    )
  ORDER BY s.created_at DESC
  LIMIT v_limit
  OFFSET v_offset;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_peer_review_queue_count()
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_total bigint := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 0;
  END IF;

  SELECT count(*)::bigint
  INTO v_total
  FROM public.submissions s
  JOIN public.problems p ON p.id = s.problem_id
  WHERE s.peer_review_status = 'open'
    AND s.contest_id IS NULL
    AND p.format = 'ESSAY'
    AND p.status = 'published'
    AND coalesce(p.visibility, 'public') <> 'contest_only'
    AND upper(p.code) NOT LIKE 'CNT-%'
    AND s.user_id <> v_uid
    AND NOT EXISTS (
      SELECT 1
      FROM public.essay_peer_reviews r
      WHERE r.submission_id = s.id
        AND r.reviewer_id = v_uid
    );

  RETURN coalesce(v_total, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.get_peer_review_queue(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_peer_review_queue(integer, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_peer_review_queue_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_peer_review_queue_count() TO authenticated, service_role;
