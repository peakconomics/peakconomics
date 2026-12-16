import { describe, expect, it } from 'vitest';
import {
  computeEloStep,
  expectedScore,
  getRegionCooldownStatus,
  K_PROBLEM,
  previewProblemStakes,
  RATING_FLOOR,
} from '@/lib/elo';

describe('elo — exact Dual Elo math, non-zero stakes & floor clamping', () => {
  it('equal ratings (1200 vs 1200, K=16) yield +8 on win, -8 on loss, and 0 on draw', () => {
    expect(expectedScore(1200, 1200)).toBeCloseTo(0.5, 6);

    const win = computeEloStep({
      userRating: 1200,
      opponentRating: 1200,
      actualScore: 1,
      kFactor: K_PROBLEM,
    });
    expect(win.delta).toBe(8);
    expect(win.newRating).toBe(1208);

    const loss = computeEloStep({
      userRating: 1200,
      opponentRating: 1200,
      actualScore: 0,
      kFactor: K_PROBLEM,
    });
    expect(loss.delta).toBe(-8);
    expect(loss.newRating).toBe(1192);

    const draw = computeEloStep({
      userRating: 1200,
      opponentRating: 1200,
      actualScore: 0.5,
      kFactor: K_PROBLEM,
    });
    expect(draw.delta).toBe(0);
    expect(draw.newRating).toBe(1200);
  });

  it('high-rated user (1800) vs easy problem (1000) gets minimum +1 gain and steep -16 loss', () => {
    const win = computeEloStep({
      userRating: 1800,
      opponentRating: 1000,
      actualScore: 1,
      kFactor: K_PROBLEM,
    });
    expect(win.delta).toBe(1);
    expect(win.newRating).toBe(1801);

    const loss = computeEloStep({
      userRating: 1800,
      opponentRating: 1000,
      actualScore: 0,
      kFactor: K_PROBLEM,
    });
    expect(loss.delta).toBe(-16);
    expect(loss.newRating).toBe(1784);
  });

  it('low-rated user (1000) vs very hard problem (1800) still loses at least -1 (anti-zero-risk guessing)', () => {
    const loss = computeEloStep({
      userRating: 1000,
      opponentRating: 1800,
      actualScore: 0,
      kFactor: K_PROBLEM,
    });
    expect(loss.delta).toBe(-1);
    expect(loss.newRating).toBe(999);

    const win = computeEloStep({
      userRating: 1000,
      opponentRating: 1800,
      actualScore: 1,
      kFactor: K_PROBLEM,
    });
    expect(win.delta).toBe(16);
    expect(win.newRating).toBe(1016);
  });

  it('enforces the 100 minimum rating floor without ever dropping below 100', () => {
    const nearFloor = computeEloStep({
      userRating: 104,
      opponentRating: 104,
      actualScore: 0,
      kFactor: K_PROBLEM,
    });
    expect(nearFloor.newRating).toBe(RATING_FLOOR);
    expect(nearFloor.delta).toBe(-4);

    const atFloor = computeEloStep({
      userRating: 100,
      opponentRating: 100,
      actualScore: 0,
      kFactor: K_PROBLEM,
    });
    expect(atFloor.newRating).toBe(RATING_FLOOR);
    expect(atFloor.delta).toBe(0);
  });
});

describe('elo — Dual Track routing & anti-cheat rules', () => {
  const base = {
    userCompetitiveRating: 1200,
    userCasualElo: 1300,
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
    expect(official.winDelta).toBe(8);
    expect(official.lossDelta).toBe(-8);

    const community = previewProblemStakes({ ...base, problemSource: 'community' });
    expect(community.isRated).toBe(true);
    expect(community.ratingTrack).toBe('casual');
    expect(community.userRating).toBe(1300);
    expect(community.winDelta).toBeGreaterThan(0);
    expect(community.lossDelta).toBeLessThan(0);
  });

  it('marks author_self_attempt, repeat_attempt, and author_daily_cap strictly Unrated (0 delta)', () => {
    const authorSelf = previewProblemStakes({
      ...base,
      problemSource: 'official',
      isAuthor: true,
    });
    expect(authorSelf.isRated).toBe(false);
    expect(authorSelf.ratingTrack).toBe('unrated');
    expect(authorSelf.unratedReason).toBe('author_self_attempt');
    expect(authorSelf.winDelta).toBe(0);
    expect(authorSelf.lossDelta).toBe(0);

    const repeat = previewProblemStakes({
      ...base,
      problemSource: 'official',
      priorAttempts: 1,
    });
    expect(repeat.isRated).toBe(false);
    expect(repeat.ratingTrack).toBe('unrated');
    expect(repeat.unratedReason).toBe('repeat_attempt');
    expect(repeat.winDelta).toBe(0);
    expect(repeat.lossDelta).toBe(0);

    const dailyCap = previewProblemStakes({
      ...base,
      problemSource: 'community',
      authorDailyRatedCount: 3,
    });
    expect(dailyCap.isRated).toBe(false);
    expect(dailyCap.ratingTrack).toBe('unrated');
    expect(dailyCap.unratedReason).toBe('author_daily_cap');
  });

  it('computes 30-day school/province edit cooldown accurately and exempts admins', () => {
    const now = Date.UTC(2026, 11, 16, 12, 0, 0);
    const tenDaysAgo = new Date(now - 10 * 86400_000).toISOString();
    const fortyDaysAgo = new Date(now - 40 * 86400_000).toISOString();

    const active = getRegionCooldownStatus(tenDaysAgo, false, now);
    expect(active.locked).toBe(true);
    expect(active.daysRemaining).toBe(20);

    const adminBypass = getRegionCooldownStatus(tenDaysAgo, true, now);
    expect(adminBypass.locked).toBe(false);

    const expired = getRegionCooldownStatus(fortyDaysAgo, false, now);
    expect(expired.locked).toBe(false);

    const firstTime = getRegionCooldownStatus(null, false, now);
    expect(firstTime.locked).toBe(false);
  });
});
