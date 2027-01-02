import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { resolveQuestionWeight } from '@/lib/contest-scoring';
import {
  canViewFullContestReview,
  deriveSessionFromParticipant,
  resolveContestLobbyStatus,
} from '@/lib/contest-state';
import { CONTEST_DETAIL_COLUMNS } from '@/lib/supabase/columns';
import { normalizeProblemRow, SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import type { Contest, ContestParticipant, ContestReviewItem, Problem } from '@/lib/types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
};

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json(
      { code: 'SUPABASE_NOT_CONFIGURED', error: 'Supabase is not configured.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const { id } = await context.params;
  const contestId = (id ?? '').trim();
  if (!contestId) {
    return NextResponse.json(
      { code: 'MISSING_CONTEST_ID', error: 'Contest ID is required.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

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

  // Fallback path when service-role key is absent: SECURITY DEFINER RPC
  if (!service) {
    const rpcRes = await supabase.rpc('get_contest_review_payload', {
      p_contest_id: contestId,
    });
    if (rpcRes.error) {
      const msg = rpcRes.error.message || 'Failed to load contest review.';
      if (/UNAUTHORIZED/i.test(msg)) {
        return NextResponse.json({ code: 'UNAUTHORIZED', error: msg }, { status: 401, headers: NO_STORE_HEADERS });
      }
      if (/CONTEST_NOT_FOUND/i.test(msg)) {
        return NextResponse.json({ code: 'CONTEST_NOT_FOUND', error: msg }, { status: 404, headers: NO_STORE_HEADERS });
      }
      if (/REVIEW_NOT_AVAILABLE/i.test(msg)) {
        return NextResponse.json(
          { code: 'REVIEW_NOT_AVAILABLE', error: 'Complete the contest before viewing review.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
      return NextResponse.json(
        { code: 'REVIEW_RPC_ERROR', error: msg },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    const payload = (rpcRes.data ?? {}) as Record<string, unknown>;
    return NextResponse.json(payload, { status: 200, headers: NO_STORE_HEADERS });
  }

  // Primary server-authorized service-role path
  const [{ data: contestRow, error: cErr }, { data: profile }, { data: partRow }, { data: solvesRows }] =
    await Promise.all([
      service
        .from('contests')
        .select(CONTEST_DETAIL_COLUMNS)
        .eq('id', contestId)
        .maybeSingle(),
      service.from('profiles').select('id, role').eq('id', user.id).maybeSingle(),
      service
        .from('contest_participants')
        .select('contest_id, user_id, started_at, finished_at, finish_reason, tab_switch_count, total_score, normalized_score, correct_count, wrong_count, partial_count, unanswered_count, duration_seconds, penalty_minutes, elo_before, elo_after, elo_delta, elo_status, elo_finalized_at, elo_breakdown, flagged_question_ids, question_timings')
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
  const participant = (partRow ?? null) as ContestParticipant | null;
  const isHostOrAdmin = Boolean(profile?.role === 'admin' || contest.created_by === user.id);
  const hasStandingsEntry = Boolean(
    participant?.finished_at != null || (Array.isArray(solvesRows) && solvesRows.length > 0)
  );
  const lobbyRes = resolveContestLobbyStatus({
    contest,
    attempt: deriveSessionFromParticipant(participant),
    hasStandingsEntry,
    now: Date.now(),
  });

  if (lobbyRes.state !== 'COMPLETED' && !isHostOrAdmin) {
    return NextResponse.json(
      {
        code: 'REVIEW_NOT_AVAILABLE',
        error: 'Complete this contest before viewing results and review.',
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const access = canViewFullContestReview({
    contest,
    lobbyState: isHostOrAdmin ? 'COMPLETED' : lobbyRes.state,
    now: Date.now(),
    isHostOrAdmin,
  });

  if (!access.allowed) {
    return NextResponse.json(
      {
        unlocked: false,
        reason: access.reason,
        unlocksAt: access.unlocksAt ?? contest.ends_at,
        participant,
        questions: [],
        review: [],
        serverNow: new Date().toISOString(),
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  const slots = contest.problems ?? [];
  const ids = slots.map((s) => s.problem_id).filter((v): v is string => Boolean(v));
  const codes = slots.map((s) => s.problem_code).filter(Boolean);

  const probRes =
    ids.length > 0
      ? await service.from('problems').select(`${SAFE_PROBLEM_COLUMNS}, diagram_config`).in('id', ids)
      : codes.length > 0
        ? await service.from('problems').select(`${SAFE_PROBLEM_COLUMNS}, diagram_config`).in('code', codes)
        : { data: [], error: null };

  const rawRows = (Array.isArray(probRes.data) ? probRes.data : []) as Array<Record<string, unknown>>;
  const byId = new Map(rawRows.map((r) => [String(r.id ?? ''), r]));
  const byCode = new Map(rawRows.map((r) => [String(r.code ?? '').toUpperCase(), r]));

  const orderedIds = Array.from(
    new Set(
      slots
        .map((slot) => {
          const hit =
            (slot.problem_id ? byId.get(slot.problem_id) : undefined) ??
            byCode.get(slot.problem_code.toUpperCase());
          return hit ? String(hit.id ?? '') : '';
        })
        .filter(Boolean)
    )
  );

  const [keysRes, secretsRes, subsRes, mistakesRes] = await Promise.all([
    orderedIds.length > 0
      ? service.from('problem_keys').select('problem_id, answer_key').in('problem_id', orderedIds)
      : Promise.resolve({ data: [], error: null }),
    orderedIds.length > 0
      ? service
          .from('problem_secrets')
          .select('problem_id, correct_option, editorial_id, editorial_en, diagram_config, essay_part_keys')
          .in('problem_id', orderedIds)
      : Promise.resolve({ data: [], error: null }),
    orderedIds.length > 0
      ? service
          .from('contest_submissions')
          .select('id, problem_id, problem_label, answer_text, essay_answers, ai_review, ai_reviewed_at, is_correct, score, max_score, correct_count, total_count, score_ratio, statement_results')
          .eq('contest_id', contest.id)
          .eq('user_id', user.id)
          .in('problem_id', orderedIds)
      : Promise.resolve({ data: [], error: null }),
    service
      .from('user_mistake_notebook')
      .select('problem_id')
      .eq('user_id', user.id)
      .eq('source_contest_id', contest.id),
  ]);

  const keyByProblem = new Map<string, Record<string, unknown>>();
  for (const r of (keysRes.data ?? []) as Array<{ problem_id: string; answer_key: unknown }>) {
    if (r.answer_key && typeof r.answer_key === 'object') {
      keyByProblem.set(r.problem_id, r.answer_key as Record<string, unknown>);
    }
  }
  const secretByProblem = new Map<string, Record<string, unknown>>();
  for (const r of (secretsRes.data ?? []) as Array<Record<string, unknown>>) {
    secretByProblem.set(String(r.problem_id ?? ''), r);
  }
  const subByProblem = new Map<string, Record<string, unknown>>();
  for (const r of (subsRes.data ?? []) as Array<Record<string, unknown>>) {
    subByProblem.set(String(r.problem_id ?? ''), r);
  }

  const flaggedIds = Array.isArray(participant?.flagged_question_ids)
    ? participant.flagged_question_ids.filter((v): v is string => typeof v === 'string')
    : [];
  const flaggedSet = new Set(flaggedIds);

  const totalWeight = slots.reduce(
    (sum, s) => sum + resolveQuestionWeight({ points: s.points }),
    0
  );

  const questions: Problem[] = [];
  const review: ContestReviewItem[] = [];

  slots.forEach((slot, idx) => {
    const raw =
      (slot.problem_id ? byId.get(slot.problem_id) : undefined) ??
      byCode.get(slot.problem_code.toUpperCase());
    if (!raw) return;

    const prob = normalizeProblemRow({ ...raw, editorials: {} });
    questions.push(prob);

    const keyObj = keyByProblem.get(prob.id) ?? {};
    const sec = secretByProblem.get(prob.id);
    const sub = subByProblem.get(prob.id);

    const weight = resolveQuestionWeight({ points: slot.points ?? prob.points });
    const maxNorm = totalWeight > 0 ? Math.round(((weight / totalWeight) * 100) * 100) / 100 : 0;

    let correctOption: string | null =
      typeof sec?.correct_option === 'string' && sec.correct_option.trim()
        ? sec.correct_option.trim().toUpperCase()
        : null;
    if (!correctOption) {
      if (typeof keyObj.bsSequence === 'string' && keyObj.bsSequence.trim()) {
        correctOption = keyObj.bsSequence.trim().toUpperCase();
      } else if (Array.isArray(keyObj.correctOptionIds) && keyObj.correctOptionIds.length > 0) {
        correctOption = keyObj.correctOptionIds.map((v) => String(v).trim().toUpperCase()).join(',');
      } else if (typeof keyObj.correctOption === 'string' && keyObj.correctOption.trim()) {
        correctOption = keyObj.correctOption.trim().toUpperCase();
      }
    }

    const answerText = typeof sub?.answer_text === 'string' ? sub.answer_text : null;
    const essayAnswers =
      sub?.essay_answers && typeof sub.essay_answers === 'object'
        ? (sub.essay_answers as Record<string, string>)
        : null;
    const hasAnswer = Boolean(
      (answerText && answerText.trim() !== '') ||
        (essayAnswers && Object.values(essayAnswers).some((v) => typeof v === 'string' && v.trim() !== ''))
    );

    const scoreRatio =
      typeof sub?.score_ratio === 'number'
        ? sub.score_ratio
        : sub?.is_correct === true
          ? 1
          : 0;
    const aiReview = (sub?.ai_review ?? null) as ContestReviewItem['ai_review'];
    let status: ContestReviewItem['status'] = 'unanswered';
    let earnedNorm = 0;

    if (hasAnswer) {
      if (prob.format === 'ESSAY') {
        if (!aiReview && !sub?.ai_reviewed_at) {
          status = 'pending';
        } else {
          const overall = Number(aiReview?.overall_score ?? sub?.score ?? 0);
          const maxPts = Math.max(1, Number(aiReview?.max_score ?? sub?.max_score ?? 100));
          const ratio = Math.max(0, Math.min(1, overall / maxPts));
          earnedNorm = Math.round(ratio * maxNorm * 100) / 100;
          status = ratio >= 0.999999 ? 'correct' : ratio > 0 ? 'partial' : 'wrong';
        }
      } else if (prob.question_format === 'kompleks_bs') {
        earnedNorm = Math.round(Math.max(0, Math.min(1, scoreRatio)) * maxNorm * 100) / 100;
        status = scoreRatio >= 0.999999 ? 'correct' : scoreRatio > 0.000001 ? 'partial' : 'wrong';
      } else {
        status = sub?.is_correct === true ? 'correct' : 'wrong';
        earnedNorm = sub?.is_correct === true ? maxNorm : 0;
      }
    }

    review.push({
      question_number: idx + 1,
      submission_id: typeof sub?.id === 'string' ? sub.id : null,
      problem_id: prob.id,
      problem_code: prob.code,
      problem_label: slot.label || String(idx + 1),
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
      answer_text: answerText,
      essay_answers: essayAnswers ?? undefined,
      ai_review: aiReview,
      ai_reviewed_at: typeof sub?.ai_reviewed_at === 'string' ? sub.ai_reviewed_at : null,
      is_correct: typeof sub?.is_correct === 'boolean' ? sub.is_correct : null,
      score: typeof sub?.score === 'number' ? sub.score : 0,
      max_score: typeof sub?.max_score === 'number' ? sub.max_score : weight,
      correct_count: typeof sub?.correct_count === 'number' ? sub.correct_count : null,
      total_count: typeof sub?.total_count === 'number' ? sub.total_count : null,
      score_ratio: typeof sub?.score_ratio === 'number' ? sub.score_ratio : null,
      correct_option: correctOption,
      editorial_id: typeof sec?.editorial_id === 'string' ? sec.editorial_id : '',
      editorial_en: typeof sec?.editorial_en === 'string' ? sec.editorial_en : '',
      editorial_diagram_config: (sec?.diagram_config ?? raw.diagram_config ?? null) as unknown,
      essay_part_keys: Array.isArray(sec?.essay_part_keys) ? sec.essay_part_keys : [],
    } as ContestReviewItem);
  });

  const savedMistakeIds = ((mistakesRes.data ?? []) as Array<{ problem_id: string }>).map(
    (r) => r.problem_id
  );

  return NextResponse.json(
    {
      unlocked: true,
      reason: null,
      unlocksAt: null,
      participant,
      normalizedScore: participant?.normalized_score ?? 0,
      questionTimings: participant?.question_timings ?? null,
      flaggedIds,
      savedMistakeIds,
      questions,
      review,
      serverNow: new Date().toISOString(),
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
