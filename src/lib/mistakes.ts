import type { SubmissionStatus, Verdict } from '@/lib/types';

export interface MistakeSubmissionRecord {
  problem_id: string;
  verdict: Verdict | 'AC' | 'WA' | 'PR';
  status?: SubmissionStatus | string | null;
  attempt_number?: number | null;
  created_at: string;
}

export interface MistakeNotebookEntry<TProblem> {
  problem: TProblem;
  firstAttemptAt: string;
  cleared: boolean;
  clearedAt: string | null;
}

export interface MistakeNotebookResult<TProblem> {
  all: MistakeNotebookEntry<TProblem>[];
  active: MistakeNotebookEntry<TProblem>[];
  cleared: MistakeNotebookEntry<TProblem>[];
}

/**
 * Pure Mistake Notebook builder shared by Homepage and `/problems?tab=review`.
 *
 * Rules:
 * - A problem enters the Mistake Notebook when Attempt #1 (earliest submission or
 *   `attempt_number === 1`) has verdict `'WA'`.
 * - It is marked `cleared = true` if any subsequent submission for the same
 *   `problem_id` has verdict `'AC'`.
 * - Active (uncleared) mistakes are ordered newest first, followed by cleared mistakes.
 */
export function buildMistakeNotebook<TProblem>(
  submissions: readonly MistakeSubmissionRecord[],
  problemById: Readonly<Record<string, TProblem>>
): MistakeNotebookResult<TProblem> {
  const byProblem = new Map<string, MistakeSubmissionRecord[]>();
  for (const s of submissions) {
    if (!s.problem_id) continue;
    const arr = byProblem.get(s.problem_id);
    if (arr) {
      arr.push(s);
    } else {
      byProblem.set(s.problem_id, [s]);
    }
  }

  const active: MistakeNotebookEntry<TProblem>[] = [];
  const cleared: MistakeNotebookEntry<TProblem>[] = [];

  for (const [problemId, rawSubs] of byProblem.entries()) {
    const problem = problemById[problemId];
    if (!problem) continue;

    const subs = [...rawSubs].sort((a, b) => {
      const timeCmp = a.created_at.localeCompare(b.created_at);
      if (timeCmp !== 0) return timeCmp;
      return (a.attempt_number ?? 0) - (b.attempt_number ?? 0);
    });

    const attempt1 = subs.find((s) => s.attempt_number === 1) ?? subs[0];
    if (!attempt1) continue;
    const isAttempt1Mistake =
      attempt1.verdict === 'WA' ||
      attempt1.status === 'partial' ||
      attempt1.status === 'incorrect';
    if (!isAttempt1Mistake) continue;

    const clearedSub =
      subs.find(
        (s) => s !== attempt1 && (s.verdict === 'AC' || s.status === 'solved')
      ) ?? null;

    const entry: MistakeNotebookEntry<TProblem> = {
      problem,
      firstAttemptAt: attempt1.created_at,
      cleared: Boolean(clearedSub),
      clearedAt: clearedSub?.created_at ?? null,
    };

    if (entry.cleared) {
      cleared.push(entry);
    } else {
      active.push(entry);
    }
  }

  active.sort((a, b) => b.firstAttemptAt.localeCompare(a.firstAttemptAt));
  cleared.sort((a, b) => b.firstAttemptAt.localeCompare(a.firstAttemptAt));

  return {
    all: [...active, ...cleared],
    active,
    cleared,
  };
}

/**
 * Counts strictly active (uncleared) Attempt #1 mistakes.
 * When `validProblemIds` is provided, only mistakes on problems present in that set are counted.
 */
export function countUnclearedMistakes(
  submissions: readonly MistakeSubmissionRecord[],
  validProblemIds?: ReadonlySet<string>
): number {
  const problemMap: Record<string, true> = {};
  for (const s of submissions) {
    if (!s.problem_id) continue;
    if (validProblemIds && !validProblemIds.has(s.problem_id)) continue;
    problemMap[s.problem_id] = true;
  }
  return buildMistakeNotebook(submissions, problemMap).active.length;
}
