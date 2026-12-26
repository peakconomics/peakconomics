import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { normalizeStatementsMap, type StatementsInput } from '@/lib/i18n/localized';
import { formatProblemCode } from '@/lib/localize';
import type { Contest } from '@/lib/types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
};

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
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || profile.role !== 'admin') {
    return NextResponse.json(
      { error: 'Forbidden: admin access required.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const db = getServiceClient() ?? supabase;
  const [contestRes, partsRes, subsRes] = await Promise.all([
    db
      .from('contests')
      .select('id, slug, problems')
      .eq('id', id.trim())
      .maybeSingle(),
    db
      .from('contest_participants')
      .select('user_id, normalized_score, duration_seconds, penalty_minutes, tab_switch_count, finished_at')
      .eq('contest_id', id.trim())
      .not('finished_at', 'is', null),
    db
      .from('contest_submissions')
      .select('user_id, problem_id, is_correct, score_ratio')
      .eq('contest_id', id.trim()),
  ]);

  if (contestRes.error || !contestRes.data) {
    return NextResponse.json(
      { error: 'Contest not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const contest = contestRes.data as Pick<Contest, 'id' | 'slug' | 'problems'>;
  const finishedParts = (partsRes.data ?? []) as Array<{
    user_id: string;
    normalized_score: number | null;
    duration_seconds: number | null;
    penalty_minutes: number | null;
    tab_switch_count: number | null;
  }>;

  const participantCount = finishedParts.length;
  if (participantCount === 0) {
    return NextResponse.json(
      {
        participantCount: 0,
        avgScore: 0,
        highScore: 0,
        avgDurationSeconds: null,
        totalTabStrikes: 0,
        hardestQuestions: [],
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  let scoreSum = 0;
  let highScore = 0;
  let durSum = 0;
  let durCount = 0;
  let totalTabStrikes = 0;
  const finishedUserSet = new Set<string>();

  for (const p of finishedParts) {
    finishedUserSet.add(p.user_id);
    const sc =
      typeof p.normalized_score === 'number' && Number.isFinite(p.normalized_score)
        ? p.normalized_score
        : 0;
    scoreSum += sc;
    if (sc > highScore) highScore = sc;
    const dur =
      typeof p.duration_seconds === 'number' && Number.isFinite(p.duration_seconds)
        ? p.duration_seconds
        : typeof p.penalty_minutes === 'number' && Number.isFinite(p.penalty_minutes)
          ? p.penalty_minutes * 60
          : null;
    if (dur !== null && dur >= 0) {
      durSum += dur;
      durCount += 1;
    }
    totalTabStrikes += Math.max(0, Number(p.tab_switch_count) || 0);
  }

  const avgScore = Math.round((scoreSum / participantCount) * 100) / 100;
  const avgDurationSeconds = durCount > 0 ? Math.round(durSum / durCount) : null;

  // Compute per-question accuracy across finished participants
  const slots = contest.problems ?? [];
  const slotIds = slots.map((s) => s.problem_id).filter((v): v is string => Boolean(v));
  const slotCodes = slots.map((s) => s.problem_code);
  const probRes =
    slotIds.length > 0
      ? await db.from('problems').select('id, code, statements').in('id', slotIds)
      : slotCodes.length > 0
        ? await db.from('problems').select('id, code, statements').in('code', slotCodes)
        : { data: [], error: null };

  const probRows = (probRes.data ?? []) as Array<{
    id: string;
    code: string;
    statements: unknown;
  }>;
  const probById = new Map(probRows.map((p) => [p.id, p]));
  const probByCode = new Map(probRows.map((p) => [p.code.toUpperCase(), p]));

  const correctByProb = new Map<string, number>();
  for (const sub of (subsRes.data ?? []) as Array<{
    user_id: string;
    problem_id: string;
    is_correct: boolean | null;
    score_ratio: number | null;
  }>) {
    if (!finishedUserSet.has(sub.user_id)) continue;
    const credit =
      typeof sub.score_ratio === 'number' && Number.isFinite(sub.score_ratio)
        ? Math.max(0, Math.min(1, sub.score_ratio))
        : sub.is_correct === true
          ? 1
          : 0;
    correctByProb.set(sub.problem_id, (correctByProb.get(sub.problem_id) ?? 0) + credit);
  }

  const hardestQuestions = slots
    .map((slot, idx) => {
      const prob =
        (slot.problem_id ? probById.get(slot.problem_id) : undefined) ??
        probByCode.get(slot.problem_code.toUpperCase());
      const pid = prob?.id ?? slot.problem_id ?? slot.problem_code;
      const earned = correctByProb.get(pid) ?? 0;
      const accuracyPct = Math.round((earned / participantCount) * 100);
      const stmts = normalizeStatementsMap(prob?.statements as StatementsInput);
      return {
        questionNumber: idx + 1,
        problemId: pid,
        code: formatProblemCode(prob?.code ?? slot.problem_code),
        title_id: stmts.id.title,
        title_en: stmts.en.title,
        accuracyPct,
      };
    })
    .sort((a, b) => a.accuracyPct - b.accuracyPct || a.questionNumber - b.questionNumber)
    .slice(0, 3);

  return NextResponse.json(
    {
      participantCount,
      avgScore,
      highScore: Math.round(highScore * 100) / 100,
      avgDurationSeconds,
      totalTabStrikes,
      hardestQuestions,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
