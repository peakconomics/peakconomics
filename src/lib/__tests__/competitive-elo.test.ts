import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  calculateContestElo,
  computeTieAveragedRanks,
  getAdaptiveKFactor,
} from '@/lib/competitive-elo';

const eloRouteMockState = vi.hoisted(() => ({
  authUser: null as { id: string } | null,
  profileRole: 'student' as 'student' | 'setter' | 'admin',
  contestRow: { id: 'contest-1', slug: 'osn-round-1' } as { id: string; slug: string } | null,
  rpcResult: {
    data: { status: 'finalized', finalized_count: 12, formula_version: 'hybrid-v1' },
    error: null as { message: string; code?: string } | null,
  },
  rpcSpy: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

vi.mock('@/lib/supabase/env', () => ({
  getSupabaseEnv: () => ({ isConfigured: true, url: 'http://localhost', anonKey: 'anon' }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: eloRouteMockState.authUser } }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: eloRouteMockState.authUser
              ? { id: eloRouteMockState.authUser.id, role: eloRouteMockState.profileRole }
              : null,
          }),
        }),
      }),
    }),
    rpc: (...args: unknown[]) => {
      eloRouteMockState.rpcSpy(...args);
      return Promise.resolve(eloRouteMockState.rpcResult);
    },
  }),
}));

vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: eloRouteMockState.contestRow }),
        }),
      }),
    }),
    rpc: (...args: unknown[]) => {
      eloRouteMockState.rpcSpy(...args);
      return Promise.resolve(eloRouteMockState.rpcResult);
    },
  }),
}));

describe('competitive-elo — deterministic hybrid-v1 Competitive Elo engine', () => {
  const sampleQuestions = [
    { weight: 1, rating: 1200 },
    { weight: 1, rating: 1400 },
  ]; // R_exam = 1300

  it('uses w_field = 0 for solo N=1 and small N=2 Synchronized contests', () => {
    const solo = calculateContestElo({
      mode: 'synchronized',
      isRated: true,
      questions: sampleQuestions,
      participants: [
        { userId: 'u1', currentRating: 1200, contestsCompleted: 0, normalizedScore: 80 },
      ],
    });

    expect(solo.status).toBe('finalized');
    expect(solo.results).toHaveLength(1);
    const r = solo.results[0];
    expect(r.breakdown?.w_field).toBe(0);
    expect(r.breakdown?.S_field).toBeNull();
    expect(r.breakdown?.E_field).toBeNull();
    expect(r.breakdown?.rank).toBeNull();
    expect(r.breakdown?.R_exam).toBe(1300);
    expect(r.breakdown?.K).toBe(64);
    expect(r.breakdown?.formula_version).toBe('hybrid-v1');
    expect(r.delta).toBeGreaterThan(0);

    const pair = calculateContestElo({
      mode: 'synchronized',
      isRated: true,
      questions: sampleQuestions,
      participants: [
        { userId: 'u1', currentRating: 1200, contestsCompleted: 2, normalizedScore: 90 },
        { userId: 'u2', currentRating: 1200, contestsCompleted: 2, normalizedScore: 40 },
      ],
    });
    expect(pair.results[0].breakdown?.w_field).toBe(0);
    expect(pair.results[1].breakdown?.w_field).toBe(0);
  });

  it('computes adaptive field weight w_field = 7/15 for N=10 and caps at 0.6 for N=50 Synchronized', () => {
    const ten = calculateContestElo({
      mode: 'synchronized',
      isRated: true,
      questions: sampleQuestions,
      participants: Array.from({ length: 10 }, (_, i) => ({
        userId: `u-${i}`,
        currentRating: 1200 + i * 20,
        contestsCompleted: 10,
        normalizedScore: 100 - i * 8,
      })),
    });
    expect(ten.results[0].breakdown?.w_field).toBeCloseTo(7 / 15, 4);
    expect(ten.results[0].breakdown?.rank).toBe(1);
    expect(ten.results[0].breakdown?.S_field).toBe(1);

    const fifty = calculateContestElo({
      mode: 'synchronized',
      isRated: true,
      questions: sampleQuestions,
      participants: Array.from({ length: 50 }, (_, i) => ({
        userId: `u-${i}`,
        currentRating: 1200,
        contestsCompleted: 20,
        normalizedScore: 100 - i * 2,
      })),
    });
    expect(fifty.results[0].breakdown?.w_field).toBe(0.6);
    expect(fifty.results[0].breakdown?.K).toBe(32);
  });

  it('always uses w_field = 0 in Open Window mode even when N >= 10', () => {
    const openWin = calculateContestElo({
      mode: 'open_window',
      isRated: true,
      questions: sampleQuestions,
      participants: Array.from({ length: 12 }, (_, i) => ({
        userId: `u-${i}`,
        currentRating: 1300,
        contestsCompleted: 6,
        normalizedScore: 70,
      })),
    });

    for (const res of openWin.results) {
      expect(res.breakdown?.w_field).toBe(0);
      expect(res.breakdown?.S_field).toBeNull();
      expect(res.breakdown?.E_field).toBeNull();
      expect(res.breakdown?.rank).toBeNull();
      expect(res.breakdown?.mode).toBe('open_window');
    }
  });

  it('enforces exact K-factor brackets (<5 -> 64, 5..14 -> 48, >=15 -> 32)', () => {
    expect(getAdaptiveKFactor(0)).toBe(64);
    expect(getAdaptiveKFactor(4)).toBe(64);
    expect(getAdaptiveKFactor(5)).toBe(48);
    expect(getAdaptiveKFactor(14)).toBe(48);
    expect(getAdaptiveKFactor(15)).toBe(32);
    expect(getAdaptiveKFactor(100)).toBe(32);
  });

  it('computes tie-averaged ranks properly for tied rounded scores', () => {
    // Two tied for 1st (90.00) -> 1.5 each; next (80) -> 3; two tied for 4th (60) -> 4.5 each
    const ranks = computeTieAveragedRanks([90, 90.001, 80, 60, 60]);
    expect(ranks).toEqual([1.5, 1.5, 3, 4.5, 4.5]);
  });

  it('respects delta clamp [-150, +150] and rating floor 100', () => {
    const floorCase = calculateContestElo({
      mode: 'open_window',
      isRated: true,
      questions: [{ weight: 1, rating: 100 }],
      participants: [
        { userId: 'low', currentRating: 110, contestsCompleted: 0, normalizedScore: 0 },
      ],
    });
    expect(floorCase.results[0].eloAfter).toBe(100);
    expect(floorCase.results[0].delta).toBe(-10);

    // Extreme rating spread still stays within [-150, +150]
    const extreme = calculateContestElo({
      mode: 'open_window',
      isRated: true,
      questions: [{ weight: 1, rating: 2600 }],
      participants: [
        { userId: 'underdog', currentRating: 600, contestsCompleted: 0, normalizedScore: 100 },
      ],
    });
    expect(extreme.results[0].delta).toBeLessThanOrEqual(150);
    expect(extreme.results[0].delta).toBeGreaterThanOrEqual(-150);
  });

  it('skips updates cleanly when unrated or when essays are pending grading', () => {
    const unrated = calculateContestElo({
      mode: 'synchronized',
      isRated: false,
      questions: sampleQuestions,
      participants: [
        { userId: 'u1', currentRating: 1450, contestsCompleted: 3, normalizedScore: 100 },
      ],
    });
    expect(unrated.status).toBe('unrated');
    expect(unrated.results[0].eloBefore).toBe(1450);
    expect(unrated.results[0].eloAfter).toBe(1450);
    expect(unrated.results[0].delta).toBe(0);
    expect(unrated.results[0].breakdown).toBeNull();

    const pending = calculateContestElo({
      mode: 'synchronized',
      isRated: true,
      hasPendingEssays: true,
      questions: sampleQuestions,
      participants: [
        { userId: 'u1', currentRating: 1450, contestsCompleted: 3, normalizedScore: 80 },
      ],
    });
    expect(pending.status).toBe('pending_essay');
    expect(pending.results[0].eloAfter).toBe(1450);
    expect(pending.results[0].delta).toBe(0);
    expect(pending.results[0].breakdown).toBeNull();
  });
});

describe('POST /api/contests/[id]/finalize-elo — Admin authorization & idempotent RPC dispatch', () => {
  beforeEach(() => {
    eloRouteMockState.authUser = null;
    eloRouteMockState.profileRole = 'student';
    eloRouteMockState.contestRow = { id: 'contest-1', slug: 'osn-round-1' };
    eloRouteMockState.rpcResult = {
      data: { status: 'finalized', finalized_count: 12, formula_version: 'hybrid-v1' },
      error: null,
    };
    eloRouteMockState.rpcSpy.mockClear();
  });

  it('returns 401 for unauthenticated guests and 403 for non-admin users', async () => {
    const route = await import('@/app/api/contests/[id]/finalize-elo/route');

    const guestRes = await route.POST(
      new NextRequest('http://localhost/api/contests/contest-1/finalize-elo', { method: 'POST' }),
      { params: Promise.resolve({ id: 'contest-1' }) }
    );
    expect(guestRes.status).toBe(401);
    expect(eloRouteMockState.rpcSpy).not.toHaveBeenCalled();

    eloRouteMockState.authUser = { id: 'user-1' };
    eloRouteMockState.profileRole = 'setter';
    const nonAdminRes = await route.POST(
      new NextRequest('http://localhost/api/contests/contest-1/finalize-elo', { method: 'POST' }),
      { params: Promise.resolve({ id: 'contest-1' }) }
    );
    expect(nonAdminRes.status).toBe(403);
    expect(eloRouteMockState.rpcSpy).not.toHaveBeenCalled();
  });

  it('dispatches apply_contest_elo_finalization for admin callers (200)', async () => {
    eloRouteMockState.authUser = { id: 'admin-1' };
    eloRouteMockState.profileRole = 'admin';
    const route = await import('@/app/api/contests/[id]/finalize-elo/route');

    const res = await route.POST(
      new NextRequest('http://localhost/api/contests/contest-1/finalize-elo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceRecalculate: true }),
      }),
      { params: Promise.resolve({ id: 'contest-1' }) }
    );
    expect(res.status).toBe(200);
    expect(eloRouteMockState.rpcSpy).toHaveBeenCalledWith('apply_contest_elo_finalization', {
      p_contest_id: 'contest-1',
      p_user_id: null,
      p_force_recalculate: true,
    });
  });
});
