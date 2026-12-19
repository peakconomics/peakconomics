import { describe, expect, it } from 'vitest';
import {
  computeTopicMastery,
  OSN_PILLARS,
  recommendSmartTrainerProblem,
  type MasteryProblemCatalogItem,
  type MasterySubmissionInput,
} from '@/lib/mastery';

describe('mastery — Bayesian volume-damped difficulty-weighted scoring', () => {
  it('exposes strictly non-accounting active OSN pillars', () => {
    const ids = OSN_PILLARS.map((p) => p.id);
    expect(ids).toEqual(['micro', 'macro', 'monetary_finance', 'international']);
    expect(ids).not.toContain('accounting');
  });

  it('deduplicates repeated AC solves of the same problem_id', () => {
    const singleSolve: MasterySubmissionInput[] = [
      { problem_id: 'p1', domain: 'financial_literacy', verdict: 'AC', problem_rating: 1200 },
    ];
    const tenRepeatedSolves: MasterySubmissionInput[] = Array.from({ length: 10 }, () => ({
      problem_id: 'p1',
      domain: 'financial_literacy',
      verdict: 'AC',
      problem_rating: 1200,
    }));

    const m1 = computeTopicMastery(singleSolve).find((m) => m.pillar === 'monetary_finance')!;
    const m10 = computeTopicMastery(tenRepeatedSolves).find((m) => m.pillar === 'monetary_finance')!;

    expect(m1.uniqueSolved).toBe(1);
    expect(m10.uniqueSolved).toBe(1);
    expect(m10.score).toBe(m1.score);
    expect(m10.accuracyPct).toBe(m1.accuracyPct);
  });

  it('routes legacy accounting rows safely into microeconomics without throwing', () => {
    const legacySubs: MasterySubmissionInput[] = [
      { problem_id: 'legacy-1', domain: 'accounting', verdict: 'AC', problem_rating: 1200 },
    ];
    const res = computeTopicMastery(legacySubs);
    expect(res).toHaveLength(4);
    const micro = res.find((m) => m.pillar === 'micro')!;
    expect(micro.uniqueSolved).toBe(1);
  });

  it('prevents 1 easy solve from yielding 100 mastery and scales smoothly with volume + difficulty', () => {
    const oneEasy: MasterySubmissionInput[] = [
      { problem_id: 'e1', domain: 'microeconomics', verdict: 'AC', problem_rating: 900 },
    ];
    const manyHard: MasterySubmissionInput[] = Array.from({ length: 15 }, (_, i) => ({
      problem_id: `h-${i}`,
      domain: 'microeconomics',
      verdict: 'AC',
      problem_rating: 1950,
    }));

    const easyScore = computeTopicMastery(oneEasy).find((m) => m.pillar === 'micro')!.score;
    const hardScore = computeTopicMastery(manyHard).find((m) => m.pillar === 'micro')!.score;

    expect(easyScore).toBeGreaterThan(0);
    expect(easyScore).toBeLessThan(25);
    expect(hardScore).toBeGreaterThanOrEqual(80);
    expect(hardScore).toBeLessThanOrEqual(100);
  });

  it('penalizes repeated WA attempts relative to clean first-try AC', () => {
    const clean: MasterySubmissionInput[] = [
      { problem_id: 'p1', domain: 'macroeconomics', verdict: 'AC', problem_rating: 1500 },
      { problem_id: 'p2', domain: 'macroeconomics', verdict: 'AC', problem_rating: 1500 },
      { problem_id: 'p3', domain: 'macroeconomics', verdict: 'AC', problem_rating: 1500 },
    ];
    const messy: MasterySubmissionInput[] = [
      ...clean,
      { problem_id: 'p1', domain: 'macroeconomics', verdict: 'WA', problem_rating: 1500 },
      { problem_id: 'p1', domain: 'macroeconomics', verdict: 'WA', problem_rating: 1500 },
      { problem_id: 'p2', domain: 'macroeconomics', verdict: 'WA', problem_rating: 1500 },
      { problem_id: 'p2', domain: 'macroeconomics', verdict: 'WA', problem_rating: 1500 },
      { problem_id: 'p3', domain: 'macroeconomics', verdict: 'WA', problem_rating: 1500 },
      { problem_id: 'p3', domain: 'macroeconomics', verdict: 'WA', problem_rating: 1500 },
    ];

    const cleanMacro = computeTopicMastery(clean).find((m) => m.pillar === 'macro')!;
    const messyMacro = computeTopicMastery(messy).find((m) => m.pillar === 'macro')!;

    expect(cleanMacro.uniqueSolved).toBe(3);
    expect(messyMacro.uniqueSolved).toBe(3);
    expect(cleanMacro.score).toBeGreaterThan(messyMacro.score);
  });

  it('excludes author_self_attempt submissions from Topic Mastery scores', () => {
    const onlyAuthorPreview: MasterySubmissionInput[] = [
      {
        problem_id: 'own-1',
        domain: 'international',
        verdict: 'AC',
        problem_rating: 2000,
        unrated_reason: 'author_self_attempt',
      },
    ];
    const intl = computeTopicMastery(onlyAuthorPreview).find((m) => m.pillar === 'international')!;
    expect(intl.uniqueSolved).toBe(0);
    expect(intl.attempted).toBe(0);
    expect(intl.score).toBe(0);
  });
});

describe('mastery — Rating-Clamped Smart Trainer (±75 → ±150 → Closest)', () => {
  // User has solves in micro, macro, monetary_finance, and 0 in international (weakest pillar)
  const mastery = computeTopicMastery([
    { problem_id: 's1', domain: 'microeconomics', verdict: 'AC', problem_rating: 1600 },
    { problem_id: 's2', domain: 'microeconomics', verdict: 'AC', problem_rating: 1600 },
    { problem_id: 's3', domain: 'macroeconomics', verdict: 'AC', problem_rating: 1500 },
    { problem_id: 's4', domain: 'financial_literacy', verdict: 'AC', problem_rating: 1400 },
  ]);

  const baseCatalog: MasteryProblemCatalogItem[] = [
    { id: 'intl-75', code: 'PKO-101', domain: 'international', rating: 1240, problem_source: 'official' },
    { id: 'intl-150', code: 'PKO-102', domain: 'international', rating: 1330, problem_source: 'official' },
    { id: 'intl-far', code: 'PKO-103', domain: 'international', rating: 1850, problem_source: 'official' },
    { id: 'fin-75', code: 'PKC-201', domain: 'financial_literacy', rating: 1180, problem_source: 'community' },
  ];

  it('prefers an unsolved problem within ±75 of user baseline rating in the weakest pillar', () => {
    const rec = recommendSmartTrainerProblem({
      mastery,
      userRating: 1200,
      userCasualRating: 1200,
      solvedProblemIds: new Set(),
      catalog: baseCatalog,
    });
    expect(rec.weakestPillar).toBe('international');
    expect(rec.matchBand).toBe('within_75');
    expect(rec.isMatchedWithin150).toBe(true);
    expect(rec.problem?.id).toBe('intl-75');
  });

  it('widens to ±150 when no problem exists within ±75', () => {
    const rec = recommendSmartTrainerProblem({
      mastery,
      userRating: 1200,
      userCasualRating: 1200,
      solvedProblemIds: new Set(['intl-75']),
      catalog: baseCatalog,
    });
    expect(rec.weakestPillar).toBe('international');
    expect(rec.matchBand).toBe('within_150');
    expect(rec.isMatchedWithin150).toBe(true);
    expect(rec.problem?.id).toBe('intl-150');
  });

  it('falls back to single closest problem outside ±150 with isMatchedWithin150 = false', () => {
    const rec = recommendSmartTrainerProblem({
      mastery,
      userRating: 1200,
      userCasualRating: 1200,
      solvedProblemIds: new Set(['intl-75', 'intl-150']),
      catalog: baseCatalog,
    });
    expect(rec.weakestPillar).toBe('international');
    expect(rec.matchBand).toBe('closest_outside_150');
    expect(rec.isMatchedWithin150).toBe(false);
    expect(rec.problem?.id).toBe('intl-far');
  });

  it('uses casual rating baseline for Community problems and advances to next weakest pillar when exhausted', () => {
    const nextRec = recommendSmartTrainerProblem({
      mastery,
      userRating: 1900,
      userCasualRating: 1190,
      solvedProblemIds: new Set(['intl-75', 'intl-150', 'intl-far']),
      catalog: baseCatalog,
    });
    expect(nextRec.weakestPillar).toBe('monetary_finance');
    expect(nextRec.problem?.id).toBe('fin-75');
    expect(nextRec.matchBand).toBe('within_75');
    expect(nextRec.targetRating).toBe(1190);

    const allSolved = recommendSmartTrainerProblem({
      mastery,
      userRating: 1200,
      solvedProblemIds: new Set(baseCatalog.map((p) => p.id)),
      catalog: baseCatalog,
    });
    expect(allSolved.fallbackTier).toBe('all_solved');
    expect(allSolved.problem).toBeNull();
  });
});
