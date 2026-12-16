import type { EconomicsDomain, ProblemSource, UiLanguage } from '@/lib/types';

export type OsnPillarId =
  | 'micro'
  | 'macro'
  | 'accounting'
  | 'monetary_finance'
  | 'international';

export interface OsnPillarMeta {
  id: OsnPillarId;
  labelId: string;
  labelEn: string;
  shortId: string;
  shortEn: string;
  sourceDomains: EconomicsDomain[];
}

export const OSN_PILLARS: OsnPillarMeta[] = [
  {
    id: 'micro',
    labelId: 'Mikroekonomi',
    labelEn: 'Microeconomics',
    shortId: 'Mikro',
    shortEn: 'Micro',
    sourceDomains: ['microeconomics', 'mathematical_economics'],
  },
  {
    id: 'macro',
    labelId: 'Makroekonomi',
    labelEn: 'Macroeconomics',
    shortId: 'Makro',
    shortEn: 'Macro',
    sourceDomains: ['macroeconomics'],
  },
  {
    id: 'accounting',
    labelId: 'Akuntansi',
    labelEn: 'Accounting',
    shortId: 'Akuntansi',
    shortEn: 'Accounting',
    sourceDomains: ['accounting'],
  },
  {
    id: 'monetary_finance',
    labelId: 'Moneter & Keuangan',
    labelEn: 'Monetary & Finance',
    shortId: 'Keuangan',
    shortEn: 'Finance',
    sourceDomains: ['financial_literacy'],
  },
  {
    id: 'international',
    labelId: 'Ekonomi Internasional',
    labelEn: 'International Economics',
    shortId: 'Internasional',
    shortEn: 'International',
    sourceDomains: ['international'],
  },
];

export function mapDomainToPillar(domain: EconomicsDomain | string): OsnPillarId {
  switch (domain) {
    case 'microeconomics':
    case 'mathematical_economics':
      return 'micro';
    case 'macroeconomics':
      return 'macro';
    case 'accounting':
      return 'accounting';
    case 'financial_literacy':
      return 'monetary_finance';
    case 'international':
      return 'international';
    default:
      return 'micro';
  }
}

export function pillarLabel(id: OsnPillarId, lang: UiLanguage): string {
  const found = OSN_PILLARS.find((p) => p.id === id);
  if (!found) return id;
  return lang === 'id' ? found.labelId : found.labelEn;
}

export interface MasterySubmissionInput {
  problem_id: string;
  domain: EconomicsDomain;
  verdict: 'AC' | 'WA' | 'PR';
  problem_rating?: number;
  unrated_reason?: string | null;
}

export interface MasteryProblemCatalogItem {
  id: string;
  code: string;
  domain: EconomicsDomain;
  rating: number;
  problem_source?: ProblemSource;
  titleId?: string;
  titleEn?: string;
}

export interface PillarMastery {
  pillar: OsnPillarId;
  score: number; // 0..100 Bayesian / volume-damped difficulty-weighted score
  uniqueSolved: number;
  attempted: number;
  accuracyPct: number;
  avgSolvedRating: number;
}

export interface SmartTrainerRecommendation {
  weakestPillar: OsnPillarId;
  weakestScore: number;
  targetRating: number;
  problem: MasteryProblemCatalogItem | null;
  fallbackTier:
    | 'official_weakest_band'
    | 'official_weakest_any'
    | 'community_weakest'
    | 'official_next_pillar'
    | 'community_next_pillar'
    | 'all_solved';
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Computes transparent Bayesian / Volume-Damped Difficulty-Weighted Mastery (0–100)
 * across the 5 core OSN pillars.
 *
 * - Deduplicates solved problems by `problem_id` (solving one problem 10× counts once).
 * - Applies exponential confidence ramp `1 - exp(-uniqueSolved / 5)` so 1 easy solve ≠ 100.
 * - Weights by average difficulty rating of solved problems (`800 → 0.45` up to `2000+ → 1.0`).
 * - Applies a Bayesian accuracy factor (`prior = 0.70, weight = 3`) across graded (`AC`/`WA`) attempts.
 */
export function computeTopicMastery(
  submissions: MasterySubmissionInput[],
  problemRatingMap?: Record<string, number>
): PillarMastery[] {
  const buckets = new Map<
    OsnPillarId,
    {
      solvedRatings: Map<string, number>;
      attemptedIds: Set<string>;
      acAttempts: number;
      gradedAttempts: number;
    }
  >();

  for (const p of OSN_PILLARS) {
    buckets.set(p.id, {
      solvedRatings: new Map(),
      attemptedIds: new Set(),
      acAttempts: 0,
      gradedAttempts: 0,
    });
  }

  for (const sub of submissions) {
    // Defense-in-depth: never allow Author Self-Attempts to count toward Topic Mastery Radar
    if (sub.unrated_reason === 'author_self_attempt') continue;
    const pillar = mapDomainToPillar(sub.domain);
    const b = buckets.get(pillar)!;
    b.attemptedIds.add(sub.problem_id);

    if (sub.verdict === 'AC') {
      const rating = sub.problem_rating ?? problemRatingMap?.[sub.problem_id] ?? 1200;
      if (!b.solvedRatings.has(sub.problem_id)) {
        b.solvedRatings.set(sub.problem_id, rating);
        b.acAttempts += 1;
        b.gradedAttempts += 1;
      }
    } else if (sub.verdict === 'WA') {
      b.gradedAttempts += 1;
    }
  }

  return OSN_PILLARS.map((meta) => {
    const b = buckets.get(meta.id)!;
    const uniqueSolved = b.solvedRatings.size;
    const attempted = b.attemptedIds.size;
    const accuracyPct =
      b.gradedAttempts > 0 ? Math.round((b.acAttempts / b.gradedAttempts) * 100) : 0;

    if (uniqueSolved === 0) {
      return {
        pillar: meta.id,
        score: 0,
        uniqueSolved: 0,
        attempted,
        accuracyPct,
        avgSolvedRating: 0,
      };
    }

    let ratingSum = 0;
    for (const r of b.solvedRatings.values()) ratingSum += r;
    const avgSolvedRating = Math.round(ratingSum / uniqueSolved);

    // 1. Difficulty weight: 800 => 0.45, 1400 => 0.725, 2000+ => 1.00
    const diffFactor = clamp(0.45 + 0.55 * ((avgSolvedRating - 800) / 1200), 0.35, 1.0);

    // 2. Bayesian accuracy efficiency (prior 0.70 with weight 3)
    const bayesianAcc = (b.acAttempts + 3 * 0.7) / (b.gradedAttempts + 3);
    const accFactor = 0.75 + 0.25 * bayesianAcc;

    // 3. Volume confidence ramp (k = 5)
    const volumeRamp = 1 - Math.exp(-uniqueSolved / 5);

    const score = clamp(Math.round(100 * volumeRamp * diffFactor * accFactor), 0, 100);

    return {
      pillar: meta.id,
      score,
      uniqueSolved,
      attempted,
      accuracyPct,
      avgSolvedRating,
    };
  });
}

function pickClosestByRating(
  candidates: MasteryProblemCatalogItem[],
  targetRating: number
): MasteryProblemCatalogItem | null {
  if (candidates.length === 0) return null;
  return [...candidates].sort((a, b) => {
    const da = Math.abs(a.rating - targetRating);
    const db = Math.abs(b.rating - targetRating);
    if (da !== db) return da - db;
    return a.rating - b.rating || a.code.localeCompare(b.code);
  })[0];
}

/**
 * Deterministic Smart Trainer recommendation engine with 5-tier fallback:
 * 1. Unsolved Official problem in weakest pillar within ±200 of targetRating
 * 2. Any unsolved Official problem in weakest pillar
 * 3. Unsolved Community problem in weakest pillar
 * 4. Unsolved Official problem in next-weakest pillar
 * 5. Unsolved Community problem in next-weakest pillar
 * 6. Graceful `all_solved` state
 */
export function recommendSmartTrainerProblem(params: {
  mastery: PillarMastery[];
  userRating: number;
  solvedProblemIds: Set<string>;
  catalog: MasteryProblemCatalogItem[];
}): SmartTrainerRecommendation {
  const { mastery, userRating, solvedProblemIds, catalog } = params;
  const baseRating = userRating > 0 ? userRating : 1200;
  const targetRating = clamp(baseRating + 100, 800, 2400);

  const orderedPillars = [...mastery].sort(
    (a, b) => a.score - b.score || a.uniqueSolved - b.uniqueSolved
  );
  const weakest = orderedPillars[0] ?? {
    pillar: 'micro' as OsnPillarId,
    score: 0,
    uniqueSolved: 0,
    attempted: 0,
    accuracyPct: 0,
    avgSolvedRating: 0,
  };

  const unsolved = catalog.filter((p) => !solvedProblemIds.has(p.id));
  const isOfficial = (p: MasteryProblemCatalogItem) => (p.problem_source ?? 'community') === 'official';
  const inPillar = (p: MasteryProblemCatalogItem, pillar: OsnPillarId) =>
    mapDomainToPillar(p.domain) === pillar;

  // Tier 1: Unsolved Official in weakest pillar within ±200 of targetRating
  const tier1 = unsolved.filter(
    (p) =>
      inPillar(p, weakest.pillar) &&
      isOfficial(p) &&
      Math.abs(p.rating - targetRating) <= 200
  );
  if (tier1.length > 0) {
    return {
      weakestPillar: weakest.pillar,
      weakestScore: weakest.score,
      targetRating,
      problem: pickClosestByRating(tier1, targetRating),
      fallbackTier: 'official_weakest_band',
    };
  }

  // Tier 2: Any unsolved Official in weakest pillar
  const tier2 = unsolved.filter((p) => inPillar(p, weakest.pillar) && isOfficial(p));
  if (tier2.length > 0) {
    return {
      weakestPillar: weakest.pillar,
      weakestScore: weakest.score,
      targetRating,
      problem: pickClosestByRating(tier2, targetRating),
      fallbackTier: 'official_weakest_any',
    };
  }

  // Tier 3: Unsolved Community in weakest pillar
  const tier3 = unsolved.filter((p) => inPillar(p, weakest.pillar) && !isOfficial(p));
  if (tier3.length > 0) {
    return {
      weakestPillar: weakest.pillar,
      weakestScore: weakest.score,
      targetRating,
      problem: pickClosestByRating(tier3, targetRating),
      fallbackTier: 'community_weakest',
    };
  }

  // Tier 4: Unsolved Official in next-weakest pillar
  for (const nextPillar of orderedPillars.slice(1)) {
    const candidates = unsolved.filter((p) => inPillar(p, nextPillar.pillar) && isOfficial(p));
    if (candidates.length > 0) {
      return {
        weakestPillar: nextPillar.pillar,
        weakestScore: nextPillar.score,
        targetRating,
        problem: pickClosestByRating(candidates, targetRating),
        fallbackTier: 'official_next_pillar',
      };
    }
  }

  // Tier 5: Unsolved Community in next-weakest pillar
  for (const nextPillar of orderedPillars.slice(1)) {
    const candidates = unsolved.filter((p) => inPillar(p, nextPillar.pillar) && !isOfficial(p));
    if (candidates.length > 0) {
      return {
        weakestPillar: nextPillar.pillar,
        weakestScore: nextPillar.score,
        targetRating,
        problem: pickClosestByRating(candidates, targetRating),
        fallbackTier: 'community_next_pillar',
      };
    }
  }

  return {
    weakestPillar: weakest.pillar,
    weakestScore: weakest.score,
    targetRating,
    problem: null,
    fallbackTier: 'all_solved',
  };
}
