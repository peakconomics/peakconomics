-- Peakconomics Migration 022: Customizable Announcements Bar, Publisher Avatar Byline & Dispatch Management
--
-- Adds category, accent tone, pin flag, optional paired CTA button, expiry timestamp,
-- optional Indonesian title/body overrides, updated_at tracking, and admin RLS policies
-- to `public.announcements`, while keeping all existing rows intact.
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.

-- 1. Add customization columns idempotently (preserve existing rows cleanly)
DO $$
DECLARE
  v_had_updated_at boolean;
  v_had_is_pinned boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'announcements'
      AND column_name = 'updated_at'
  ) INTO v_had_updated_at;

  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'announcements'
      AND column_name = 'is_pinned'
  ) INTO v_had_is_pinned;

  ALTER TABLE public.announcements
    ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'general',
    ADD COLUMN IF NOT EXISTS accent_tone text NOT NULL DEFAULT 'default',
    ADD COLUMN IF NOT EXISTS is_pinned boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS cta_label text,
    ADD COLUMN IF NOT EXISTS cta_url text,
    ADD COLUMN IF NOT EXISTS expires_at timestamptz,
    ADD COLUMN IF NOT EXISTS title_id text,
    ADD COLUMN IF NOT EXISTS body_id text,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

  -- Sync legacy `pinned` column into `is_pinned` on first migration run
  IF NOT v_had_is_pinned AND EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'announcements'
      AND column_name = 'pinned'
  ) THEN
    UPDATE public.announcements
    SET is_pinned = true
    WHERE pinned = true AND is_pinned = false;
  END IF;

  -- Backfill `updated_at = created_at` on first run so existing posts do not falsely show "(edited)"
  IF NOT v_had_updated_at THEN
    UPDATE public.announcements
    SET updated_at = created_at;
  END IF;
END
$$;

-- 2. Allow optional empty/null body notes and preserve historical posts if an author is deleted
ALTER TABLE public.announcements
  ALTER COLUMN body DROP NOT NULL,
  ALTER COLUMN body SET DEFAULT NULL,
  ALTER COLUMN author_id DROP NOT NULL;

DO $$
DECLARE
  v_fk_name text;
BEGIN
  FOR v_fk_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.announcements'::regclass
      AND c.contype = 'f'
      AND a.attname = 'author_id'
  LOOP
    EXECUTE format('ALTER TABLE public.announcements DROP CONSTRAINT IF EXISTS %I', v_fk_name);
  END LOOP;
END
$$;

ALTER TABLE public.announcements
  ADD CONSTRAINT announcements_author_id_fkey
    FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 3. Guard any legacy strings before applying strict length constraints
UPDATE public.announcements
SET title = left(trim(title), 90)
WHERE char_length(trim(title)) > 90;

UPDATE public.announcements
SET body = left(body, 1000)
WHERE body IS NOT NULL AND char_length(body) > 1000;

-- 4. Recreate named CHECK constraints idempotently
ALTER TABLE public.announcements
  DROP CONSTRAINT IF EXISTS announcements_category_check,
  DROP CONSTRAINT IF EXISTS announcements_accent_tone_check,
  DROP CONSTRAINT IF EXISTS announcements_title_len_check,
  DROP CONSTRAINT IF EXISTS announcements_body_len_check,
  DROP CONSTRAINT IF EXISTS announcements_title_id_len_check,
  DROP CONSTRAINT IF EXISTS announcements_body_id_len_check,
  DROP CONSTRAINT IF EXISTS announcements_cta_label_len_check,
  DROP CONSTRAINT IF EXISTS announcements_cta_url_check,
  DROP CONSTRAINT IF EXISTS announcements_cta_pair_check;

ALTER TABLE public.announcements
  ADD CONSTRAINT announcements_category_check
    CHECK (category IN ('general', 'update', 'contest', 'maintenance', 'community')),
  ADD CONSTRAINT announcements_accent_tone_check
    CHECK (accent_tone IN ('default', 'olive', 'brass', 'oxblood')),
  ADD CONSTRAINT announcements_title_len_check
    CHECK (char_length(trim(title)) BETWEEN 1 AND 90),
  ADD CONSTRAINT announcements_body_len_check
    CHECK (body IS NULL OR char_length(body) <= 1000),
  ADD CONSTRAINT announcements_title_id_len_check
    CHECK (title_id IS NULL OR char_length(trim(title_id)) <= 90),
  ADD CONSTRAINT announcements_body_id_len_check
    CHECK (body_id IS NULL OR char_length(trim(body_id)) <= 1000),
  ADD CONSTRAINT announcements_cta_label_len_check
    CHECK (cta_label IS NULL OR (char_length(trim(cta_label)) BETWEEN 1 AND 32)),
  ADD CONSTRAINT announcements_cta_url_check
    CHECK (
      cta_url IS NULL
      OR (
        char_length(cta_url) <= 200
        AND (
          cta_url ~ '^https://[^[:space:]]+\.[^[:space:]]+$'
          OR cta_url = '/'
          OR cta_url ~ '^/[^/][^[:space:]]*$'
        )
      )
    ),
  ADD CONSTRAINT announcements_cta_pair_check
    CHECK (
      (cta_label IS NULL AND cta_url IS NULL)
      OR (cta_label IS NOT NULL AND cta_url IS NOT NULL)
    );

-- 5. Index for fast homepage reads (pinned first, then newest)
CREATE INDEX IF NOT EXISTS idx_announcements_pin_created
  ON public.announcements (is_pinned DESC, created_at DESC);

-- 6. Row Level Security (drop legacy + new names idempotently, then recreate)
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS announcements_select ON public.announcements;
DROP POLICY IF EXISTS announcements_insert ON public.announcements;
DROP POLICY IF EXISTS announcements_update ON public.announcements;
DROP POLICY IF EXISTS announcements_delete ON public.announcements;
DROP POLICY IF EXISTS announcements_select_public_or_admin ON public.announcements;
DROP POLICY IF EXISTS announcements_insert_admin ON public.announcements;
DROP POLICY IF EXISTS announcements_update_admin ON public.announcements;
DROP POLICY IF EXISTS announcements_delete_admin ON public.announcements;

CREATE POLICY announcements_select_public_or_admin
  ON public.announcements
  FOR SELECT
  USING (expires_at IS NULL OR expires_at > now() OR public.is_admin());

CREATE POLICY announcements_insert_admin
  ON public.announcements
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY announcements_update_admin
  ON public.announcements
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY announcements_delete_admin
  ON public.announcements
  FOR DELETE
  TO authenticated
  USING (public.is_admin());
