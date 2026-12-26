import { describe, expect, it } from 'vitest';
import {
  buildArchiveReleasePatch,
  buildArchiveUnreleasePatch,
  countContestReleaseOrigins,
  evaluateEarlyReleaseGuard,
  shouldUnreleaseRow,
} from '@/lib/contest-release';
import { isProblemPubliclyVisible } from '@/lib/localize';

describe('contest archive release tiers, early-release guard & safe unrelease', () => {
  it('builds Official and Community release patches preserving clean CNT- codes (never PKC-CNT- or PKO-CNT-)', () => {
    const nowIso = '2026-06-01T13:00:00.000Z';

    const officialPatch = buildArchiveReleasePatch({
      code: 'CNT-0042',
      contestId: 'contest-1',
      tier: 'official',
      nowIso,
    });
    expect(officialPatch.code).toBe('CNT-0042');
    expect(officialPatch.is_contest_only).toBe(false);
    expect(officialPatch.is_official).toBe(true);
    expect(officialPatch.is_released_to_archive).toBe(true);
    expect(officialPatch.released_from_contest_id).toBe('contest-1');
    expect(officialPatch.released_tier).toBe('official');
    expect(officialPatch.visibility).toBe('public');
    expect(isProblemPubliclyVisible(officialPatch)).toBe(true);

    const communityPatch = buildArchiveReleasePatch({
      code: 'PKC-CNT-0043', // legacy artifact stripped back to CNT-
      contestId: 'contest-1',
      tier: 'community',
      nowIso,
    });
    expect(communityPatch.code).toBe('CNT-0043');
    expect(communityPatch.is_contest_only).toBe(false);
    expect(communityPatch.is_official).toBe(false);
    expect(communityPatch.is_released_to_archive).toBe(true);
    expect(communityPatch.released_tier).toBe('community');
    expect(isProblemPubliclyVisible(communityPatch)).toBe(true);
  });

  it('blocks early release before ends_at unless confirmEarlyRelease === true', () => {
    const endsAt = '2026-06-01T12:00:00.000Z';

    const blocked = evaluateEarlyReleaseGuard({
      endsAt,
      now: new Date('2026-06-01T10:00:00.000Z'),
      confirmEarlyRelease: false,
    });
    expect(blocked).toEqual({ allowed: false, code: 'EARLY_RELEASE_BLOCKED' });

    const forced = evaluateEarlyReleaseGuard({
      endsAt,
      now: new Date('2026-06-01T10:00:00.000Z'),
      confirmEarlyRelease: true,
    });
    expect(forced).toEqual({ allowed: true });

    const afterEnd = evaluateEarlyReleaseGuard({
      endsAt,
      now: new Date('2026-06-01T12:05:00.000Z'),
      confirmEarlyRelease: false,
    });
    expect(afterEnd).toEqual({ allowed: true });
  });

  it('separates contest-origin CNT- rows from linked public PKO-/PKC- rows and spares linked public rows on unrelease', () => {
    const contestId = 'contest-1';
    const attachedRows = [
      {
        id: 'p1',
        code: 'CNT-0001',
        is_contest_only: false,
        is_official: true,
        is_released_to_archive: true,
        released_from_contest_id: contestId,
        visibility: 'public',
      },
      {
        id: 'p2',
        code: 'CNT-0002',
        is_contest_only: true,
        is_official: false,
        released_from_contest_id: null,
        visibility: 'contest_only',
      },
      {
        id: 'p3',
        code: 'PKO-0100',
        is_contest_only: false,
        is_official: true,
        released_from_contest_id: null,
        visibility: 'public',
      },
      {
        id: 'p4',
        code: 'PKC-0200',
        is_contest_only: false,
        is_official: false,
        released_from_contest_id: null,
        visibility: 'public',
      },
      {
        id: 'p5',
        code: 'CNT-0099',
        is_contest_only: false,
        is_official: true,
        released_from_contest_id: 'other-contest',
        visibility: 'public',
      },
    ];

    const counts = countContestReleaseOrigins(attachedRows.slice(0, 4), contestId);
    expect(counts).toEqual({ contestOriginCount: 2, linkedPublicCount: 2 });

    expect(shouldUnreleaseRow(attachedRows[0], contestId)).toBe(true);
    expect(shouldUnreleaseRow(attachedRows[1], contestId)).toBe(true);
    expect(shouldUnreleaseRow(attachedRows[2], contestId)).toBe(false); // linked PKO- spared!
    expect(shouldUnreleaseRow(attachedRows[3], contestId)).toBe(false); // linked PKC- spared!
    expect(shouldUnreleaseRow(attachedRows[4], contestId)).toBe(false); // released from another contest spared!

    const revertPatch = buildArchiveUnreleasePatch();
    expect(revertPatch).toEqual({
      is_contest_only: true,
      is_official: false,
      problem_source: 'community',
      is_released: false,
      is_released_to_archive: false,
      released_at: null,
      released_tier: null,
      visibility: 'contest_only',
    });
  });
});
