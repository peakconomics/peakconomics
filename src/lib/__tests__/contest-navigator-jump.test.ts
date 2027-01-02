import { describe, expect, it } from 'vitest';
import { findNextMatchingIndex } from '@/lib/contest-qol';

describe('findNextMatchingIndex — CBT Navigator Quick-Jump', () => {
  it('advances deterministically to the next matching index mid-list', () => {
    const flags = new Set([1, 4, 6]);
    expect(findNextMatchingIndex(8, 1, (i) => flags.has(i))).toBe(4);
    expect(findNextMatchingIndex(8, 4, (i) => flags.has(i))).toBe(6);
  });

  it('wraps around from the end of the list back to index 0 (Q1)', () => {
    const blank = new Set([0, 2]);
    expect(findNextMatchingIndex(5, 3, (i) => blank.has(i))).toBe(0);
    expect(findNextMatchingIndex(5, 4, (i) => blank.has(i))).toBe(0);
    expect(findNextMatchingIndex(5, 2, (i) => blank.has(i))).toBe(0);
  });

  it('returns the current index when only one item matches', () => {
    expect(findNextMatchingIndex(5, 2, (i) => i === 2)).toBe(2);
  });

  it('returns null when total <= 0 or no item matches', () => {
    expect(findNextMatchingIndex(0, 0, () => true)).toBeNull();
    expect(findNextMatchingIndex(5, 0, () => false)).toBeNull();
  });
});
