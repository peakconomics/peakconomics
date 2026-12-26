/**
 * Pure deterministic 3-card problem recommender for the Peakconomics homepage.
 *
 * Guarantees:
 * - Strictly public, published, non-`CNT-` problems only.
 * - Zero duplicate IDs across slots.
 * - Prefers unsolved problems for signed-in users, falling back to the full public
 *   pool ONLY to fill remaining empty slots when fewer than 3 unsolved items exist.
 * - Deterministic distance + code tie-breaking.
 */

import type { EconomicsDomain, ProblemFormat, QuestionFormat } from '@/lib/types';

export interface RecommendableProblem {
  id: string;
  code: string;
  title_id: string;
  title_en: string;
  domain: EconomicsDomain | string;
  format: ProblemFormat | string;
  question_format?: QuestionFormat | string | null;
  rating: number;
  is_official: boolean;
  is_contest_only?: boolean | null;
  is_released?: boolean | null;
  visibility?: string | null;
  status?: string | null;
  created_at?: string | null;
}

export interface SelectRecommendedOptions {
  solvedIds?: Set<string> | readonly string[];
  userRating?: number | null;
  isGuest: boolean;
}

function isPublicPublishedProblem(p: RecommendableProblem): boolean {
  if (!p || !p.id || !p.code) return false;
  if (p.visibility && p.visibility !== 'public') return false;
  if (p.status && p.status !== 'published') return false;
  if (p.is_contest_only === true && p.is_released !== true) return false;
  const upper = p.code.trim().toUpperCase();
  if (/^(?:PKC|PKO)-CNT-/.test(upper)) return false;
  if (upper.startsWith('CNT-') && p.is_released !== true) return false;
  return true;
}

function isNonStandardMcq(p: RecommendableProblem): boolean {
  if (p.format === 'ESSAY') return true;
  const qf = (p.question_format ?? '').trim().toLowerCase();
  return (
    qf === 'sebab_akibat' ||
    qf === 'kompleks_1234' ||
    qf === 'kompleks_bs' ||
    qf === 'case_analysis' ||
    qf === 'derivation'
  );
}

function sortByTargetDistance<T extends RecommendableProblem>(items: T[], target: number): T[] {
  return [...items].sort((a, b) => {
    const da = Math.abs((a.rating ?? 1200) - target);
    const db = Math.abs((b.rating ?? 1200) - target);
    if (da !== db) return da - db;
    return a.code.localeCompare(b.code);
  });
}

function sortMostRecent<T extends RecommendableProblem>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const ca = a.created_at ?? '';
    const cb = b.created_at ?? '';
    if (ca !== cb) return cb.localeCompare(ca);
    return a.code.localeCompare(b.code);
  });
}

export function selectRecommendedProblems<T extends RecommendableProblem>(
  catalog: readonly T[],
  options: SelectRecommendedOptions
): T[] {
  const publicPool = catalog.filter(isPublicPublishedProblem);
  if (publicPool.length === 0) return [];

  const solvedSet =
    options.solvedIds instanceof Set
      ? options.solvedIds
      : new Set(options.solvedIds ?? []);

  const target =
    typeof options.userRating === 'number' &&
    Number.isFinite(options.userRating) &&
    options.userRating > 0
      ? options.userRating
      : 1200;

  const unsolvedPool = options.isGuest
    ? publicPool
    : publicPool.filter((p) => !solvedSet.has(p.id));

  // Primary pool prefers unsolved items; fallback pool fills remaining empty slots if < 3 unsolved exist.
  const pools: T[][] =
    unsolvedPool.length >= 3 || options.isGuest ? [unsolvedPool] : [unsolvedPool, publicPool];

  const picked: T[] = [];
  const pickedIds = new Set<string>();

  const pickFirst = (predicate: (p: T) => boolean, order: (items: T[]) => T[]): boolean => {
    for (const pool of pools) {
      const candidates = pool.filter((p) => !pickedIds.has(p.id) && predicate(p));
      if (candidates.length === 0) continue;
      const chosen = order(candidates)[0];
      if (chosen) {
        picked.push(chosen);
        pickedIds.add(chosen.id);
        return true;
      }
    }
    return false;
  };

  // Slot 1: Official (PKO-) closest to target rating
  pickFirst((p) => Boolean(p.is_official), (items) => sortByTargetDistance(items, target));

  // Slot 2: Non-standard-MCQ (Essay, Multi-Statement, True/False, Cause & Effect) closest to target
  pickFirst(isNonStandardMcq, (items) => sortByTargetDistance(items, target));

  // Slot 3: Most recent Community (PKC-) problem
  pickFirst((p) => !p.is_official, sortMostRecent);

  // Fill any remaining open slots up to 3: Official before Community, closest to target, then code
  while (picked.length < 3) {
    let filled = false;
    for (const pool of pools) {
      const remaining = pool.filter((p) => !pickedIds.has(p.id));
      if (remaining.length === 0) continue;
      const ordered = [...remaining].sort((a, b) => {
        const aOff = a.is_official ? 0 : 1;
        const bOff = b.is_official ? 0 : 1;
        if (aOff !== bOff) return aOff - bOff;
        const da = Math.abs((a.rating ?? 1200) - target);
        const db = Math.abs((b.rating ?? 1200) - target);
        if (da !== db) return da - db;
        return a.code.localeCompare(b.code);
      });
      const chosen = ordered[0];
      if (chosen) {
        picked.push(chosen);
        pickedIds.add(chosen.id);
        filled = true;
        break;
      }
    }
    if (!filled) break;
  }

  return picked;
}
