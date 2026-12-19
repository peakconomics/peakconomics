/**
 * Structured Multi-Part Essay & Automated Gemini Essay Review types and helpers.
 */

export interface EssaySubQuestionPublic {
  id: string;
  label: string;
  prompt_id: string;
  prompt_en: string;
  max_points: number;
}

export interface EssaySubQuestionKey {
  part_id: string;
  label: string;
  key_points_id: string;
  key_points_en: string;
}

export interface EssayRubricCriterion {
  id: string;
  title_id: string;
  title_en: string;
  description_id: string;
  description_en: string;
  max_points: number;
  part_id: string | null;
}

export type EssayPartAnswersMap = Record<string, string>;

export interface EssayReviewPartResult {
  part_id: string;
  part_label: string;
  awarded_points: number;
  max_points: number;
  strengths: string[];
  missing_concepts: string[];
  improvement_tip: string;
  is_blank: boolean;
}

export interface EssayReviewRubricResult {
  criterion_title: string;
  part_label: string | null;
  awarded_points: number;
  max_points: number;
  comment: string;
}

export interface EssayReviewPayload {
  version: 1;
  language: 'id' | 'en';
  overall_score: number;
  max_score: number;
  overall_summary: string;
  part_reviews: EssayReviewPartResult[];
  rubric_reviews: EssayReviewRubricResult[];
  graded_at: string;
}

export interface EssayGradingOutcome {
  submission_id: string;
  status: 'solved' | 'attempted' | 'pending_review';
  verdict?: 'AC' | 'WA' | 'PR';
  score: number;
  max_score: number;
  score_pct: number;
  is_correct: boolean;
  attempt_number?: number;
  rating_applied: boolean;
  rating_track?: 'competitive' | 'casual' | 'unrated';
  rating_before?: number | null;
  rating_delta: number;
  new_rating: number | null;
  unrated_reason?: string | null;
  solved_incremented: boolean;
}

export interface PeerReviewRubricScoreItem {
  criterion_id: string;
  criterion_title: string;
  part_label?: string | null;
  awarded_points: number;
  max_points: number;
}

export interface PeerReviewQueueItem {
  submission_id: string;
  problem_id: string;
  problem_code: string;
  title_id: string;
  title_en: string;
  domain: string;
  statement_id: string;
  statement_en: string;
  essay_parts: EssaySubQuestionPublic[];
  rubric_criteria: Array<{
    id: string;
    titleId?: string;
    titleEn?: string;
    guidanceId?: string;
    guidanceEn?: string;
    maxPoints: number;
    partId?: string | null;
    part_id?: string | null;
  }>;
  essay_answers: EssayPartAnswersMap;
  submitted_at: string;
  solver_alias: string;
  existing_review_count: number;
}

export interface EssayPeerReviewRecord {
  id: string;
  submission_id: string;
  problem_id: string;
  reviewer_id: string;
  rubric_scores: PeerReviewRubricScoreItem[];
  total_score: number;
  max_score: number;
  feedback: string;
  created_at: string;
}

export const ESSAY_PASS_THRESHOLD_PCT = 60;

/**
 * Pure helper evaluating whether an essay score passes the 60% Solved threshold.
 */
export function evaluateEssayPass(
  earnedPoints: number,
  maxPoints: number,
  passThresholdPct = ESSAY_PASS_THRESHOLD_PCT
): { scorePct: number; passed: boolean; status: 'solved' | 'attempted' } {
  const safeMax = Number.isFinite(maxPoints) && maxPoints > 0 ? maxPoints : 0;
  const safeEarned =
    Number.isFinite(earnedPoints) && safeMax > 0
      ? Math.min(safeMax, Math.max(0, earnedPoints))
      : 0;
  const scorePct = safeMax > 0 ? Math.round((safeEarned / safeMax) * 10000) / 100 : 0;
  const passed = scorePct >= passThresholdPct;
  return {
    scorePct,
    passed,
    status: passed ? 'solved' : 'attempted',
  };
}

/**
 * Validates peer review rubric scores and feedback text (>= 10 non-whitespace chars).
 */
export function validatePeerReviewInput(
  rubricScores: PeerReviewRubricScoreItem[],
  feedback: string
): { valid: boolean; totalScore: number; maxScore: number; error: 'EMPTY_RUBRIC' | 'SCORE_OUT_OF_RANGE' | 'FEEDBACK_TOO_SHORT' | null } {
  if (!Array.isArray(rubricScores) || rubricScores.length === 0) {
    return { valid: false, totalScore: 0, maxScore: 0, error: 'EMPTY_RUBRIC' };
  }
  let totalScore = 0;
  let maxScore = 0;
  for (const item of rubricScores) {
    const awarded = Number(item.awarded_points);
    const max = Number(item.max_points);
    if (!Number.isFinite(awarded) || !Number.isFinite(max) || max <= 0 || awarded < 0 || awarded > max) {
      return { valid: false, totalScore: 0, maxScore: 0, error: 'SCORE_OUT_OF_RANGE' };
    }
    totalScore += awarded;
    maxScore += max;
  }
  if (feedback.trim().length < 10) {
    return { valid: false, totalScore, maxScore, error: 'FEEDBACK_TOO_SHORT' };
  }
  return { valid: true, totalScore, maxScore, error: null };
}

export const ESSAY_PART_LABELS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'] as const;
export const MIN_ESSAY_PARTS = 1;
export const MAX_ESSAY_PARTS = 10;

/**
 * Assigns sequential lowercase letters `'a'`, `'b'`, `'c'` ... up to `'j'`
 * without mutating the input array.
 */
export function relabelEssayParts<T extends { label: string }>(parts: T[]): T[] {
  return parts.slice(0, MAX_ESSAY_PARTS).map((part, idx) => ({
    ...part,
    label: ESSAY_PART_LABELS[idx] ?? String.fromCharCode(97 + idx),
  }));
}

/**
 * Safely normalizes raw `problems.essay_parts` JSONB into an ordered array of
 * `EssaySubQuestionPublic`. Returns `[]` for legacy single-part essays (`null`, `[]`, or invalid).
 */
export function normalizeEssayParts(raw: unknown): EssaySubQuestionPublic[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const parsed: EssaySubQuestionPublic[] = [];
  for (let i = 0; i < Math.min(raw.length, MAX_ESSAY_PARTS); i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id =
      typeof obj.id === 'string' && obj.id.trim().length > 0
        ? obj.id.trim()
        : `part_${ESSAY_PART_LABELS[parsed.length] ?? i + 1}`;
    const maxPtsRaw =
      typeof obj.max_points === 'number'
        ? obj.max_points
        : typeof obj.maxPoints === 'number'
          ? obj.maxPoints
          : Number(obj.max_points ?? 0);
    const max_points = Number.isFinite(maxPtsRaw) ? Math.max(1, Math.min(100, Math.round(maxPtsRaw))) : 10;
    parsed.push({
      id,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().toLowerCase() : 'a',
      prompt_id:
        typeof obj.prompt_id === 'string'
          ? obj.prompt_id
          : typeof obj.promptId === 'string'
            ? obj.promptId
            : '',
      prompt_en:
        typeof obj.prompt_en === 'string'
          ? obj.prompt_en
          : typeof obj.promptEn === 'string'
            ? obj.promptEn
            : '',
      max_points,
    });
  }
  return relabelEssayParts(parsed);
}

/**
 * Safely normalizes raw `problem_secrets.essay_part_keys` JSONB.
 */
export function normalizeEssayPartKeys(raw: unknown): EssaySubQuestionKey[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const out: EssaySubQuestionKey[] = [];
  for (let i = 0; i < Math.min(raw.length, MAX_ESSAY_PARTS); i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const part_id =
      typeof obj.part_id === 'string' && obj.part_id.trim()
        ? obj.part_id.trim()
        : typeof obj.partId === 'string' && obj.partId.trim()
          ? obj.partId.trim()
          : '';
    if (!part_id) continue;
    out.push({
      part_id,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().toLowerCase() : ESSAY_PART_LABELS[i] ?? 'a',
      key_points_id:
        typeof obj.key_points_id === 'string'
          ? obj.key_points_id
          : typeof obj.keyPointsId === 'string'
            ? obj.keyPointsId
            : '',
      key_points_en:
        typeof obj.key_points_en === 'string'
          ? obj.key_points_en
          : typeof obj.keyPointsEn === 'string'
            ? obj.keyPointsEn
            : '',
    });
  }
  return out;
}

/**
 * Returns `true` when the essay problem has structured multi-part sub-questions;
 * `false` when `essay_parts` is `null`, `undefined`, or `[]` (legacy single-part essay).
 */
export function isMultiPartEssay(essayParts: EssaySubQuestionPublic[] | null | undefined): boolean {
  return Array.isArray(essayParts) && essayParts.length > 0;
}

/**
 * Removes a sub-question from `parts` (minimum 1 kept), relabels remaining parts
 * contiguously (`a`, `b`, `c`...), and resets any rubric criterion referencing
 * the removed `partId` back to `part_id: null` / `partId: null`.
 */
export function deleteEssayPartAndResetRubric<
  P extends { id: string; label: string },
  C extends { partId?: string | null; part_id?: string | null }
>(
  parts: P[],
  criteria: C[],
  partIdToDelete: string
): { parts: P[]; criteria: C[] } {
  if (parts.length <= MIN_ESSAY_PARTS) {
    return { parts, criteria };
  }
  const remaining = relabelEssayParts(parts.filter((p) => p.id !== partIdToDelete));
  const nextCriteria = criteria.map((c) => {
    const linked = c.partId ?? c.part_id ?? null;
    if (linked === partIdToDelete) {
      return { ...c, partId: null, part_id: null };
    }
    return c;
  });
  return { parts: remaining, criteria: nextCriteria };
}

export interface EssayPartsValidationResult {
  valid: boolean;
  totalPoints: number;
  pointsError: boolean;
  invalidPointsPartIds: string[];
  emptyPromptPartIds: string[];
}

/**
 * Validates structured essay sub-questions:
 * - 1..10 items
 * - every part has `max_points >= 1`
 * - sum of `max_points` across all parts === 100
 * - every part has a non-empty prompt in `activeLang` (or either language if `activeLang` not specified)
 */
export function validateEssaySubQuestions(
  parts: EssaySubQuestionPublic[],
  activeLang?: 'id' | 'en'
): EssayPartsValidationResult {
  if (!Array.isArray(parts) || parts.length < MIN_ESSAY_PARTS || parts.length > MAX_ESSAY_PARTS) {
    return {
      valid: false,
      totalPoints: 0,
      pointsError: true,
      invalidPointsPartIds: [],
      emptyPromptPartIds: [],
    };
  }

  let totalPoints = 0;
  const invalidPointsPartIds: string[] = [];
  const emptyPromptPartIds: string[] = [];

  for (const part of parts) {
    const pts = Number(part.max_points);
    if (!Number.isFinite(pts) || pts < 1 || pts > 100) {
      invalidPointsPartIds.push(part.id);
    } else {
      totalPoints += Math.round(pts);
    }

    const hasActivePrompt = activeLang
      ? (activeLang === 'id' ? part.prompt_id : part.prompt_en).trim().length > 0 ||
        (activeLang === 'id' ? part.prompt_en : part.prompt_id).trim().length > 0
      : part.prompt_id.trim().length > 0 || part.prompt_en.trim().length > 0;

    if (!hasActivePrompt) {
      emptyPromptPartIds.push(part.id);
    }
  }

  const pointsError = totalPoints !== 100 || invalidPointsPartIds.length > 0;
  const valid = !pointsError && emptyPromptPartIds.length === 0;

  return {
    valid,
    totalPoints,
    pointsError,
    invalidPointsPartIds,
    emptyPromptPartIds,
  };
}

/** Counts words and characters cleanly for live essay counters. */
export function countWordsAndChars(text: string | null | undefined): { words: number; chars: number } {
  const raw = text ?? '';
  const trimmed = raw.trim();
  const words = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
  return { words, chars: raw.length };
}

/** Generates a stable client/server UUID for new essay sub-questions. */
export function createEssayPartId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `part_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Safely parses a raw JSONB `ai_review` column into `EssayReviewPayload | null`. */
export function parseStoredEssayReview(raw: unknown): EssayReviewPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<EssayReviewPayload>;
  if (
    obj.version !== 1 ||
    (obj.language !== 'id' && obj.language !== 'en') ||
    typeof obj.overall_score !== 'number' ||
    typeof obj.max_score !== 'number' ||
    typeof obj.overall_summary !== 'string' ||
    !Array.isArray(obj.part_reviews)
  ) {
    return null;
  }
  return {
    version: 1,
    language: obj.language,
    overall_score: obj.overall_score,
    max_score: obj.max_score,
    overall_summary: obj.overall_summary,
    part_reviews: obj.part_reviews,
    rubric_reviews: Array.isArray(obj.rubric_reviews) ? obj.rubric_reviews : [],
    graded_at: typeof obj.graded_at === 'string' ? obj.graded_at : new Date().toISOString(),
  };
}
