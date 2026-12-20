import type { EconomicsDomain, ProblemSource, UiLanguage } from '@/lib/types';
import { normalizePublicDomain } from '@/lib/domains';

export type OsnPillarId =
  | 'micro'
  | 'macro'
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
    id: 'monetary_finance',
    labelId: 'Ekonomi Moneter & Keuangan',
    labelEn: 'Monetary & Financial Economics',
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

export function mapDomainToPillar(domain: EconomicsDomain | string | null | undefined): OsnPillarId {
  const normalized = normalizePublicDomain(domain);
  switch (normalized) {
    case 'microeconomics':
    case 'mathematical_economics':
      return 'micro';
    case 'macroeconomics':
      return 'macro';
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
  domain: EconomicsDomain | string;
  verdict: 'AC' | 'WA' | 'PR';
  problem_rating?: number;
  unrated_reason?: string | null;
}

export interface MasteryProblemCatalogItem {
  id: string;
  code: string;
  domain: EconomicsDomain | string;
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

export type SmartTrainerMatchBand =
  | 'within_75'
  | 'within_150'
  | 'closest_outside_150'
  | 'none';

export interface SmartTrainerRecommendation {
  weakestPillar: OsnPillarId;
  weakestScore: number;
  targetRating: number;
  problem: MasteryProblemCatalogItem | null;
  matchBand: SmartTrainerMatchBand;
  isMatchedWithin150: boolean;
  fallbackTier:
    | 'weakest_within_75'
    | 'weakest_within_150'
    | 'weakest_closest'
    | 'next_pillar_within_75'
    | 'next_pillar_within_150'
    | 'next_pillar_closest'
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

function baselineForProblem(
  p: MasteryProblemCatalogItem,
  compBaseline: number,
  casualBaseline: number
): number {
  return (p.problem_source ?? 'community') === 'official' ? compBaseline : casualBaseline;
}

function pickClosestToTrackBaseline(
  candidates: MasteryProblemCatalogItem[],
  compBaseline: number,
  casualBaseline: number
): MasteryProblemCatalogItem | null {
  if (candidates.length === 0) return null;
  return [...candidates].sort((a, b) => {
    const da = Math.abs(a.rating - baselineForProblem(a, compBaseline, casualBaseline));
    const db = Math.abs(b.rating - baselineForProblem(b, compBaseline, casualBaseline));
    if (da !== db) return da - db;
    // Prefer Official on exact distance tie
    const aOff = (a.problem_source ?? 'community') === 'official' ? 0 : 1;
    const bOff = (b.problem_source ?? 'community') === 'official' ? 0 : 1;
    if (aOff !== bOff) return aOff - bOff;
    return a.rating - b.rating || a.code.localeCompare(b.code);
  })[0];
}

/**
 * Deterministic rating-clamped Smart Trainer recommendation engine:
 * - Uses Competitive Rating (`userRating`, default 1200) for Official (`PKO`) problems
 *   and Casual Elo (`userCasualRating`, default 1200) for Community (`PKC`) problems.
 * - Walks pillars from weakest to strongest:
 *   1. Unsolved problems in pillar within `±75` of baseline rating -> closest match
 *   2. Widen to `±150` of baseline rating -> closest match
 *   3. Single closest unsolved problem in pillar by `|problem.rating - baselineRating|`
 *   4. Advance to next weakest pillar with unsolved problems
 *   5. Graceful `all_solved` state when zero unsolved problems remain
 */
export function recommendSmartTrainerProblem(params: {
  mastery: PillarMastery[];
  userRating: number;
  userCasualRating?: number | null;
  solvedProblemIds: Set<string>;
  catalog: MasteryProblemCatalogItem[];
}): SmartTrainerRecommendation {
  const { mastery, userRating, userCasualRating, solvedProblemIds, catalog } = params;
  const compBaseline = userRating > 0 ? userRating : 1200;
  const casualBaseline =
    typeof userCasualRating === 'number' && userCasualRating > 0 ? userCasualRating : 1200;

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
  const inPillar = (p: MasteryProblemCatalogItem, pillar: OsnPillarId) =>
    mapDomainToPillar(p.domain) === pillar;

  for (let idx = 0; idx < orderedPillars.length; idx += 1) {
    const pillarItem = orderedPillars[idx];
    const isPrimary = idx === 0;
    const candidates = unsolved.filter((p) => inPillar(p, pillarItem.pillar));
    if (candidates.length === 0) continue;

    // 1. Tight rating band: ±75
    const within75 = candidates.filter(
      (p) => Math.abs(p.rating - baselineForProblem(p, compBaseline, casualBaseline)) <= 75
    );
    if (within75.length > 0) {
      const chosen = pickClosestToTrackBaseline(within75, compBaseline, casualBaseline)!;
      return {
        weakestPillar: pillarItem.pillar,
        weakestScore: pillarItem.score,
        targetRating: baselineForProblem(chosen, compBaseline, casualBaseline),
        problem: chosen,
        matchBand: 'within_75',
        isMatchedWithin150: true,
        fallbackTier: isPrimary ? 'weakest_within_75' : 'next_pillar_within_75',
      };
    }

    // 2. Widened rating band: ±150
    const within150 = candidates.filter(
      (p) => Math.abs(p.rating - baselineForProblem(p, compBaseline, casualBaseline)) <= 150
    );
    if (within150.length > 0) {
      const chosen = pickClosestToTrackBaseline(within150, compBaseline, casualBaseline)!;
      return {
        weakestPillar: pillarItem.pillar,
        weakestScore: pillarItem.score,
        targetRating: baselineForProblem(chosen, compBaseline, casualBaseline),
        problem: chosen,
        matchBand: 'within_150',
        isMatchedWithin150: true,
        fallbackTier: isPrimary ? 'weakest_within_150' : 'next_pillar_within_150',
      };
    }

    // 3. Single closest available in this pillar outside ±150
    const chosen = pickClosestToTrackBaseline(candidates, compBaseline, casualBaseline)!;
    return {
      weakestPillar: pillarItem.pillar,
      weakestScore: pillarItem.score,
      targetRating: baselineForProblem(chosen, compBaseline, casualBaseline),
      problem: chosen,
      matchBand: 'closest_outside_150',
      isMatchedWithin150: false,
      fallbackTier: isPrimary ? 'weakest_closest' : 'next_pillar_closest',
    };
  }

  return {
    weakestPillar: weakest.pillar,
    weakestScore: weakest.score,
    targetRating: compBaseline,
    problem: null,
    matchBand: 'none',
    isMatchedWithin150: false,
    fallbackTier: 'all_solved',
  };
}
