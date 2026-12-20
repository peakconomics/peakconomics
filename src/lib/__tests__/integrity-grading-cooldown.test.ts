import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ANSWER_COOLDOWN_SECONDS, DAILY_COMMUNITY_AUTHOR_LIMIT } from '@/lib/constants';
import {
  clearQuestionCooldown,
  getCooldownStorageKey,
  getRemainingCooldownSeconds,
  startQuestionCooldown,
} from '@/lib/answer-cooldown';
import {
  computeProblemCalibrationStep,
  computeSingleProblemEloStep,
} from '@/lib/elo';
import { buildMistakeNotebook } from '@/lib/mistakes';
import { computeContestTfPoints, gradeTrueFalse } from '@/lib/tf-grading';

const mockGetUser = vi.fn();
const mockSupabaseRpc = vi.fn();
const mockServiceFrom = vi.fn();
const mockServiceRpc = vi.fn();

vi.mock('@/lib/supabase/env', () => ({
  getSupabaseEnv: () => ({ isConfigured: true, url: 'https://example.supabase.co', anonKey: 'anon' }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mockGetUser },
    rpc: mockSupabaseRpc,
  }),
}));

vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: mockServiceFrom,
    rpc: mockServiceRpc,
  }),
}));

import { POST as createProblemPOST } from '@/app/api/problems/route';
import { PATCH as updateProblemPATCH } from '@/app/api/problems/[id]/route';
import { POST as submitProblemPOST } from '@/app/api/problems/[id]/submit/route';

describe('Proportional True/False Grading, Fractional Elo, Calibration & Mistake Notebook', () => {
  it('grades 0/4, 1/4, 2/4, 3/4, 4/4 with exact scoreRatio, statementResults, status buckets, and contest points', () => {
    const key = 'TFTF';
    const cases: Array<{
      submitted: string;
      correctCount: number;
      ratio: number;
      status: 'solved' | 'partial' | 'incorrect';
      results: boolean[];
      contestPts: number;
    }> = [
      { submitted: 'FTFT', correctCount: 0, ratio: 0, status: 'incorrect', results: [false, false, false, false], contestPts: 0 },
      { submitted: 'TTFT', correctCount: 1, ratio: 0.25, status: 'partial', results: [true, false, false, false], contestPts: 25 },
      { submitted: 'TTFF', correctCount: 2, ratio: 0.5, status: 'partial', results: [true, false, false, true], contestPts: 50 },
      { submitted: 'TFTT', correctCount: 3, ratio: 0.75, status: 'partial', results: [true, true, true, false], contestPts: 75 },
      { submitted: 'TFTF', correctCount: 4, ratio: 1, status: 'solved', results: [true, true, true, true], contestPts: 100 },
    ];

    for (const c of cases) {
      const graded = gradeTrueFalse(key, c.submitted);
      expect(graded.valid).toBe(true);
      expect(graded.correctCount).toBe(c.correctCount);
      expect(graded.totalCount).toBe(4);
      expect(graded.scoreRatio).toBeCloseTo(c.ratio, 4);
      expect(graded.status).toBe(c.status);
      expect(graded.statementResults).toEqual(c.results);
      expect(graded.isCorrect).toBe(c.correctCount === 4);
      expect(computeContestTfPoints(100, graded.scoreRatio)).toBe(c.contestPts);
    }

    // Also normalizes Indonesian B/S inputs cleanly
    const idNormalized = gradeTrueFalse('TFTF', 'bsbs');
    expect(idNormalized.valid).toBe(true);
    expect(idNormalized.correctCount).toBe(4);
    expect(idNormalized.status).toBe('solved');
  });

  it('produces monotonically increasing Elo deltas across 0/4 -> 4/4 for equal, higher-rated, and lower-rated players', () => {
    const scenarios = [
      { label: 'equal (1200 vs 1200)', userRating: 1200, problemRating: 1200 },
      { label: 'higher-rated (1600 vs 1200)', userRating: 1600, problemRating: 1200 },
      { label: 'lower-rated (1200 vs 1600)', userRating: 1200, problemRating: 1600 },
    ];

    for (const s of scenarios) {
      const ratios = [0, 0.25, 0.5, 0.75, 1];
      const deltas = ratios.map(
        (r) =>
          computeSingleProblemEloStep({
            userRating: s.userRating,
            problemRating: s.problemRating,
            actualScore: r,
            ratedCount: 12,
          }).delta
      );

      // Strictly non-decreasing across increasing accuracy
      for (let i = 1; i < deltas.length; i++) {
        expect(deltas[i]).toBeGreaterThan(deltas[i - 1]);
      }

      // 4/4 always positive, 0/4 always negative
      expect(deltas[4]).toBeGreaterThan(0);
      expect(deltas[0]).toBeLessThan(0);
    }

    // Exact equal-rating 1200 vs 1200 check (E = 0.50, K = 20):
    // 0/4 => -10, 1/4 => -5, 2/4 => 0, 3/4 => +5, 4/4 => +10
    expect(computeSingleProblemEloStep({ userRating: 1200, problemRating: 1200, actualScore: 0, ratedCount: 10 }).delta).toBe(-10);
    expect(computeSingleProblemEloStep({ userRating: 1200, problemRating: 1200, actualScore: 0.25, ratedCount: 10 }).delta).toBe(-5);
    expect(computeSingleProblemEloStep({ userRating: 1200, problemRating: 1200, actualScore: 0.5, ratedCount: 10 }).delta).toBe(0);
    expect(computeSingleProblemEloStep({ userRating: 1200, problemRating: 1200, actualScore: 0.75, ratedCount: 10 }).delta).toBe(5);
    expect(computeSingleProblemEloStep({ userRating: 1200, problemRating: 1200, actualScore: 1, ratedCount: 10 }).delta).toBe(10);

    // Higher-rated (1600 vs 1200, E clamped at 0.65, K = 20): 2/4 (0.50) loses small rating (-3), 3/4 (0.75) gains (+2)
    expect(computeSingleProblemEloStep({ userRating: 1600, problemRating: 1200, actualScore: 0.5, ratedCount: 10 }).delta).toBe(-3);
    expect(computeSingleProblemEloStep({ userRating: 1600, problemRating: 1200, actualScore: 0.75, ratedCount: 10 }).delta).toBe(2);

    // Lower-rated (1200 vs 1600, E clamped at 0.20, K = 20): 2/4 (0.50) gains (+6), 1/4 (0.25) gains (+1)
    expect(computeSingleProblemEloStep({ userRating: 1200, problemRating: 1600, actualScore: 0.25, ratedCount: 10 }).delta).toBe(1);
    expect(computeSingleProblemEloStep({ userRating: 1200, problemRating: 1600, actualScore: 0.5, ratedCount: 10 }).delta).toBe(6);
  });

  it('applies symmetric problem difficulty calibration using (1 - scoreRatio)', () => {
    // Equal rating 1400 vs 1400, E_problem = 0.5, K_problem = 8:
    // User scores 0.5 => S_problem = 0.5 => delta = 0
    const mid = computeProblemCalibrationStep({
      problemRating: 1400,
      userRating: 1400,
      userSolved: false,
      userScoreRatio: 0.5,
      ratedAttemptCount: 0,
    });
    expect(mid.delta).toBe(0);

    // User scores 0.25 => S_problem = 0.75 => delta = +2 (problem rises slightly)
    const low = computeProblemCalibrationStep({
      problemRating: 1400,
      userRating: 1400,
      userSolved: false,
      userScoreRatio: 0.25,
      ratedAttemptCount: 0,
    });
    expect(low.delta).toBe(2);

    // User scores 0.75 => S_problem = 0.25 => delta = -2 (problem drops slightly)
    const high = computeProblemCalibrationStep({
      problemRating: 1400,
      userRating: 1400,
      userSolved: false,
      userScoreRatio: 0.75,
      ratedAttemptCount: 0,
    });
    expect(high.delta).toBe(-2);
  });

  it('enters partial/incorrect T/F Attempt #1 into Mistake Notebook and clears only on 4/4 solved retry', () => {
    const problems = { p1: { id: 'p1', code: 'PKC-1001' } };

    const activePartial = buildMistakeNotebook(
      [
        { problem_id: 'p1', verdict: 'WA', status: 'partial', attempt_number: 1, created_at: '2026-12-20T01:00:00Z' },
        { problem_id: 'p1', verdict: 'WA', status: 'partial', attempt_number: 2, created_at: '2026-12-20T01:05:00Z' },
      ],
      problems
    );
    expect(activePartial.active).toHaveLength(1);
    expect(activePartial.cleared).toHaveLength(0);

    const clearedAfterFullSolve = buildMistakeNotebook(
      [
        { problem_id: 'p1', verdict: 'WA', status: 'partial', attempt_number: 1, created_at: '2026-12-20T01:00:00Z' },
        { problem_id: 'p1', verdict: 'AC', status: 'solved', attempt_number: 2, created_at: '2026-12-20T01:10:00Z' },
      ],
      problems
    );
    expect(clearedAfterFullSolve.active).toHaveLength(0);
    expect(clearedAfterFullSolve.cleared).toHaveLength(1);
  });
});

describe('Per-Question 15-Second Answer Cooldown Helper', () => {
  const userId = 'user-111';
  const probA = '11111111-1111-4111-8111-111111111111';
  const probB = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    clearQuestionCooldown(userId, probA);
    clearQuestionCooldown(userId, probB);
  });

  it('uses exact key format cooldown:${userId}:${problemId} and isolates Problem A from Problem B', () => {
    expect(ANSWER_COOLDOWN_SECONDS).toBe(15);
    expect(getCooldownStorageKey(userId, probA)).toBe(`cooldown:${userId}:${probA}`);
    expect(getCooldownStorageKey(null, probA)).toBe(`cooldown:guest:${probA}`);

    const t0 = 1_700_000_000_000;
    startQuestionCooldown(userId, probA, 15, t0);

    expect(getRemainingCooldownSeconds(userId, probA, t0 + 1_000)).toBe(14);
    expect(getRemainingCooldownSeconds(userId, probA, t0 + 14_200)).toBe(1);
    expect(getRemainingCooldownSeconds(userId, probA, t0 + 15_000)).toBe(0);

    // Problem B is completely unaffected while Problem A is cooling down
    expect(getRemainingCooldownSeconds(userId, probB, t0 + 1_000)).toBe(0);
  });
});

describe('API Integrity Enforcement: Daily Author Limit (429), Edit Lock (403/409/200), Cooldown (429)', () => {
  const validProblemId = '33333333-3333-4333-8333-333333333333';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('POST /api/problems returns 429 DAILY_AUTHOR_LIMIT_REACHED on 4th community publish for non-admin, but allows admins', async () => {
    expect(DAILY_COMMUNITY_AUTHOR_LIMIT).toBe(3);

    // Non-admin with 3/3 used today
    mockGetUser.mockResolvedValue({ data: { user: { id: 'author-1' } } });
    mockServiceFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: { role: 'user' }, error: null }) }),
          }),
        };
      }
      throw new Error(`Unexpected table call ${table}`);
    });
    mockServiceRpc.mockResolvedValue({
      data: { used: 3, limit: 3, remaining: 0, is_exempt: false, resets_at_utc: '2026-12-21T00:00:00.000Z' },
      error: null,
    });

    const req = new NextRequest('http://localhost/api/problems', {
      method: 'POST',
      body: JSON.stringify({
        problem: { code: 'PKC-9999', status: 'published', visibility: 'public', problem_source: 'community' },
      }),
    });
    const res = await createProblemPOST(req);
    expect(res.status).toBe(429);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe('DAILY_AUTHOR_LIMIT_REACHED');
    expect(body.limit).toBe(3);
    expect(body.used).toBe(3);
    expect(body.resetsAtUtc).toBe('2026-12-21T00:00:00.000Z');
    expect(body.message_en).toBeTruthy();
    expect(body.message_id).toBeTruthy();
  });

  it('PATCH /api/problems/[id] returns 403 for non-admin on locked problem, 409 for unconfirmed admin, and 200 for confirmed admin', async () => {
    const setupLockMocks = (role: 'user' | 'admin') => {
      mockGetUser.mockResolvedValue({ data: { user: { id: 'actor-1' } } });
      mockServiceFrom.mockImplementation((table: string) => {
        if (table === 'problems') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: validProblemId,
                    author_id: 'actor-1',
                    status: 'published',
                    is_official: false,
                    problem_source: 'community',
                    visibility: 'public',
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: { role }, error: null }) }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      });
      mockServiceRpc.mockImplementation(async (fn: string) => {
        if (fn === 'problem_has_submissions') return { data: true, error: null };
        if (fn === 'admin_update_locked_problem') {
          return { data: { ok: true, changed_fields: ['statements'] }, error: null };
        }
        return { data: null, error: null };
      });
    };

    // 1) Non-admin author blocked with 403
    setupLockMocks('user');
    const nonAdminRes = await updateProblemPATCH(
      new NextRequest(`http://localhost/api/problems/${validProblemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ problem: { rating: 1500 } }),
      }),
      { params: Promise.resolve({ id: validProblemId }) }
    );
    expect(nonAdminRes.status).toBe(403);
    const nonAdminJson = (await nonAdminRes.json()) as Record<string, unknown>;
    expect(nonAdminJson.error).toBe('PROBLEM_LOCKED_HAS_SUBMISSIONS');

    // 2) Admin without checkbox/reason receives 409 requiresAdminConfirmation
    setupLockMocks('admin');
    const unconfirmedAdminRes = await updateProblemPATCH(
      new NextRequest(`http://localhost/api/problems/${validProblemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ problem: { rating: 1500 }, confirmLockedEdit: false, auditReason: 'no' }),
      }),
      { params: Promise.resolve({ id: validProblemId }) }
    );
    expect(unconfirmedAdminRes.status).toBe(409);
    const unconfirmedJson = (await unconfirmedAdminRes.json()) as Record<string, unknown>;
    expect(unconfirmedJson.error).toBe('PROBLEM_LOCKED_HAS_SUBMISSIONS');
    expect(unconfirmedJson.requiresAdminConfirmation).toBe(true);

    // 3) Admin with confirmLockedEdit=true and auditReason>=5 chars succeeds via audited RPC
    const confirmedAdminRes = await updateProblemPATCH(
      new NextRequest(`http://localhost/api/problems/${validProblemId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          problem: { rating: 1500 },
          confirmLockedEdit: true,
          auditReason: 'Fixed demand curve label typo',
        }),
      }),
      { params: Promise.resolve({ id: validProblemId }) }
    );
    expect(confirmedAdminRes.status).toBe(200);
    expect(mockServiceRpc).toHaveBeenCalledWith(
      'admin_update_locked_problem',
      expect.objectContaining({
        p_problem_id: validProblemId,
        p_reason: 'Fixed demand curve label typo',
      })
    );
  });

  it('POST /api/problems/[id]/submit returns 429 ANSWER_COOLDOWN + Retry-After header with zero DB writes inside 15s window', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'solver-1' } } });
    const recentIso = new Date(Date.now() - 4_000).toISOString(); // 4 seconds ago => ~11s remaining

    mockServiceFrom.mockImplementation((table: string) => {
      if (table === 'submissions') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                is: () => ({
                  order: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({ data: { created_at: recentIso }, error: null }),
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Should not touch table ${table} during cooldown rejection`);
    });

    const res = await submitProblemPOST(
      new NextRequest(`http://localhost/api/problems/${validProblemId}/submit`, {
        method: 'POST',
        body: JSON.stringify({ essayAnswers: { p1: 'Supply shifts right.' } }),
      }),
      { params: Promise.resolve({ id: validProblemId }) }
    );

    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThanOrEqual(10);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.error).toBe('ANSWER_COOLDOWN');
    expect(typeof json.retryAfterSeconds).toBe('number');
    expect(mockSupabaseRpc).not.toHaveBeenCalled();
    expect(mockServiceRpc).not.toHaveBeenCalled();
  });
});
