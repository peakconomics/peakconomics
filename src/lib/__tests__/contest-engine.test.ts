import { describe, expect, it } from 'vitest';
import {
  computeContestDeadlineMs,
  computeRemainingMs,
  evaluateViolationStrike,
  formatExamClock,
  getChoiceVerdictClasses,
  getChoiceVerdictState,
  isUrgentExamTime,
} from '@/lib/contest-engine';
import { gradeMcq } from '@/lib/grading/engine';

describe('Contest Engine — Scheduling Modes & Server-Anchored Deadlines', () => {
  it('computes synchronized deadline strictly from contest endsAt regardless of startedAt', () => {
    const endsAt = '2026-12-20T12:00:00.000Z';
    const startedAt = '2026-12-20T10:45:00.000Z';
    const deadline = computeContestDeadlineMs({
      scheduleMode: 'synchronized',
      endsAt,
      durationMinutes: 90,
      startedAt,
    });

    expect(deadline).toBe(new Date(endsAt).getTime());
  });

  it('computes open_window personal deadline as startedAt + durationMinutes when well inside window', () => {
    const endsAt = '2026-12-21T23:59:00.000Z';
    const startedAt = '2026-12-20T10:00:00.000Z';
    const deadline = computeContestDeadlineMs({
      scheduleMode: 'open_window',
      endsAt,
      durationMinutes: 90,
      startedAt,
    });

    expect(deadline).toBe(new Date('2026-12-20T11:30:00.000Z').getTime());
  });

  it('caps open_window personal deadline at window closing endsAt when starting late', () => {
    const endsAt = '2026-12-20T11:00:00.000Z';
    const startedAt = '2026-12-20T10:30:00.000Z';
    const deadline = computeContestDeadlineMs({
      scheduleMode: 'open_window',
      endsAt,
      durationMinutes: 90,
      startedAt,
    });

    expect(deadline).toBe(new Date(endsAt).getTime());
  });

  it('applies server time offset cleanly and never produces NaN', () => {
    const deadlineMs = 1_700_000_600_000;
    const clientNow = 1_700_000_000_000;
    // Server is 30 seconds ahead of client clock
    const remaining = computeRemainingMs(deadlineMs, clientNow, 30_000);
    expect(remaining).toBe(570_000);
    expect(formatExamClock(remaining)).toBe('00:09:30');
    expect(formatExamClock(Number.NaN)).toBe('00:00:00');
    expect(isUrgentExamTime(4 * 60_000)).toBe(true);
    expect(isUrgentExamTime(6 * 60_000)).toBe(false);
  });
});

describe('Contest Engine — Tab-Lock Violation Threshold & Debouncing', () => {
  it('increments strikes on tab_switch and triggers autoSubmit at maxViolations', () => {
    const s1 = evaluateViolationStrike({
      currentViolations: 0,
      maxViolations: 3,
      eventType: 'tab_switch',
      lastStrikeAtMs: null,
      nowMs: 10_000,
    });
    expect(s1).toEqual({ debounced: false, nextViolations: 1, autoSubmit: false });

    // Rapid window_blur 200ms after visibilitychange is debounced (prevents double counting)
    const sDebounced = evaluateViolationStrike({
      currentViolations: 1,
      maxViolations: 3,
      eventType: 'window_blur',
      lastStrikeAtMs: 10_000,
      nowMs: 10_200,
    });
    expect(sDebounced.debounced).toBe(true);
    expect(sDebounced.nextViolations).toBe(1);

    // 3rd violation after debounce threshold triggers autoSubmit
    const s3 = evaluateViolationStrike({
      currentViolations: 2,
      maxViolations: 3,
      eventType: 'fullscreen_exit',
      lastStrikeAtMs: 10_000,
      nowMs: 15_000,
    });
    expect(s3).toEqual({ debounced: false, nextViolations: 3, autoSubmit: true });
  });

  it('does not burn tab strikes on copy_attempt audit events', () => {
    const res = evaluateViolationStrike({
      currentViolations: 1,
      maxViolations: 3,
      eventType: 'copy_attempt',
      lastStrikeAtMs: null,
      nowMs: 20_000,
    });
    expect(res).toEqual({ debounced: false, nextViolations: 1, autoSubmit: false });
  });
});

describe('Post-Answer Choice Bar Verdict Colors (Green = Correct, Red = Wrong, Never Yellow)', () => {
  it('shows gold only before submission, then switches strictly to green/red after grading', () => {
    // Pre-submit selected -> Burnished Gold
    const preState = getChoiceVerdictState({
      optionId: 'B',
      selectedIds: ['B'],
      graded: null,
    });
    expect(preState).toBe('selected');
    expect(getChoiceVerdictClasses(preState).container).toContain('border-gold');

    // Correct submission -> Editorial Green (never gold)
    const acState = getChoiceVerdictState({
      optionId: 'B',
      selectedIds: ['B'],
      graded: { verdict: 'AC', submittedIds: ['B'], correctOptionIds: ['B'] },
    });
    expect(acState).toBe('correct_selected');
    const acClasses = getChoiceVerdictClasses(acState);
    expect(acClasses.container).toContain('border-ac');
    expect(acClasses.container).not.toContain('gold');

    // Wrong submission -> User's chosen bar switches to Editorial Red, actual key highlights Green
    const waUserState = getChoiceVerdictState({
      optionId: 'B',
      selectedIds: ['B'],
      graded: { verdict: 'WA', submittedIds: ['B'], correctOptionIds: ['D'] },
    });
    const waActualState = getChoiceVerdictState({
      optionId: 'D',
      selectedIds: ['B'],
      graded: { verdict: 'WA', submittedIds: ['B'], correctOptionIds: ['D'] },
    });

    expect(waUserState).toBe('wrong_selected');
    expect(waActualState).toBe('correct_missed');
    expect(getChoiceVerdictClasses(waUserState).container).toContain('border-wa');
    expect(getChoiceVerdictClasses(waUserState).container).not.toContain('gold');
    expect(getChoiceVerdictClasses(waActualState).container).toContain('border-ac');
  });

  it('returns correctOptionIds from gradeMcq strictly on valid post-submission grading (never on validationError)', () => {
    const key = {
      format: 'MCQ' as const,
      multiSelect: false,
      options: [
        { id: 'A', labelId: 'A', labelEn: 'A' },
        { id: 'B', labelId: 'B', labelEn: 'B' },
      ],
      correctOptionIds: ['B'],
    };

    const emptyRes = gradeMcq(key, [], 100);
    expect(emptyRes.validationError).toBeTruthy();
    expect(emptyRes.correctOptionIds).toBeUndefined();

    const wrongRes = gradeMcq(key, ['A'], 100);
    expect(wrongRes.verdict).toBe('WA');
    expect(wrongRes.correctOptionIds).toEqual(['B']);
  });
});
