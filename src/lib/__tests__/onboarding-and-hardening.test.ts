import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTIVE_ECONOMICS_DOMAINS, normalizePublicDomain } from '@/lib/domains';
import { validateEssayRubric } from '@/lib/problemSpec';
import { buildMistakeNotebook, countUnclearedMistakes } from '@/lib/mistakes';
import { createBlurGraceController } from '@/lib/contest-engine';

describe('Task 1 — Domain normalization & Accounting removal', () => {
  it('excludes accounting from ACTIVE_ECONOMICS_DOMAINS', () => {
    expect(ACTIVE_ECONOMICS_DOMAINS).not.toContain('accounting');
    expect(ACTIVE_ECONOMICS_DOMAINS.length).toBeGreaterThanOrEqual(4);
  });

  it('normalizes legacy accounting, null, undefined, and unknown values to microeconomics', () => {
    expect(normalizePublicDomain('Accounting')).toBe('microeconomics');
    expect(normalizePublicDomain('accounting')).toBe('microeconomics');
    expect(normalizePublicDomain('Akuntansi')).toBe('microeconomics');
    expect(normalizePublicDomain('akuntansi')).toBe('microeconomics');
    expect(normalizePublicDomain(null)).toBe('microeconomics');
    expect(normalizePublicDomain(undefined)).toBe('microeconomics');
    expect(normalizePublicDomain('unknown_domain')).toBe('microeconomics');
  });

  it('preserves valid active economics domains cleanly', () => {
    expect(normalizePublicDomain('microeconomics')).toBe('microeconomics');
    expect(normalizePublicDomain('macroeconomics')).toBe('macroeconomics');
    expect(normalizePublicDomain('financial_literacy')).toBe('financial_literacy');
    expect(normalizePublicDomain('international')).toBe('international');
    expect(normalizePublicDomain('mathematical_economics')).toBe('mathematical_economics');
  });
});

describe('Task 2 — Essay rubric 100-point validation', () => {
  const mk = (id: string, titleId: string, titleEn: string, maxPoints: number) => ({
    id,
    titleId,
    titleEn,
    guidanceId: '',
    guidanceEn: '',
    maxPoints,
  });

  it('passes when criteria are non-empty, each >= 1 point, and total === 100', () => {
    const res = validateEssayRubric([
      mk('r1', 'Konsep', 'Concept', 40),
      mk('r2', 'Analisis', 'Analysis', 60),
    ]);
    expect(res.valid).toBe(true);
    expect(res.totalPoints).toBe(100);
    expect(res.isSumExactly100).toBe(true);
    expect(res.hasZeroOrNegativePoints).toBe(false);
    expect(res.errors).toEqual([]);
  });

  it('fails when total points !== 100', () => {
    const under = validateEssayRubric([
      mk('r1', 'Konsep', 'Concept', 40),
      mk('r2', 'Analisis', 'Analysis', 50),
    ]);
    expect(under.valid).toBe(false);
    expect(under.totalPoints).toBe(90);
    expect(under.isSumExactly100).toBe(false);

    const over = validateEssayRubric([
      mk('r1', 'Konsep', 'Concept', 60),
      mk('r2', 'Analisis', 'Analysis', 60),
    ]);
    expect(over.valid).toBe(false);
    expect(over.totalPoints).toBe(120);
    expect(over.isSumExactly100).toBe(false);
  });

  it('fails when any criterion has < 1 point or list is empty', () => {
    const zeroPt = validateEssayRubric([
      mk('r1', 'A', 'A', 0),
      mk('r2', 'B', 'B', 100),
    ]);
    expect(zeroPt.valid).toBe(false);
    expect(zeroPt.hasZeroOrNegativePoints).toBe(true);

    const empty = validateEssayRubric([]);
    expect(empty.valid).toBe(false);
    expect(empty.errors.length).toBeGreaterThan(0);
  });
});

describe('Task 6 — Mistake Notebook clearing logic', () => {
  const catalog = {
    p1: { id: 'p1', code: 'PKO-001' },
    p2: { id: 'p2', code: 'PKO-002' },
    p3: { id: 'p3', code: 'PKO-003' },
  };

  it('marks Attempt #1 WA as active (cleared = false) and flips cleared = true after subsequent AC', () => {
    const subs = [
      // p1: Attempt 1 WA -> remains active (uncleared)
      { problem_id: 'p1', verdict: 'WA' as const, attempt_number: 1, created_at: '2026-12-01T10:00:00Z' },
      // p2: Attempt 1 WA, Attempt 2 AC -> cleared = true
      { problem_id: 'p2', verdict: 'WA' as const, attempt_number: 1, created_at: '2026-12-01T11:00:00Z' },
      { problem_id: 'p2', verdict: 'AC' as const, attempt_number: 2, created_at: '2026-12-02T11:00:00Z' },
      // p3: Attempt 1 AC -> never enters mistake notebook
      { problem_id: 'p3', verdict: 'AC' as const, attempt_number: 1, created_at: '2026-12-01T12:00:00Z' },
    ];

    const nb = buildMistakeNotebook(subs, catalog);
    expect(nb.active.map((m) => m.problem.id)).toEqual(['p1']);
    expect(nb.active[0].cleared).toBe(false);
    expect(nb.cleared.map((m) => m.problem.id)).toEqual(['p2']);
    expect(nb.cleared[0].cleared).toBe(true);
    expect(nb.cleared[0].clearedAt).toBe('2026-12-02T11:00:00Z');
    expect(countUnclearedMistakes(subs)).toBe(1);
  });
});

describe('Task 5 — Contest 5-second window.blur grace timer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('cancels cleanly with zero violation when window.focus returns before 5 seconds', () => {
    vi.useFakeTimers();
    const ticks: Array<number | null> = [];
    const violations: string[] = [];

    const ctrl = createBlurGraceController({
      graceSeconds: 5,
      onTick: (s) => ticks.push(s),
      onViolation: (ev) => violations.push(ev),
    });

    ctrl.handleWindowBlur('visible');
    expect(ticks).toEqual([5]);

    vi.advanceTimersByTime(3000);
    expect(ticks).toEqual([5, 4, 3, 2]);
    expect(violations).toEqual([]);

    // User clicks back into exam before reaching 0
    ctrl.handleWindowFocus();
    expect(ticks[ticks.length - 1]).toBeNull();

    vi.advanceTimersByTime(5000);
    expect(violations).toEqual([]);
    ctrl.dispose();
  });

  it('fires window_blur violation exactly once when countdown reaches 0', () => {
    vi.useFakeTimers();
    const ticks: Array<number | null> = [];
    const violations: string[] = [];

    const ctrl = createBlurGraceController({
      graceSeconds: 5,
      onTick: (s) => ticks.push(s),
      onViolation: (ev) => violations.push(ev),
    });

    ctrl.handleWindowBlur('visible');
    vi.advanceTimersByTime(5000);

    expect(ticks).toEqual([5, 4, 3, 2, 1, null]);
    expect(violations).toEqual(['window_blur']);

    // Further time does not fire duplicate violations
    vi.advanceTimersByTime(5000);
    expect(violations).toEqual(['window_blur']);
    ctrl.dispose();
  });

  it('fires tab_switch immediately on visibilityState === hidden and cancels any active blur countdown', () => {
    vi.useFakeTimers();
    const violations: string[] = [];

    const ctrl = createBlurGraceController({
      graceSeconds: 5,
      onTick: () => {},
      onViolation: (ev) => violations.push(ev),
    });

    ctrl.handleWindowBlur('visible');
    vi.advanceTimersByTime(2000);
    ctrl.handleVisibilityChange('hidden');

    expect(violations).toEqual(['tab_switch']);

    // Blur timer must be cancelled so window_blur never fires afterward
    vi.advanceTimersByTime(5000);
    expect(violations).toEqual(['tab_switch']);
    ctrl.dispose();
  });
});
