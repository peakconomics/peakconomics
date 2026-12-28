import { getCacheEntry, setCacheEntry } from '@/lib/client-cache';
import type { CatalogProblemSummary } from '@/app/api/problems/catalog/route';
import type { UiLanguage } from '@/lib/types';

export const MARATHON_SESSION_KEY = 'peakconomics:marathon:v1';

export type MarathonMode = 'adaptive' | 'harder' | 'easier' | 'same_domain';
export type MarathonOutcome = 'correct' | 'partial' | 'incorrect' | 'submitted';

export type MarathonReasonKind =
  | 'step_up'
  | 'stretch'
  | 'recovery'
  | 'strong_domain'
  | 'same_domain'
  | 'harder'
  | 'easier'
  | 'consolidate'
  | 'mistake_review';

export interface MarathonSessionState {
  solvedCount: number;
  currentStreak: number;
  recentIds: string[];
  recentDomains: string[];
  skippedIds: string[];
  mode: MarathonMode;
}

export interface MarathonCandidate {
  id: string;
  code: string;
  domain: string;
  rating: number;
  format?: string;
  question_format?: string;
  author_id?: string | null;
  is_contest_only?: boolean;
  visibility?: string;
  title_id?: string;
  title_en?: string;
}

export interface PickNextProblemInput {
  catalog: readonly MarathonCandidate[];
  currentProblemId: string;
  currentProblemRating: number;
  currentDomain: string;
  currentFormat?: string | null;
  userId?: string | null;
  userCasualRating?: number | null;
  lastOutcome: MarathonOutcome;
  session: MarathonSessionState;
  solvedIds: ReadonlySet<string> | readonly string[];
  strongDomains?: readonly string[];
  mistakeIds?: ReadonlySet<string> | readonly string[];
}

export interface NextProblemPick {
  problem: MarathonCandidate;
  reason: MarathonReasonKind;
  ratingDeltaFromBase: number;
  isMistakeFallback: boolean;
}

export function createDefaultMarathonSession(): MarathonSessionState {
  return {
    solvedCount: 0,
    currentStreak: 0,
    recentIds: [],
    recentDomains: [],
    skippedIds: [],
    mode: 'adaptive',
  };
}

export function readMarathonSession(): MarathonSessionState {
  if (typeof window === 'undefined') return createDefaultMarathonSession();
  try {
    const raw = window.sessionStorage.getItem(MARATHON_SESSION_KEY);
    if (!raw) return createDefaultMarathonSession();
    const parsed = JSON.parse(raw) as Partial<MarathonSessionState>;
    const mode: MarathonMode =
      parsed.mode === 'harder' ||
      parsed.mode === 'easier' ||
      parsed.mode === 'same_domain' ||
      parsed.mode === 'adaptive'
        ? parsed.mode
        : 'adaptive';
    return {
      solvedCount: typeof parsed.solvedCount === 'number' && parsed.solvedCount >= 0 ? Math.floor(parsed.solvedCount) : 0,
      currentStreak:
        typeof parsed.currentStreak === 'number' && parsed.currentStreak >= 0
          ? Math.floor(parsed.currentStreak)
          : 0,
      recentIds: Array.isArray(parsed.recentIds)
        ? parsed.recentIds.filter((x): x is string => typeof x === 'string').slice(-20)
        : [],
      recentDomains: Array.isArray(parsed.recentDomains)
        ? parsed.recentDomains.filter((x): x is string => typeof x === 'string').slice(-6)
        : [],
      skippedIds: Array.isArray(parsed.skippedIds)
        ? parsed.skippedIds.filter((x): x is string => typeof x === 'string').slice(-40)
        : [],
      mode,
    };
  } catch {
    return createDefaultMarathonSession();
  }
}

export function writeMarathonSession(state: MarathonSessionState): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(MARATHON_SESSION_KEY, JSON.stringify(state));
  } catch {
    // ignore storage restrictions
  }
}

export function applyMarathonOutcome(
  prev: MarathonSessionState,
  outcome: MarathonOutcome,
  problemId: string,
  domain: string
): MarathonSessionState {
  const alreadyRecorded = prev.recentIds.includes(problemId);
  const nextSolved =
    outcome === 'correct' && !alreadyRecorded ? prev.solvedCount + 1 : prev.solvedCount;
  const nextStreak =
    outcome === 'correct'
      ? alreadyRecorded
        ? Math.max(1, prev.currentStreak)
        : prev.currentStreak + 1
      : outcome === 'incorrect'
        ? 0
        : prev.currentStreak;

  const recentIds = [...prev.recentIds.filter((id) => id !== problemId), problemId].slice(-20);
  const recentDomains = [...prev.recentDomains, domain].slice(-6);

  return {
    ...prev,
    solvedCount: nextSolved,
    currentStreak: nextStreak,
    recentIds,
    recentDomains,
  };
}

function isPrivateContestCandidate(c: MarathonCandidate): boolean {
  if (c.is_contest_only === true) return true;
  if (c.visibility === 'contest_only') return true;
  const upper = c.code.trim().toUpperCase();
  if (upper.startsWith('CNT-') || /^(?:PKC|PKO)-CNT-/.test(upper)) return true;
  return false;
}

function toIdSet(val: ReadonlySet<string> | readonly string[] | undefined): Set<string> {
  if (!val) return new Set<string>();
  return val instanceof Set ? new Set(val) : new Set(val);
}

/**
 * Pure client-side adaptive marathon problem selector.
 * Zero DB reads/writes; operates strictly over the cached public catalog and session state.
 */
export function pickNextProblem(input: PickNextProblemInput): NextProblemPick | null {
  const {
    catalog,
    currentProblemId,
    currentProblemRating,
    currentDomain,
    currentFormat = null,
    userId = null,
    userCasualRating = null,
    lastOutcome,
    session,
    strongDomains = [],
  } = input;

  const solvedSet = toIdSet(input.solvedIds);
  const skippedSet = new Set(session.skippedIds);
  const mistakeSet = toIdSet(input.mistakeIds);
  const strongSet = new Set(strongDomains);
  const recentDomainTail = new Set(session.recentDomains.slice(-2));

  const baseRating =
    typeof userCasualRating === 'number' && Number.isFinite(userCasualRating) && userCasualRating > 0
      ? Math.round(userCasualRating)
      : 1200;

  const safeCurrentRating =
    typeof currentProblemRating === 'number' && Number.isFinite(currentProblemRating) && currentProblemRating > 0
      ? Math.round(currentProblemRating)
      : baseRating;

  const isHardExcluded = (c: MarathonCandidate, ignoreSolved: boolean): boolean => {
    if (!c.id || !c.code) return true;
    if (isPrivateContestCandidate(c)) return true;
    if (c.id === currentProblemId) return true;
    if (!ignoreSolved && solvedSet.has(c.id)) return true;
    if (userId && c.author_id && c.author_id === userId) return true;
    if (skippedSet.has(c.id)) return true;
    return false;
  };

  const eligible = catalog.filter((c) => !isHardExcluded(c, false));

  if (eligible.length === 0) {
    // All eligible public problems solved -> fall back to unresolved cached Mistake Notebook item
    if (mistakeSet.size > 0) {
      const mistakePool = catalog.filter(
        (c) => mistakeSet.has(c.id) && !isHardExcluded(c, true)
      );
      if (mistakePool.length > 0) {
        mistakePool.sort(
          (a, b) =>
            Math.abs(a.rating - baseRating) - Math.abs(b.rating - baseRating) ||
            a.code.localeCompare(b.code)
        );
        const chosen = mistakePool[0];
        return {
          problem: chosen,
          reason: 'mistake_review',
          ratingDeltaFromBase: chosen.rating - baseRating,
          isMistakeFallback: true,
        };
      }
    }
    return null;
  }

  let winMin = baseRating + 40;
  let winMax = baseRating + 140;
  let defaultReason: MarathonReasonKind = 'step_up';
  let strongBonus = 20;
  let switchFormatBonus = 0;
  let recentPenalty = 25;
  let candidatePool = eligible;

  if (session.mode === 'harder') {
    winMin = safeCurrentRating + 60;
    winMax = safeCurrentRating + 260;
    defaultReason = 'harder';
    strongBonus = 10;
  } else if (session.mode === 'easier') {
    winMin = safeCurrentRating - 260;
    winMax = safeCurrentRating - 60;
    defaultReason = 'easier';
    strongBonus = 25;
  } else if (session.mode === 'same_domain') {
    const sameDomainEligible = eligible.filter((c) => c.domain === currentDomain);
    if (sameDomainEligible.length > 0) {
      candidatePool = sameDomainEligible;
    }
    winMin = baseRating - 40;
    winMax = baseRating + 100;
    defaultReason = 'same_domain';
    strongBonus = 0;
    recentPenalty = 0;
  } else {
    // Adaptive mode
    if (lastOutcome === 'correct') {
      if (session.currentStreak >= 3) {
        winMin = baseRating + 100;
        winMax = baseRating + 220;
        defaultReason = 'stretch';
        strongBonus = 15;
      } else {
        winMin = baseRating + 40;
        winMax = baseRating + 140;
        defaultReason = 'step_up';
        strongBonus = 20;
        switchFormatBonus = 15;
      }
    } else if (lastOutcome === 'partial') {
      winMin = baseRating - 40;
      winMax = baseRating + 60;
      defaultReason = 'consolidate';
      strongBonus = 30;
      recentPenalty = 0;
    } else if (lastOutcome === 'incorrect') {
      winMin = baseRating - 120;
      winMax = baseRating - 30;
      defaultReason = 'recovery';
      strongBonus = 85; // strongly biased toward strongDomains
      recentPenalty = 0;
    } else {
      winMin = baseRating - 20;
      winMax = baseRating + 100;
      defaultReason = 'step_up';
      strongBonus = 15;
    }
  }

  const midpoint =
    session.mode === 'same_domain' ? baseRating + 30 : Math.round((winMin + winMax) / 2);

  const scoreCandidate = (c: MarathonCandidate): number => {
    const dist = Math.abs(c.rating - midpoint);
    const domainBonus =
      session.mode === 'adaptive' && lastOutcome === 'partial'
        ? c.domain === currentDomain || strongSet.has(c.domain)
          ? strongBonus
          : 0
        : strongSet.has(c.domain)
          ? strongBonus
          : 0;
    const fmtBonus =
      switchFormatBonus > 0 && currentFormat && c.question_format && c.question_format !== currentFormat
        ? switchFormatBonus
        : 0;
    const recentPen = recentDomainTail.has(c.domain) ? recentPenalty : 0;
    return dist - domainBonus - fmtBonus + recentPen;
  };

  const inWindow = candidatePool.filter((c) => c.rating >= winMin && c.rating <= winMax);
  const rankPool = inWindow.length > 0 ? inWindow : candidatePool;

  const sorted = [...rankPool].sort((a, b) => {
    const diff = scoreCandidate(a) - scoreCandidate(b);
    if (Math.abs(diff) > 1e-6) return diff;
    return a.code.localeCompare(b.code);
  });

  const chosen = sorted[0];
  if (!chosen) return null;

  let reason: MarathonReasonKind = defaultReason;
  if (
    session.mode === 'adaptive' &&
    lastOutcome === 'incorrect' &&
    strongSet.has(chosen.domain)
  ) {
    reason = 'strong_domain';
  }

  return {
    problem: chosen,
    reason,
    ratingDeltaFromBase: chosen.rating - baseRating,
    isMistakeFallback: false,
  };
}

export function formatMarathonReasonBadge(
  pick: NextProblemPick,
  uiLang: UiLanguage
): string {
  const delta = pick.ratingDeltaFromBase;
  const signedDelta = delta >= 0 ? `+${delta}` : `${delta}`;

  switch (pick.reason) {
    case 'step_up':
      return uiLang === 'id'
        ? delta > 0
          ? `Naik ${signedDelta}`
          : 'Naik Level'
        : delta > 0
          ? `${signedDelta} Step Up`
          : 'Step Up';
    case 'stretch':
      return uiLang === 'id' ? 'Tantangan' : 'Stretch';
    case 'recovery':
      return uiLang === 'id' ? 'Pemulihan' : 'Recovery';
    case 'strong_domain':
      return uiLang === 'id' ? 'Keahlianmu' : 'Strong Domain';
    case 'same_domain':
      return uiLang === 'id' ? 'Domain Sama' : 'Same Domain';
    case 'harder':
      return uiLang === 'id' ? 'Lebih Sulit' : 'Harder';
    case 'easier':
      return uiLang === 'id' ? 'Lebih Mudah' : 'Easier';
    case 'consolidate':
      return uiLang === 'id' ? 'Penguatan' : 'Consolidation';
    case 'mistake_review':
      return uiLang === 'id' ? 'Ulang Kesalahan' : 'Mistake Review';
  }
}

interface CachedCatalogEnvelope {
  version: string;
  items: CatalogProblemSummary[];
}

/**
 * Reads the cached public problem catalog strictly from `lib/client-cache.ts` (zero DB reads).
 */
export function readCachedPublicCatalog(): CatalogProblemSummary[] {
  const hit = getCacheEntry<CachedCatalogEnvelope>('problems:catalog');
  if (hit && Array.isArray(hit.data?.items)) {
    return hit.data.items;
  }
  return [];
}

/**
 * Patches a single problem's rating & solved_count inside the cached `problems:catalog`
 * entry in-memory + localStorage after a submission, avoiding a full catalog refetch.
 */
export function patchCachedProblemAfterSubmit(params: {
  problemId: string;
  problemRatingAfter?: number | null;
  solvedCountAfter?: number | null;
  incrementSolvedFallback?: boolean;
}): void {
  const hit = getCacheEntry<CachedCatalogEnvelope>('problems:catalog');
  if (!hit || !Array.isArray(hit.data?.items)) return;

  let changed = false;
  const nextItems = hit.data.items.map((item) => {
    if (item.id !== params.problemId) return item;
    changed = true;
    const nextRating =
      typeof params.problemRatingAfter === 'number' && Number.isFinite(params.problemRatingAfter)
        ? params.problemRatingAfter
        : item.rating;
    const nextSolved =
      typeof params.solvedCountAfter === 'number' && Number.isFinite(params.solvedCountAfter)
        ? params.solvedCountAfter
        : params.incrementSolvedFallback
          ? item.solved_count + 1
          : item.solved_count;
    return {
      ...item,
      rating: nextRating,
      solved_count: nextSolved,
      attempts_count: item.attempts_count + 1,
      is_locked: true,
    };
  });

  if (changed) {
    setCacheEntry(
      'problems:catalog',
      { ...hit.data, items: nextItems },
      5 * 60 * 1000,
      hit.etag
    );
  }
}
