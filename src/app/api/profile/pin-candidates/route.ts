import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { normalizeStatementsMap } from '@/lib/i18n/localized';

export const dynamic = 'force-dynamic';

export interface PinCandidateItem {
  kind: 'authored' | 'solved' | 'contests';
  type: 'problem' | 'contest_result';
  id: string; // problem.id or contest.id
  codeOrSlug: string;
  title_id: string;
  title_en: string;
  domain?: string;
  rating?: number;
  score?: number;
  finished_at?: string | null;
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

  const kindRaw = request.nextUrl.searchParams.get('kind') ?? 'authored';
  const kind =
    kindRaw === 'solved' || kindRaw === 'contests' || kindRaw === 'authored'
      ? kindRaw
      : 'authored';
  const q = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 50).toLowerCase();

  if (kind === 'authored') {
    const { data, error } = await service
      .from('problems')
      .select('id, code, domain, rating, visibility, status, statements, created_at')
      .eq('author_id', user.id)
      .eq('status', 'published')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const items: PinCandidateItem[] = [];
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      const code = String(row.code ?? '');
      const upper = code.toUpperCase();
      const visibility = typeof row.visibility === 'string' ? row.visibility : 'public';
      if (visibility !== 'public' || upper.startsWith('CNT-') || /^(?:PKC|PKO)-CNT-/.test(upper)) continue;

      const stmts = normalizeStatementsMap(
        row.statements as Parameters<typeof normalizeStatementsMap>[0]
      );
      const title_id = stmts.id.title || stmts.en.title || code;
      const title_en = stmts.en.title || stmts.id.title || code;

      if (
        q &&
        !code.toLowerCase().includes(q) &&
        !title_id.toLowerCase().includes(q) &&
        !title_en.toLowerCase().includes(q)
      ) {
        continue;
      }

      items.push({
        kind: 'authored',
        type: 'problem',
        id: String(row.id),
        codeOrSlug: code,
        title_id,
        title_en,
        domain: String(row.domain ?? 'microeconomics'),
        rating: Number(row.rating) || 1200,
      });
      if (items.length >= 25) break;
    }

    return NextResponse.json({ items }, { status: 200 });
  }

  if (kind === 'solved') {
    const { data: subs, error: subErr } = await service
      .from('submissions')
      .select('problem_id, created_at, verdict, is_correct, status')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(300);

    if (subErr) {
      return NextResponse.json({ error: subErr.message }, { status: 500 });
    }

    const orderedProblemIds: string[] = [];
    const seen = new Set<string>();
    for (const s of (subs ?? []) as Array<{
      problem_id: string;
      verdict?: string;
      is_correct?: boolean | null;
      status?: string | null;
    }>) {
      const isSolved = s.verdict === 'AC' || s.is_correct === true || s.status === 'solved';
      if (!isSolved) continue;
      if (!seen.has(s.problem_id)) {
        seen.add(s.problem_id);
        orderedProblemIds.push(s.problem_id);
      }
      if (orderedProblemIds.length >= 100) break;
    }

    if (orderedProblemIds.length === 0) {
      return NextResponse.json({ items: [] }, { status: 200 });
    }

    const { data: probs, error: probErr } = await service
      .from('problems')
      .select('id, code, domain, rating, visibility, status, statements')
      .in('id', orderedProblemIds)
      .eq('status', 'published');

    if (probErr) {
      return NextResponse.json({ error: probErr.message }, { status: 500 });
    }

    const byId = new Map<string, Record<string, unknown>>();
    for (const p of (probs ?? []) as Array<Record<string, unknown>>) {
      byId.set(String(p.id), p);
    }

    const items: PinCandidateItem[] = [];
    for (const pid of orderedProblemIds) {
      const row = byId.get(pid);
      if (!row) continue;
      const code = String(row.code ?? '');
      const upper = code.toUpperCase();
      const visibility = typeof row.visibility === 'string' ? row.visibility : 'public';
      if (visibility !== 'public' || upper.startsWith('CNT-') || /^(?:PKC|PKO)-CNT-/.test(upper)) continue;

      const stmts = normalizeStatementsMap(
        row.statements as Parameters<typeof normalizeStatementsMap>[0]
      );
      const title_id = stmts.id.title || stmts.en.title || code;
      const title_en = stmts.en.title || stmts.id.title || code;

      if (
        q &&
        !code.toLowerCase().includes(q) &&
        !title_id.toLowerCase().includes(q) &&
        !title_en.toLowerCase().includes(q)
      ) {
        continue;
      }

      items.push({
        kind: 'solved',
        type: 'problem',
        id: pid,
        codeOrSlug: code,
        title_id,
        title_en,
        domain: String(row.domain ?? 'microeconomics'),
        rating: Number(row.rating) || 1200,
      });
      if (items.length >= 25) break;
    }

    return NextResponse.json({ items }, { status: 200 });
  }

  // kind === 'contests'
  const { data: parts, error: partErr } = await service
    .from('contest_participants')
    .select('contest_id, total_score, finished_at, registered_at')
    .eq('user_id', user.id)
    .order('registered_at', { ascending: false })
    .limit(60);

  if (partErr) {
    return NextResponse.json({ error: partErr.message }, { status: 500 });
  }

  const partRows = (parts ?? []) as Array<{
    contest_id: string;
    total_score: number;
    finished_at: string | null;
  }>;
  if (partRows.length === 0) {
    return NextResponse.json({ items: [] }, { status: 200 });
  }

  const contestIds = partRows.map((p) => p.contest_id);
  const { data: contests, error: contestErr } = await service
    .from('contests')
    .select('id, slug, title_id, title_en, ends_at')
    .in('id', contestIds);

  if (contestErr) {
    return NextResponse.json({ error: contestErr.message }, { status: 500 });
  }

  const contestById = new Map<
    string,
    { id: string; slug: string; title_id: string; title_en: string; ends_at: string }
  >();
  for (const c of (contests ?? []) as Array<{
    id: string;
    slug: string;
    title_id: string;
    title_en: string;
    ends_at: string;
  }>) {
    contestById.set(c.id, c);
  }

  const nowMs = Date.now();
  const items: PinCandidateItem[] = [];
  for (const part of partRows) {
    const c = contestById.get(part.contest_id);
    if (!c) continue;
    const completed = part.finished_at !== null || new Date(c.ends_at).getTime() < nowMs;
    if (!completed) continue;

    if (
      q &&
      !c.slug.toLowerCase().includes(q) &&
      !c.title_id.toLowerCase().includes(q) &&
      !c.title_en.toLowerCase().includes(q)
    ) {
      continue;
    }

    items.push({
      kind: 'contests',
      type: 'contest_result',
      id: c.id,
      codeOrSlug: c.slug,
      title_id: c.title_id,
      title_en: c.title_en,
      score: Number(part.total_score) || 0,
      finished_at: part.finished_at ?? c.ends_at,
    });
    if (items.length >= 25) break;
  }

  return NextResponse.json({ items }, { status: 200 });
}
