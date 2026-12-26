import { describe, expect, it } from 'vitest';
import {
  buildExamBlueprint,
  canViewFullContestReview,
  deriveContestLobbyState,
  stripPreExamProblemMetadata,
} from '@/lib/contest-state';

const BASE_CONTEST = {
  starts_at: '2026-05-01T08:00:00.000Z',
  ends_at: '2026-05-01T12:00:00.000Z',
  duration_minutes: 60,
  schedule_mode: 'open_window' as const,
  show_results_after_finish: true,
};

describe('canonical 5-state contest lobby machine & anti-spoiler serializer', () => {
  it('resolves all 5 states cleanly based on server timestamp and session', () => {
    // 1. UPCOMING
    expect(
      deriveContestLobbyState({
        contest: BASE_CONTEST,
        session: null,
        now: new Date('2026-05-01T07:30:00.000Z'),
      })
    ).toBe('UPCOMING');

    // 2. NOT_STARTED (active window, user has not started)
    expect(
      deriveContestLobbyState({
        contest: BASE_CONTEST,
        session: null,
        now: new Date('2026-05-01T09:00:00.000Z'),
      })
    ).toBe('NOT_STARTED');

    // 3. IN_PROGRESS (started at 09:00, duration 60m -> deadline 10:00, now 09:30)
    expect(
      deriveContestLobbyState({
        contest: BASE_CONTEST,
        session: { started_at: '2026-05-01T09:00:00.000Z', finished_at: null },
        now: new Date('2026-05-01T09:30:00.000Z'),
      })
    ).toBe('IN_PROGRESS');

    // 4a. COMPLETED (explicitly finished while contest window is still open!)
    expect(
      deriveContestLobbyState({
        contest: BASE_CONTEST,
        session: {
          started_at: '2026-05-01T09:00:00.000Z',
          finished_at: '2026-05-01T09:45:00.000Z',
        },
        now: new Date('2026-05-01T09:50:00.000Z'),
      })
    ).toBe('COMPLETED');

    // 4b. COMPLETED (personal open_window timer expired at 10:00, now 10:05)
    expect(
      deriveContestLobbyState({
        contest: BASE_CONTEST,
        session: {
          started_at: '2026-05-01T09:00:00.000Z',
          finished_at: null,
        },
        now: new Date('2026-05-01T10:05:00.000Z'),
      })
    ).toBe('COMPLETED');

    // 5. ENDED_NOT_PARTICIPATED (window closed, user never started)
    expect(
      deriveContestLobbyState({
        contest: BASE_CONTEST,
        session: null,
        now: new Date('2026-05-01T13:00:00.000Z'),
      })
    ).toBe('ENDED_NOT_PARTICIPATED');
  });

  it('enforces synchronized contest spoiler lock until ends_at when post-finish keys are off', () => {
    const syncContest = {
      ...BASE_CONTEST,
      schedule_mode: 'synchronized' as const,
      show_results_after_finish: false,
    };

    const locked = canViewFullContestReview({
      contest: syncContest,
      lobbyState: 'COMPLETED',
      now: new Date('2026-05-01T10:30:00.000Z'),
      isHostOrAdmin: false,
    });
    expect(locked.allowed).toBe(false);
    expect(locked.reason).toBe('synchronized_active_lock');
    expect(locked.unlocksAt).toBe(syncContest.ends_at);

    // Host/admin can still inspect review
    const adminAllowed = canViewFullContestReview({
      contest: syncContest,
      lobbyState: 'COMPLETED',
      now: new Date('2026-05-01T10:30:00.000Z'),
      isHostOrAdmin: true,
    });
    expect(adminAllowed.allowed).toBe(true);
  });

  it('strips 100% of sensitive fields in pre-exam masked serializer and builds clean blueprint', () => {
    const rawItems = [
      {
        id: 'prob-1',
        code: 'CNT-0001',
        title_id: 'Rahasia Elastisitas',
        title_en: 'Secret Elasticity',
        title: 'Should Never Appear',
        statement: 'Full statement body',
        statements: { id: { title: 'X', body: 'Y' } },
        options: [{ id: 'A', label: 'Secret' }],
        rows: [{ text: 'Secret' }],
        premise: 'Secret premise',
        reason: 'Secret reason',
        parts: [{ id: 'a', prompt: 'Secret' }],
        answer_key: { correctOption: 'A' },
        correctKey: 'A',
        isTrue: true,
        rubric: 'Secret rubric',
        editorial_id: 'Secret editorial',
        editorial_en: 'Secret editorial EN',
        hint: 'Secret hint',
        domain: 'microeconomics',
        format: 'MCQ',
        question_format: 'standard',
        points: 100,
      },
      {
        id: 'prob-2',
        code: 'CNT-0002',
        title_id: 'Kebijakan Moneter Rahasia',
        domain: 'monetary',
        format: 'ESSAY',
        question_format: 'essay',
        points: 100,
      },
    ];

    const masked = stripPreExamProblemMetadata(rawItems);
    expect(masked).toHaveLength(2);
    expect(Object.keys(masked[0]).sort()).toEqual([
      'domain',
      'format',
      'normalizedWeight',
      'questionNumber',
    ]);
    expect(masked[0]).toEqual({
      questionNumber: 1,
      domain: 'microeconomics',
      format: 'standard',
      normalizedWeight: 50,
    });
    expect(masked[1]).toEqual({
      questionNumber: 2,
      domain: 'financial_literacy',
      format: 'essay',
      normalizedWeight: 50,
    });

    const serialized = JSON.stringify(masked);
    expect(serialized).not.toContain('Rahasia');
    expect(serialized).not.toContain('Secret');
    expect(serialized).not.toContain('CNT-0001');
    expect(serialized).not.toContain('answer_key');

    const bp = buildExamBlueprint(masked);
    expect(bp.totalQuestions).toBe(2);
    expect(bp.domains).toEqual([
      { domain: 'financial_literacy', count: 1 },
      { domain: 'microeconomics', count: 1 },
    ]);
    expect(bp.formats).toEqual([
      { format: 'essay', count: 1 },
      { format: 'standard', count: 1 },
    ]);
  });
});
