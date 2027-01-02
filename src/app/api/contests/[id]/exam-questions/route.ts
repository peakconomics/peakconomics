import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { computeContestDeadlineMs } from '@/lib/contest-engine';
import { findLeakedSecretKeys, stripProblemSecrets } from '@/lib/contest-sanitizer';
import { computeNormalizedContestScore, resolveQuestionWeight } from '@/lib/contest-scoring';
import { SAFE_PROBLEM_COLUMNS, SAFE_PROBLEM_COLUMNS_LEGACY } from '@/lib/problems-api';
import { CONTEST_DETAIL_COLUMNS } from '@/lib/supabase/columns';
import type { Contest, ContestProblemSlot, ContestReviewItem, ContestScheduleMode, Problem } from '@/lib/types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
};

interface OrderedExamBundle {
  slots: Array<{
    questionNumber: number;
    label: string;
    problem_id: string;
    problem_code: string;
    points: number;
  }>;
  questions: Problem[];
}

async function loadOrderedExamProblemsViaService(
  service: NonNullable<ReturnType<typeof getServiceClient>>,
  contest: Contest
): Promise<OrderedExamBundle> {
  const rawSlots = contest.problems ?? [];
  if (rawSlots.length === 0) return { slots: [], questions: [] };
  const ids = rawSlots.map((s) => s.problem_id).filter((v): v is string => Boolean(v));
  const codes = rawSlots.map((s) => s.problem_code).filter(Boolean);

  const primary =
    ids.length > 0
      ? await service.from('problems').select(SAFE_PROBLEM_COLUMNS).in('id', ids)
      : await service.from('problems').select(SAFE_PROBLEM_COLUMNS).in('code', codes);

  let rawData: unknown[] | null = primary.data as unknown[] | null;
  if (
    primary.error &&
    /is_contest_only|is_released|essay_parts|is_official/i.test(primary.error.message)
  ) {
    const fallback =
      ids.length > 0
        ? await service.from('problems').select(SAFE_PROBLEM_COLUMNS_LEGACY).in('id', ids)
        : await service.from('problems').select(SAFE_PROBLEM_COLUMNS_LEGACY).in('code', codes);
    rawData = fallback.data as unknown[] | null;
  }

  // If mixed contest had slots without problem_id, fetch any remaining rows by code
  const rows = (Array.isArray(rawData) ? rawData : []) as Array<Record<string, unknown>>;
  const byId = new Map(rows.map((r) => [String(r.id ?? ''), r]));
  const byCode = new Map(rows.map((r) => [String(r.code ?? '').toUpperCase(), r]));

  const missingCodes = rawSlots
    .filter((s) => {
      const hitId = s.problem_id ? byId.has(s.problem_id) : false;
      const hitCode = s.problem_code ? byCode.has(s.problem_code.toUpperCase()) : false;
      return !hitId && !hitCode && Boolean(s.problem_code);
    })
    .map((s) => s.problem_code);

  if (missingCodes.length > 0) {
    const extraRes = await service
      .from('problems')
      .select(SAFE_PROBLEM_COLUMNS)
      .in('code', missingCodes);
    for (const r of (Array.isArray(extraRes.data) ? extraRes.data : []) as Array<Record<string, unknown>>) {
      byId.set(String(r.id ?? ''), r);
      byCode.set(String(r.code ?? '').toUpperCase(), r);
    }
  }

  const orderedSlots: OrderedExamBundle['slots'] = [];
  const orderedQuestions: Problem[] = [];

  rawSlots.forEach((slot: ContestProblemSlot, idx: number) => {
    const row =
      (slot.problem_id ? byId.get(slot.problem_id) : undefined) ??
      byCode.get(slot.problem_code.toUpperCase());
    if (!row) return;
    const sanitized = stripProblemSecrets(row);
    const weight = resolveQuestionWeight({ points: slot.points ?? sanitized.points });
    sanitized.points = weight;
    orderedSlots.push({
      questionNumber: idx + 1,
      label: slot.label || String(idx + 1),
      problem_id: sanitized.id,
      problem_code: sanitized.code,
      points: weight,
    });
    orderedQuestions.push(sanitized);
  });

  return { slots: orderedSlots, questions: orderedQuestions };
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json(
      { code: 'SUPABASE_NOT_CONFIGURED', error: 'Supabase is not configured.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const { id } = await context.params;
  if (!id || !id.trim()) {
    return NextResponse.json(
      { code: 'MISSING_CONTEST_ID', error: 'Contest ID is required.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const contestId = id.trim();
  const modeParam = request.nextUrl.searchParams.get('mode');
  const isVirtual =
    request.nextUrl.searchParams.get('virtual') === '1' || modeParam === 'virtual';

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { code: 'UNAUTHORIZED', error: 'Authentication required.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const service = getServiceClient();

  // Fallback path when SUPABASE_SERVICE_ROLE_KEY is unavailable: SECURITY DEFINER RPC
  if (!service) {
    const rpcRes = await supabase.rpc('get_contest_exam_payload', {
      p_contest_id: contestId,
      p_virtual: isVirtual,
    });

    if (rpcRes.error) {
      const msg = rpcRes.error.message || 'Failed to load exam questions.';
      if (/UNAUTHORIZED/i.test(msg)) {
        return NextResponse.json({ code: 'UNAUTHORIZED', error: msg }, { status: 401, headers: NO_STORE_HEADERS });
      }
      if (/CONTEST_NOT_FOUND/i.test(msg)) {
        return NextResponse.json({ code: 'CONTEST_NOT_FOUND', error: msg }, { status: 404, headers: NO_STORE_HEADERS });
      }
      if (/CONTEST_ALREADY_SUBMITTED/i.test(msg)) {
        return NextResponse.json(
          { code: 'CONTEST_ALREADY_SUBMITTED', error: 'This exam has already been submitted.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
      if (/CONTEST_SESSION_NOT_ACTIVE/i.test(msg)) {
        return NextResponse.json(
          { code: 'CONTEST_SESSION_NOT_ACTIVE', error: 'Start your contest attempt before accessing exam questions.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
      if (/CONTEST_WINDOW_CLOSED|VIRTUAL_BEFORE_CONTEST_END/i.test(msg)) {
        return NextResponse.json(
          { code: 'CONTEST_WINDOW_CLOSED', error: 'Contest window is closed for this mode.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
      return NextResponse.json(
        { code: 'EXAM_LOAD_RPC_ERROR', error: msg },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    const rpcPayload = (rpcRes.data ?? {}) as {
      session?: { startedAt: string | null; deadlineAt: string | null; tabSwitchCount: number; isVirtual: boolean };
      remainingSeconds?: number;
      serverNow?: string;
      slots?: OrderedExamBundle['slots'];
      questions?: Array<Record<string, unknown>>;
      savedAnswers?: Record<string, string>;
      flaggedIds?: string[];
    };

    const sanitizedQuestions = (Array.isArray(rpcPayload.questions) ? rpcPayload.questions : []).map(
      (row) => stripProblemSecrets(row)
    );
    const leaked = findLeakedSecretKeys(sanitizedQuestions);
    if (leaked.length > 0) {
      return NextResponse.json(
        { code: 'SANITIZER_ASSERTION_FAILED', error: 'Unable to safely serialize exam questions.' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        session: rpcPayload.session ?? { startedAt: null, deadlineAt: null, tabSwitchCount: 0, isVirtual },
        remainingSeconds: rpcPayload.remainingSeconds ?? 0,
        serverNow: rpcPayload.serverNow ?? new Date().toISOString(),
        isVirtual,
        slots: Array.isArray(rpcPayload.slots) ? rpcPayload.slots : [],
        questions: sanitizedQuestions,
        problems: sanitizedQuestions,
        savedAnswers: rpcPayload.savedAnswers ?? {},
        flaggedIds: Array.isArray(rpcPayload.flaggedIds) ? rpcPayload.flaggedIds : [],
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  // Primary privileged server path via service-role client (keeps `public.problems` RLS strictly locked)
  const [{ data: contestRow, error: cErr }, { data: profile }, { data: participant }, { data: solvesRows }] =
    await Promise.all([
      service
        .from('contests')
        .select(CONTEST_DETAIL_COLUMNS)
        .eq('id', contestId)
        .maybeSingle(),
      service.from('profiles').select('id, role').eq('id', user.id).maybeSingle(),
      service
        .from('contest_participants')
        .select('started_at, finished_at, finish_reason, tab_switch_count, flagged_question_ids')
        .eq('contest_id', contestId)
        .eq('user_id', user.id)
        .maybeSingle(),
      service
        .from('contest_solves')
        .select('contest_id')
        .eq('contest_id', contestId)
        .eq('user_id', user.id)
        .limit(1),
    ]);

  if (cErr || !contestRow) {
    return NextResponse.json(
      { code: 'CONTEST_NOT_FOUND', error: 'Contest not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const contest = contestRow as Contest;
  const isAdmin = profile?.role === 'admin';
  const nowMs = Date.now();
  const endsMs = new Date(contest.ends_at).getTime();

  if (isVirtual) {
    if (!isAdmin && (!Number.isFinite(endsMs) || nowMs < endsMs)) {
      return NextResponse.json(
        {
          code: 'CONTEST_WINDOW_CLOSED',
          error: 'Virtual practice unlocks only after the contest window has ended.',
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const bundle = await loadOrderedExamProblemsViaService(service, contest);
    const leaked = findLeakedSecretKeys(bundle.questions);
    if (leaked.length > 0) {
      return NextResponse.json(
        { code: 'SANITIZER_ASSERTION_FAILED', error: 'Unable to safely serialize exam questions.' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    const durationSec = Math.max(1, contest.duration_minutes || 60) * 60;
    return NextResponse.json(
      {
        session: {
          mode: 'virtual',
          startedAt: null,
          deadlineAt: new Date(nowMs + durationSec * 1000).toISOString(),
          tabSwitchCount: 0,
          isVirtual: true,
        },
        remainingSeconds: durationSec,
        serverNow: new Date(nowMs).toISOString(),
        isVirtual: true,
        slots: bundle.slots,
        questions: bundle.questions,
        problems: bundle.questions,
        savedAnswers: {},
        flaggedIds: [],
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  const hasSolves = Array.isArray(solvesRows) && solvesRows.length > 0;
  let remainingSeconds = 0;
  let deadlineAtIso: string | null = null;

  if (!isAdmin) {
    if (participant?.finished_at != null || hasSolves) {
      return NextResponse.json(
        {
          code: 'CONTEST_ALREADY_SUBMITTED',
          error: 'This exam has already been submitted.',
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    if (!participant?.started_at) {
      if (Number.isFinite(endsMs) && nowMs >= endsMs) {
        return NextResponse.json(
          { code: 'CONTEST_WINDOW_CLOSED', error: 'Contest window has ended.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
      return NextResponse.json(
        {
          code: 'CONTEST_SESSION_NOT_ACTIVE',
          error: 'Start your contest attempt before accessing exam questions.',
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const mode: ContestScheduleMode =
      contest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';
    const deadlineMs = computeContestDeadlineMs({
      scheduleMode: mode,
      endsAt: contest.ends_at,
      durationMinutes: contest.duration_minutes,
      startedAt: participant.started_at,
    });
    const effectiveDeadlineMs = deadlineMs ?? endsMs;

    if (Number.isFinite(effectiveDeadlineMs) && nowMs >= effectiveDeadlineMs) {
      await supabase.rpc('finish_contest_attempt', {
        p_contest_id: contest.id,
        p_reason: 'timeout',
      });
      return NextResponse.json(
        {
          code: 'CONTEST_ALREADY_SUBMITTED',
          error: 'Your exam time has expired and your attempt was finalized.',
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    remainingSeconds = Number.isFinite(effectiveDeadlineMs)
      ? Math.max(0, Math.floor((effectiveDeadlineMs - nowMs) / 1000))
      : Math.max(1, contest.duration_minutes || 60) * 60;
    deadlineAtIso = Number.isFinite(effectiveDeadlineMs)
      ? new Date(effectiveDeadlineMs).toISOString()
      : contest.ends_at;
  } else {
    const mode: ContestScheduleMode =
      contest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';
    const dlMs =
      participant?.started_at && !participant?.finished_at
        ? computeContestDeadlineMs({
            scheduleMode: mode,
            endsAt: contest.ends_at,
            durationMinutes: contest.duration_minutes,
            startedAt: participant.started_at,
          })
        : nowMs + Math.max(1, contest.duration_minutes || 60) * 60_000;
    deadlineAtIso = dlMs ? new Date(dlMs).toISOString() : contest.ends_at;
    remainingSeconds = dlMs ? Math.max(0, Math.floor((dlMs - nowMs) / 1000)) : 3600;
  }

  const [bundle, savedRes] = await Promise.all([
    loadOrderedExamProblemsViaService(service, contest),
    service
      .from('contest_submissions')
      .select('problem_id, answer_text')
      .eq('contest_id', contest.id)
      .eq('user_id', user.id),
  ]);

  const leaked = findLeakedSecretKeys(bundle.questions);
  if (leaked.length > 0) {
    return NextResponse.json(
      { code: 'SANITIZER_ASSERTION_FAILED', error: 'Unable to safely serialize exam questions.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const savedAnswers: Record<string, string> = {};
  for (const row of (savedRes.data ?? []) as Array<{ problem_id: string; answer_text: string | null }>) {
    if (row.problem_id && typeof row.answer_text === 'string' && row.answer_text.trim() !== '') {
      savedAnswers[row.problem_id] = row.answer_text;
    }
  }

  const flaggedIds = Array.isArray(participant?.flagged_question_ids)
    ? participant.flagged_question_ids.filter((v): v is string => typeof v === 'string')
    : [];

  return NextResponse.json(
    {
      session: {
        mode: 'official',
        startedAt: participant?.started_at ?? null,
        deadlineAt: deadlineAtIso,
        tabSwitchCount: participant?.tab_switch_count ?? 0,
        isVirtual: false,
      },
      remainingSeconds,
      serverNow: new Date(nowMs).toISOString(),
      isVirtual: false,
      slots: bundle.slots,
      questions: bundle.questions,
      problems: bundle.questions,
      savedAnswers,
      flaggedIds,
    },
    { status: 200, headers: NO_STORE_HEADERS }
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
      { code: 'CONTEST_WINDOW_CLOSED', error: 'VIRTUAL_BEFORE_CONTEST_END' },
      { status: 403, headers: NO_STORE_HEADERS }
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

  const bundle = await loadOrderedExamProblemsViaService(service, contest);
  const problems = bundle.questions;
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
  const totalWeight = bundle.slots.reduce(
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
    const slot = bundle.slots[idx];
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
      points: bundle.slots[idx]?.points ?? p.points,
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
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
