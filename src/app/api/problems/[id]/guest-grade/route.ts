import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { gradeTrueFalse } from '@/lib/tf-grading';
import type { EconDiagramConfig } from '@/lib/econ-models';
import type { AnswerKey } from '@/lib/types';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUPPORTED_GUEST_FORMATS = new Set(['standard', 'sebab_akibat', 'kompleks_1234', 'kompleks_bs']);

interface GuestGradeBody {
  answer?: unknown;
}

interface GuestGradeRpcResult {
  is_correct: boolean;
  correct_option: string;
  editorial_id: string;
  editorial_en: string;
  editorial_diagram_config: EconDiagramConfig | null;
  correct_count?: number | null;
  total_count?: number | null;
  score_ratio?: number | null;
  statement_results?: boolean[] | null;
  status?: 'solved' | 'partial' | 'incorrect' | null;
}

function extractAnswerFromKey(key: AnswerKey | null | undefined, questionFormat: string): string {
  if (!key || key.format !== 'MCQ') return '';
  if (questionFormat === 'kompleks_bs') {
    const raw = (key as { bsSequence?: string }).bsSequence ?? key.correctOptionIds?.[0] ?? '';
    return raw.trim().toUpperCase();
  }
  if (Array.isArray(key.correctOptionIds) && key.correctOptionIds.length === 1) {
    return String(key.correctOptionIds[0] ?? '').trim().toUpperCase();
  }
  return '';
}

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

  // Signed-in users must grade via `/api/submissions/grade` so first-attempt Elo rules are never bypassed.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    return NextResponse.json(
      { error: 'Signed-in users should submit through the standard solver.' },
      { status: 403 }
    );
  }

  let body: GuestGradeBody;
  try {
    body = (await request.json()) as GuestGradeBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (typeof body.answer !== 'string') {
    return NextResponse.json({ error: 'Answer must be a non-empty string.' }, { status: 400 });
  }

  const normalizedAnswer = body.answer.trim().toUpperCase();
  if (normalizedAnswer.length === 0 || normalizedAnswer.length > 64) {
    return NextResponse.json({ error: 'Answer must be between 1 and 64 characters.' }, { status: 400 });
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json(
      { error: 'Guest grading service is unavailable.' },
      { status: 503 }
    );
  }

  const { data: rpcData, error: rpcErr } = await service.rpc('grade_problem_guest', {
    p_problem_id: id,
    p_answer: normalizedAnswer,
  });

  if (!rpcErr && rpcData) {
    const result = rpcData as GuestGradeRpcResult;
    return NextResponse.json(
      {
        is_correct: Boolean(result.is_correct),
        correct_option: String(result.correct_option ?? ''),
        editorial_id: String(result.editorial_id ?? ''),
        editorial_en: String(result.editorial_en ?? ''),
        editorial_diagram_config: result.editorial_diagram_config ?? null,
        correct_count:
          typeof result.correct_count === 'number' ? result.correct_count : null,
        total_count:
          typeof result.total_count === 'number' ? result.total_count : null,
        score_ratio:
          typeof result.score_ratio === 'number' ? result.score_ratio : null,
        statement_results: Array.isArray(result.statement_results)
          ? result.statement_results
          : null,
        status: result.status ?? (result.is_correct ? 'solved' : 'incorrect'),
      },
      { status: 200 }
    );
  }

  if (rpcErr) {
    const msg = rpcErr.message || '';
    const code = rpcErr.code || '';

    if (/problem_not_available|answer_key_missing/i.test(msg) || code === 'P0002') {
      return NextResponse.json({ error: 'Problem is not available.' }, { status: 404 });
    }
    if (
      /invalid_answer|invalid_bs_sequence|format_not_supported_for_guest/i.test(msg) ||
      code === 'P0001'
    ) {
      return NextResponse.json({ error: 'Invalid answer or unsupported format.' }, { status: 400 });
    }

    if (/grade_problem_guest/i.test(msg)) {
      const { data: prob, error: probErr } = await service
        .from('problems')
        .select('id, format, question_format, status, visibility')
        .eq('id', id)
        .maybeSingle();

      if (probErr) {
        return NextResponse.json({ error: 'Unable to load problem.' }, { status: 500 });
      }
      if (
        !prob ||
        prob.status !== 'published' ||
        (prob.visibility ?? 'public') !== 'public'
      ) {
        return NextResponse.json({ error: 'Problem is not available.' }, { status: 404 });
      }

      const qf = String(prob.question_format || 'standard');
      if (prob.format !== 'MCQ' || !SUPPORTED_GUEST_FORMATS.has(qf)) {
        return NextResponse.json({ error: 'Unsupported format for guest tryout.' }, { status: 400 });
      }

      const [{ data: secretRow }, { data: keyRow }] = await Promise.all([
        service
          .from('problem_secrets')
          .select('correct_option, editorial_id, editorial_en, diagram_config')
          .eq('problem_id', id)
          .maybeSingle(),
        service
          .from('problem_keys')
          .select('answer_key')
          .eq('problem_id', id)
          .maybeSingle(),
      ]);

      const expected =
        String(secretRow?.correct_option ?? '').trim().toUpperCase() ||
        extractAnswerFromKey(keyRow?.answer_key as AnswerKey | undefined, qf);

      if (!expected) {
        return NextResponse.json({ error: 'Problem is not available.' }, { status: 404 });
      }

      if (qf === 'kompleks_bs') {
        const tf = gradeTrueFalse(expected, normalizedAnswer);
        if (!tf.valid) {
          return NextResponse.json({ error: 'Invalid True/False sequence.' }, { status: 400 });
        }
        return NextResponse.json(
          {
            is_correct: tf.isCorrect,
            correct_option: tf.expectedNorm,
            editorial_id: String(secretRow?.editorial_id ?? ''),
            editorial_en: String(secretRow?.editorial_en ?? ''),
            editorial_diagram_config:
              (secretRow?.diagram_config as EconDiagramConfig | null) ?? null,
            correct_count: tf.correctCount,
            total_count: tf.totalCount,
            score_ratio: tf.scoreRatio,
            statement_results: tf.statementResults,
            status: tf.status,
          },
          { status: 200 }
        );
      }

      const isCorrect = normalizedAnswer === expected;
      return NextResponse.json(
        {
          is_correct: isCorrect,
          correct_option: expected,
          editorial_id: String(secretRow?.editorial_id ?? ''),
          editorial_en: String(secretRow?.editorial_en ?? ''),
          editorial_diagram_config:
            (secretRow?.diagram_config as EconDiagramConfig | null) ?? null,
          correct_count: null,
          total_count: null,
          score_ratio: null,
          statement_results: null,
          status: isCorrect ? 'solved' : 'incorrect',
        },
        { status: 200 }
      );
    }

    return NextResponse.json({ error: 'Unable to grade answer.' }, { status: 500 });
  }

  return NextResponse.json({ error: 'Unable to grade answer.' }, { status: 500 });
}
