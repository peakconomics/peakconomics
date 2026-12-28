import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchProblemEditorial, normalizeProblemRow, SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { defaultAnswerKey, derivePublicSpec } from '@/lib/problemSpec';
import type { AnswerKey, Problem } from '@/lib/types';

export interface CloneProblemDraftResult {
  ok: true;
  id: string;
  code: string;
}

export interface CloneProblemDraftError {
  ok: false;
  error: string;
}

function deepClone<T>(value: T): T {
  if (value === null || value === undefined) return value;
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
}

/**
 * Clones an authored problem (even if locked after submissions) into a fresh unlocked draft
 * with a newly generated code, copied format, domain, statements, options, rubric, and diagrams,
 * and zero submissions / `solved_count = 0`.
 */
export async function cloneProblemAsDraft(params: {
  supabase: SupabaseClient;
  problemId: string;
  isAdmin: boolean;
}): Promise<CloneProblemDraftResult | CloneProblemDraftError> {
  const { supabase, problemId, isAdmin } = params;

  const [probRes, keyRes, edRes] = await Promise.all([
    supabase
      .from('problems')
      .select(SAFE_PROBLEM_COLUMNS)
      .eq('id', problemId)
      .maybeSingle(),
    supabase
      .from('problem_keys')
      .select('answer_key')
      .eq('problem_id', problemId)
      .maybeSingle(),
    fetchProblemEditorial(supabase, problemId),
  ]);

  if (probRes.error || !probRes.data) {
    return {
      ok: false,
      error: probRes.error?.message || 'Unable to load source problem.',
    };
  }

  const src: Problem = normalizeProblemRow(probRes.data);
  const useOfficial = Boolean(isAdmin && (src.is_official || src.problem_source === 'official'));
  const prefix = useOfficial ? 'PKO' : 'PKC';
  const freshCode = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;

  const clonedStatements = deepClone(src.statements);
  if (clonedStatements.id?.title?.trim()) {
    clonedStatements.id.title = `${clonedStatements.id.title.trim()} (Salinan)`;
  }
  if (clonedStatements.en?.title?.trim()) {
    clonedStatements.en.title = `${clonedStatements.en.title.trim()} (Copy)`;
  }

  const rawKey = (keyRes.data?.answer_key ?? null) as AnswerKey | null;
  const clonedKey: AnswerKey = rawKey
    ? deepClone(rawKey)
    : defaultAnswerKey(src.format, src.question_format);

  const res = await fetch('/api/problems', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      problem: {
        code: freshCode,
        domain: src.domain,
        tags: deepClone(src.tags ?? []),
        format: src.format,
        question_format: src.question_format,
        format_payload: deepClone(src.format_payload ?? null),
        essay_parts: deepClone(src.essay_parts ?? null),
        osn_level: src.osn_level,
        rating: src.rating,
        points: src.points,
        suggested_minutes: src.suggested_minutes,
        source: src.source ?? null,
        statements: clonedStatements,
        editorials: { id: '', en: '' },
        public_spec: derivePublicSpec(clonedKey),
        statement_diagram_config: deepClone(src.statement_diagram_config ?? null),
        hint_id: src.hint_id ?? null,
        hint_en: src.hint_en ?? null,
        numeric_tolerance: src.numeric_tolerance ?? null,
        is_official: useOfficial,
        problem_source: useOfficial ? 'official' : 'community',
        visibility: 'public',
        status: 'draft',
      },
      answerKey: clonedKey,
      editorial: edRes.unlocked
        ? {
            editorialId: edRes.editorial_id ?? '',
            editorialEn: edRes.editorial_en ?? '',
            diagramConfig: deepClone(edRes.diagram_config ?? null),
            modelAnswerId: edRes.model_answer_id ?? '',
            modelAnswerEn: edRes.model_answer_en ?? '',
            essayPartKeys: deepClone(edRes.essay_part_keys ?? null),
          }
        : undefined,
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    id?: string;
    code?: string;
    error?: string;
    message_en?: string;
  };

  if (!res.ok || !payload.id) {
    return {
      ok: false,
      error: payload.message_en || payload.error || 'Failed to clone problem as draft.',
    };
  }

  return {
    ok: true,
    id: payload.id,
    code: payload.code ?? freshCode,
  };
}
