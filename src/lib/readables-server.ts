import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { getPublicSupabaseClient } from '@/lib/supabase/public';
import { getServiceClient } from '@/lib/supabase/service';
import {
  READABLE_DETAIL_COLUMNS,
  READABLE_LIST_COLUMNS,
} from '@/lib/supabase/columns';
import { normalizeStatementsMap } from '@/lib/i18n/localized';
import { normalizePublicDomain } from '@/lib/domains';
import { isOfficialProblem } from '@/lib/problems-api';
import { validateAndNormalizePdfUrl } from '@/lib/pdf-url';
import {
  normalizeReadableDomain,
  type ReadableContentType,
  type ReadableDetail,
  type ReadableListItem,
} from '@/lib/readables';
import type { ProblemFormat, QuestionFormat } from '@/lib/types';

export interface RelatedPublicProblem {
  id: string;
  code: string;
  title_id: string;
  title_en: string;
  domain: string;
  format: ProblemFormat;
  question_format: QuestionFormat | null;
  rating: number;
  is_official: boolean;
}

function normalizeProblemFormat(raw: unknown): ProblemFormat {
  if (raw === 'MCQ' || raw === 'NUMERIC' || raw === 'JOURNAL' || raw === 'ESSAY') {
    return raw;
  }
  return 'MCQ';
}

function normalizeQuestionFormat(raw: unknown): QuestionFormat | null {
  if (
    raw === 'standard' ||
    raw === 'sebab_akibat' ||
    raw === 'kompleks_1234' ||
    raw === 'kompleks_bs' ||
    raw === 'case_analysis' ||
    raw === 'derivation'
  ) {
    return raw;
  }
  return null;
}

export async function requireReadableAdmin(): Promise<
  | { ok: true; userId: string; service: SupabaseClient }
  | { ok: false; status: 401 | 403 | 503; error: string; message_en: string; message_id: string }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      ok: false,
      status: 401,
      error: 'UNAUTHENTICATED',
      message_en: 'You must be signed in to manage Journal readables.',
      message_id: 'Anda harus masuk untuk mengelola bacaan Jurnal.',
    };
  }

  const service = getServiceClient();
  if (!service) {
    return {
      ok: false,
      status: 503,
      error: 'SERVICE_UNAVAILABLE',
      message_en: 'Service client is not configured.',
      message_id: 'Layanan server belum dikonfigurasi.',
    };
  }

  const { data: prof } = await service
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!prof || prof.role !== 'admin') {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message_en: 'Admin privileges are required to publish or edit readables.',
      message_id: 'Hak akses admin diperlukan untuk menerbitkan atau mengedit bacaan.',
    };
  }

  return { ok: true, userId: user.id, service };
}

export async function detectReadableAdminSilently(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return false;

    const service = getServiceClient();
    if (service) {
      const { data: prof } = await service
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();
      return prof?.role === 'admin';
    }

    const { data: ownProf } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    return ownProf?.role === 'admin';
  } catch {
    return false;
  }
}

export function normalizeReadableListRow(row: Record<string, unknown>): ReadableListItem {
  const ct = row.content_type;
  const content_type: ReadableContentType =
    ct === 'pdf' || ct === 'guide' ? ct : 'article';

  return {
    id: String(row.id ?? ''),
    slug: String(row.slug ?? ''),
    content_type,
    title_id: String(row.title_id ?? ''),
    title_en: String(row.title_en ?? ''),
    excerpt_id: String(row.excerpt_id ?? ''),
    excerpt_en: String(row.excerpt_en ?? ''),
    domain: normalizeReadableDomain(row.domain),
    reading_minutes:
      typeof row.reading_minutes === 'number' && Number.isFinite(row.reading_minutes)
        ? Math.max(1, Math.min(180, Math.round(row.reading_minutes)))
        : 5,
    source_label: typeof row.source_label === 'string' && row.source_label.trim() ? row.source_label : null,
    file_meta: typeof row.file_meta === 'string' && row.file_meta.trim() ? row.file_meta : null,
    author_display:
      typeof row.author_display === 'string' && row.author_display.trim()
        ? row.author_display
        : null,
    is_featured: Boolean(row.is_featured),
    is_published: Boolean(row.is_published),
    published_at: String(row.published_at ?? new Date().toISOString()),
    updated_at: String(row.updated_at ?? row.published_at ?? new Date().toISOString()),
  };
}

export function normalizeReadableDetailRow(row: Record<string, unknown>): ReadableDetail {
  const base = normalizeReadableListRow(row);
  const externalUrl =
    typeof row.external_url === 'string' && row.external_url.trim() ? row.external_url.trim() : null;

  let normalizedPdf: ReadableDetail['normalizedPdf'] = null;
  if (base.content_type === 'pdf' && externalUrl) {
    const res = validateAndNormalizePdfUrl(externalUrl);
    if (res.valid) {
      normalizedPdf = res;
    }
  }

  const rawCodes = Array.isArray(row.related_problem_codes) ? row.related_problem_codes : [];
  const related_problem_codes = rawCodes
    .filter((c): c is string => typeof c === 'string')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => c.length > 0 && !c.startsWith('CNT-'))
    .slice(0, 3);

  const diagram_config =
    row.diagram_config && typeof row.diagram_config === 'object' && !Array.isArray(row.diagram_config)
      ? (row.diagram_config as Record<string, unknown>)
      : null;

  return {
    ...base,
    body_id: typeof row.body_id === 'string' ? row.body_id : null,
    body_en: typeof row.body_en === 'string' ? row.body_en : null,
    external_url: externalUrl,
    diagram_config,
    related_problem_codes,
    author_id: typeof row.author_id === 'string' ? row.author_id : null,
    normalizedPdf,
  };
}

/**
 * Verifies every linked problem code against `public.problems`:
 * must exist, be `status = 'published'`, `visibility = 'public'`, and NOT start with `CNT-`.
 */
export async function verifyPublicProblemCodes(
  service: SupabaseClient,
  codes: string[]
): Promise<{ valid: true; normalizedCodes: string[] } | { valid: false; invalidCodes: string[] }> {
  if (codes.length === 0) return { valid: true, normalizedCodes: [] };

  const normalized = Array.from(
    new Set(codes.map((c) => c.trim().toUpperCase()).filter(Boolean))
  );

  const cntCodes = normalized.filter((c) => c.startsWith('CNT-') || /^(?:PKC|PKO)-CNT-/.test(c));
  if (cntCodes.length > 0) {
    return { valid: false, invalidCodes: cntCodes };
  }

  const { data, error } = await service
    .from('problems')
    .select('code, status, visibility')
    .in('code', normalized);

  if (error) {
    return { valid: false, invalidCodes: normalized };
  }

  const validMap = new Map<string, string>();
  for (const row of (data ?? []) as Array<{
    code?: string | null;
    status?: string | null;
    visibility?: string | null;
  }>) {
    const code = typeof row.code === 'string' ? row.code.trim() : '';
    const upper = code.toUpperCase();
    if (
      code &&
      !upper.startsWith('CNT-') &&
      !/^(?:PKC|PKO)-CNT-/.test(upper) &&
      row.status === 'published' &&
      (row.visibility ?? 'public') === 'public'
    ) {
      validMap.set(upper, code);
    }
  }

  const invalidCodes = normalized.filter((c) => !validMap.has(c));
  if (invalidCodes.length > 0) {
    return { valid: false, invalidCodes };
  }

  return {
    valid: true,
    normalizedCodes: normalized.map((c) => validMap.get(c) ?? c),
  };
}

/**
 * Cookie-free cached single-slug lookup for published readables (used by SSR reader & generateMetadata).
 */
async function fetchPublishedReadableRaw(slug: string): Promise<ReadableDetail | null> {
  const supabase = getPublicSupabaseClient();
  if (!supabase || !slug) return null;

  const { data, error } = await supabase
    .from('readables')
    .select(READABLE_DETAIL_COLUMNS)
    .eq('slug', slug)
    .eq('is_published', true)
    .maybeSingle();

  if (error || !data) return null;
  return normalizeReadableDetailRow(data as Record<string, unknown>);
}

export const getCachedPublishedReadableBySlug = cache(
  async (slug: string): Promise<ReadableDetail | null> => {
    const clean = slug.trim().toLowerCase();
    if (!clean) return null;
    const cachedFn = unstable_cache(
      () => fetchPublishedReadableRaw(clean),
      ['peak-readable-detail-v1', clean],
      {
        revalidate: 3600,
        tags: ['readables', `readable:${clean}`],
      }
    );
    return cachedFn();
  }
);

/**
 * Fetches a readable for SSR page rendering:
 * - First checks cached published readable (zero cookie reads on hit).
 * - If not found as published, checks admin session to allow Admin draft preview.
 */
export async function getReadableForReaderPage(
  slug: string
): Promise<{ readable: ReadableDetail | null; isAdmin: boolean }> {
  const clean = slug.trim().toLowerCase();
  if (!clean) return { readable: null, isAdmin: false };

  const published = await getCachedPublishedReadableBySlug(clean);
  if (published) {
    return { readable: published, isAdmin: false };
  }

  const isAdmin = await detectReadableAdminSilently();
  if (!isAdmin) {
    return { readable: null, isAdmin: false };
  }

  const service = getServiceClient();
  if (!service) {
    return { readable: null, isAdmin: true };
  }

  const { data, error } = await service
    .from('readables')
    .select(READABLE_DETAIL_COLUMNS)
    .eq('slug', clean)
    .maybeSingle();

  if (error || !data) {
    return { readable: null, isAdmin: true };
  }

  return {
    readable: normalizeReadableDetailRow(data as Record<string, unknown>),
    isAdmin: true,
  };
}

/**
 * Resolves up to 3 strictly public, published, non-CNT- related problems on the server
 * for the "Practice What You Read" section.
 */
async function fetchRelatedPublicProblemsRaw(codes: string[]): Promise<RelatedPublicProblem[]> {
  if (codes.length === 0) return [];
  const safeCodes = Array.from(
    new Set(
      codes
        .map((c) => c.trim().toUpperCase())
        .filter((c) => c.length > 0 && !c.startsWith('CNT-') && !/^(?:PKC|PKO)-CNT-/.test(c))
    )
  ).slice(0, 3);
  if (safeCodes.length === 0) return [];

  const supabase = getPublicSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('problems_public')
    .select(
      'id, code, domain, format, question_format, rating, is_official, problem_source, visibility, status, statements'
    )
    .in('code', safeCodes)
    .eq('status', 'published');

  if (error || !Array.isArray(data)) return [];

  const byCode = new Map<string, RelatedPublicProblem>();
  for (const raw of data as Array<Record<string, unknown>>) {
    const code = typeof raw.code === 'string' ? raw.code.trim() : '';
    const upper = code.toUpperCase();
    if (!code || upper.startsWith('CNT-') || /^(?:PKC|PKO)-CNT-/.test(upper)) continue;
    if ((raw.visibility ?? 'public') !== 'public') continue;
    if (raw.status !== 'published') continue;

    const stmts = normalizeStatementsMap(
      raw.statements as Parameters<typeof normalizeStatementsMap>[0]
    );

    byCode.set(upper, {
      id: String(raw.id ?? ''),
      code,
      title_id: stmts.id.title || stmts.en.title || code,
      title_en: stmts.en.title || stmts.id.title || code,
      domain: normalizePublicDomain(typeof raw.domain === 'string' ? raw.domain : null),
      format: normalizeProblemFormat(raw.format),
      question_format: normalizeQuestionFormat(raw.question_format),
      rating: typeof raw.rating === 'number' && Number.isFinite(raw.rating) ? raw.rating : 1200,
      is_official: isOfficialProblem({
        is_official: typeof raw.is_official === 'boolean' ? raw.is_official : undefined,
        problem_source:
          typeof raw.problem_source === 'string' ? raw.problem_source : undefined,
      }),
    });
  }

  return safeCodes
    .map((c) => byCode.get(c))
    .filter((item): item is RelatedPublicProblem => Boolean(item));
}

export async function getCachedRelatedPublicProblems(
  codes: string[]
): Promise<RelatedPublicProblem[]> {
  if (codes.length === 0) return [];
  const key = codes.map((c) => c.trim().toUpperCase()).sort().join(',');
  const cachedFn = unstable_cache(
    () => fetchRelatedPublicProblemsRaw(codes),
    ['peak-readable-related-problems-v1', key],
    {
      revalidate: 300,
      tags: ['readables', 'problems-catalog'],
    }
  );
  return cachedFn();
}

export async function fetchSlimReadablesCatalog(
  client: SupabaseClient,
  includeDrafts: boolean
): Promise<ReadableListItem[]> {
  let query = client
    .from('readables')
    .select(READABLE_LIST_COLUMNS)
    .order('is_featured', { ascending: false })
    .order('published_at', { ascending: false })
    .limit(200);

  if (!includeDrafts) {
    query = query.eq('is_published', true);
  }

  const { data, error } = await query;
  if (error || !Array.isArray(data)) return [];
  return (data as Array<Record<string, unknown>>).map(normalizeReadableListRow);
}
