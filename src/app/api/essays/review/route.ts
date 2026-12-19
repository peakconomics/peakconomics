import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import {
  buildGeminiGenerateContentUrl,
  getGeminiModelChain,
} from '@/lib/daily-ai-generator';
import {
  evaluateEssayPass,
  normalizeEssayPartKeys,
  normalizeEssayParts,
  type EssayGradingOutcome,
  type EssaySubQuestionKey,
} from '@/lib/essay-types';
import {
  buildEssayReviewPrompt,
  EssayReviewRequestSchema,
  evaluateContestSpoilerGate,
  evaluateReviewRateLimit,
  GEMINI_ESSAY_REVIEW_RESPONSE_SCHEMA,
  GeminiEssayReviewResponseSchema,
  isBlankOrTooShort,
  normalizeSubmissionEssayAnswers,
  reconcileAndClampEssayReview,
  type GeminiEssayReviewResponse,
} from '@/lib/essay-review';
import { normalizeStatementsMap } from '@/lib/i18n/localized';
import type { EssayCriterion, PublicSpec } from '@/lib/types';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const GEMINI_TIMEOUT_MS = 45_000;

interface GeminiRawResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: { message?: string };
}

async function callGeminiEssayGrader(
  apiKey: string,
  systemInstruction: string,
  userPrompt: string
): Promise<{ ok: true; data: GeminiEssayReviewResponse } | { ok: false; error: string }> {
  const models = getGeminiModelChain();
  let lastError = 'Gemini API unavailable.';

  for (const model of models) {
    const url = buildGeminiGenerateContentUrl(model);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemInstruction }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: userPrompt }],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 4096,
            responseMimeType: 'application/json',
            responseSchema: GEMINI_ESSAY_REVIEW_RESPONSE_SCHEMA,
          },
        }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = `Gemini ${model} HTTP ${res.status}: ${errText.slice(0, 240)}`;
        // Fallback cleanly to next model on 404 or transient 503/429
        if (res.status === 404 || res.status === 503 || res.status === 429) {
          console.warn(`[EssayReview] ${lastError} — trying next model.`);
          continue;
        }
        return { ok: false, error: lastError };
      }

      const body = (await res.json()) as GeminiRawResponse;
      const rawText = body.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      if (!rawText.trim()) {
        lastError = `Gemini ${model} returned empty content.`;
        continue;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        // Attempt stripping accidental markdown fences
        const cleaned = rawText
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '');
        try {
          parsedJson = JSON.parse(cleaned);
        } catch {
          return { ok: false, error: 'INVALID_AI_RESPONSE' };
        }
      }

      const validated = GeminiEssayReviewResponseSchema.safeParse(parsedJson);
      if (!validated.success) {
        console.warn('[EssayReview] Zod validation failed:', validated.error.issues);
        return { ok: false, error: 'INVALID_AI_RESPONSE' };
      }

      return { ok: true, data: validated.data };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Gemini request failed.';
      console.warn(`[EssayReview] Gemini ${model} error:`, lastError);
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, error: lastError };
}

export async function POST(request: NextRequest) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsedReq = EssayReviewRequestSchema.safeParse(rawBody);
  if (!parsedReq.success) {
    return NextResponse.json(
      { error: 'Invalid request payload.', details: parsedReq.error.flatten() },
      { status: 400 }
    );
  }

  const { submissionId, targetTable, problemId, contestId, language } = parsedReq.data;

  // 1. Authenticate caller via server Supabase client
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
      { error: 'SUPABASE_SERVICE_ROLE_KEY is required for automated essay review.' },
      { status: 503 }
    );
  }

  // Check admin role
  const { data: callerProfile } = await service
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  const isAdmin = callerProfile?.role === 'admin';

  // 2. Fetch target submission row & verify ownership
  let subOwnerId = '';
  let subProblemId = '';
  let subContestId: string | null = contestId ?? null;
  let rawEssayAnswers: unknown = null;
  let rawPayload: unknown = null;
  let rawAnswerText: string | null = null;

  if (targetTable === 'submissions') {
    const { data: subRow, error: subErr } = await service
      .from('submissions')
      .select('id, user_id, problem_id, contest_id, payload, essay_answers')
      .eq('id', submissionId)
      .maybeSingle();

    if (subErr || !subRow) {
      return NextResponse.json({ error: 'Submission not found.' }, { status: 404 });
    }
    subOwnerId = subRow.user_id;
    subProblemId = subRow.problem_id;
    subContestId = subRow.contest_id ?? contestId ?? null;
    rawEssayAnswers = (subRow as { essay_answers?: unknown }).essay_answers ?? null;
    rawPayload = subRow.payload ?? null;
  } else {
    const { data: cSubRow, error: cSubErr } = await service
      .from('contest_submissions')
      .select('id, user_id, problem_id, contest_id, answer_text, answer_payload, essay_answers')
      .eq('id', submissionId)
      .maybeSingle();

    if (cSubErr || !cSubRow) {
      return NextResponse.json({ error: 'Contest submission not found.' }, { status: 404 });
    }
    subOwnerId = cSubRow.user_id;
    subProblemId = cSubRow.problem_id;
    subContestId = cSubRow.contest_id ?? contestId ?? null;
    rawEssayAnswers = (cSubRow as { essay_answers?: unknown }).essay_answers ?? null;
    rawPayload = cSubRow.answer_payload ?? null;
    rawAnswerText = cSubRow.answer_text ?? null;
  }

  if (subOwnerId !== user.id && !isAdmin) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  }

  if (subProblemId !== problemId) {
    return NextResponse.json({ error: 'Submission does not match problemId.' }, { status: 400 });
  }

  // 3. Mandatory Contest Mode Spoiler Gate
  if (targetTable === 'contest_submissions' || subContestId) {
    if (!subContestId) {
      return NextResponse.json({ error: 'CONTEST_LOCKED' }, { status: 403 });
    }

    const [contestRes, partRes] = await Promise.all([
      service
        .from('contests')
        .select('id, schedule_mode, ends_at, show_results_after_finish')
        .eq('id', subContestId)
        .maybeSingle(),
      service
        .from('contest_participants')
        .select('finished_at')
        .eq('contest_id', subContestId)
        .eq('user_id', subOwnerId)
        .maybeSingle(),
    ]);

    if (contestRes.error || !contestRes.data) {
      return NextResponse.json({ error: 'CONTEST_LOCKED' }, { status: 403 });
    }

    const gate = evaluateContestSpoilerGate({
      finishedAt: partRes.data?.finished_at ?? null,
      showResultsAfterFinish: contestRes.data.show_results_after_finish,
      endsAt: contestRes.data.ends_at,
    });

    if (!gate.allowed) {
      return NextResponse.json({ error: gate.error }, { status: 403 });
    }
  }

  // 4. Server-Side Rate Limiting (`public.essay_review_logs`)
  const oneHourAgoIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { data: recentLogs } = await service
    .from('essay_review_logs')
    .select('problem_id, created_at')
    .eq('user_id', user.id)
    .gte('created_at', oneHourAgoIso)
    .order('created_at', { ascending: false })
    .limit(50);

  if (Array.isArray(recentLogs)) {
    const limitCheck = evaluateReviewRateLimit({
      recentLogs: recentLogs as Array<{ problem_id: string; created_at: string }>,
      problemId,
    });
    if (!limitCheck.allowed) {
      return NextResponse.json(
        { error: limitCheck.error, retryAfterSeconds: limitCheck.retryAfterSeconds },
        { status: 429 }
      );
    }
  }

  // 5. Load Problem & Confidential Grading Reference (`problem_secrets`) server-side
  const [probRes, secretRes] = await Promise.all([
    service
      .from('problems')
      .select('id, code, format, points, statements, public_spec, essay_parts')
      .eq('id', problemId)
      .maybeSingle(),
    service
      .from('problem_secrets')
      .select('editorial_id, editorial_en, model_answer_id, model_answer_en, essay_part_keys')
      .eq('problem_id', problemId)
      .maybeSingle(),
  ]);

  if (probRes.error || !probRes.data) {
    return NextResponse.json({ error: 'Problem not found.' }, { status: 404 });
  }

  if (probRes.data.format !== 'ESSAY') {
    return NextResponse.json({ error: 'Automated essay review only supports ESSAY problems.' }, { status: 400 });
  }

  const statements = normalizeStatementsMap(probRes.data.statements);
  const problemTitle =
    (language === 'id'
      ? statements.id.title || statements.en.title
      : statements.en.title || statements.id.title) || probRes.data.code;
  const caseContext =
    language === 'id'
      ? statements.id.body || statements.en.body
      : statements.en.body || statements.id.body;

  const publicSpec = probRes.data.public_spec as PublicSpec | null;
  const criteria: EssayCriterion[] =
    publicSpec?.format === 'ESSAY' && Array.isArray(publicSpec.criteria) ? publicSpec.criteria : [];
  const rubricSum = criteria.reduce((s, c) => s + (Number(c.maxPoints) || 0), 0);

  const normalizedParts = normalizeEssayParts(
    (probRes.data as { essay_parts?: unknown }).essay_parts
  );
  const effectiveParts =
    normalizedParts.length > 0
      ? normalizedParts
      : [
          {
            id: 'legacy',
            label: 'a',
            prompt_id: statements.id.body,
            prompt_en: statements.en.body,
            max_points: rubricSum > 0 ? rubricSum : 100,
          },
        ];

  const partLabelById = new Map<string, string>();
  for (const p of effectiveParts) partLabelById.set(p.id, p.label);

  const partKeysList: EssaySubQuestionKey[] = normalizeEssayPartKeys(
    (secretRes.data as { essay_part_keys?: unknown } | null)?.essay_part_keys
  );
  const partKeyById = new Map<string, EssaySubQuestionKey>();
  for (const k of partKeysList) partKeyById.set(k.part_id, k);

  const editorialText =
    language === 'id'
      ? (secretRes.data?.editorial_id || secretRes.data?.editorial_en || '')
      : (secretRes.data?.editorial_en || secretRes.data?.editorial_id || '');
  const legacyModelAnswer =
    language === 'id'
      ? (secretRes.data?.model_answer_id || secretRes.data?.model_answer_en || '')
      : (secretRes.data?.model_answer_en || secretRes.data?.model_answer_id || '');

  // 6. Normalize Student Answers & Short-Circuit Blank Parts Deterministically
  const answersByPartId = normalizeSubmissionEssayAnswers({
    essayAnswers: rawEssayAnswers,
    payload: rawPayload,
    answerText: rawAnswerText,
    parts: normalizedParts,
  });

  const nonBlankParts = effectiveParts
    .filter((p) => !isBlankOrTooShort(answersByPartId[p.id]))
    .map((p) => {
      const k = partKeyById.get(p.id);
      const keyPoints = k
        ? language === 'id'
          ? k.key_points_id || k.key_points_en
          : k.key_points_en || k.key_points_id
        : '';
      const prompt =
        language === 'id'
          ? p.prompt_id || p.prompt_en
          : p.prompt_en || p.prompt_id;
      return {
        id: p.id,
        label: p.label,
        prompt,
        max_points: p.max_points,
        keyPoints,
        studentAnswer: answersByPartId[p.id] ?? '',
      };
    });

  let aiRaw: GeminiEssayReviewResponse | null = null;

  if (nonBlankParts.length > 0) {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        { error: 'GEMINI_API_KEY is not configured on the server.' },
        { status: 503 }
      );
    }

    const { systemInstruction, userPrompt } = buildEssayReviewPrompt({
      language,
      problemTitle,
      caseContext,
      editorial: editorialText,
      legacyModelAnswer: normalizedParts.length === 0 ? legacyModelAnswer : undefined,
      nonBlankParts,
      criteria: criteria.map((c, idx) => {
        const linkedId = c.partId ?? c.part_id ?? null;
        return {
          id: c.id,
          title:
            (language === 'id' ? c.titleId || c.titleEn : c.titleEn || c.titleId).trim() ||
            `Criterion ${idx + 1}`,
          guidance: (language === 'id' ? c.guidanceId || c.guidanceEn : c.guidanceEn || c.guidanceId).trim(),
          maxPoints: Math.max(1, Math.round(c.maxPoints || 10)),
          partLabel: linkedId ? (partLabelById.get(linkedId) ?? null) : null,
        };
      }),
    });

    const geminiRes = await callGeminiEssayGrader(apiKey, systemInstruction, userPrompt);
    if (!geminiRes.ok) {
      if (geminiRes.error === 'INVALID_AI_RESPONSE') {
        return NextResponse.json({ error: 'INVALID_AI_RESPONSE' }, { status: 502 });
      }
      return NextResponse.json({ error: geminiRes.error }, { status: 502 });
    }
    aiRaw = geminiRes.data;
  }

  // 7. Reconcile, Clamp Scores, Compute Exact Server Totals & Persist
  const review = reconcileAndClampEssayReview({
    effectiveParts,
    answersByPartId,
    criteria,
    partLabelById,
    aiRaw,
    language,
  });

  // Persist audit log (best-effort if table exists)
  await service.from('essay_review_logs').insert({
    user_id: user.id,
    problem_id: problemId,
    submission_id: submissionId,
    contest_id: subContestId,
  });

  let gradingOutcome: EssayGradingOutcome | null = null;

  if (targetTable === 'submissions') {
    // Finalize grade, 60% pass threshold, unique-user SOLVED deduplication & idempotent 1st-attempt Elo
    const { data: finalizeData, error: finalizeErr } = await service.rpc('finalize_essay_grade', {
      p_submission_id: submissionId,
      p_earned_points: review.overall_score,
      p_max_points: review.max_score,
      p_review_payload: review,
      p_pass_threshold: 60,
    });

    if (!finalizeErr && finalizeData && typeof finalizeData === 'object') {
      gradingOutcome = finalizeData as EssayGradingOutcome;
    } else {
      // Pre-016 fallback: persist review via `save_essay_ai_review` or direct update
      const { error: saveRpcErr } = await service.rpc('save_essay_ai_review', {
        p_target_table: targetTable,
        p_submission_id: submissionId,
        p_review: review,
      });
      if (saveRpcErr) {
        await service
          .from(targetTable)
          .update({
            ai_review: review,
            ai_reviewed_at: review.graded_at,
          })
          .eq('id', submissionId);
      }
      const passEval = evaluateEssayPass(review.overall_score, review.max_score, 60);
      gradingOutcome = {
        submission_id: submissionId,
        status: passEval.status,
        verdict: passEval.passed ? 'AC' : 'WA',
        score: review.overall_score,
        max_score: review.max_score,
        score_pct: passEval.scorePct,
        is_correct: passEval.passed,
        rating_applied: false,
        rating_delta: 0,
        new_rating: null,
        solved_incremented: false,
      };
    }
  } else {
    // Contest submission: persist AI review via `save_essay_ai_review` (never modifies contest Elo here)
    const { error: saveRpcErr } = await service.rpc('save_essay_ai_review', {
      p_target_table: targetTable,
      p_submission_id: submissionId,
      p_review: review,
    });

    if (saveRpcErr) {
      await service
        .from(targetTable)
        .update({
          ai_review: review,
          ai_reviewed_at: review.graded_at,
        })
        .eq('id', submissionId);
    }
  }

  return NextResponse.json({ review, gradingOutcome }, { status: 200 });
}
