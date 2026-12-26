import { describe, expect, it } from 'vitest';
import {
  canViewFullContestReview,
  COMPLETED_ATTEMPT_STATUSES,
  deriveContestLobbyState,
  resolveContestLobbyStatus,
} from '@/lib/contest-state';

const CONTEST = {
  starts_at: '2026-06-01T08:00:00.000Z',
  ends_at: '2026-06-01T12:00:00.000Z',
  duration_minutes: 60,
  schedule_mode: 'open_window' as const,
  show_results_after_finish: true,
};

describe('canonical contest state machine (post-completion lockout fix)', () => {
  it('resolves COMPLETED for submitted_at, finished_at, all completed status variants (mixed case), and hasStandingsEntry', () => {
    const activeNow = new Date('2026-06-01T09:30:00.000Z');

    expect(
      deriveContestLobbyState({
        contest: CONTEST,
        attempt: { started_at: '2026-06-01T08:30:00.000Z', submitted_at: '2026-06-01T09:10:00.000Z' },
        now: activeNow,
      })
    ).toBe('COMPLETED');

    expect(
      deriveContestLobbyState({
        contest: CONTEST,
        attempt: { started_at: '2026-06-01T08:30:00.000Z', finished_at: '2026-06-01T09:10:00.000Z' },
        now: activeNow,
      })
    ).toBe('COMPLETED');

    const statusSamples = [
      'submitted',
      'completed',
      'finished',
      'auto_submitted',
      'tab_locked_submit',
      '  Submitted ',
      'AUTO_SUBMITTED',
      'Tab_Locked_Submit',
    ];
    for (const status of statusSamples) {
      expect(
        deriveContestLobbyState({
          contest: CONTEST,
          attempt: { started_at: '2026-06-01T08:30:00.000Z', status },
          now: activeNow,
        })
      ).toBe('COMPLETED');
    }
    expect(COMPLETED_ATTEMPT_STATUSES.size).toBe(5);

    // Covers KLASEMEN fallback when session row is missing or stale
    expect(
      deriveContestLobbyState({
        contest: CONTEST,
        attempt: null,
        hasStandingsEntry: true,
        now: activeNow,
      })
    ).toBe('COMPLETED');
  });

  it('computes IN_PROGRESS with accurate remainingSeconds and transitions to COMPLETED when personal deadline passes', () => {
    const resActive = resolveContestLobbyStatus({
      contest: CONTEST,
      attempt: { started_at: '2026-06-01T09:00:00.000Z', finished_at: null },
      now: new Date('2026-06-01T09:40:30.000Z'),
    });
    expect(resActive.state).toBe('IN_PROGRESS');
    expect(resActive.remainingSeconds).toBe(19 * 60 + 30);
    expect(resActive.expiredInProgress).toBe(false);

    const resExpired = resolveContestLobbyStatus({
      contest: CONTEST,
      attempt: { started_at: '2026-06-01T09:00:00.000Z', finished_at: null },
      now: new Date('2026-06-01T10:00:05.000Z'),
    });
    expect(resExpired.state).toBe('COMPLETED');
    expect(resExpired.expiredInProgress).toBe(true);
    expect(resExpired.remainingSeconds).toBe(0);
  });

  it('resolves UPCOMING, NOT_STARTED, and ENDED_NOT_PARTICIPATED cleanly', () => {
    expect(
      deriveContestLobbyState({
        contest: CONTEST,
        attempt: null,
        now: new Date('2026-06-01T07:59:59.000Z'),
      })
    ).toBe('UPCOMING');

    expect(
      deriveContestLobbyState({
        contest: CONTEST,
        attempt: null,
        now: new Date('2026-06-01T08:15:00.000Z'),
      })
    ).toBe('NOT_STARTED');

    expect(
      deriveContestLobbyState({
        contest: CONTEST,
        attempt: null,
        now: new Date('2026-06-01T12:00:00.000Z'),
      })
    ).toBe('ENDED_NOT_PARTICIPATED');
  });

  it('locks Synchronized review before ends_at and unlocks after ends_at or in Open Window with breakdown enabled', () => {
    const syncContest = {
      ...CONTEST,
      schedule_mode: 'synchronized' as const,
      show_results_after_finish: false,
    };

    const locked = canViewFullContestReview({
      contest: syncContest,
      lobbyState: 'COMPLETED',
      now: new Date('2026-06-01T10:00:00.000Z'),
      isHostOrAdmin: false,
    });
    expect(locked.allowed).toBe(false);
    expect(locked.reason).toBe('synchronized_active_lock');
    expect(locked.unlocksAt).toBe(syncContest.ends_at);

    const unlockedAfterEnd = canViewFullContestReview({
      contest: syncContest,
      lobbyState: 'COMPLETED',
      now: new Date('2026-06-01T12:01:00.000Z'),
      isHostOrAdmin: false,
    });
    expect(unlockedAfterEnd.allowed).toBe(true);

    const unlockedOpenWindow = canViewFullContestReview({
      contest: CONTEST,
      lobbyState: 'COMPLETED',
      now: new Date('2026-06-01T10:00:00.000Z'),
      isHostOrAdmin: false,
    });
    expect(unlockedOpenWindow.allowed).toBe(true);
  });
});
