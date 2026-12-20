import type { ProblemSource, RatingTrack, UnratedReason } from '@/lib/types';
import { ANSWER_COOLDOWN_SECONDS, DAILY_COMMUNITY_AUTHOR_LIMIT } from '@/lib/constants';

export const DEFAULT_RATING = 1200;
export const RATING_FLOOR = 100;

/** Balanced Single-Problem Elo constants (600-point spread, clamped [0.20, 0.65]) */
export const K_PROBLEM = 20;
export const K_PROBLEM_PROVISIONAL = 30;
export const PROVISIONAL_ATTEMPT_THRESHOLD = 10;
export const SINGLE_PROBLEM_SPREAD = 600;
export const SINGLE_PROBLEM_E_MIN = 0.2;
export const SINGLE_PROBLEM_E_MAX = 0.65;

/** Auto-Calibrating Problem Difficulty constants */
export const PROBLEM_RATING_MIN = 600;
export const PROBLEM_RATING_MAX = 2600;
export const K_PROBLEM_CALIBRATION_FAST = 8;
export const K_PROBLEM_CALIBRATION_STABLE = 4;
export const PROBLEM_CALIBRATION_THRESHOLD = 15;

/** Contest & Arena Elo constants (standard 400-point spread) */
export const K_ARENA = 16;
export const K_CONTEST = 32;

export const AUTHOR_DAILY_COMMUNITY_CAP = DAILY_COMMUNITY_AUTHOR_LIMIT;
export const ARENA_PAIR_DAILY_CAP = 3;
export const SUBMISSION_COOLDOWN_SECONDS = ANSWER_COOLDOWN_SECONDS;
export const REGION_COOLDOWN_DAYS = 30;
export const LEADERBOARD_MIN_COMPETITIVE_RATED = 5;

export interface EloStepInput {
  userRating: number;
  opponentRating: number;
  /** 1 = correct/win, 0 = wrong/loss, 0.5 = arena draw */
  actualScore: 0 | 0.5 | 1;
  kFactor: number;
}

export interface EloStepResult {
  expectedScore: number;
  oldRating: number;
  newRating: number;
  delta: number;
}

export interface SingleProblemEloInput {
  userRating: number;
  problemRating: number | null | undefined;
  /** Fractional or binary actual score S in [0, 1] (e.g. 1 = AC, 0 = WA, or correctCount / totalCount for T/F) */
  actualScore: number;
  /** Number of prior rated attempts on this track (defaults to 10 => standard K=20) */
  ratedCount?: number;
}

export interface SingleProblemEloResult extends EloStepResult {
  expectedRaw: number;
  kFactor: number;
  isProvisional: boolean;
}

export interface ProblemCalibrationInput {
  problemRating: number | null | undefined;
  userRating: number;
  userSolved: boolean;
  /** Optional fractional solver score ratio S in [0, 1] (sets S_problem = 1 - S) */
  userScoreRatio?: number;
  ratedAttemptCount: number;
}

export interface ProblemCalibrationResult {
  expectedProblemScore: number;
  kProblem: number;
  oldProblemRating: number;
  newProblemRating: number;
  delta: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function normalizeRating(raw: number | null | undefined, fallback = DEFAULT_RATING): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return fallback;
  }
  return Math.max(RATING_FLOOR, Math.round(raw));
}

/** Standard 400-spread Elo expected score (used for Formal Contests K=32 and Arena) */
export function expectedScore(userRating: number, opponentRating: number): number {
  const rUser = normalizeRating(userRating);
  const rOpp = normalizeRating(opponentRating);
  return 1 / (1 + Math.pow(10, (rOpp - rUser) / 400));
}

/**
 * Standard 400-spread Elo step (matches `public.compute_elo_step()` for Formal Contests / Arena):
 * - Floor at 100 (`newRating >= 100`)
 * - Non-zero stakes rule for decisive outcomes (win => at least +1, loss => at least -1 before floor)
 */
export function computeEloStep(input: EloStepInput): EloStepResult {
  const oldRating = normalizeRating(input.userRating);
  const opponentRating = normalizeRating(input.opponentRating);
  const exp = expectedScore(oldRating, opponentRating);
  let rawDelta = Math.round(input.kFactor * (input.actualScore - exp));

  if (input.actualScore >= 0.999 && rawDelta < 1) {
    rawDelta = 1;
  } else if (input.actualScore <= 0.001 && rawDelta > -1) {
    rawDelta = -1;
  }

  const newRating = Math.max(RATING_FLOOR, oldRating + rawDelta);
  return {
    expectedScore: exp,
    oldRating,
    newRating,
    delta: newRating - oldRating,
  };
}

/**
 * Balanced Single-Problem Expected Score:
 * - 600-point spread for higher single-question variance
 * - Clamped to [0.20, 0.65] so easier problems never punish students with +1 / -15
 */
export function expectedSingleProblemScore(
  userRating: number,
  problemRating: number | null | undefined
): { raw: number; clamped: number } {
  const rUser = normalizeRating(userRating);
  const rProb = normalizeRating(problemRating);
  const raw = 1 / (1 + Math.pow(10, (rProb - rUser) / SINGLE_PROBLEM_SPREAD));
  const clamped = clamp(raw, SINGLE_PROBLEM_E_MIN, SINGLE_PROBLEM_E_MAX);
  return { raw, clamped };
}

/**
 * Exact Balanced Single-Problem Elo step — matches `public.compute_single_problem_elo_step()` identically:
 * - 600-point spread, expected score clamped to [0.20, 0.65]
 * - Standard K = 20; Provisional Boost K = 30 while `ratedCount < 10`
 * - Minimum floor 100, non-zero stakes rule (±1 minimum)
 */
export function computeSingleProblemEloStep(
  input: SingleProblemEloInput
): SingleProblemEloResult {
  const oldRating = normalizeRating(input.userRating);
  const { raw, clamped } = expectedSingleProblemScore(oldRating, input.problemRating);
  const count =
    typeof input.ratedCount === 'number' && Number.isFinite(input.ratedCount)
      ? Math.max(0, Math.floor(input.ratedCount))
      : PROVISIONAL_ATTEMPT_THRESHOLD;
  const isProvisional = count < PROVISIONAL_ATTEMPT_THRESHOLD;
  const kFactor = isProvisional ? K_PROBLEM_PROVISIONAL : K_PROBLEM;

  const actualScore = clamp(
    Number.isFinite(input.actualScore) ? input.actualScore : 0,
    0,
    1
  );

  let rawDelta = Math.round(kFactor * (actualScore - clamped));
  if (actualScore >= 0.999 && rawDelta < 1) {
    rawDelta = 1;
  } else if (actualScore <= 0.001 && rawDelta > -1) {
    rawDelta = -1;
  }

  const newRating = Math.max(RATING_FLOOR, oldRating + rawDelta);
  return {
    expectedRaw: raw,
    expectedScore: clamped,
    kFactor,
    isProvisional,
    oldRating,
    newRating,
    delta: newRating - oldRating,
  };
}

/**
 * Auto-Calibrating Problem Difficulty step — matches `public.compute_problem_calibration_step()` identically:
 * - Uses unclamped 600-spread mirror E_problem = 1 - E_user_raw
 * - S_problem = 1 if student missed, 0 if student solved
 * - K_problem = 8 while ratedAttemptCount < 15, then K_problem = 4
 * - Clamped strictly within [600, 2600]
 */
export function computeProblemCalibrationStep(
  input: ProblemCalibrationInput
): ProblemCalibrationResult {
  const oldProblemRating = clamp(
    normalizeRating(input.problemRating),
    PROBLEM_RATING_MIN,
    PROBLEM_RATING_MAX
  );
  const rUser = normalizeRating(input.userRating);
  const expUserRaw = 1 / (1 + Math.pow(10, (oldProblemRating - rUser) / SINGLE_PROBLEM_SPREAD));
  const expectedProblemScore = 1 - expUserRaw;
  const userRatio =
    typeof input.userScoreRatio === 'number' && Number.isFinite(input.userScoreRatio)
      ? clamp(input.userScoreRatio, 0, 1)
      : input.userSolved
        ? 1
        : 0;
  const actualProblemScore = 1 - userRatio;
  const attempts = Math.max(0, Math.floor(input.ratedAttemptCount || 0));
  const kProblem =
    attempts < PROBLEM_CALIBRATION_THRESHOLD
      ? K_PROBLEM_CALIBRATION_FAST
      : K_PROBLEM_CALIBRATION_STABLE;

  const newProblemRating = clamp(
    Math.round(oldProblemRating + kProblem * (actualProblemScore - expectedProblemScore)),
    PROBLEM_RATING_MIN,
    PROBLEM_RATING_MAX
  );

  return {
    expectedProblemScore,
    kProblem,
    oldProblemRating,
    newProblemRating,
    delta: newProblemRating - oldProblemRating,
  };
}

export interface ProblemStakesPreviewInput {
  userCompetitiveRating: number;
  userCasualElo: number;
  userCompetitiveRatedCount?: number;
  userCasualRatedCount?: number;
  problemRating: number;
  problemSource: ProblemSource;
  isPublished: boolean;
  isAuthor: boolean;
  isEssay: boolean;
  priorAttempts: number;
  authorDailyRatedCount?: number;
}

export interface ProblemStakesPreview {
  isRated: boolean;
  ratingTrack: RatingTrack;
  attemptNumber: number;
  userRating: number;
  winDelta: number;
  lossDelta: number;
  kUsed: number;
  isProvisional: boolean;
  unratedReason: UnratedReason | null;
}

/** Pure UI-preview mirror of `public.get_problem_stakes()` & `public._record_submission_atomic()`. */
export function previewProblemStakes(input: ProblemStakesPreviewInput): ProblemStakesPreview {
  const attemptNumber = Math.max(0, input.priorAttempts) + 1;
  const isOfficial = input.problemSource === 'official';
  const baseUserRating = isOfficial
    ? normalizeRating(input.userCompetitiveRating)
    : normalizeRating(input.userCasualElo);
  const trackRatedCount = isOfficial
    ? input.userCompetitiveRatedCount
    : input.userCasualRatedCount;

  const unrated = (reason: UnratedReason): ProblemStakesPreview => ({
    isRated: false,
    ratingTrack: 'unrated',
    attemptNumber,
    userRating: baseUserRating,
    winDelta: 0,
    lossDelta: 0,
    kUsed: 0,
    isProvisional: false,
    unratedReason: reason,
  });

  if (input.isAuthor) return unrated('author_self_attempt');
  if (!input.isPublished) return unrated('unpublished_problem');
  if (input.isEssay) return unrated('essay_rubric_pending');
  if (input.priorAttempts > 0) return unrated('repeat_attempt');

  const win = computeSingleProblemEloStep({
    userRating: baseUserRating,
    problemRating: input.problemRating,
    actualScore: 1,
    ratedCount: trackRatedCount,
  });
  const loss = computeSingleProblemEloStep({
    userRating: baseUserRating,
    problemRating: input.problemRating,
    actualScore: 0,
    ratedCount: trackRatedCount,
  });

  return {
    isRated: true,
    ratingTrack: isOfficial ? 'competitive' : 'casual',
    attemptNumber,
    userRating: baseUserRating,
    winDelta: win.delta,
    lossDelta: loss.delta,
    kUsed: win.kFactor,
    isProvisional: win.isProvisional,
    unratedReason: null,
  };
}

export function formatSignedElo(delta: number): string {
  if (delta > 0) return `+${delta}`;
  return `${delta}`;
}

export interface RegionCooldownStatus {
  locked: boolean;
  unlockAt: Date | null;
  daysRemaining: number;
}

/** Computes whether the 30-day school/province edit cooldown is currently active. */
export function getRegionCooldownStatus(
  regionUpdatedAt: string | null | undefined,
  isAdmin: boolean,
  nowMs = Date.now()
): RegionCooldownStatus {
  if (isAdmin || !regionUpdatedAt) {
    return { locked: false, unlockAt: null, daysRemaining: 0 };
  }
  const updatedMs = new Date(regionUpdatedAt).getTime();
  if (!Number.isFinite(updatedMs)) {
    return { locked: false, unlockAt: null, daysRemaining: 0 };
  }
  const unlockMs = updatedMs + REGION_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
  if (unlockMs <= nowMs) {
    return { locked: false, unlockAt: null, daysRemaining: 0 };
  }
  const daysRemaining = Math.max(1, Math.ceil((unlockMs - nowMs) / (24 * 60 * 60 * 1000)));
  return { locked: true, unlockAt: new Date(unlockMs), daysRemaining };
}
