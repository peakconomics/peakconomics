import { describe, expect, it } from 'vitest';
import {
  computeSlowestQuestions,
  formatDurationCompact,
  formatShareSummary,
  sanitizeQuestionTimings,
} from '@/lib/contest-qol';

describe('contest QoL helpers (shareable summary, pacing insight, timing sanitizer)', () => {
  it('formats compact durations across seconds, minutes, and hours in EN and ID', () => {
    expect(formatDurationCompact(45, 'en')).toBe('45s');
    expect(formatDurationCompact(102, 'en')).toBe('1m 42s');
    expect(formatDurationCompact(3912, 'en')).toBe('1h 05m 12s');
    expect(formatDurationCompact(45, 'id')).toBe('45d');
    expect(formatDurationCompact(102, 'id')).toBe('1m 42d');
    expect(formatDurationCompact(3912, 'id')).toBe('1j 05m 12d');
    expect(formatDurationCompact(null, 'en')).toBe('-');
  });

  it('generates exact spoiler-free shareable summaries in ID and EN with zero em dashes', () => {
    const idRated = formatShareSummary({
      contestTitle: 'Simulasi OSN-K 2026',
      slug: 'simulasi-osnk-2026',
      normalizedScore: 82.5,
      correctCount: 16,
      wrongCount: 3,
      partialCount: 1,
      unansweredCount: 0,
      durationSeconds: 2540,
      rated: true,
      eloStatus: 'finalized',
      eloDelta: 24,
      locale: 'id',
    });
    expect(idRated).toBe(
      [
        'Peakconomics - Simulasi OSN-K 2026',
        'Skor: 82.5 / 100 (Benar 16 | Salah 3 | Sebagian 1 | Kosong 0)',
        'Waktu: 42m 20d | Elo Kompetitif: +24',
        'https://peakconomics.my.id/contests/simulasi-osnk-2026',
      ].join('\n')
    );
    expect(idRated).not.toContain('—');

    const enUnrated = formatShareSummary({
      contestTitle: 'OSN-P Practice Round',
      slug: 'osnp-practice',
      normalizedScore: 70,
      correctCount: 14,
      wrongCount: 4,
      partialCount: 0,
      unansweredCount: 2,
      durationSeconds: 1805,
      rated: false,
      eloStatus: 'unrated',
      eloDelta: null,
      locale: 'en',
    });
    expect(enUnrated).toBe(
      [
        'Peakconomics - OSN-P Practice Round',
        'Score: 70 / 100 (Correct 14 | Wrong 4 | Blank 2)',
        'Time: 30m 05s',
        'https://peakconomics.my.id/contests/osnp-practice',
      ].join('\n')
    );
    expect(enUnrated).not.toContain('Competitive Elo');
    expect(enUnrated).not.toContain('—');

    // Pending Elo omits Elo segment cleanly
    const enPendingElo = formatShareSummary({
      contestTitle: 'Sync Round',
      slug: 'sync-round',
      normalizedScore: 90,
      correctCount: 9,
      wrongCount: 1,
      unansweredCount: 0,
      durationSeconds: 900,
      rated: true,
      eloStatus: 'pending_window',
      eloDelta: null,
      locale: 'en',
    });
    expect(enPendingElo).not.toContain('Competitive Elo');
  });

  it('computes top 3 slowest questions only when >= 5 questions have timing > 0 and degrades cleanly on null', () => {
    const qs = Array.from({ length: 6 }, (_, i) => ({
      questionNumber: i + 1,
      problemId: `p${i + 1}`,
    }));

    expect(computeSlowestQuestions(qs, null)).toBeNull();
    expect(computeSlowestQuestions(qs, { p1: 10, p2: 20, p3: 30, p4: 40 })).toBeNull();

    const top3 = computeSlowestQuestions(qs, {
      p1: 25,
      p2: 140,
      p3: 65,
      p4: 210,
      p5: 15,
      p6: 95,
    });
    expect(top3).toEqual([
      { questionNumber: 4, problemId: 'p4', seconds: 210 },
      { questionNumber: 2, problemId: 'p2', seconds: 140 },
      { questionNumber: 6, problemId: 'p6', seconds: 95 },
    ]);
  });

  it('sanitizes and clamps server questionTimings strictly to valid contest IDs and 2x duration', () => {
    const validIds = new Set(['p1', 'p2', 'p3']);
    // Contest duration = 30 min -> max clamp = 30 * 60 * 2 = 3600s
    const sanitized = sanitizeQuestionTimings(
      {
        p1: 120.7,
        p2: 999999,
        p3: -50,
        rogueId: 500,
        p4: 'not-a-number',
      },
      validIds,
      30
    );

    expect(sanitized).toEqual({
      p1: 120,
      p2: 3600,
    });

    expect(sanitizeQuestionTimings(null, validIds, 30)).toBeNull();
    expect(sanitizeQuestionTimings(['bad'], validIds, 30)).toBeNull();
  });
});
