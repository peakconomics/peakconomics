import { describe, expect, it } from 'vitest';
import {
  computeTopicMastery,
  recommendSmartTrainerProblem,
  type MasteryProblemCatalogItem,
  type MasterySubmissionInput,
} from '@/lib/mastery';

describe('mastery — Bayesian volume-damped difficulty-weighted scoring', () => {
  it('deduplicates repeated AC solves of the same problem_id', () => {
    const singleSolve: MasterySubmissionInput[] = [
      { problem_id: 'p1', domain: 'accounting', verdict: 'AC', problem_rating: 1200 },
    ];
    const tenRepeatedSolves: MasterySubmissionInput[] = Array.from({ length: 10 }, () => ({
      problem_id: 'p1',
      domain: 'accounting',
      verdict: 'AC',
      problem_rating: 1200,
    }));

    const m1 = computeTopicMastery(singleSolve).find((m) => m.pillar === 'accounting')!;
    const m10 = computeTopicMastery(tenRepeatedSolves).find((m) => m.pillar === 'accounting')!;

    expect(m1.uniqueSolved).toBe(1);
    expect(m10.uniqueSolved).toBe(1);
    expect(m10.score).toBe(m1.score);
    expect(m10.accuracyPct).toBe(m1.accuracyPct);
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
        domain: 'accounting',
        verdict: 'AC',
        problem_rating: 2000,
        unrated_reason: 'author_self_attempt',
      },
    ];
    const accounting = computeTopicMastery(onlyAuthorPreview).find((m) => m.pillar === 'accounting')!;
    expect(accounting.uniqueSolved).toBe(0);
    expect(accounting.attempted).toBe(0);
    expect(accounting.score).toBe(0);
  });
});

describe('mastery — Smart Trainer 5-tier deterministic fallback', () => {
  // User has strong scores in micro, macro, monetary_finance, international, and 0 in accounting
  const mastery = computeTopicMastery([
    { problem_id: 's1', domain: 'microeconomics', verdict: 'AC', problem_rating: 1600 },
    { problem_id: 's2', domain: 'microeconomics', verdict: 'AC', problem_rating: 1600 },
    { problem_id: 's3', domain: 'macroeconomics', verdict: 'AC', problem_rating: 1500 },
    { problem_id: 's4', domain: 'financial_literacy', verdict: 'AC', problem_rating: 1400 },
    { problem_id: 's5', domain: 'international', verdict: 'AC', problem_rating: 1300 },
  ]);

  const baseCatalog: MasteryProblemCatalogItem[] = [
    { id: 'acc-off-band', code: 'PKO-101', domain: 'accounting', rating: 1320, problem_source: 'official' },
    { id: 'acc-off-far', code: 'PKO-102', domain: 'accounting', rating: 2000, problem_source: 'official' },
    { id: 'acc-com', code: 'PKC-201', domain: 'accounting', rating: 1300, problem_source: 'community' },
    { id: 'intl-off', code: 'PKO-301', domain: 'international', rating: 1350, problem_source: 'official' },
    { id: 'intl-com', code: 'PKC-302', domain: 'international', rating: 1300, problem_source: 'community' },
  ];

  it('Tier 1: picks unsolved Official problem in weakest pillar within ±200 of targetRating', () => {
    const rec = recommendSmartTrainerProblem({
      mastery,
      userRating: 1200, // target = 1300
      solvedProblemIds: new Set(),
      catalog: baseCatalog,
    });
    expect(rec.weakestPillar).toBe('accounting');
    expect(rec.fallbackTier).toBe('official_weakest_band');
    expect(rec.problem?.id).toBe('acc-off-band');
  });

  it('Tier 2: falls back to any unsolved Official problem in weakest pillar when none in ±200 band', () => {
    const rec = recommendSmartTrainerProblem({
      mastery,
      userRating: 1200,
      solvedProblemIds: new Set(['acc-off-band']),
      catalog: baseCatalog,
    });
    expect(rec.fallbackTier).toBe('official_weakest_any');
    expect(rec.problem?.id).toBe('acc-off-far');
  });

  it('Tier 3: falls back to Community problem in weakest pillar when all Official in weakest are solved', () => {
    const rec = recommendSmartTrainerProblem({
      mastery,
      userRating: 1200,
      solvedProblemIds: new Set(['acc-off-band', 'acc-off-far']),
      catalog: baseCatalog,
    });
    expect(rec.fallbackTier).toBe('community_weakest');
    expect(rec.problem?.id).toBe('acc-com');
  });

  it('Tier 4: falls back to Official problem in next-weakest pillar (international)', () => {
    const rec = recommendSmartTrainerProblem({
      mastery,
      userRating: 1200,
      solvedProblemIds: new Set(['acc-off-band', 'acc-off-far', 'acc-com']),
      catalog: baseCatalog,
    });
    expect(rec.fallbackTier).toBe('official_next_pillar');
    expect(rec.weakestPillar).toBe('international');
    expect(rec.problem?.id).toBe('intl-off');
  });

  it('Tier 5 & 6: falls back to Community in next-weakest pillar, then all_solved when catalog exhausted', () => {
    const tier5 = recommendSmartTrainerProblem({
      mastery,
      userRating: 1200,
      solvedProblemIds: new Set(['acc-off-band', 'acc-off-far', 'acc-com', 'intl-off']),
      catalog: baseCatalog,
    });
    expect(tier5.fallbackTier).toBe('community_next_pillar');
    expect(tier5.problem?.id).toBe('intl-com');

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
