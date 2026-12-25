import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getPageItems,
  PROBLEMS_PAGE_SIZE_STORAGE_KEY,
  readStoredPageSize,
  writeStoredPageSize,
} from '@/components/ui/Pagination';
import {
  selectRecommendedProblems,
  type RecommendableProblem,
} from '@/lib/recommended-problems';

describe('Pagination — getPageItems deterministic windowing', () => {
  it('returns full sequences when totalPages <= 7 (1, 5, 7)', () => {
    expect(getPageItems(1, 1)).toEqual([1]);
    expect(getPageItems(3, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(getPageItems(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('handles edge positions for totalPages = 10 and 20 deterministically', () => {
    // totalPages = 10
    expect(getPageItems(1, 10)).toEqual([1, 2, 3, 'ellipsis', 10]);
    expect(getPageItems(2, 10)).toEqual([1, 2, 3, 'ellipsis', 10]);
    expect(getPageItems(3, 10)).toEqual([1, 2, 3, 4, 'ellipsis', 10]);
    expect(getPageItems(5, 10)).toEqual([1, 'ellipsis', 4, 5, 6, 'ellipsis', 10]);
    expect(getPageItems(8, 10)).toEqual([1, 'ellipsis', 7, 8, 9, 10]);
    expect(getPageItems(9, 10)).toEqual([1, 'ellipsis', 8, 9, 10]);
    expect(getPageItems(10, 10)).toEqual([1, 'ellipsis', 8, 9, 10]);

    // totalPages = 20
    expect(getPageItems(1, 20)).toEqual([1, 2, 3, 'ellipsis', 20]);
    expect(getPageItems(3, 20)).toEqual([1, 2, 3, 4, 'ellipsis', 20]);
    expect(getPageItems(10, 20)).toEqual([1, 'ellipsis', 9, 10, 11, 'ellipsis', 20]);
    expect(getPageItems(18, 20)).toEqual([1, 'ellipsis', 17, 18, 19, 20]);
    expect(getPageItems(19, 20)).toEqual([1, 'ellipsis', 18, 19, 20]);
    expect(getPageItems(20, 20)).toEqual([1, 'ellipsis', 18, 19, 20]);
  });
});

describe('Pagination — readStoredPageSize hydration-safe persistence', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  });

  it('returns fallback during SSR when window is undefined', () => {
    Object.defineProperty(globalThis, 'window', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    expect(readStoredPageSize(PROBLEMS_PAGE_SIZE_STORAGE_KEY, [15, 25, 50], 15)).toBe(15);
  });

  it('handles valid sizes, invalid JSON, and out-of-allowlist numbers safely', () => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'window', {
      value: {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, v),
        },
      },
      configurable: true,
      writable: true,
    });

    // Valid persisted size
    writeStoredPageSize(PROBLEMS_PAGE_SIZE_STORAGE_KEY, 25);
    expect(readStoredPageSize(PROBLEMS_PAGE_SIZE_STORAGE_KEY, [15, 25, 50], 15)).toBe(25);

    // Invalid JSON -> fallback
    store.set(PROBLEMS_PAGE_SIZE_STORAGE_KEY, '{not-json');
    expect(readStoredPageSize(PROBLEMS_PAGE_SIZE_STORAGE_KEY, [15, 25, 50], 15)).toBe(15);

    // Out-of-allowlist number -> fallback
    store.set(PROBLEMS_PAGE_SIZE_STORAGE_KEY, '999');
    expect(readStoredPageSize(PROBLEMS_PAGE_SIZE_STORAGE_KEY, [15, 25, 50], 15)).toBe(15);

    // Non-integer -> fallback
    store.set(PROBLEMS_PAGE_SIZE_STORAGE_KEY, '15.5');
    expect(readStoredPageSize(PROBLEMS_PAGE_SIZE_STORAGE_KEY, [15, 25, 50], 15)).toBe(15);
  });
});

function mkProb(overrides: Partial<RecommendableProblem> & { id: string; code: string }): RecommendableProblem {
  return {
    title_id: overrides.code,
    title_en: overrides.code,
    domain: 'microeconomics',
    format: 'MCQ',
    question_format: 'standard',
    rating: 1200,
    is_official: false,
    visibility: 'public',
    status: 'published',
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

describe('Homepage — selectRecommendedProblems deterministic selector', () => {
  it('excludes CNT-, contest_only, draft, and solved problems while picking Official + Non-MCQ + Recent Community without duplicates', () => {
    const catalog: RecommendableProblem[] = [
      // Disallowed private/draft/CNT problems that must NEVER leak
      mkProb({ id: 'priv-1', code: 'CNT-001', rating: 1300, is_official: true }),
      mkProb({ id: 'priv-2', code: 'PKO-999', rating: 1300, is_official: true, visibility: 'contest_only' }),
      mkProb({ id: 'priv-3', code: 'PKC-999', rating: 1300, is_official: false, status: 'draft' }),

      // Solved official problem (should be skipped for logged-in user)
      mkProb({ id: 'off-solved', code: 'PKO-001', rating: 1300, is_official: true }),

      // Eligible Official problems (tie on distance to 1300: PKO-002 vs PKO-003 -> deterministic code sort)
      mkProb({ id: 'off-b', code: 'PKO-003', rating: 1350, is_official: true }),
      mkProb({ id: 'off-a', code: 'PKO-002', rating: 1250, is_official: true }),

      // Eligible Non-MCQ problem (Essay / True-False)
      mkProb({
        id: 'essay-1',
        code: 'PKO-010',
        format: 'ESSAY',
        question_format: 'case_analysis',
        rating: 1320,
        is_official: true,
      }),

      // Eligible Community problems (newest first)
      mkProb({
        id: 'comm-old',
        code: 'PKC-001',
        rating: 1290,
        is_official: false,
        created_at: '2026-12-10T00:00:00Z',
      }),
      mkProb({
        id: 'comm-new',
        code: 'PKC-002',
        rating: 1600,
        is_official: false,
        created_at: '2026-12-20T00:00:00Z',
      }),
    ];

    const picked = selectRecommendedProblems(catalog, {
      solvedIds: new Set(['off-solved']),
      userRating: 1300,
      isGuest: false,
    });

    expect(picked).toHaveLength(3);
    // Slot 1: closest Official to 1300 -> essay-1 is distance 20, off-a is distance 50
    expect(picked[0].id).toBe('essay-1');
    // Slot 2: no other non-MCQ left -> Wait: essay-1 already picked in slot 1, so slot 2 skips; slot 3 picks comm-new; backfill picks off-a (PKO-002 before PKO-003)
    const ids = picked.map((p) => p.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids).not.toContain('priv-1');
    expect(ids).not.toContain('priv-2');
    expect(ids).not.toContain('priv-3');
    expect(ids).not.toContain('off-solved');
    expect(ids).toContain('comm-new');
    expect(ids).toContain('off-a');
  });

  it('breaks distance ties deterministically by problem code and degrades cleanly with 0, 1, and 2 catalog items', () => {
    expect(selectRecommendedProblems([], { isGuest: true })).toEqual([]);

    const one = [mkProb({ id: 'p1', code: 'PKO-001', is_official: true })];
    expect(selectRecommendedProblems(one, { isGuest: true }).map((p) => p.id)).toEqual(['p1']);

    const two = [
      mkProb({ id: 'p2', code: 'PKC-002', is_official: false }),
      mkProb({ id: 'p1', code: 'PKO-001', is_official: true }),
    ];
    expect(selectRecommendedProblems(two, { isGuest: true }).map((p) => p.id)).toEqual(['p1', 'p2']);

    // Deterministic tie-break on identical distance from 1200
    const tiePool = [
      mkProb({ id: 't2', code: 'PKO-020', rating: 1250, is_official: true }),
      mkProb({ id: 't1', code: 'PKO-010', rating: 1150, is_official: true }),
      mkProb({ id: 'tf', code: 'PKC-050', question_format: 'kompleks_bs', rating: 1210, is_official: false }),
      mkProb({ id: 'c1', code: 'PKC-090', rating: 1400, is_official: false, created_at: '2026-12-24T00:00:00Z' }),
    ];
    const picked = selectRecommendedProblems(tiePool, { userRating: 1200, isGuest: true });
    expect(picked.map((p) => p.code)).toEqual(['PKO-010', 'PKC-050', 'PKC-090']);
  });
});
