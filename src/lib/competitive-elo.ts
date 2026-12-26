/**
 * Deterministic Hybrid Competitive Elo Engine for Peakconomics Contests (`hybrid-v1`).
 *
 * Combines:
 *   1. Exam Difficulty Anchor (`R_exam`, `S_exam`, `E_exam`) so solo and Open Window
 *      contests produce fair, calibrated rating adjustments without requiring a large field.
 *   2. Adaptive Field Component (`S_field`, `E_field`, `w_field = min(0.6, (N-3)/(N+5))`)
 *      for Synchronized contests with N >= 4 participants, using tie-averaged ranks.
 *   3. Adaptive K-Factor (`<5 -> 64`, `5..14 -> 48`, `>=15 -> 32`), delta clamp `[-150, +150]`,
 *      and rating floor `100`.
 *
 * Pure module: zero database or React dependencies.
 */

export type ContestEloMode = 'synchronized' | 'open_window';
export type ContestEloStatus = 'unrated' | 'pending_window' | 'pending_essay' | 'finalized';

export interface EloQuestionInput {
  weight?: number | null;
  rating?: number | null;
}

export interface EloParticipantInput {
  userId: string;
  currentRating?: number | null;
  contestsCompleted?: number | null;
  normalizedScore: number;
  hasPendingEssays?: boolean;
}

export interface CalculateContestEloInput {
  mode: ContestEloMode;
  isRated: boolean;
  hasPendingEssays?: boolean;
  questions: readonly EloQuestionInput[];
  participants: readonly EloParticipantInput[];
}

export interface EloBreakdown {
  S_exam: number;
  E_exam: number;
  R_exam: number;
  S_field: number | null;
  E_field: number | null;
  w_field: number;
  S_total: number;
  E_total: number;
  K: number;
  rank: number | null;
  participant_count: number;
  contests_completed_before: number;
  mode: ContestEloMode;
  formula_version: 'hybrid-v1';
}

export interface ParticipantEloResult {
  userId: string;
  status: ContestEloStatus;
  eloBefore: number;
  eloAfter: number;
  delta: number;
  breakdown: EloBreakdown | null;
}

export interface ContestEloCalculationOutput {
  status: ContestEloStatus;
  examDifficulty: number;
  results: ParticipantEloResult[];
}

export const DEFAULT_RATING = 1200;
export const DEFAULT_QUESTION_RATING = 1300;
export const RATING_FLOOR = 100;
export const MAX_ABS_DELTA = 150;

function round4(n: number): number {
  const r = Math.round(n * 10_000) / 10_000;
  return Object.is(r, -0) ? 0 : r;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function sanitizeRating(rating: number | null | undefined): number {
  const n = Number(rating);
  if (!Number.isFinite(n) || n < RATING_FLOOR) return DEFAULT_RATING;
  return Math.round(n);
}

function sanitizeContestsCompleted(count: number | null | undefined): number {
  const n = Number(count);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

export function getAdaptiveKFactor(contestsCompleted: number): number {
  if (contestsCompleted < 5) return 64;
  if (contestsCompleted < 15) return 48;
  return 32;
}

export function computeExamDifficultyAnchor(questions: readonly EloQuestionInput[]): number {
  if (!questions || questions.length === 0) return DEFAULT_QUESTION_RATING;
  let weightedSum = 0;
  let totalWeight = 0;

  for (const q of questions) {
    const w = Number(q.weight);
    const safeWeight = Number.isFinite(w) && w > 0 ? w : 1;
    const r = Number(q.rating);
    const safeRating = Number.isFinite(r) && r > 0 ? r : DEFAULT_QUESTION_RATING;
    weightedSum += safeWeight * safeRating;
    totalWeight += safeWeight;
  }

  if (totalWeight <= 0) return DEFAULT_QUESTION_RATING;
  return weightedSum / totalWeight;
}

/**
 * Computes tie-averaged 1-based ranks ordered by 2-decimal rounded `normalizedScore DESC`.
 * Example: two participants tied for 1st each receive rank `1.5`, next gets `3`.
 */
export function computeTieAveragedRanks(scores: readonly number[]): number[] {
  const n = scores.length;
  if (n === 0) return [];

  const indexed = scores.map((raw, idx) => ({
    idx,
    key: Math.round(clamp(raw, 0, 100) * 100) / 100,
  }));

  indexed.sort((a, b) => b.key - a.key);

  const ranks = new Array<number>(n).fill(1);
  let cursor = 0;
  while (cursor < n) {
    let end = cursor;
    while (end + 1 < n && indexed[end + 1].key === indexed[cursor].key) {
      end += 1;
    }
    const startRank = cursor + 1;
    const endRank = end + 1;
    const avgRank = (startRank + endRank) / 2;
    for (let k = cursor; k <= end; k += 1) {
      ranks[indexed[k].idx] = avgRank;
    }
    cursor = end + 1;
  }

  return ranks;
}

export function calculateContestElo(input: CalculateContestEloInput): ContestEloCalculationOutput {
  const examDifficulty = computeExamDifficultyAnchor(input.questions);
  const participants = input.participants ?? [];

  if (!input.isRated) {
    return {
      status: 'unrated',
      examDifficulty: round4(examDifficulty),
      results: participants.map((p) => {
        const before = sanitizeRating(p.currentRating);
        return {
          userId: p.userId,
          status: 'unrated',
          eloBefore: before,
          eloAfter: before,
          delta: 0,
          breakdown: null,
        };
      }),
    };
  }

  const anyPendingEssays =
    Boolean(input.hasPendingEssays) || participants.some((p) => Boolean(p.hasPendingEssays));

  if (anyPendingEssays) {
    return {
      status: 'pending_essay',
      examDifficulty: round4(examDifficulty),
      results: participants.map((p) => {
        const before = sanitizeRating(p.currentRating);
        return {
          userId: p.userId,
          status: 'pending_essay',
          eloBefore: before,
          eloAfter: before,
          delta: 0,
          breakdown: null,
        };
      }),
    };
  }

  const N = participants.length;
  const useField = N >= 4 && input.mode === 'synchronized';
  const wField = useField ? Math.min(0.6, (N - 3) / (N + 5)) : 0;

  const ratings = participants.map((p) => sanitizeRating(p.currentRating));
  const scores = participants.map((p) => clamp(Number(p.normalizedScore) || 0, 0, 100));
  const ranks = useField ? computeTieAveragedRanks(scores) : null;

  const results: ParticipantEloResult[] = participants.map((p, i) => {
    const rI = ratings[i];
    const contestsCompleted = sanitizeContestsCompleted(p.contestsCompleted);
    const sExam = clamp(scores[i] / 100, 0, 1);
    const eExam = 1 / (1 + Math.pow(10, (examDifficulty - rI) / 400));

    let sField: number | null = null;
    let eField: number | null = null;
    let rankI: number | null = null;

    if (useField && ranks) {
      rankI = ranks[i];
      sField = (N - rankI) / (N - 1);
      let expectedFieldSum = 0;
      for (let j = 0; j < N; j += 1) {
        if (j === i) continue;
        expectedFieldSum += 1 / (1 + Math.pow(10, (ratings[j] - rI) / 400));
      }
      eField = expectedFieldSum / (N - 1);
    }

    const sTotal = wField === 0 ? sExam : (1 - wField) * sExam + wField * (sField ?? 0);
    const eTotal = wField === 0 ? eExam : (1 - wField) * eExam + wField * (eField ?? 0);

    const K = getAdaptiveKFactor(contestsCompleted);
    const rawDelta = Math.round(K * (sTotal - eTotal));
    const clampedDelta = Math.max(-MAX_ABS_DELTA, Math.min(MAX_ABS_DELTA, rawDelta));
    const eloAfter = Math.max(RATING_FLOOR, rI + clampedDelta);
    const effectiveDelta = eloAfter - rI;

    const breakdown: EloBreakdown = {
      S_exam: round4(sExam),
      E_exam: round4(eExam),
      R_exam: round4(examDifficulty),
      S_field: sField === null ? null : round4(sField),
      E_field: eField === null ? null : round4(eField),
      w_field: round4(wField),
      S_total: round4(sTotal),
      E_total: round4(eTotal),
      K,
      rank: rankI,
      participant_count: N,
      contests_completed_before: contestsCompleted,
      mode: input.mode,
      formula_version: 'hybrid-v1',
    };

    return {
      userId: p.userId,
      status: 'finalized',
      eloBefore: rI,
      eloAfter,
      delta: effectiveDelta,
      breakdown,
    };
  });

  return {
    status: 'finalized',
    examDifficulty: round4(examDifficulty),
    results,
  };
}
