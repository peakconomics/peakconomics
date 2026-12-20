import { describe, expect, it } from 'vitest';
import {
  computeEloStep,
  computeProblemCalibrationStep,
  computeSingleProblemEloStep,
  expectedScore,
  expectedSingleProblemScore,
  getRegionCooldownStatus,
  K_CONTEST,
  K_PROBLEM,
  K_PROBLEM_CALIBRATION_FAST,
  K_PROBLEM_CALIBRATION_STABLE,
  K_PROBLEM_PROVISIONAL,
  previewProblemStakes,
  PROBLEM_RATING_MAX,
  PROBLEM_RATING_MIN,
  RATING_FLOOR,
} from '@/lib/elo';

describe('elo — Balanced Single-Problem Elo (600-spread, [0.20, 0.65] clamp, K=20 / K=30)', () => {
  it('equal ratings (1200 vs 1200, standard K=20) yield exactly +10 / -10', () => {
    const exp = expectedSingleProblemScore(1200, 1200);
    expect(exp.raw).toBeCloseTo(0.5, 6);
    expect(exp.clamped).toBeCloseTo(0.5, 6);

    const win = computeSingleProblemEloStep({
      userRating: 1200,
      problemRating: 1200,
      actualScore: 1,
      ratedCount: 10,
    });
    expect(win.kFactor).toBe(K_PROBLEM);
    expect(win.isProvisional).toBe(false);
    expect(win.delta).toBe(10);
    expect(win.newRating).toBe(1210);

    const loss = computeSingleProblemEloStep({
      userRating: 1200,
      problemRating: 1200,
      actualScore: 0,
      ratedCount: 10,
    });
    expect(loss.delta).toBe(-10);
    expect(loss.newRating).toBe(1190);
  });

  it('easier problem (1200 vs 800, K=20) clamps E=0.65 and yields +7 / -13 (permanently eliminates +1 / -15)', () => {
    const exp = expectedSingleProblemScore(1200, 800);
    expect(exp.raw).toBeGreaterThan(0.65);
    expect(exp.clamped).toBe(0.65);

    const win = computeSingleProblemEloStep({
      userRating: 1200,
      problemRating: 800,
      actualScore: 1,
      ratedCount: 15,
    });
    expect(win.delta).toBe(7);
    expect(win.newRating).toBe(1207);

    const loss = computeSingleProblemEloStep({
      userRating: 1200,
      problemRating: 800,
      actualScore: 0,
      ratedCount: 15,
    });
    expect(loss.delta).toBe(-13);
    expect(loss.newRating).toBe(1187);
  });

  it('harder problem (1200 vs 1600, K=20) clamps E=0.20 and yields +16 / -4', () => {
    const exp = expectedSingleProblemScore(1200, 1600);
    expect(exp.raw).toBeLessThan(0.2);
    expect(exp.clamped).toBe(0.2);

    const win = computeSingleProblemEloStep({
      userRating: 1200,
      problemRating: 1600,
      actualScore: 1,
      ratedCount: 20,
    });
    expect(win.delta).toBe(16);
    expect(win.newRating).toBe(1216);

    const loss = computeSingleProblemEloStep({
      userRating: 1200,
      problemRating: 1600,
      actualScore: 0,
      ratedCount: 20,
    });
    expect(loss.delta).toBe(-4);
    expect(loss.newRating).toBe(1196);
  });

  it('applies Provisional Boost (K=30) for first 10 rated attempts (< 10), then K=20', () => {
    const provWin = computeSingleProblemEloStep({
      userRating: 1200,
      problemRating: 1200,
      actualScore: 1,
      ratedCount: 0,
    });
    expect(provWin.isProvisional).toBe(true);
    expect(provWin.kFactor).toBe(K_PROBLEM_PROVISIONAL);
    expect(provWin.delta).toBe(15);

    const ninthLoss = computeSingleProblemEloStep({
      userRating: 1200,
      problemRating: 1200,
      actualScore: 0,
      ratedCount: 9,
    });
    expect(ninthLoss.isProvisional).toBe(true);
    expect(ninthLoss.kFactor).toBe(30);
    expect(ninthLoss.delta).toBe(-15);

    const tenthWin = computeSingleProblemEloStep({
      userRating: 1200,
      problemRating: 1200,
      actualScore: 1,
      ratedCount: 10,
    });
    expect(tenthWin.isProvisional).toBe(false);
    expect(tenthWin.kFactor).toBe(20);
    expect(tenthWin.delta).toBe(10);
  });

  it('defaults null or 0 problem ratings to 1200 and enforces minimum rating floor 100', () => {
    const nullProb = computeSingleProblemEloStep({
      userRating: 1200,
      problemRating: null,
      actualScore: 1,
      ratedCount: 10,
    });
    expect(nullProb.delta).toBe(10);

    const nearFloor = computeSingleProblemEloStep({
      userRating: 104,
      problemRating: 104,
      actualScore: 0,
      ratedCount: 10,
    });
    expect(nearFloor.newRating).toBe(RATING_FLOOR);
    expect(nearFloor.delta).toBe(-4);

    const atFloor = computeSingleProblemEloStep({
      userRating: 100,
      problemRating: 100,
      actualScore: 0,
      ratedCount: 10,
    });
    expect(atFloor.newRating).toBe(RATING_FLOOR);
    expect(atFloor.delta).toBe(0);
  });

  it('preserves Formal Contest 400-spread Elo (K=32)', () => {
    expect(expectedScore(1200, 1200)).toBeCloseTo(0.5, 6);
    const contestWin = computeEloStep({
      userRating: 1200,
      opponentRating: 1200,
      actualScore: 1,
      kFactor: K_CONTEST,
    });
    expect(contestWin.delta).toBe(16);
    expect(contestWin.newRating).toBe(1216);
  });
});

describe('elo — Auto-Calibrating Problem Difficulty (K_problem = 8 -> 4, [600, 2600])', () => {
  it('uses K_problem = 8 while ratedAttemptCount < 15 and K_problem = 4 once >= 15', () => {
    // Student missed an equal-rated problem => problem difficulty rises by +4 (8 * 0.5)
    const fastMiss = computeProblemCalibrationStep({
      problemRating: 1400,
      userRating: 1400,
      userSolved: false,
      ratedAttemptCount: 0,
    });
    expect(fastMiss.kProblem).toBe(K_PROBLEM_CALIBRATION_FAST);
    expect(fastMiss.delta).toBe(4);
    expect(fastMiss.newProblemRating).toBe(1404);

    // Student solved an equal-rated problem after 15 attempts => problem difficulty drops by -2 (4 * -0.5)
    const stableSolve = computeProblemCalibrationStep({
      problemRating: 1400,
      userRating: 1400,
      userSolved: true,
      ratedAttemptCount: 15,
    });
    expect(stableSolve.kProblem).toBe(K_PROBLEM_CALIBRATION_STABLE);
    expect(stableSolve.delta).toBe(-2);
    expect(stableSolve.newProblemRating).toBe(1398);
  });

  it('clamps calibrated problem ratings strictly within [600, 2600]', () => {
    const lowFloor = computeProblemCalibrationStep({
      problemRating: 601,
      userRating: 600,
      userSolved: true,
      ratedAttemptCount: 2,
    });
    expect(lowFloor.newProblemRating).toBe(PROBLEM_RATING_MIN);

    const highCeiling = computeProblemCalibrationStep({
      problemRating: 2599,
      userRating: 2600,
      userSolved: false,
      ratedAttemptCount: 2,
    });
    expect(highCeiling.newProblemRating).toBe(PROBLEM_RATING_MAX);
  });
});

describe('elo — Dual Track routing, anti-cheat rules & 30-day cooldown', () => {
  const base = {
    userCompetitiveRating: 1200,
    userCasualElo: 1300,
    userCompetitiveRatedCount: 12,
    userCasualRatedCount: 12,
    problemRating: 1200,
    isPublished: true,
    isAuthor: false,
    isEssay: false,
    priorAttempts: 0,
    authorDailyRatedCount: 0,
  };

  it('routes Official 1st attempt to Competitive track and Community 1st attempt to Casual track', () => {
    const official = previewProblemStakes({ ...base, problemSource: 'official' });
    expect(official.isRated).toBe(true);
    expect(official.ratingTrack).toBe('competitive');
    expect(official.winDelta).toBe(10);
    expect(official.lossDelta).toBe(-10);

    const community = previewProblemStakes({ ...base, problemSource: 'community' });
    expect(community.isRated).toBe(true);
    expect(community.ratingTrack).toBe('casual');
    expect(community.userRating).toBe(1300);
    expect(community.winDelta).toBeGreaterThan(0);
    expect(community.lossDelta).toBeLessThan(0);
  });

  it('marks author_self_attempt and repeat_attempt strictly Unrated (0 delta), while allowing unlimited distinct community problems on Attempt #1', () => {
    const authorSelf = previewProblemStakes({ ...base, problemSource: 'official', isAuthor: true });
    expect(authorSelf.isRated).toBe(false);
    expect(authorSelf.unratedReason).toBe('author_self_attempt');
    expect(authorSelf.winDelta).toBe(0);

    const repeat = previewProblemStakes({ ...base, problemSource: 'official', priorAttempts: 1 });
    expect(repeat.isRated).toBe(false);
    expect(repeat.unratedReason).toBe('repeat_attempt');

    // Answering 4+ distinct community problems in a single day stays rated (no answering cap)
    const fourthCommunity = previewProblemStakes({
      ...base,
      problemSource: 'community',
      authorDailyRatedCount: 10,
    });
    expect(fourthCommunity.isRated).toBe(true);
    expect(fourthCommunity.ratingTrack).toBe('casual');
    expect(fourthCommunity.unratedReason).toBeNull();
  });

  it('computes 30-day school/province edit cooldown accurately and exempts admins', () => {
    const now = Date.UTC(2026, 11, 16, 12, 0, 0);
    const tenDaysAgo = new Date(now - 10 * 86400_000).toISOString();
    const fortyDaysAgo = new Date(now - 40 * 86400_000).toISOString();

    expect(getRegionCooldownStatus(tenDaysAgo, false, now).locked).toBe(true);
    expect(getRegionCooldownStatus(tenDaysAgo, false, now).daysRemaining).toBe(20);
    expect(getRegionCooldownStatus(tenDaysAgo, true, now).locked).toBe(false);
    expect(getRegionCooldownStatus(fortyDaysAgo, false, now).locked).toBe(false);
    expect(getRegionCooldownStatus(null, false, now).locked).toBe(false);
  });
});
