import { formatProblemCode } from '@/lib/localize';

export type ArchiveReleaseTier = 'official' | 'community';

export interface ContestProblemOriginRow {
  id: string;
  code: string;
  is_contest_only?: boolean | null;
  is_official?: boolean | null;
  is_released_to_archive?: boolean | null;
  released_from_contest_id?: string | null;
  visibility?: string | null;
}

/**
 * Determines whether a problem attached to a contest is contest-origin (`CNT-` / private)
 * vs. an organically linked pre-existing public `PKO-`/`PKC-` archive problem.
 */
export function isContestOriginProblem(
  row: ContestProblemOriginRow,
  contestId: string
): boolean {
  if (row.released_from_contest_id && row.released_from_contest_id === contestId) {
    return true;
  }
  if (row.is_contest_only === true || row.visibility === 'contest_only') {
    return true;
  }
  return /^(?:(?:PKC|PKO)-)?CNT-/i.test((row.code ?? '').trim());
}

/**
 * Splits attached contest problems into contest-origin (`n`) and linked public (`m`) counts.
 */
export function countContestReleaseOrigins(
  rows: readonly ContestProblemOriginRow[],
  contestId: string
): { contestOriginCount: number; linkedPublicCount: number } {
  let contestOriginCount = 0;
  let linkedPublicCount = 0;
  for (const row of rows) {
    if (isContestOriginProblem(row, contestId)) {
      contestOriginCount += 1;
    } else {
      linkedPublicCount += 1;
    }
  }
  return { contestOriginCount, linkedPublicCount };
}

/**
 * Evaluates early-release guard: blocks release when `now < ends_at` unless
 * `confirmEarlyRelease === true`.
 */
export function evaluateEarlyReleaseGuard(input: {
  endsAt: string;
  now: Date | number;
  confirmEarlyRelease?: boolean;
}): { allowed: true } | { allowed: false; code: 'EARLY_RELEASE_BLOCKED' } {
  const nowMs = typeof input.now === 'number' ? input.now : input.now.getTime();
  const endsMs = new Date(input.endsAt).getTime();
  if (Number.isFinite(endsMs) && nowMs < endsMs && input.confirmEarlyRelease !== true) {
    return { allowed: false, code: 'EARLY_RELEASE_BLOCKED' };
  }
  return { allowed: true };
}

/**
 * Pure patch builder for releasing a contest-origin `CNT-` row into the public Problem Archive.
 * Preserves clean `CNT-xxxx` code (NEVER prepends `PKC-` or `PKO-`) while setting tier flags.
 */
export function buildArchiveReleasePatch(input: {
  code: string;
  contestId: string;
  tier: ArchiveReleaseTier;
  nowIso: string;
}) {
  const cleanCode = formatProblemCode(input.code);
  return {
    code: cleanCode,
    is_contest_only: false,
    is_official: input.tier === 'official',
    problem_source: input.tier,
    is_released: true,
    is_released_to_archive: true,
    released_from_contest_id: input.contestId,
    released_at: input.nowIso,
    released_tier: input.tier,
    visibility: 'public' as const,
    status: 'published' as const,
  };
}

/**
 * Predicate determining whether a row should be reverted by `Tarik dari Arsip` (`unrelease-archive`).
 * Strictly spares organically linked public `PKO-` / `PKC-` rows (`released_from_contest_id === null`
 * and code does not start with `CNT-`).
 */
export function shouldUnreleaseRow(
  row: ContestProblemOriginRow,
  contestId: string
): boolean {
  if (row.released_from_contest_id === contestId) {
    return true;
  }
  if (row.released_from_contest_id && row.released_from_contest_id !== contestId) {
    return false;
  }
  return row.is_contest_only === true || /^(?:(?:PKC|PKO)-)?CNT-/i.test((row.code ?? '').trim());
}

/**
 * Pure patch builder for reverting a released contest-origin row back to private contest-only.
 */
export function buildArchiveUnreleasePatch() {
  return {
    is_contest_only: true,
    is_official: false,
    problem_source: 'community' as const,
    is_released: false,
    is_released_to_archive: false,
    released_at: null,
    released_tier: null,
    visibility: 'contest_only' as const,
  };
}
