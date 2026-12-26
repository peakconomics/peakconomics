import { describe, expect, it } from 'vitest';
import {
  computeEffectiveWeightLabel,
  computeNormalizedContestScore,
  computeQuestionAccuracy,
  formatNormalizedScore,
} from '@/lib/contest-scoring';

describe('contest-scoring — normalized 100-point scoring engine', () => {
  it('scales 50 equal-weight questions (both weight 1 and legacy weight 100) to 2 pts each and 100 total', () => {
    const questionsW1 = Array.from({ length: 50 }, (_, i) => ({
      id: `q-${i + 1}`,
      contest_pts: 1,
      format: 'multiple_choice',
    }));
    const questionsLegacy100 = Array.from({ length: 50 }, (_, i) => ({
      id: `q-${i + 1}`,
      contest_pts: 100,
      format: 'multiple_choice',
    }));

    const fiveRightMap: Record<string, { answered: boolean; isCorrect: boolean }> = {};
    for (let i = 0; i < 5; i += 1) {
      fiveRightMap[`q-${i + 1}`] = { answered: true, isCorrect: true };
    }
    const allRightMap: Record<string, { answered: boolean; isCorrect: boolean }> = {};
    for (let i = 0; i < 50; i += 1) {
      allRightMap[`q-${i + 1}`] = { answered: true, isCorrect: true };
    }

    const r5W1 = computeNormalizedContestScore(questionsW1, fiveRightMap);
    expect(r5W1.totalScoreNormalized).toBe(10);
    expect(r5W1.perQuestion[0].maxNormalized).toBeCloseTo(2, 6);
    expect(r5W1.correct_count).toBe(5);
    expect(r5W1.unanswered_count).toBe(45);

    const r5Legacy = computeNormalizedContestScore(questionsLegacy100, fiveRightMap);
    expect(r5Legacy.totalScoreNormalized).toBe(10);

    const rAll = computeNormalizedContestScore(questionsLegacy100, allRightMap);
    expect(rAll.totalScoreNormalized).toBe(100);
    expect(rAll.correct_count).toBe(50);
    expect(rAll.wrong_count).toBe(0);
    expect(rAll.unanswered_count).toBe(0);
  });

  it('scales 40 equal-weight questions to 2.5 pts each (100 total)', () => {
    const questions = Array.from({ length: 40 }, (_, i) => ({
      id: `q-${i + 1}`,
      weight: 1,
      format: 'multiple_choice',
    }));
    const answers = Object.fromEntries(
      questions.map((q) => [q.id, { answered: true, isCorrect: true }])
    );

    const summary = computeNormalizedContestScore(questions, answers);
    expect(summary.perQuestion[0].maxNormalized).toBeCloseTo(2.5, 6);
    expect(summary.totalScoreNormalized).toBe(100);
  });

  it('computes mixed weights accurately (4 MCQs weight 1 + 1 Essay weight 4; and weights 1 & 5)', () => {
    const questions = [
      { id: 'm1', contest_pts: 1, format: 'multiple_choice' },
      { id: 'm2', contest_pts: 1, format: 'multiple_choice' },
      { id: 'm3', contest_pts: 1, format: 'multiple_choice' },
      { id: 'm4', contest_pts: 1, format: 'multiple_choice' },
      { id: 'e1', contest_pts: 4, format: 'case_analysis' },
    ];
    const summary = computeNormalizedContestScore(questions, {
      m1: { answered: true, isCorrect: true },
      m2: { answered: true, isCorrect: false },
      e1: { answered: true, earnedEssayPts: 30, maxEssayPts: 40 },
    });

    // m1 = 12.5, m2 = 0, m3/m4 unanswered = 0, e1 = 0.75 * 50 = 37.5 -> total 50
    expect(summary.perQuestion[0].maxNormalized).toBeCloseTo(12.5, 6);
    expect(summary.perQuestion[4].maxNormalized).toBeCloseTo(50, 6);
    expect(summary.totalScoreNormalized).toBe(50);
    expect(summary.correct_count).toBe(1);
    expect(summary.wrong_count).toBe(1);
    expect(summary.partial_count).toBe(1);
    expect(summary.unanswered_count).toBe(2);

    // Mixed weights 1 and 5 -> totalWeight = 6 -> 16.6667 and 83.3333 -> sum = 100
    const mixed15 = computeNormalizedContestScore(
      [
        { id: 'a', weight: 1, format: 'multiple_choice' },
        { id: 'b', weight: 5, format: 'curves_calculations' },
      ],
      {
        a: { answered: true, isCorrect: true },
        b: { answered: true, earnedEssayPts: 50, maxEssayPts: 50 },
      }
    );
    expect(mixed15.totalScoreNormalized).toBe(100);
  });

  it('handles proportional True/False scoring and pending Essays cleanly', () => {
    expect(
      computeQuestionAccuracy('true_false', { correctStatements: 3, totalStatements: 4 })
    ).toBe(0.75);
    expect(
      computeQuestionAccuracy('case_analysis', { gradingPending: true })
    ).toBeNull();

    const summary = computeNormalizedContestScore(
      [
        { id: 'tf', weight: 1, format: 'true_false' },
        { id: 'es', weight: 1, format: 'case_analysis' },
      ],
      {
        tf: { answered: true, correctStatements: 3, totalStatements: 4 },
        es: { answered: true, gradingPending: true },
      }
    );
    expect(summary.totalScoreNormalized).toBe(37.5);
    expect(summary.partial_count).toBe(1);
    expect(summary.pending_count).toBe(1);
    expect(summary.hasPendingEssays).toBe(true);
  });

  it('clamps out-of-range ratios to [0, 100] and trims .00 / trailing zeros in formatNormalizedScore', () => {
    const over = computeNormalizedContestScore(
      [{ id: 'q1', weight: 1, format: 'case_analysis' }],
      { q1: { answered: true, earnedEssayPts: 150, maxEssayPts: 100 } }
    );
    expect(over.totalScoreNormalized).toBe(100);

    const under = computeNormalizedContestScore(
      [{ id: 'q1', weight: 1, format: 'case_analysis' }],
      { q1: { answered: true, earnedEssayPts: -10, maxEssayPts: 100 } }
    );
    expect(under.totalScoreNormalized).toBe(0);

    expect(formatNormalizedScore(84)).toBe('84');
    expect(formatNormalizedScore(84.0)).toBe('84');
    expect(formatNormalizedScore(84.5)).toBe('84.5');
    expect(formatNormalizedScore(84.25)).toBe('84.25');
    expect(formatNormalizedScore(100)).toBe('100');

    expect(computeEffectiveWeightLabel(1, 50, 'en')).toBe('Weight 1 (2.0 pts / 100)');
    expect(computeEffectiveWeightLabel(1, 50, 'id')).toBe('Bobot 1 (2,0 poin / 100)');
  });
});
