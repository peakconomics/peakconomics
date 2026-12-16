import type { ProblemSource, ProblemStatus, UiLanguage } from '@/lib/types';

export type VoteValue = -1 | 0 | 1;

/** Strictly > 15 dislikes (i.e., 16+) triggers automatic soft-removal on Community problems. */
export const COMMUNITY_DISLIKE_REMOVAL_THRESHOLD = 15;

export interface VoteProblemResult {
  likeCount: number;
  dislikeCount: number;
  userVote: VoteValue;
  removed: boolean;
}

export interface PureVoteTransitionInput {
  votesByUser: Record<string, -1 | 1>;
  voterId: string | null | undefined;
  authorId: string;
  problemSource: ProblemSource;
  status: ProblemStatus;
  requestedVote: VoteValue;
}

export interface PureVoteTransitionResult {
  ok: boolean;
  errorCode?: 'not_authenticated' | 'invalid_vote' | 'problem_not_available' | 'self_vote_forbidden';
  votesByUser: Record<string, -1 | 1>;
  likeCount: number;
  dislikeCount: number;
  userVote: VoteValue;
  removed: boolean;
  nextStatus: ProblemStatus;
  removedReason: string | null;
}

/** Strict auto-removal check: Community problems only (`problemSource !== 'official'`) at `dislikeCount > 15`. */
export function shouldAutoRemoveProblem(
  dislikeCount: number,
  problemSource: ProblemSource = 'community'
): boolean {
  return problemSource !== 'official' && dislikeCount > COMMUNITY_DISLIKE_REMOVAL_THRESHOLD;
}

/**
 * Pure mirror of `public.vote_problem(p_problem_id, p_vote)` in PostgreSQL:
 * - Blocks unauthenticated callers, non-published problems, and self-voting (`voterId === authorId`).
 * - Toggle off when `requestedVote === 0` or matches existing vote; otherwise upserts `-1 | 1`.
 * - Recalculates exact counts and auto-removes Community problems strictly when `dislikeCount > 15`.
 */
export function applyCommunityVote(input: PureVoteTransitionInput): PureVoteTransitionResult {
  const currentVotes = { ...input.votesByUser };
  const tally = (map: Record<string, -1 | 1>) => {
    let likeCount = 0;
    let dislikeCount = 0;
    for (const v of Object.values(map)) {
      if (v === 1) likeCount += 1;
      else if (v === -1) dislikeCount += 1;
    }
    return { likeCount, dislikeCount };
  };

  const baseCounts = tally(currentVotes);

  if (!input.voterId) {
    return {
      ok: false,
      errorCode: 'not_authenticated',
      votesByUser: currentVotes,
      ...baseCounts,
      userVote: 0,
      removed: false,
      nextStatus: input.status,
      removedReason: null,
    };
  }

  if (input.requestedVote !== -1 && input.requestedVote !== 0 && input.requestedVote !== 1) {
    return {
      ok: false,
      errorCode: 'invalid_vote',
      votesByUser: currentVotes,
      ...baseCounts,
      userVote: currentVotes[input.voterId] ?? 0,
      removed: false,
      nextStatus: input.status,
      removedReason: null,
    };
  }

  if (input.status !== 'published') {
    return {
      ok: false,
      errorCode: 'problem_not_available',
      votesByUser: currentVotes,
      ...baseCounts,
      userVote: currentVotes[input.voterId] ?? 0,
      removed: false,
      nextStatus: input.status,
      removedReason: null,
    };
  }

  if (input.voterId === input.authorId) {
    return {
      ok: false,
      errorCode: 'self_vote_forbidden',
      votesByUser: currentVotes,
      ...baseCounts,
      userVote: currentVotes[input.voterId] ?? 0,
      removed: false,
      nextStatus: input.status,
      removedReason: null,
    };
  }

  const existing = currentVotes[input.voterId] ?? 0;
  let nextUserVote: VoteValue = 0;

  if (input.requestedVote === 0 || existing === input.requestedVote) {
    delete currentVotes[input.voterId];
    nextUserVote = 0;
  } else {
    currentVotes[input.voterId] = input.requestedVote;
    nextUserVote = input.requestedVote;
  }

  const nextCounts = tally(currentVotes);
  const removed = shouldAutoRemoveProblem(nextCounts.dislikeCount, input.problemSource);

  return {
    ok: true,
    votesByUser: currentVotes,
    likeCount: nextCounts.likeCount,
    dislikeCount: nextCounts.dislikeCount,
    userVote: nextUserVote,
    removed,
    nextStatus: removed ? 'removed' : input.status,
    removedReason: removed ? 'community_dislikes' : null,
  };
}

export function formatVoteError(rawMessage: string, uiLang: UiLanguage): string {
  if (/self_vote_forbidden|cannot vote on your own problem/i.test(rawMessage)) {
    return uiLang === 'id'
      ? 'Anda tidak dapat memberikan suara pada soal buatan sendiri.'
      : 'You cannot vote on your own problem.';
  }
  if (/not_authenticated/i.test(rawMessage)) {
    return uiLang === 'id'
      ? 'Silakan masuk terlebih dahulu untuk memberikan suara.'
      : 'Please sign in to vote on problems.';
  }
  if (/problem_not_available/i.test(rawMessage)) {
    return uiLang === 'id'
      ? 'Soal ini sudah tidak tersedia untuk voting.'
      : 'This problem is no longer open for voting.';
  }
  return rawMessage;
}
