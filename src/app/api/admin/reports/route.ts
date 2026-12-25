import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { normalizeStatementsMap } from '@/lib/i18n/localized';
import { isOfficialProblem } from '@/lib/problems-api';
import {
  ADMIN_REPORTS_PAGE_SIZE,
  PROBLEM_REPORT_STATUSES,
  type AdminReportItem,
  type ProblemReportCategory,
  type ProblemReportStatus,
} from '@/lib/problem-reports';

export const dynamic = 'force-dynamic';

const REPORT_SELECT_COLUMNS =
  'id, problem_id, reporter_id, category, details, status, admin_note, resolved_by, created_at, resolved_at, problems(id, code, statements, is_official, problem_source, visibility)';

function parseStatusParam(raw: string | null): ProblemReportStatus {
  if (
    raw &&
    (PROBLEM_REPORT_STATUSES as readonly string[]).includes(raw)
  ) {
    return raw as ProblemReportStatus;
  }
  return 'open';
}

export async function GET(request: NextRequest) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401 });
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'Service unavailable.' }, { status: 503 });
  }

  const { data: prof } = await service
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!prof || prof.role !== 'admin') {
    return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
  }

  const status = parseStatusParam(request.nextUrl.searchParams.get('status'));
  const rawPage = Number.parseInt(request.nextUrl.searchParams.get('page') ?? '0', 10);
  const page = Number.isFinite(rawPage) && rawPage >= 0 ? rawPage : 0;
  const rawPageSize = Number.parseInt(
    request.nextUrl.searchParams.get('pageSize') ?? String(ADMIN_REPORTS_PAGE_SIZE),
    10
  );
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1 ? Math.min(50, rawPageSize) : ADMIN_REPORTS_PAGE_SIZE;
  const from = page * pageSize;
  const to = from + pageSize - 1;

  const [reportsRes, openCountRes, statusCountRes] = await Promise.all([
    service
      .from('problem_reports')
      .select(REPORT_SELECT_COLUMNS)
      .eq('status', status)
      .order('created_at', { ascending: false })
      .range(from, to),
    service
      .from('problem_reports')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'open'),
    status === 'open'
      ? Promise.resolve(null)
      : service
          .from('problem_reports')
          .select('id', { count: 'exact', head: true })
          .eq('status', status),
  ]);

  if (reportsRes.error) {
    return NextResponse.json({ error: reportsRes.error.message }, { status: 500 });
  }

  const rawRows = (reportsRes.data ?? []) as Array<Record<string, unknown>>;
  const uniqueProblemIds = Array.from(
    new Set(
      rawRows
        .map((r) => (typeof r.problem_id === 'string' ? r.problem_id : ''))
        .filter(Boolean)
    )
  );
  const uniqueReporterIds = Array.from(
    new Set(
      rawRows
        .map((r) => (typeof r.reporter_id === 'string' ? r.reporter_id : ''))
        .filter(Boolean)
    )
  );

  // Batch problem_stats + reporter handles (zero N+1 queries)
  const [statsRes, profilesRes] = await Promise.all([
    uniqueProblemIds.length > 0
      ? service
          .from('problem_stats')
          .select('problem_id, attempts, solved')
          .in('problem_id', uniqueProblemIds)
      : Promise.resolve({ data: [], error: null }),
    uniqueReporterIds.length > 0
      ? service
          .from('public_profiles')
          .select('id, handle')
          .in('id', uniqueReporterIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const solvedByProblem = new Map<string, number>();
  const lockedSet = new Set<string>();

  if (!statsRes.error && Array.isArray(statsRes.data)) {
    for (const s of statsRes.data as Array<{
      problem_id: string;
      attempts?: number;
      solved?: number;
    }>) {
      solvedByProblem.set(s.problem_id, Number(s.solved) || 0);
      if ((Number(s.attempts) || 0) > 0) {
        lockedSet.add(s.problem_id);
      }
    }
  }

  // Batched check for remaining problems not yet flagged by problem_stats (contest_submissions or author-only submissions)
  const remainingIds = uniqueProblemIds.filter((pid) => !lockedSet.has(pid));
  if (remainingIds.length > 0) {
    const [subCheck, contestSubCheck] = await Promise.all([
      service
        .from('submissions')
        .select('problem_id')
        .in('problem_id', remainingIds)
        .limit(500),
      service
        .from('contest_submissions')
        .select('problem_id')
        .in('problem_id', remainingIds)
        .limit(500),
    ]);
    for (const r of (subCheck.data ?? []) as Array<{ problem_id?: string }>) {
      if (r.problem_id) lockedSet.add(r.problem_id);
    }
    for (const r of (contestSubCheck.data ?? []) as Array<{ problem_id?: string }>) {
      if (r.problem_id) lockedSet.add(r.problem_id);
    }
  }

  const handleByUser = new Map<string, string | null>();
  if (!profilesRes.error && Array.isArray(profilesRes.data)) {
    for (const p of profilesRes.data as Array<{ id: string; handle?: string | null }>) {
      handleByUser.set(p.id, typeof p.handle === 'string' ? p.handle : null);
    }
  }

  const items: AdminReportItem[] = rawRows.map((row) => {
    const probId = String(row.problem_id ?? '');
    const repId = String(row.reporter_id ?? '');
    const rawProb = Array.isArray(row.problems) ? row.problems[0] : row.problems;
    const probObj =
      rawProb && typeof rawProb === 'object' ? (rawProb as Record<string, unknown>) : null;
    const stmts = probObj
      ? normalizeStatementsMap(probObj.statements as Parameters<typeof normalizeStatementsMap>[0])
      : null;
    const code = probObj && typeof probObj.code === 'string' ? probObj.code : '';

    return {
      id: String(row.id ?? ''),
      problem_id: probId,
      reporter_id: repId,
      reporter_handle: handleByUser.get(repId) ?? null,
      category: String(row.category ?? 'other') as ProblemReportCategory,
      details: String(row.details ?? ''),
      status: String(row.status ?? 'open') as ProblemReportStatus,
      admin_note: typeof row.admin_note === 'string' ? row.admin_note : null,
      resolved_by: typeof row.resolved_by === 'string' ? row.resolved_by : null,
      created_at: String(row.created_at ?? ''),
      resolved_at: typeof row.resolved_at === 'string' ? row.resolved_at : null,
      is_locked: lockedSet.has(probId),
      problem: probObj
        ? {
            id: String(probObj.id ?? probId),
            code,
            title_id: stmts?.id.title || code,
            title_en: stmts?.en.title || stmts?.id.title || code,
            is_official: isOfficialProblem({
              is_official:
                typeof probObj.is_official === 'boolean' ? probObj.is_official : null,
              problem_source:
                typeof probObj.problem_source === 'string' ? probObj.problem_source : null,
            }),
            visibility:
              probObj.visibility === 'contest_only' ? 'contest_only' : 'public',
            solved_count: solvedByProblem.get(probId) ?? 0,
          }
        : null,
    };
  });

  const openCount = openCountRes.count ?? 0;
  const totalCount =
    status === 'open' ? openCount : (statusCountRes?.count ?? items.length);

  return NextResponse.json(
    {
      items,
      openCount,
      totalCount,
      page,
      pageSize,
      hasMore: from + items.length < totalCount,
    },
    { status: 200 }
  );
}
