import { NextResponse } from 'next/server';
import { getPublicSupabaseClient } from '@/lib/supabase/public';
import { normalizePublicDomain } from '@/lib/domains';
import { normalizeStatementsMap } from '@/lib/i18n/localized';
import { formatProblemCode, isMissingOrCodePlaceholder, isProblemPubliclyVisible } from '@/lib/localize';
import { normalizeQuestionFormat } from '@/lib/osn-formats';
import { isOfficialProblem } from '@/lib/problems-api';
import type { EconomicsDomain, ProblemFormat, QuestionFormat } from '@/lib/types';

export interface CatalogProblemSummary {
  id: string;
  code: string;
  title_id: string;
  title_en: string;
  domain: EconomicsDomain;
  format: ProblemFormat;
  question_format: QuestionFormat;
  rating: number;
  is_official: boolean;
  like_count: number;
  solved_count: number;
  attempts_count: number;
  is_locked: boolean;
  created_at: string;
  updated_at: string;
}

const CATALOG_SELECT_COLUMNS =
  'id, code, domain, format, question_format, rating, is_official, is_contest_only, is_released, is_released_to_archive, problem_source, visibility, like_count, created_at, updated_at, statements';

const CATALOG_SELECT_FALLBACK =
  'id, code, domain, format, question_format, rating, problem_source, visibility, like_count, created_at, updated_at, statements';

/**
 * Cookie-free, Vercel Edge-cached public Problem Catalog endpoint.
 * Returns ONLY lightweight summary metadata (stripping statement bodies, essay_parts,
 * public_spec, diagrams, and editorials completely) so `/problems` filters 100% locally.
 */
export async function GET() {
  const supabase = getPublicSupabaseClient();
  if (!supabase) {
    return NextResponse.json(
      { version: '', items: [] as CatalogProblemSummary[] },
      {
        status: 200,
        headers: {
          'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
        },
      }
    );
  }

  const probsPrimary = await supabase
    .from('problems_public')
    .select(CATALOG_SELECT_COLUMNS)
    .eq('status', 'published')
    .order('created_at', { ascending: false });

  let probsData: unknown[] | null = probsPrimary.data;
  let probsError = probsPrimary.error;

  if (
    probsError &&
    /is_released_to_archive|is_contest_only|is_released|is_official|problems_public/i.test(
      probsError.message
    )
  ) {
    const probsFallback = await supabase
      .from('problems_public')
      .select(CATALOG_SELECT_FALLBACK)
      .eq('status', 'published')
      .order('created_at', { ascending: false });
    probsData = probsFallback.data;
    probsError = probsFallback.error;
  }

  if (probsError) {
    return NextResponse.json({ error: probsError.message }, { status: 500 });
  }

  const probsRes = { data: probsData };

  const statsRes = await supabase
    .from('problem_stats')
    .select('problem_id, attempts, solved');

  const statsMap = new Map<string, { attempts: number; solved: number }>();
  if (!statsRes.error && Array.isArray(statsRes.data)) {
    for (const s of statsRes.data as Array<{
      problem_id: string;
      attempts?: number;
      solved?: number;
    }>) {
      statsMap.set(s.problem_id, {
        attempts: Number(s.attempts) || 0,
        solved: Number(s.solved) || 0,
      });
    }
  }

  let maxUpdatedAt = '';
  const items: CatalogProblemSummary[] = [];

  for (const raw of (probsRes.data ?? []) as Array<Record<string, unknown>>) {
    const id = typeof raw.id === 'string' ? raw.id : '';
    const rawCode = typeof raw.code === 'string' ? raw.code : '';
    if (!id || !rawCode) continue;
    if (
      !isProblemPubliclyVisible({
        status: 'published',
        visibility: typeof raw.visibility === 'string' ? raw.visibility : 'public',
        is_contest_only:
          typeof raw.is_contest_only === 'boolean' ? raw.is_contest_only : undefined,
        is_released: typeof raw.is_released === 'boolean' ? raw.is_released : undefined,
        is_released_to_archive:
          typeof raw.is_released_to_archive === 'boolean' ? raw.is_released_to_archive : undefined,
        code: rawCode,
      })
    ) {
      continue;
    }
    const code = formatProblemCode(rawCode);

    const format = (
      raw.format === 'MCQ' ||
      raw.format === 'NUMERIC' ||
      raw.format === 'JOURNAL' ||
      raw.format === 'ESSAY'
        ? raw.format
        : 'MCQ'
    ) as ProblemFormat;

    // Extract titles ONLY — discard full statement bodies before serialization
    const statements = normalizeStatementsMap(raw.statements as Parameters<typeof normalizeStatementsMap>[0]);
    const st = statsMap.get(id);
    const updatedAt = typeof raw.updated_at === 'string' ? raw.updated_at : '';
    const createdAt = typeof raw.created_at === 'string' ? raw.created_at : '';
    if (updatedAt > maxUpdatedAt) maxUpdatedAt = updatedAt;

    const cleanTitleId = isMissingOrCodePlaceholder(statements.id.title, code)
      ? ''
      : statements.id.title.trim();
    const cleanTitleEn = isMissingOrCodePlaceholder(statements.en.title, code)
      ? ''
      : statements.en.title.trim();

    items.push({
      id,
      code,
      title_id: cleanTitleId,
      title_en: cleanTitleEn,
      domain: normalizePublicDomain(typeof raw.domain === 'string' ? raw.domain : null),
      format,
      question_format: normalizeQuestionFormat(raw.question_format, format),
      rating: typeof raw.rating === 'number' && Number.isFinite(raw.rating) ? raw.rating : 1200,
      is_official: isOfficialProblem({
        is_official: typeof raw.is_official === 'boolean' ? raw.is_official : null,
        problem_source: typeof raw.problem_source === 'string' ? raw.problem_source : null,
      }),
      like_count:
        typeof raw.like_count === 'number' && Number.isFinite(raw.like_count)
          ? Math.max(0, Math.round(raw.like_count))
          : 0,
      solved_count: st?.solved ?? 0,
      attempts_count: st?.attempts ?? 0,
      is_locked: (st?.attempts ?? 0) > 0,
      created_at: createdAt,
      updated_at: updatedAt,
    });
  }

  return NextResponse.json(
    {
      version: maxUpdatedAt || new Date().toISOString().slice(0, 10),
      items,
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=3600',
      },
    }
  );
}
