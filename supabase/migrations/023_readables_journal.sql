-- Peakconomics Migration 023: Zero-Storage Articles, Concept Guides & PDFs Journal Hub
--
-- Creates `public.readables` for bilingual economics articles, concept guides, and external
-- HTTPS PDF resources (zero Supabase Storage binaries), with strict URL/JSONB guards,
-- covering indexes, `updated_at` trigger, and admin-only write RLS policies.
--
-- Canonical domains match `public.problems.domain` (`microeconomics`, `macroeconomics`,
-- `financial_literacy`, `international`, `mathematical_economics`) plus `general`.
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.

CREATE TABLE IF NOT EXISTS public.readables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE NOT NULL CHECK (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    AND char_length(slug) BETWEEN 3 AND 100
    AND slug NOT IN ('new', 'edit', 'admin', 'api', 'trillion', 'daily')
  ),
  content_type text NOT NULL CHECK (
    content_type IN ('article', 'pdf', 'guide')
  ),
  title_id text NOT NULL CHECK (char_length(trim(title_id)) BETWEEN 1 AND 120),
  title_en text NOT NULL CHECK (char_length(trim(title_en)) BETWEEN 1 AND 120),
  excerpt_id text NOT NULL CHECK (char_length(trim(excerpt_id)) BETWEEN 1 AND 240),
  excerpt_en text NOT NULL CHECK (char_length(trim(excerpt_en)) BETWEEN 1 AND 240),
  body_id text CHECK (body_id IS NULL OR char_length(body_id) <= 100000),
  body_en text CHECK (body_en IS NULL OR char_length(body_en) <= 100000),
  domain text NOT NULL CHECK (
    domain IN (
      'microeconomics',
      'macroeconomics',
      'financial_literacy',
      'international',
      'mathematical_economics',
      'general'
    )
  ),
  reading_minutes integer NOT NULL DEFAULT 5 CHECK (reading_minutes BETWEEN 1 AND 180),
  external_url text CHECK (
    external_url IS NULL
    OR (
      char_length(external_url) <= 500
      AND external_url ~ '^https://[^[:space:]]+\.[^[:space:]]+$'
      AND external_url !~* '^https://(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[0-1])\.|0\.0\.0\.0|\[::1\])'
    )
  ),
  source_label text CHECK (source_label IS NULL OR char_length(trim(source_label)) <= 60),
  file_meta text CHECK (file_meta IS NULL OR char_length(trim(file_meta)) <= 40),
  diagram_config jsonb CHECK (
    diagram_config IS NULL
    OR (
      jsonb_typeof(diagram_config) = 'object'
      AND pg_column_size(diagram_config) <= 16384
    )
  ),
  related_problem_codes text[] NOT NULL DEFAULT '{}' CHECK (
    cardinality(related_problem_codes) <= 3
  ),
  author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  author_display text CHECK (author_display IS NULL OR char_length(trim(author_display)) <= 80),
  is_featured boolean NOT NULL DEFAULT false,
  is_published boolean NOT NULL DEFAULT true,
  published_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT readables_pdf_requires_url CHECK (
    content_type <> 'pdf' OR external_url IS NOT NULL
  )
);

-- Indexes for fast Homepage featured lookup and catalog filtering
CREATE INDEX IF NOT EXISTS idx_readables_featured_published
  ON public.readables (is_published, is_featured DESC, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_readables_domain_type_published
  ON public.readables (domain, content_type, published_at DESC)
  WHERE is_published = true;

-- Idempotent BEFORE UPDATE updated_at trigger
CREATE OR REPLACE FUNCTION public.set_readables_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_readables_updated_at ON public.readables;
CREATE TRIGGER trg_readables_updated_at
  BEFORE UPDATE ON public.readables
  FOR EACH ROW
  EXECUTE FUNCTION public.set_readables_updated_at();

-- Row Level Security
ALTER TABLE public.readables ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS readables_select_published_or_admin ON public.readables;
DROP POLICY IF EXISTS readables_insert_admin ON public.readables;
DROP POLICY IF EXISTS readables_update_admin ON public.readables;
DROP POLICY IF EXISTS readables_delete_admin ON public.readables;

CREATE POLICY readables_select_published_or_admin
  ON public.readables
  FOR SELECT
  USING (is_published = true OR public.is_admin());

CREATE POLICY readables_insert_admin
  ON public.readables
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY readables_update_admin
  ON public.readables
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY readables_delete_admin
  ON public.readables
  FOR DELETE
  TO authenticated
  USING (public.is_admin());
