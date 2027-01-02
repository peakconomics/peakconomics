import { normalizeProblemRow } from '@/lib/problems-api';
import type { Problem } from '@/lib/types';

/**
 * Keys that must NEVER appear anywhere inside an active contest exam payload
 * returned by `/api/contests/[id]/exam-questions`.
 */
export const FORBIDDEN_EXAM_SECRET_KEYS = [
  'answer_key',
  'correct_key',
  'correctKey',
  'correct_option',
  'correctOption',
  'correctOptionIds',
  'bsSequence',
  'editorial_id',
  'editorial_en',
  'editorial',
  'editorials',
  'model_answer',
  'modelAnswer',
  'modelAnswerId',
  'modelAnswerEn',
  'diagram_config',
  'editorial_diagram_config',
  'editorialDiagramConfig',
  'reference_key',
  'referenceKey',
  'key_points_id',
  'key_points_en',
  'essay_part_keys',
  'is_true',
  'isTrue',
  'is_correct',
  'isCorrect',
  'solution',
  'solution_id',
  'solution_en',
  'grading_notes',
  'rubric_key',
] as const;

const FORBIDDEN_EXAM_SECRET_KEY_SET = new Set<string>(FORBIDDEN_EXAM_SECRET_KEYS);

/**
 * Sanitizes a single DB/API problem row for active in-exam delivery.
 * Uses allowlist reconstruction for nested MCQ options, True/False rows,
 * Cause-Effect / Multi-Statement payloads, and Essay sub-questions, then
 * removes all forbidden top-level secret fields so `findLeakedSecretKeys`
 * returns `[]`.
 */
export function stripProblemSecrets(raw: Record<string, unknown>): Problem {
  const normalized = normalizeProblemRow({
    ...raw,
    editorials: {},
    diagram_config: null,
  });

  // 1. Rebuild `public_spec` cleanly with zero secret flags/model answers
  if (normalized.public_spec.format === 'MCQ') {
    normalized.public_spec = {
      format: 'MCQ',
      multiSelect: Boolean(normalized.public_spec.multiSelect),
      options: (normalized.public_spec.options ?? []).map((opt) => ({
        id: opt.id,
        labelId: opt.labelId,
        labelEn: opt.labelEn,
      })),
    };
  } else if (normalized.public_spec.format === 'ESSAY') {
    normalized.public_spec = {
      format: 'ESSAY',
      criteria: (normalized.public_spec.criteria ?? []).map((c) => ({
        id: c.id,
        titleId: c.titleId,
        titleEn: c.titleEn,
        maxPoints: c.maxPoints,
        guidanceId: c.guidanceId,
        guidanceEn: c.guidanceEn,
      })),
    } as unknown as typeof normalized.public_spec;
  }

  // 2. Rebuild `format_payload` cleanly (strips `is_true` / `isTrue` / `answer` / `correct` from every row)
  if (raw.format_payload && typeof raw.format_payload === 'object' && !Array.isArray(raw.format_payload)) {
    const fp = raw.format_payload as Record<string, unknown>;
    const sanitizedFp: Record<string, unknown> = {};

    const sanitizeTextRow = (entry: unknown): unknown => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const row = entry as Record<string, unknown>;
      const clean: Record<string, unknown> = {};
      if (typeof row.id === 'string' || typeof row.id === 'number') clean.id = row.id;
      if (typeof row.en === 'string') clean.en = row.en;
      if (typeof row.index === 'number') clean.index = row.index;
      if (typeof row.statement_id === 'string') clean.statement_id = row.statement_id;
      if (typeof row.statement_en === 'string') clean.statement_en = row.statement_en;
      if (typeof row.statement === 'string') clean.statement = row.statement;
      if (typeof row.label === 'string') clean.label = row.label;
      return clean;
    };

    const sanitizeLocalizedPair = (pair: unknown): unknown => {
      if (!pair || typeof pair !== 'object' || Array.isArray(pair)) return pair;
      const p = pair as Record<string, unknown>;
      return {
        id: typeof p.id === 'string' ? p.id : '',
        en: typeof p.en === 'string' ? p.en : '',
      };
    };

    for (const [k, v] of Object.entries(fp)) {
      if (FORBIDDEN_EXAM_SECRET_KEY_SET.has(k)) continue;
      if ((k === 'statements' || k === 'rows' || k === 'true_false_rows') && Array.isArray(v)) {
        sanitizedFp[k] = v.map(sanitizeTextRow);
      } else if (k === 'statement' || k === 'premise' || k === 'reason' || k === 'context') {
        sanitizedFp[k] = sanitizeLocalizedPair(v);
      } else if (
        k === 'statement_id' ||
        k === 'statement_en' ||
        k === 'premise_id' ||
        k === 'premise_en' ||
        k === 'reason_id' ||
        k === 'reason_en' ||
        k === 'instruction_id' ||
        k === 'instruction_en' ||
        k === 'context_id' ||
        k === 'context_en' ||
        k === 'kind'
      ) {
        sanitizedFp[k] = v;
      }
    }

    normalized.format_payload = sanitizedFp;
  } else {
    normalized.format_payload = null;
  }

  // 3. Rebuild `essay_parts` cleanly (strips `reference_key`, `model_answer`, `key_points_*`, `grading_notes`)
  if (Array.isArray(normalized.essay_parts) && normalized.essay_parts.length > 0) {
    normalized.essay_parts = normalized.essay_parts.map((part) => ({
      id: part.id,
      label: part.label,
      prompt_id: part.prompt_id,
      prompt_en: part.prompt_en,
      max_points: part.max_points,
    }));
  } else {
    normalized.essay_parts = [];
  }

  // 4. Construct final object omitting all forbidden top-level keys completely
  const out = { ...normalized } as unknown as Record<string, unknown>;
  for (const key of FORBIDDEN_EXAM_SECRET_KEYS) {
    delete out[key];
  }
  delete out.hint_id;
  delete out.hint_en;
  delete out.sub_questions;

  return out as unknown as Problem;
}

/**
 * Recursively walks any JSON-serializable payload and returns dot-paths for every
 * key matching `FORBIDDEN_EXAM_SECRET_KEYS`.
 */
export function findLeakedSecretKeys(payload: unknown, path = ''): string[] {
  const leaks: string[] = [];

  const walk = (value: unknown, currentPath: string) => {
    if (value === null || value === undefined || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        walk(value[i], `${currentPath}[${i}]`);
      }
      return;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = currentPath ? `${currentPath}.${k}` : k;
      if (FORBIDDEN_EXAM_SECRET_KEY_SET.has(k) && v !== undefined) {
        leaks.push(nextPath);
      }
      walk(v, nextPath);
    }
  };

  walk(payload, path);
  return leaks;
}
