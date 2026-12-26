/**
 * Pure normalized 100-point contest scoring module for Peakconomics.
 *
 * Every contest scales its relative question weights (`contest_pts` / `weight` / legacy `points`)
 * to a total of 100 points:
 *   - 50 equal-weight questions (weight 1 or legacy 100) -> 2 pts each (100 total)
 *   - 40 equal-weight questions -> 2.5 pts each (100 total)
 *   - Mixed weights (e.g., 4 MCQs of weight 1 + 1 Essay of weight 4) -> 12.5 each + 50 = 100
 *
 * Zero database or React dependencies.
 */

export type ContestQuestionGradingFormat =
  | 'multiple_choice'
  | 'cause_effect'
  | 'multi_statement'
  | 'true_false'
  | 'case_analysis'
  | 'curves_calculations'
  | 'standard'
  | 'sebab_akibat'
  | 'kompleks_1234'
  | 'kompleks_bs'
  | 'derivation'
  | 'MCQ'
  | 'ESSAY'
  | string;

export interface QuestionGradingResultInput {
  /** Whether the participant actually submitted/entered an answer for this question. */
  answered?: boolean;
  /** Objective correctness flag (MCQ / Cause & Effect / Multi-Statement / full T-F). */
  isCorrect?: boolean | null;
  /** True/False proportional counts. */
  correctStatements?: number | null;
  totalStatements?: number | null;
  /** Essay earned & maximum rubric points. */
  earnedEssayPts?: number | null;
  maxEssayPts?: number | null;
  /** True when an essay has been submitted but not yet graded by AI/host. */
  gradingPending?: boolean;
  /** Optional pre-computed ratio in [0, 1] (e.g. `contest_submissions.score_ratio`). */
  scoreRatio?: number | null;
}

export interface ContestScoringQuestionInput {
  id: string;
  /** Relative weight (`contest_pts`, `weight`, or legacy `points` e.g. 100). */
  contest_pts?: number | null;
  weight?: number | null;
  points?: number | null;
  format?: ContestQuestionGradingFormat | null;
  question_format?: ContestQuestionGradingFormat | null;
}

export type ContestQuestionVerdictStatus =
  | 'correct'
  | 'partial'
  | 'wrong'
  | 'unanswered'
  | 'pending';

export interface PerQuestionNormalizedScore {
  id: string;
  weight: number;
  maxNormalized: number;
  earnedNormalized: number;
  /** Accuracy in [0, 1], or `null` when essay grading is pending. */
  accuracy: number | null;
  status: ContestQuestionVerdictStatus;
}

export interface NormalizedContestScoreSummary {
  totalScoreNormalized: number;
  totalWeight: number;
  correct_count: number;
  wrong_count: number;
  partial_count: number;
  unanswered_count: number;
  pending_count: number;
  hasPendingEssays: boolean;
  perQuestion: PerQuestionNormalizedScore[];
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function isTrueFalseFormat(fmt: string): boolean {
  return fmt === 'true_false' || fmt === 'kompleks_bs';
}

function isEssayFormat(fmt: string): boolean {
  return (
    fmt === 'case_analysis' ||
    fmt === 'curves_calculations' ||
    fmt === 'derivation' ||
    fmt === 'essay' ||
    fmt === 'ESSAY'
  );
}

/**
 * Computes a single question's accuracy in `[0, 1]`, or `null` when an essay
 * has been submitted and grading is still pending.
 */
export function computeQuestionAccuracy(
  format: ContestQuestionGradingFormat | null | undefined,
  gradingResult: QuestionGradingResultInput | null | undefined
): number | null {
  if (!gradingResult) return 0;

  const fmt = String(format ?? 'multiple_choice').trim();

  if (isEssayFormat(fmt)) {
    if (gradingResult.gradingPending) {
      return null;
    }
    if (
      typeof gradingResult.earnedEssayPts === 'number' &&
      Number.isFinite(gradingResult.earnedEssayPts) &&
      typeof gradingResult.maxEssayPts === 'number' &&
      Number.isFinite(gradingResult.maxEssayPts) &&
      gradingResult.maxEssayPts > 0
    ) {
      return clamp(gradingResult.earnedEssayPts / gradingResult.maxEssayPts, 0, 1);
    }
    if (typeof gradingResult.scoreRatio === 'number' && Number.isFinite(gradingResult.scoreRatio)) {
      return clamp(gradingResult.scoreRatio, 0, 1);
    }
    if (gradingResult.earnedEssayPts === null || gradingResult.earnedEssayPts === undefined) {
      return null;
    }
    return 0;
  }

  if (isTrueFalseFormat(fmt)) {
    if (
      typeof gradingResult.correctStatements === 'number' &&
      Number.isFinite(gradingResult.correctStatements) &&
      typeof gradingResult.totalStatements === 'number' &&
      Number.isFinite(gradingResult.totalStatements) &&
      gradingResult.totalStatements > 0
    ) {
      return clamp(gradingResult.correctStatements / gradingResult.totalStatements, 0, 1);
    }
    if (typeof gradingResult.scoreRatio === 'number' && Number.isFinite(gradingResult.scoreRatio)) {
      return clamp(gradingResult.scoreRatio, 0, 1);
    }
    return gradingResult.isCorrect ? 1 : 0;
  }

  // Objective single-key formats: multiple_choice, cause_effect, multi_statement
  if (gradingResult.isCorrect === true) return 1;
  if (gradingResult.isCorrect === false) return 0;
  if (typeof gradingResult.scoreRatio === 'number' && Number.isFinite(gradingResult.scoreRatio)) {
    return gradingResult.scoreRatio >= 0.999999 ? 1 : 0;
  }
  return 0;
}

/**
 * Resolves a positive relative weight for a contest question.
 * Legacy `points = 100` entries naturally act as equal weights without migration breakage.
 */
export function resolveQuestionWeight(q: {
  contest_pts?: number | null;
  weight?: number | null;
  points?: number | null;
}): number {
  const candidate = Number(q.contest_pts ?? q.weight ?? q.points);
  return Number.isFinite(candidate) && candidate > 0 ? candidate : 1;
}

/**
 * Computes the normalized 100-point contest score and verdict counts across all questions `1..N`.
 */
export function computeNormalizedContestScore(
  questions: readonly ContestScoringQuestionInput[],
  answersMap:
    | ReadonlyMap<string, QuestionGradingResultInput | null | undefined>
    | Record<string, QuestionGradingResultInput | null | undefined>
): NormalizedContestScoreSummary {
  if (!questions || questions.length === 0) {
    return {
      totalScoreNormalized: 0,
      totalWeight: 0,
      correct_count: 0,
      wrong_count: 0,
      partial_count: 0,
      unanswered_count: 0,
      pending_count: 0,
      hasPendingEssays: false,
      perQuestion: [],
    };
  }

  const weights = questions.map((q) => resolveQuestionWeight(q));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  if (totalWeight <= 0) {
    return {
      totalScoreNormalized: 0,
      totalWeight: 0,
      correct_count: 0,
      wrong_count: 0,
      partial_count: 0,
      unanswered_count: questions.length,
      pending_count: 0,
      hasPendingEssays: false,
      perQuestion: questions.map((q) => ({
        id: q.id,
        weight: 0,
        maxNormalized: 0,
        earnedNormalized: 0,
        accuracy: 0,
        status: 'unanswered',
      })),
    };
  }

  const getAnswer = (id: string): QuestionGradingResultInput | null | undefined => {
    if (answersMap instanceof Map) {
      return answersMap.get(id);
    }
    return (answersMap as Record<string, QuestionGradingResultInput | null | undefined>)[id];
  };

  let correctCount = 0;
  let wrongCount = 0;
  let partialCount = 0;
  let unansweredCount = 0;
  let pendingCount = 0;
  let rawTotal = 0;
  const perQuestion: PerQuestionNormalizedScore[] = [];

  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const weight = weights[i];
    const maxNormalized = (weight / totalWeight) * 100;
    const ans = getAnswer(q.id);

    if (!ans || ans.answered === false) {
      unansweredCount += 1;
      perQuestion.push({
        id: q.id,
        weight,
        maxNormalized,
        earnedNormalized: 0,
        accuracy: 0,
        status: 'unanswered',
      });
      continue;
    }

    const fmt = q.question_format || q.format || 'multiple_choice';
    const accuracy = computeQuestionAccuracy(fmt, ans);

    if (accuracy === null) {
      pendingCount += 1;
      perQuestion.push({
        id: q.id,
        weight,
        maxNormalized,
        earnedNormalized: 0,
        accuracy: null,
        status: 'pending',
      });
      continue;
    }

    const earnedNormalized = accuracy * maxNormalized;
    rawTotal += earnedNormalized;

    let status: ContestQuestionVerdictStatus;
    if (accuracy >= 0.999999) {
      status = 'correct';
      correctCount += 1;
    } else if (accuracy > 0.000001) {
      status = 'partial';
      partialCount += 1;
    } else {
      status = 'wrong';
      wrongCount += 1;
    }

    perQuestion.push({
      id: q.id,
      weight,
      maxNormalized,
      earnedNormalized,
      accuracy,
      status,
    });
  }

  const totalScoreNormalized = clamp(Math.round(rawTotal * 100) / 100, 0, 100);

  return {
    totalScoreNormalized,
    totalWeight,
    correct_count: correctCount,
    wrong_count: wrongCount,
    partial_count: partialCount,
    unanswered_count: unansweredCount,
    pending_count: pendingCount,
    hasPendingEssays: pendingCount > 0,
    perQuestion,
  };
}

/**
 * Formats a normalized score to at most 2 decimals and trims trailing `.00` or trailing `0`
 * (e.g. `84` -> `"84"`, `84.50` -> `"84.5"`, `84.25` -> `"84.25"`, `100` -> `"100"`).
 */
export function formatNormalizedScore(score: number): string {
  if (!Number.isFinite(score)) return '0';
  const rounded = Math.round(score * 100) / 100;
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return safe.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Formats a question's relative weight alongside its effective normalized points out of 100
 * (e.g. `"Weight 1 (2.0 pts / 100)"` or `"Bobot 1 (2,0 poin / 100)"`).
 */
export function computeEffectiveWeightLabel(
  weight: number,
  totalWeight: number,
  locale: 'en' | 'id' = 'en'
): string {
  const safeWeight = Number.isFinite(weight) && weight > 0 ? weight : 1;
  const eff = totalWeight > 0 ? (safeWeight / totalWeight) * 100 : 0;
  const rounded2 = Math.round(eff * 100) / 100;
  const hasTwoDecimals = Math.abs(rounded2 * 10 - Math.round(rounded2 * 10)) > 0.001;
  const formattedPts = hasTwoDecimals ? rounded2.toFixed(2) : rounded2.toFixed(1);
  const weightStr = formatNormalizedScore(safeWeight);

  if (locale === 'id') {
    return `Bobot ${weightStr} (${formattedPts.replace('.', ',')} poin / 100)`;
  }
  return `Weight ${weightStr} (${formattedPts} pts / 100)`;
}
