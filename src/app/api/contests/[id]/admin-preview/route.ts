import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { resolveQuestionWeight } from '@/lib/contest-scoring';
import { normalizePublicDomain } from '@/lib/domains';
import { normalizeStatementsMap, type StatementsInput } from '@/lib/i18n/localized';
import { normalizeQuestionFormat } from '@/lib/osn-formats';
import { formatProblemCode } from '@/lib/localize';
import type { Contest } from '@/lib/types';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id || !id.trim()) {
    return NextResponse.json({ error: 'Contest ID is required.' }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || profile.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden: admin access required.' }, { status: 403 });
  }

  const db = getServiceClient() ?? supabase;
  const { data: contestRow, error: cErr } = await db
    .from('contests')
    .select('id, slug, problems')
    .eq('id', id.trim())
    .maybeSingle();

  if (cErr || !contestRow) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const slots = (contestRow as Pick<Contest, 'id' | 'slug' | 'problems'>).problems ?? [];
  const ids = slots.map((s) => s.problem_id).filter((v): v is string => Boolean(v));
  const codes = slots.map((s) => s.problem_code);

  const probRes =
    ids.length > 0
      ? await db
          .from('problems')
          .select('id, code, domain, format, question_format, statements, points, is_official, is_contest_only')
          .in('id', ids)
      : codes.length > 0
        ? await db
            .from('problems')
            .select('id, code, domain, format, question_format, statements, points, is_official, is_contest_only')
            .in('code', codes)
        : { data: [], error: null };

  const rawRows = (Array.isArray(probRes.data) ? probRes.data : []) as Array<Record<string, unknown>>;
  const byId = new Map(rawRows.map((r) => [String(r.id ?? ''), r]));
  const byCode = new Map(rawRows.map((r) => [String(r.code ?? '').toUpperCase(), r]));

  const totalWeight = slots.reduce(
    (sum, s) => sum + resolveQuestionWeight({ points: s.points }),
    0
  );

  const items = slots.map((slot, idx) => {
    const row =
      (slot.problem_id ? byId.get(slot.problem_id) : undefined) ??
      byCode.get(slot.problem_code.toUpperCase());
    const statements = normalizeStatementsMap(row?.statements as StatementsInput);
    const rawFormat =
      row?.format === 'ESSAY' || row?.format === 'MCQ' || row?.format === 'NUMERIC' || row?.format === 'JOURNAL'
        ? row.format
        : 'MCQ';
    const qf = normalizeQuestionFormat(row?.question_format, rawFormat);
    const weight = resolveQuestionWeight({ points: slot.points });
    const normalizedWeight =
      totalWeight > 0 ? Math.round(((weight / totalWeight) * 100) * 100) / 100 : 0;

    return {
      questionNumber: idx + 1,
      problemId: typeof row?.id === 'string' ? row.id : (slot.problem_id ?? ''),
      code: formatProblemCode(
        typeof row?.code === 'string' ? row.code : slot.problem_code,
        typeof row?.is_official === 'boolean' ? row.is_official : undefined,
        typeof row?.is_contest_only === 'boolean' ? row.is_contest_only : undefined
      ),
      title_id: statements.id.title,
      title_en: statements.en.title,
      domain: normalizePublicDomain(typeof row?.domain === 'string' ? row.domain : null),
      format: rawFormat === 'ESSAY' ? 'essay' : qf,
      normalizedWeight,
    };
  });

  return NextResponse.json(
    { items },
    { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
  );
}
