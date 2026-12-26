-- Peakconomics Migration 024: Clean Up Code-Placeholder Problem Titles
--
-- On `public.problems`, bilingual titles live inside the `statements` JSONB column at
-- `statements -> 'id' ->> 'title'` and `statements -> 'en' ->> 'title'`.
--
-- This idempotent migration clears any title value that is blank or matches `problems.code`
-- (case-insensitively, including alphanumeric codes like `PKO-AXEL` and decimal codes like
-- `PKO-0.0000034`) ONLY when the opposite language holds a real non-code title.
--
-- Uses transaction-scoped `peak.system_update = 'on'` honored by `public.enforce_problem_edit_lock()`
-- so existing locked problems with submissions are cleaned safely WITHOUT disabling or weakening
-- the post-submission edit-lock trigger.
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.

BEGIN;

SELECT set_config('peak.system_update', 'on', true);

-- 1. Clear placeholder/blank Indonesian title when English holds a real non-code title
UPDATE public.problems
SET statements = jsonb_set(
  coalesce(statements, '{}'::jsonb),
  '{id,title}',
  '""'::jsonb,
  true
)
WHERE (statements -> 'id' ? 'title')
  AND (
    btrim(coalesce(statements -> 'id' ->> 'title', '')) = ''
    OR upper(btrim(coalesce(statements -> 'id' ->> 'title', ''))) = upper(btrim(code))
  )
  AND nullif(btrim(coalesce(statements -> 'en' ->> 'title', '')), '') IS NOT NULL
  AND upper(btrim(statements -> 'en' ->> 'title')) <> upper(btrim(code));

-- 2. Clear placeholder/blank English title when Indonesian holds a real non-code title
UPDATE public.problems
SET statements = jsonb_set(
  coalesce(statements, '{}'::jsonb),
  '{en,title}',
  '""'::jsonb,
  true
)
WHERE (statements -> 'en' ? 'title')
  AND (
    btrim(coalesce(statements -> 'en' ->> 'title', '')) = ''
    OR upper(btrim(coalesce(statements -> 'en' ->> 'title', ''))) = upper(btrim(code))
  )
  AND nullif(btrim(coalesce(statements -> 'id' ->> 'title', '')), '') IS NOT NULL
  AND upper(btrim(statements -> 'id' ->> 'title')) <> upper(btrim(code));

COMMIT;

-- ============================================================================
-- Read-Only Diagnostic Query (run manually in Supabase SQL Editor if desired)
-- Lists any problems where BOTH Indonesian and English titles are null, blank,
-- or equal to `code`, so an admin can assign real titles manually:
-- ============================================================================
-- SELECT
--   id,
--   code,
--   status,
--   visibility,
--   statements -> 'id' ->> 'title' AS title_id,
--   statements -> 'en' ->> 'title' AS title_en,
--   created_at
-- FROM public.problems
-- WHERE (
--   nullif(btrim(coalesce(statements -> 'id' ->> 'title', '')), '') IS NULL
--   OR upper(btrim(statements -> 'id' ->> 'title')) = upper(btrim(code))
-- )
-- AND (
--   nullif(btrim(coalesce(statements -> 'en' ->> 'title', '')), '') IS NULL
--   OR upper(btrim(statements -> 'en' ->> 'title')) = upper(btrim(code))
-- )
-- ORDER BY created_at DESC;
