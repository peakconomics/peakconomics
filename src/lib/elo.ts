import type { ProblemSource, RatingTrack, UnratedReason } from '@/lib/types';

export const DEFAULT_RATING = 1200;
export const RATING_FLOOR = 100;
export const K_PROBLEM = 16;
export const K_ARENA = 16;
export const K_CONTEST = 32;
export const AUTHOR_DAILY_COMMUNITY_CAP = 3;
export const ARENA_PAIR_DAILY_CAP = 3;
export const SUBMISSION_COOLDOWN_SECONDS = 5;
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

/** Standard Elo expected score: E = 1 / (1 + 10^((R_opp - R_user) / 400)) */
export function expectedScore(userRating: number, opponentRating: number): number {
  const rUser = Math.max(RATING_FLOOR, Number.isFinite(userRating) ? userRating : DEFAULT_RATING);
  const rOpp = Math.max(RATING_FLOOR, Number.isFinite(opponentRating) ? opponentRating : DEFAULT_RATING);
  return 1 / (1 + Math.pow(10, (rOpp - rUser) / 400));
}

/**
 * Exact Dual Elo step — matches `public.compute_elo_step()` in PostgreSQL identically:
 * - Floor at 100 (`newRating >= 100`)
 * - Non-zero stakes rule for decisive outcomes (win => at least +1, loss => at least -1 before floor)
 */
export function computeEloStep(input: EloStepInput): EloStepResult {
  const oldRating = Math.max(
    RATING_FLOOR,
    Math.round(Number.isFinite(input.userRating) ? input.userRating : DEFAULT_RATING)
  );
  const opponentRating = Math.max(
    RATING_FLOOR,
    Math.round(Number.isFinite(input.opponentRating) ? input.opponentRating : DEFAULT_RATING)
  );
  const exp = expectedScore(oldRating, opponentRating);
  let rawDelta = Math.round(input.kFactor * (input.actualScore - exp));

  // Non-zero stakes rule (anti-zero-risk guessing)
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

export interface ProblemStakesPreviewInput {
  userCompetitiveRating: number;
  userCasualElo: number;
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
  unratedReason: UnratedReason | null;
}

/** Pure UI-preview mirror of `public.get_problem_stakes()` & `public._record_submission_atomic()`. */
export function previewProblemStakes(input: ProblemStakesPreviewInput): ProblemStakesPreview {
  const attemptNumber = Math.max(0, input.priorAttempts) + 1;
  const baseUserRating =
    input.problemSource === 'official'
      ? Math.max(RATING_FLOOR, input.userCompetitiveRating || DEFAULT_RATING)
      : Math.max(RATING_FLOOR, input.userCasualElo || DEFAULT_RATING);

  if (input.isAuthor) {
    return {
      isRated: false,
      ratingTrack: 'unrated',
      attemptNumber,
      userRating: baseUserRating,
      winDelta: 0,
      lossDelta: 0,
      unratedReason: 'author_self_attempt',
    };
  }
  if (!input.isPublished) {
    return {
      isRated: false,
      ratingTrack: 'unrated',
      attemptNumber,
      userRating: baseUserRating,
      winDelta: 0,
      lossDelta: 0,
      unratedReason: 'unpublished_problem',
    };
  }
  if (input.isEssay) {
    return {
      isRated: false,
      ratingTrack: 'unrated',
      attemptNumber,
      userRating: baseUserRating,
      winDelta: 0,
      lossDelta: 0,
      unratedReason: 'essay_rubric_pending',
    };
  }
  if (input.priorAttempts > 0) {
    return {
      isRated: false,
      ratingTrack: 'unrated',
      attemptNumber,
      userRating: baseUserRating,
      winDelta: 0,
      lossDelta: 0,
      unratedReason: 'repeat_attempt',
    };
  }

  if (input.problemSource === 'official') {
    const win = computeEloStep({
      userRating: baseUserRating,
      opponentRating: input.problemRating,
      actualScore: 1,
      kFactor: K_PROBLEM,
    });
    const loss = computeEloStep({
      userRating: baseUserRating,
      opponentRating: input.problemRating,
      actualScore: 0,
      kFactor: K_PROBLEM,
    });
    return {
      isRated: true,
      ratingTrack: 'competitive',
      attemptNumber,
      userRating: baseUserRating,
      winDelta: win.delta,
      lossDelta: loss.delta,
      unratedReason: null,
    };
  }

  if ((input.authorDailyRatedCount ?? 0) >= AUTHOR_DAILY_COMMUNITY_CAP) {
    return {
      isRated: false,
      ratingTrack: 'unrated',
      attemptNumber,
      userRating: baseUserRating,
      winDelta: 0,
      lossDelta: 0,
      unratedReason: 'author_daily_cap',
    };
  }

  const win = computeEloStep({
    userRating: baseUserRating,
    opponentRating: input.problemRating,
    actualScore: 1,
    kFactor: K_PROBLEM,
  });
  const loss = computeEloStep({
    userRating: baseUserRating,
    opponentRating: input.problemRating,
    actualScore: 0,
    kFactor: K_PROBLEM,
  });
  return {
    isRated: true,
    ratingTrack: 'casual',
    attemptNumber,
    userRating: baseUserRating,
    winDelta: win.delta,
    lossDelta: loss.delta,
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
