import { describe, expect, it } from 'vitest';
import {
  applyCommunityVote,
  COMMUNITY_DISLIKE_REMOVAL_THRESHOLD,
  formatVoteError,
  shouldAutoRemoveProblem,
} from '@/lib/community-votes';

describe('Community Votes — Like/Dislike Transitions, Self-Vote Lock & >15 Auto-Moderation', () => {
  it('supports Like, toggle off, Dislike, and switching Like <-> Dislike cleanly', () => {
    // 1. Cast Like (+1)
    const r1 = applyCommunityVote({
      votesByUser: {},
      voterId: 'user-a',
      authorId: 'author-1',
      problemSource: 'community',
      status: 'published',
      requestedVote: 1,
    });
    expect(r1.ok).toBe(true);
    expect(r1.userVote).toBe(1);
    expect(r1.likeCount).toBe(1);
    expect(r1.dislikeCount).toBe(0);
    expect(r1.removed).toBe(false);

    // 2. Clicking Like again toggles off (0)
    const r2 = applyCommunityVote({
      votesByUser: r1.votesByUser,
      voterId: 'user-a',
      authorId: 'author-1',
      problemSource: 'community',
      status: 'published',
      requestedVote: 1,
    });
    expect(r2.ok).toBe(true);
    expect(r2.userVote).toBe(0);
    expect(r2.likeCount).toBe(0);
    expect(r2.dislikeCount).toBe(0);

    // 3. Cast Dislike (-1), then switch directly to Like (+1)
    const r3 = applyCommunityVote({
      votesByUser: r2.votesByUser,
      voterId: 'user-a',
      authorId: 'author-1',
      problemSource: 'community',
      status: 'published',
      requestedVote: -1,
    });
    expect(r3.userVote).toBe(-1);
    expect(r3.dislikeCount).toBe(1);
    expect(r3.likeCount).toBe(0);

    const r4 = applyCommunityVote({
      votesByUser: r3.votesByUser,
      voterId: 'user-a',
      authorId: 'author-1',
      problemSource: 'community',
      status: 'published',
      requestedVote: 1,
    });
    expect(r4.userVote).toBe(1);
    expect(r4.likeCount).toBe(1);
    expect(r4.dislikeCount).toBe(0);

    // 4. Explicit vote=0 clears vote
    const r5 = applyCommunityVote({
      votesByUser: r4.votesByUser,
      voterId: 'user-a',
      authorId: 'author-1',
      problemSource: 'community',
      status: 'published',
      requestedVote: 0,
    });
    expect(r5.userVote).toBe(0);
    expect(r5.likeCount).toBe(0);
  });

  it('rejects self-votes by the problem author and unauthenticated/draft votes', () => {
    const selfVote = applyCommunityVote({
      votesByUser: {},
      voterId: 'author-1',
      authorId: 'author-1',
      problemSource: 'community',
      status: 'published',
      requestedVote: 1,
    });
    expect(selfVote.ok).toBe(false);
    expect(selfVote.errorCode).toBe('self_vote_forbidden');
    expect(selfVote.likeCount).toBe(0);

    const anonVote = applyCommunityVote({
      votesByUser: {},
      voterId: null,
      authorId: 'author-1',
      problemSource: 'community',
      status: 'published',
      requestedVote: 1,
    });
    expect(anonVote.ok).toBe(false);
    expect(anonVote.errorCode).toBe('not_authenticated');

    const draftVote = applyCommunityVote({
      votesByUser: {},
      voterId: 'user-a',
      authorId: 'author-1',
      problemSource: 'community',
      status: 'draft',
      requestedVote: -1,
    });
    expect(draftVote.ok).toBe(false);
    expect(draftVote.errorCode).toBe('problem_not_available');
  });

  it('keeps Community problems published at exactly 15 dislikes and auto-removes at 16 (> 15)', () => {
    expect(COMMUNITY_DISLIKE_REMOVAL_THRESHOLD).toBe(15);
    expect(shouldAutoRemoveProblem(15, 'community')).toBe(false);
    expect(shouldAutoRemoveProblem(16, 'community')).toBe(true);

    // Build 14 existing dislikes
    const votes: Record<string, -1 | 1> = {};
    for (let i = 1; i <= 14; i += 1) {
      votes[`u-${i}`] = -1;
    }

    // 15th dislike -> still published!
    const atFifteen = applyCommunityVote({
      votesByUser: votes,
      voterId: 'u-15',
      authorId: 'author-1',
      problemSource: 'community',
      status: 'published',
      requestedVote: -1,
    });
    expect(atFifteen.ok).toBe(true);
    expect(atFifteen.dislikeCount).toBe(15);
    expect(atFifteen.removed).toBe(false);
    expect(atFifteen.nextStatus).toBe('published');
    expect(atFifteen.removedReason).toBeNull();

    // 16th dislike (> 15) -> auto-removed!
    const atSixteen = applyCommunityVote({
      votesByUser: atFifteen.votesByUser,
      voterId: 'u-16',
      authorId: 'author-1',
      problemSource: 'community',
      status: 'published',
      requestedVote: -1,
    });
    expect(atSixteen.ok).toBe(true);
    expect(atSixteen.dislikeCount).toBe(16);
    expect(atSixteen.removed).toBe(true);
    expect(atSixteen.nextStatus).toBe('removed');
    expect(atSixteen.removedReason).toBe('community_dislikes');
  });

  it('NEVER auto-removes Official (PKO-*) problems even above 15 dislikes', () => {
    expect(shouldAutoRemoveProblem(16, 'official')).toBe(false);
    expect(shouldAutoRemoveProblem(100, 'official')).toBe(false);

    const votes: Record<string, -1 | 1> = {};
    for (let i = 1; i <= 19; i += 1) {
      votes[`u-${i}`] = -1;
    }

    const res = applyCommunityVote({
      votesByUser: votes,
      voterId: 'u-20',
      authorId: 'admin-1',
      problemSource: 'official',
      status: 'published',
      requestedVote: -1,
    });
    expect(res.ok).toBe(true);
    expect(res.dislikeCount).toBe(20);
    expect(res.removed).toBe(false);
    expect(res.nextStatus).toBe('published');
    expect(res.removedReason).toBeNull();
  });

  it('formats bilingual self-vote and auth error messages cleanly', () => {
    expect(formatVoteError('self_vote_forbidden: You cannot vote on your own problem.', 'en')).toContain(
      'cannot vote on your own problem'
    );
    expect(formatVoteError('self_vote_forbidden', 'id')).toContain('soal buatan sendiri');
  });
});
