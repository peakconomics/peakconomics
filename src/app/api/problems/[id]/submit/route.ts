import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { ANSWER_COOLDOWN_SECONDS } from '@/lib/constants';
import { evaluateSubmission } from '@/lib/grading/engine';
import type { AnswerKey, SubmissionPayload } from '@/lib/types';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SubmitProblemBody {
  payload?: SubmissionPayload;
  essayAnswers?: Record<string, string>;
  requestPeerReview?: boolean;
}

function cooldownResponse(retryAfterSeconds: number) {
  const wait = Math.max(1, Math.ceil(retryAfterSeconds));
  return NextResponse.json(
    {
      error: 'ANSWER_COOLDOWN',
      errorCode: 'ANSWER_COOLDOWN',
      retryAfterSeconds: wait,
      message_en: `Wait ${wait}s before submitting another answer to this problem.`,
      message_id: `Tunggu ${wait} detik sebelum menjawab soal ini lagi.`,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(wait),
      },
    }
  );
}

/**
 * Practice Problem Submission Endpoint (`POST /api/problems/[id]/submit`).
 * Enforces the 15-second per-question `(user_id, problem_id)` cooldown BEFORE any DB write
 * for both Practice Essays and Practice MCQ/True-False problems.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id || !UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Invalid problem ID.' }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json(
      { error: 'Submission service is unavailable.' },
      { status: 503 }
    );
  }

  let body: SubmitProblemBody;
  try {
    body = (await request.json()) as SubmitProblemBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  // Strict 15-second PER-QUESTION cooldown pre-check (zero DB writes on violation)
  const { data: latestSub } = await service
    .from('submissions')
    .select('created_at')
    .eq('user_id', user.id)
    .eq('problem_id', id)
    .is('contest_id', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latestSub?.created_at) {
    const elapsedMs = Date.now() - new Date(latestSub.created_at).getTime();
    const cooldownMs = ANSWER_COOLDOWN_SECONDS * 1000;
    if (Number.isFinite(elapsedMs) && elapsedMs < cooldownMs) {
      const remaining = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
      return cooldownResponse(remaining);
    }
  }

  // Practice Essay Submission Branch
  if (body.essayAnswers && typeof body.essayAnswers === 'object') {
    const { data: essayData, error: essayErr } = await supabase.rpc('submit_essay_attempt', {
      p_problem_id: id,
      p_essay_answers: body.essayAnswers,
      p_request_peer_review: body.requestPeerReview !== false,
      p_contest_id: null,
    });

    if (essayErr) {
      const m = essayErr.message.match(/(?:ANSWER_COOLDOWN|submission_cooldown):(\d+)/);
      if (m) {
        return cooldownResponse(Number(m[1]) || ANSWER_COOLDOWN_SECONDS);
      }
      return NextResponse.json({ error: essayErr.message }, { status: 400 });
    }

    return NextResponse.json(essayData, { status: 200 });
  }

  // Practice Objective Problem Submission Branch
  if (!body.payload) {
    return NextResponse.json({ error: 'Missing payload or essayAnswers.' }, { status: 400 });
  }

  const { data: problem, error: probErr } = await service
    .from('problems')
    .select('id, code, format, points, status, author_id')
    .eq('id', id)
    .maybeSingle();

  if (probErr || !problem) {
    return NextResponse.json({ error: 'Problem not found.' }, { status: 404 });
  }

  if (problem.status !== 'published' && problem.author_id !== user.id) {
    const { data: prof } = await service
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    if (!prof || prof.role !== 'admin') {
      return NextResponse.json({ error: 'Problem is not published.' }, { status: 403 });
    }
  }

  const { data: keyRow, error: keyErr } = await service
    .from('problem_keys')
    .select('answer_key')
    .eq('problem_id', problem.id)
    .maybeSingle();

  if (keyErr || !keyRow) {
    return NextResponse.json({ error: 'Answer key not configured for this problem.' }, { status: 500 });
  }

  let result;
  try {
    result = evaluateSubmission(keyRow.answer_key as AnswerKey, problem.points, body.payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Grading error.' },
      { status: 400 }
    );
  }

  if (result.validationError) {
    return NextResponse.json({ result, submission: null }, { status: 200 });
  }

  const baseRpcArgs = {
    p_user_id: user.id,
    p_problem_id: problem.id,
    p_verdict: result.verdict,
    p_score: result.score,
    p_max_score: result.maxScore,
    p_diagnostic: result.diagnostic,
    p_payload: body.payload,
    p_contest_id: null,
    p_room_code: null,
  };

  let { data: atomicData, error: rpcErr } = await service.rpc('record_graded_submission', {
    ...baseRpcArgs,
    p_correct_count: result.correctCount ?? null,
    p_total_count: result.totalCount ?? null,
    p_score_ratio: result.scoreRatio ?? null,
    p_statement_results: result.statementResults ?? null,
    p_status_override: result.status ?? null,
  });

  if (
    rpcErr &&
    /Could not find the function|p_correct_count|p_score_ratio/i.test(rpcErr.message)
  ) {
    const retry = await service.rpc('record_graded_submission', baseRpcArgs);
    atomicData = retry.data;
    rpcErr = retry.error;
  }

  if (rpcErr) {
    const m = rpcErr.message.match(/(?:ANSWER_COOLDOWN|submission_cooldown):(\d+)/);
    if (m) {
      return cooldownResponse(Number(m[1]) || ANSWER_COOLDOWN_SECONDS);
    }
    return NextResponse.json({ error: rpcErr.message }, { status: 400 });
  }

  const parsed = (atomicData ?? {}) as {
    submission?: unknown;
    attempt_number?: number;
    is_rated?: boolean;
    rating_track?: 'competitive' | 'casual' | 'unrated';
    rating_before?: number | null;
    rating_after?: number | null;
    rating_delta?: number;
    unrated_reason?: string | null;
    editorial?: unknown;
  };

  return NextResponse.json(
    {
      result,
      submission: parsed.submission ?? null,
      ratingUpdate: {
        attempt_number: parsed.attempt_number ?? 1,
        is_rated: Boolean(parsed.is_rated),
        rating_track: parsed.rating_track ?? 'unrated',
        rating_before: parsed.rating_before ?? null,
        rating_after: parsed.rating_after ?? null,
        rating_delta: parsed.rating_delta ?? 0,
        unrated_reason: parsed.unrated_reason ?? null,
      },
      editorial: parsed.editorial ?? null,
    },
    { status: 200 }
  );
}
