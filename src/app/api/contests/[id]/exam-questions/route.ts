import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { computeNormalizedContestScore, resolveQuestionWeight } from '@/lib/contest-scoring';
import { sanitizeContestExamProblem } from '@/lib/contest-state';
import { SAFE_PROBLEM_COLUMNS, SAFE_PROBLEM_COLUMNS_LEGACY } from '@/lib/problems-api';
import { CONTEST_DETAIL_COLUMNS } from '@/lib/supabase/columns';
import type { Contest, ContestReviewItem, Problem } from '@/lib/types';

async function loadOrderedExamProblems(
  db: ReturnType<typeof getServiceClient> extends infer T ? NonNullable<T> : never,
  contest: Contest
): Promise<Problem[]> {
  const slots = contest.problems ?? [];
  if (slots.length === 0) return [];
  const ids = slots.map((s) => s.problem_id).filter((v): v is string => Boolean(v));
  const codes = slots.map((s) => s.problem_code);

  const primary =
    ids.length > 0
      ? await db.from('problems').select(SAFE_PROBLEM_COLUMNS).in('id', ids)
      : await db.from('problems').select(SAFE_PROBLEM_COLUMNS).in('code', codes);

  let rawData: unknown[] | null = primary.data as unknown[] | null;
  if (
    primary.error &&
    /is_contest_only|is_released|essay_parts|is_official/i.test(primary.error.message)
  ) {
    const fallback =
      ids.length > 0
        ? await db.from('problems').select(SAFE_PROBLEM_COLUMNS_LEGACY).in('id', ids)
        : await db.from('problems').select(SAFE_PROBLEM_COLUMNS_LEGACY).in('code', codes);
    rawData = fallback.data as unknown[] | null;
  }

  const rawRows = (Array.isArray(rawData) ? rawData : []) as Array<Record<string, unknown>>;
  const sanitized = rawRows.map((row) => sanitizeContestExamProblem(row));
  const byId = new Map(sanitized.map((p) => [p.id, p]));
  const byCode = new Map(sanitized.map((p) => [p.code.toUpperCase(), p]));

  return slots
    .map(
      (slot) =>
        (slot.problem_id ? byId.get(slot.problem_id) : undefined) ??
        byCode.get(slot.problem_code.toUpperCase())
    )
    .filter((p): p is Problem => Boolean(p));
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id || !id.trim()) {
    return NextResponse.json({ error: 'Contest ID is required.' }, { status: 400 });
  }

  const isVirtual = request.nextUrl.searchParams.get('virtual') === '1';

  const supabase = await createClient();
  const service = getServiceClient();
  const db = service ?? supabase;

  const { data: contestRow, error: cErr } = await db
    .from('contests')
    .select(CONTEST_DETAIL_COLUMNS)
    .eq('id', id.trim())
    .maybeSingle();

  if (cErr || !contestRow) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const contest = contestRow as Contest;
  const endsMs = new Date(contest.ends_at).getTime();
  const nowMs = Date.now();

  if (isVirtual) {
    // Virtual Practice is STRICTLY allowed only after the official contest window has ended
    if (!Number.isFinite(endsMs) || nowMs < endsMs) {
      return NextResponse.json(
        {
          error: 'VIRTUAL_BEFORE_CONTEST_END',
          message: 'Virtual practice unlocks only after the contest window has ended.',
        },
        { status: 403 }
      );
    }

    const problems = await loadOrderedExamProblems(db, contest);
    return NextResponse.json(
      {
        problems,
        isVirtual: true,
        serverNow: new Date().toISOString(),
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  }

  // Official exam requires authenticated user with an active started unfinished session (or Admin)
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const [{ data: profile }, { data: participant }] = await Promise.all([
    supabase.from('profiles').select('id, role').eq('id', user.id).maybeSingle(),
    db
      .from('contest_participants')
      .select('started_at, finished_at')
      .eq('contest_id', contest.id)
      .eq('user_id', user.id)
      .maybeSingle(),
  ]);

  const isAdmin = profile?.role === 'admin';
  const hasActiveSession = Boolean(participant?.started_at && !participant?.finished_at);

  if (!isAdmin && !hasActiveSession) {
    return NextResponse.json(
      {
        error: 'EXAM_SESSION_NOT_ACTIVE',
        message: 'Start your contest attempt before accessing exam questions.',
      },
      { status: 403 }
    );
  }

  const problems = await loadOrderedExamProblems(db, contest);
  return NextResponse.json(
    {
      problems,
      isVirtual: false,
      serverNow: new Date().toISOString(),
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    }
  );
}

/**
 * Stateless Virtual Practice grading (unrated, zero DB writes).
 * Allowed ONLY after `contest.ends_at` so keys can never be probed during live contests.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id || !id.trim()) {
    return NextResponse.json({ error: 'Contest ID is required.' }, { status: 400 });
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'Service client unavailable.' }, { status: 503 });
  }

  const { data: contestRow, error: cErr } = await service
    .from('contests')
    .select(CONTEST_DETAIL_COLUMNS)
    .eq('id', id.trim())
    .maybeSingle();

  if (cErr || !contestRow) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const contest = contestRow as Contest;
  const endsMs = new Date(contest.ends_at).getTime();
  if (!Number.isFinite(endsMs) || Date.now() < endsMs) {
    return NextResponse.json(
      { error: 'VIRTUAL_BEFORE_CONTEST_END' },
      { status: 403 }
    );
  }

  let answers: Record<string, string> = {};
  let flaggedIds: string[] = [];
  try {
    const body = (await request.json()) as {
      answers?: Record<string, string>;
      flaggedIds?: string[];
    };
    if (body.answers && typeof body.answers === 'object') {
      answers = body.answers;
    }
    if (Array.isArray(body.flaggedIds)) {
      flaggedIds = body.flaggedIds.filter((v): v is string => typeof v === 'string');
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const problems = await loadOrderedExamProblems(service, contest);
  const problemIds = problems.map((p) => p.id);

  const [keysRes, secretsRes] = await Promise.all([
    problemIds.length > 0
      ? service
          .from('problem_keys')
          .select('problem_id, answer_key')
          .in('problem_id', problemIds)
      : Promise.resolve({ data: [], error: null }),
    problemIds.length > 0
      ? service
          .from('problem_secrets')
          .select('problem_id, editorial_id, editorial_en')
          .in('problem_id', problemIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const keyByProblem = new Map<string, Record<string, unknown>>();
  for (const row of (keysRes.data ?? []) as Array<{ problem_id: string; answer_key: unknown }>) {
    if (row.answer_key && typeof row.answer_key === 'object') {
      keyByProblem.set(row.problem_id, row.answer_key as Record<string, unknown>);
    }
  }
  const secretByProblem = new Map<string, { editorial_id?: string | null; editorial_en?: string | null }>();
  for (const row of (secretsRes.data ?? []) as Array<{
    problem_id: string;
    editorial_id?: string | null;
    editorial_en?: string | null;
  }>) {
    secretByProblem.set(row.problem_id, row);
  }

  const flaggedSet = new Set(flaggedIds);
  const totalWeight = contest.problems.reduce(
    (sum, s) => sum + resolveQuestionWeight({ points: s.points }),
    0
  );

  const answersForScoring: Record<
    string,
    {
      answered: boolean;
      isCorrect: boolean | null;
      correctStatements?: number | null;
      totalStatements?: number | null;
      scoreRatio?: number | null;
      gradingPending?: boolean;
    }
  > = {};

  const reviewItems: ContestReviewItem[] = problems.map((prob, idx) => {
    const slot = contest.problems[idx];
    const weight = resolveQuestionWeight({ points: slot?.points ?? prob.points });
    const maxNorm = totalWeight > 0 ? Math.round(((weight / totalWeight) * 100) * 100) / 100 : 0;
    const rawAns = (answers[prob.id] ?? '').trim();
    const keyObj = keyByProblem.get(prob.id) ?? {};
    const sec = secretByProblem.get(prob.id);

    let correctOption: string | null = null;
    let isCorrect: boolean | null = null;
    let correctCount: number | null = null;
    let totalCount: number | null = null;
    let scoreRatio: number | null = null;
    let status: ContestReviewItem['status'] = 'unanswered';
    let earnedNorm = 0;

    if (prob.format === 'MCQ') {
      const qf = prob.question_format ?? 'standard';
      if (qf === 'kompleks_bs') {
        const expectedSeq =
          typeof keyObj.bsSequence === 'string'
            ? keyObj.bsSequence.trim().toUpperCase()
            : Array.isArray(keyObj.correctOptionIds)
              ? String(keyObj.correctOptionIds[0] ?? '').trim().toUpperCase()
              : '';
        correctOption = expectedSeq || null;
        if (rawAns && expectedSeq) {
          const cleaned = rawAns.toUpperCase();
          totalCount = expectedSeq.length;
          let matched = 0;
          for (let i = 0; i < expectedSeq.length; i += 1) {
            if (cleaned[i] === expectedSeq[i]) matched += 1;
          }
          correctCount = matched;
          scoreRatio = totalCount > 0 ? matched / totalCount : 0;
          isCorrect = matched === totalCount;
          status = matched === totalCount ? 'correct' : matched > 0 ? 'partial' : 'wrong';
          earnedNorm = Math.round(scoreRatio * maxNorm * 100) / 100;
        }
      } else {
        const correctIds = Array.isArray(keyObj.correctOptionIds)
          ? (keyObj.correctOptionIds as string[]).map((s) => String(s).trim().toUpperCase()).sort()
          : typeof keyObj.correctOption === 'string'
            ? [keyObj.correctOption.trim().toUpperCase()]
            : [];
        correctOption = correctIds.join(',') || null;
        if (rawAns) {
          const picked = rawAns
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
            .sort()
            .join(',');
          isCorrect = Boolean(correctOption && picked === correctOption);
          status = isCorrect ? 'correct' : 'wrong';
          scoreRatio = isCorrect ? 1 : 0;
          earnedNorm = isCorrect ? maxNorm : 0;
        }
      }
    } else if (prob.format === 'ESSAY') {
      if (rawAns) {
        status = 'pending';
      }
    }

    answersForScoring[prob.id] = {
      answered: Boolean(rawAns),
      isCorrect,
      correctStatements: correctCount,
      totalStatements: totalCount,
      scoreRatio,
      gradingPending: prob.format === 'ESSAY' && Boolean(rawAns),
    };

    return {
      question_number: idx + 1,
      submission_id: null,
      problem_id: prob.id,
      problem_code: prob.code,
      problem_label: slot?.label ?? String(idx + 1),
      domain: prob.domain,
      format: prob.format,
      question_format: prob.question_format,
      rating: prob.rating,
      statements: prob.statements,
      public_spec: prob.public_spec,
      format_payload: prob.format_payload,
      essay_parts: prob.essay_parts,
      statement_diagram_config: prob.statement_diagram_config,
      weight,
      max_normalized_points: maxNorm,
      earned_normalized_points: earnedNorm,
      status,
      is_flagged: flaggedSet.has(prob.id),
      answer_text: rawAns || null,
      is_correct: isCorrect,
      correct_count: correctCount,
      total_count: totalCount,
      score_ratio: scoreRatio,
      score: Math.round((scoreRatio ?? 0) * (slot?.points ?? 100)),
      max_score: slot?.points ?? 100,
      correct_option: correctOption,
      editorial_id: sec?.editorial_id ?? '',
      editorial_en: sec?.editorial_en ?? '',
    };
  });

  const summary = computeNormalizedContestScore(
    problems.map((p, idx) => ({
      id: p.id,
      points: contest.problems[idx]?.points ?? p.points,
      format: p.format,
      question_format: p.question_format,
    })),
    answersForScoring
  );

  return NextResponse.json(
    {
      isVirtual: true,
      normalizedScore: summary.totalScoreNormalized,
      correctCount: summary.correct_count,
      wrongCount: summary.wrong_count,
      partialCount: summary.partial_count,
      unansweredCount: summary.unanswered_count,
      review: reviewItems,
      problems,
    },
    { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
  );
}
