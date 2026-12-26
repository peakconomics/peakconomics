import { describe, expect, it } from 'vitest';
import {
  formatProblemCode,
  isDoublePrefixedCntCode,
  isProblemPubliclyVisible,
} from '@/lib/localize';
import { isPrivateOrUnreleasedProblem } from '@/lib/metadata-utils';
import { isOfficialProblem, normalizeProblemRow } from '@/lib/problems-api';

describe('3-tier problem isolation & double-prefix guard', () => {
  it('never double-prefixes CNT- codes into PKC-CNT- or PKO-CNT- and repairs corrupted codes', () => {
    expect(formatProblemCode('CNT-0001')).toBe('CNT-0001');
    expect(formatProblemCode('CNT-0001', false, true)).toBe('CNT-0001');
    expect(formatProblemCode('CNT-0001', true, false)).toBe('CNT-0001');
    expect(formatProblemCode('PKC-CNT-0042')).toBe('CNT-0042');
    expect(formatProblemCode('PKO-CNT-0099')).toBe('CNT-0099');
    expect(formatProblemCode('PKC-PKC-0007')).toBe('PKC-0007');
    expect(formatProblemCode('PKO-0012', true, false)).toBe('PKO-0012');
    expect(formatProblemCode('PKC-0012', false, false)).toBe('PKC-0012');
  });

  it('detects corrupted double-prefixed contest codes', () => {
    expect(isDoublePrefixedCntCode('PKC-CNT-0001')).toBe(true);
    expect(isDoublePrefixedCntCode('PKO-CNT-0100')).toBe(true);
    expect(isDoublePrefixedCntCode('pkc-cnt-0005')).toBe(true);
    expect(isDoublePrefixedCntCode('CNT-0001')).toBe(false);
    expect(isDoublePrefixedCntCode('PKC-0001')).toBe(false);
    expect(isDoublePrefixedCntCode('PKO-0001')).toBe(false);
  });

  it('strictly excludes unreleased contest-only problems and corrupted PKC-CNT rows from public listings', () => {
    expect(
      isProblemPubliclyVisible({
        code: 'CNT-0001',
        status: 'published',
        visibility: 'contest_only',
        is_contest_only: true,
        is_released: false,
      })
    ).toBe(false);

    expect(
      isProblemPubliclyVisible({
        code: 'PKC-CNT-0001',
        status: 'published',
        visibility: 'public',
        is_contest_only: false,
        is_released: true,
      })
    ).toBe(false);

    // Explicitly released CNT problem IS allowed in public archive
    expect(
      isProblemPubliclyVisible({
        code: 'CNT-0001',
        status: 'published',
        visibility: 'public',
        is_contest_only: true,
        is_released: true,
      })
    ).toBe(true);

    // Standard Official & Community problems pass cleanly
    expect(
      isProblemPubliclyVisible({
        code: 'PKO-0001',
        status: 'published',
        visibility: 'public',
        is_contest_only: false,
        is_released: true,
      })
    ).toBe(true);

    expect(
      isProblemPubliclyVisible({
        code: 'PKC-0001',
        status: 'published',
        visibility: 'public',
        is_contest_only: false,
        is_released: true,
      })
    ).toBe(true);
  });

  it('keeps OG / SEO metadata private for unreleased contest-only & corrupted codes', () => {
    expect(
      isPrivateOrUnreleasedProblem({
        code: 'CNT-0001',
        status: 'published',
        visibility: 'contest_only',
        is_contest_only: true,
        is_released: false,
      })
    ).toBe(true);

    expect(
      isPrivateOrUnreleasedProblem({
        code: 'PKC-CNT-0004',
        status: 'published',
        visibility: 'public',
      })
    ).toBe(true);

    expect(
      isPrivateOrUnreleasedProblem({
        code: 'PKO-0009',
        status: 'published',
        visibility: 'public',
        is_contest_only: false,
        is_released: true,
      })
    ).toBe(false);
  });

  it('enforces tier exclusivity on normalizeProblemRow and isOfficialProblem', () => {
    const contestRow = normalizeProblemRow({
      id: 'p1',
      code: 'CNT-0010',
      is_contest_only: true,
      is_official: true, // conflicting input must be normalized to false
      visibility: 'contest_only',
      status: 'published',
    });
    expect(contestRow.is_contest_only).toBe(true);
    expect(contestRow.is_official).toBe(false);
    expect(isOfficialProblem(contestRow)).toBe(false);
  });
});
