import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import { getPublicSupabaseClient } from '@/lib/supabase/public';
import { normalizeStatementsMap } from '@/lib/i18n/localized';
import { getJakartaDateString } from '@/lib/daily-matcher';
import { UUID_RE } from '@/lib/problem-reports';

export interface PublicProblemMetaRow {
  id: string;
  code: string;
  title_en: string;
  title_id: string;
  statement_en: string;
  statement_id: string;
  domain: string;
  format: string;
  question_format: string | null;
  rating: number;
  is_official: boolean;
  is_contest_only?: boolean;
  is_released?: boolean;
  visibility: string | null;
  status: string | null;
}

export interface PublicContestMetaRow {
  id: string;
  slug: string;
  title_en: string;
  title_id: string;
  description_en: string;
  description_id: string;
  duration_minutes: number;
  schedule_mode: string | null;
  starts_at: string | null;
  rated: boolean;
}

export interface PublicDailyMetaRow {
  edition_date: string;
  theme_en: string | null;
}

async function fetchPublicProblemMetaRaw(
  codeOrId: string
): Promise<PublicProblemMetaRow | null> {
  const supabase = getPublicSupabaseClient();
  if (!supabase || !codeOrId.trim()) return null;

  const isUuid = UUID_RE.test(codeOrId);
  const cols =
    'id, code, domain, format, question_format, rating, is_official, is_contest_only, is_released, problem_source, visibility, status, statements';

  let query = supabase.from('problems_public').select(cols);
  query = isUuid ? query.eq('id', codeOrId) : query.eq('code', codeOrId);

  let { data, error } = await query.maybeSingle();
  if (error && /is_contest_only|is_released|is_official|problems_public/i.test(error.message)) {
    let fallback = supabase
      .from('problems_public')
      .select('id, code, domain, format, question_format, rating, problem_source, visibility, status, statements');
    fallback = isUuid ? fallback.eq('id', codeOrId) : fallback.eq('code', codeOrId);
    const fbRes = await fallback.maybeSingle();
    data = fbRes.data as typeof data;
    error = fbRes.error;
  }

  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  const stmts = normalizeStatementsMap(
    row.statements as Parameters<typeof normalizeStatementsMap>[0]
  );

  return {
    id: String(row.id ?? ''),
    code: String(row.code ?? codeOrId),
    title_en: stmts.en.title || '',
    title_id: stmts.id.title || '',
    statement_en: stmts.en.body || '',
    statement_id: stmts.id.body || '',
    domain: String(row.domain ?? 'microeconomics'),
    format: String(row.format ?? 'MCQ'),
    question_format:
      typeof row.question_format === 'string' ? row.question_format : null,
    rating:
      typeof row.rating === 'number' && Number.isFinite(row.rating) ? row.rating : 1200,
    is_official:
      typeof row.is_official === 'boolean'
        ? row.is_official
        : row.problem_source === 'official',
    is_contest_only: typeof row.is_contest_only === 'boolean' ? row.is_contest_only : undefined,
    is_released: typeof row.is_released === 'boolean' ? row.is_released : undefined,
    visibility: typeof row.visibility === 'string' ? row.visibility : 'public',
    status: typeof row.status === 'string' ? row.status : null,
  };
}

const getCachedPublicProblemMetaInner = unstable_cache(
  fetchPublicProblemMetaRaw,
  ['peak-og-problem-meta-v1'],
  { revalidate: 300 }
);

export const getCachedPublicProblemMeta = cache(async (codeOrId: string) =>
  getCachedPublicProblemMetaInner(codeOrId)
);

async function fetchPublicContestMetaRaw(
  slugOrId: string
): Promise<PublicContestMetaRow | null> {
  const supabase = getPublicSupabaseClient();
  if (!supabase || !slugOrId.trim()) return null;

  const isUuid = UUID_RE.test(slugOrId);
  const cols =
    'id, slug, title_en, title_id, description_en, description_id, duration_minutes, schedule_mode, starts_at, rated';

  let query = supabase.from('contests').select(cols);
  query = isUuid ? query.eq('id', slugOrId) : query.eq('slug', slugOrId);

  const { data, error } = await query.maybeSingle();
  if (error || !data) return null;
  const row = data as Record<string, unknown>;

  return {
    id: String(row.id ?? ''),
    slug: String(row.slug ?? slugOrId),
    title_en: typeof row.title_en === 'string' ? row.title_en : '',
    title_id: typeof row.title_id === 'string' ? row.title_id : '',
    description_en: typeof row.description_en === 'string' ? row.description_en : '',
    description_id: typeof row.description_id === 'string' ? row.description_id : '',
    duration_minutes:
      typeof row.duration_minutes === 'number' && Number.isFinite(row.duration_minutes)
        ? row.duration_minutes
        : 60,
    schedule_mode:
      typeof row.schedule_mode === 'string' ? row.schedule_mode : 'synchronized',
    starts_at: typeof row.starts_at === 'string' ? row.starts_at : null,
    rated: Boolean(row.rated),
  };
}

const getCachedPublicContestMetaInner = unstable_cache(
  fetchPublicContestMetaRaw,
  ['peak-og-contest-meta-v1'],
  { revalidate: 300 }
);

export const getCachedPublicContestMeta = cache(async (slugOrId: string) =>
  getCachedPublicContestMetaInner(slugOrId)
);

async function fetchPublicDailyMetaRaw(): Promise<PublicDailyMetaRow> {
  const fallbackDate = getJakartaDateString();
  const supabase = getPublicSupabaseClient();
  if (!supabase) {
    return { edition_date: fallbackDate, theme_en: null };
  }

  const { data, error } = await supabase
    .from('daily_puzzles')
    .select('puzzle_date, theme_en')
    .lte('puzzle_date', fallbackDate)
    .order('puzzle_date', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    return { edition_date: fallbackDate, theme_en: null };
  }

  const row = data as { puzzle_date?: string; theme_en?: string | null };
  return {
    edition_date:
      typeof row.puzzle_date === 'string' && row.puzzle_date.trim()
        ? row.puzzle_date.trim()
        : fallbackDate,
    theme_en: typeof row.theme_en === 'string' ? row.theme_en : null,
  };
}

const getCachedPublicDailyMetaInner = unstable_cache(
  fetchPublicDailyMetaRaw,
  ['peak-og-daily-meta-v1'],
  { revalidate: 600 }
);

export const getCachedPublicDailyMeta = cache(async () =>
  getCachedPublicDailyMetaInner()
);
