-- Peakconomics Migration 019: Problem Issue Reports & Admin Moderation Queue
--
-- Creates:
--   1. `public.problem_reports` with category/details/status/admin_note constraints
--   2. Partial unique index preventing duplicate open reports per (problem_id, reporter_id)
--   3. Supporting query indexes for admin queue, per-problem status, and hourly rate limiting
--   4. Strict RLS policies (`insert_own`, `select_own_or_admin`, `update_admin`, `delete_admin`)
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT alter `auth.users`, `public.handle_new_user()`, `public.is_admin()`,
-- `public.problem_secrets`, or any existing grading / Elo / contest tables.

CREATE TABLE IF NOT EXISTS public.problem_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  problem_id uuid NOT NULL REFERENCES public.problems(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (
    category IN (
      'typo_or_clarity',
      'broken_latex_or_diagram',
      'disputed_answer_key',
      'other'
    )
  ),
  details text NOT NULL CHECK (char_length(trim(details)) BETWEEN 10 AND 500),
  status text NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'resolved', 'dismissed')
  ),
  admin_note text CHECK (admin_note IS NULL OR char_length(trim(admin_note)) <= 500),
  resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

-- Anti-spam partial unique index: at most 1 open report per user per problem
CREATE UNIQUE INDEX IF NOT EXISTS idx_problem_reports_one_open_per_user
  ON public.problem_reports (problem_id, reporter_id)
  WHERE status = 'open';

-- Admin queue & rate-limit indexes
CREATE INDEX IF NOT EXISTS idx_problem_reports_status_created
  ON public.problem_reports (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_problem_reports_problem_status
  ON public.problem_reports (problem_id, status);

CREATE INDEX IF NOT EXISTS idx_problem_reports_reporter_created
  ON public.problem_reports (reporter_id, created_at DESC);

-- Enable Row Level Security and tighten table grants
ALTER TABLE public.problem_reports ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.problem_reports FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.problem_reports TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.problem_reports TO service_role;

DROP POLICY IF EXISTS problem_reports_insert_own ON public.problem_reports;
CREATE POLICY problem_reports_insert_own ON public.problem_reports
  FOR INSERT TO authenticated
  WITH CHECK (reporter_id = auth.uid());

DROP POLICY IF EXISTS problem_reports_select_own_or_admin ON public.problem_reports;
CREATE POLICY problem_reports_select_own_or_admin ON public.problem_reports
  FOR SELECT TO authenticated
  USING (reporter_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS problem_reports_update_admin ON public.problem_reports;
CREATE POLICY problem_reports_update_admin ON public.problem_reports
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS problem_reports_delete_admin ON public.problem_reports;
CREATE POLICY problem_reports_delete_admin ON public.problem_reports
  FOR DELETE TO authenticated
  USING (public.is_admin());
