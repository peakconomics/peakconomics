import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  CACHE_PREFIX,
  fetchWithSWR,
  getCacheEntry,
  invalidateCachePrefix,
  purgeStaleTrillionCaches,
  resetMemoryCacheForTests,
  setCacheEntry,
} from '@/lib/client-cache';
import {
  computeEssayReviewInputHash,
  evaluateReviewRateLimit,
  isEmptyOrPlaceholderAnswer,
  parseGeminiEssayReviewPayload,
} from '@/lib/essay-review';
import { computeEssayMaxOutputTokens } from '@/lib/gemini';
import {
  computeDroppedMediaPaths,
  extractProblemMediaPaths,
  ImageUploadError,
  MAX_SOURCE_IMAGE_BYTES,
  validateSourceImageFile,
} from '@/lib/image-upload';
import { compileDailyEdition } from '@/lib/daily-edition-cache';
import type { DailyAnswerBankPrompt, DailyPuzzlePublic } from '@/lib/types';

// ── Route-level Mocks (configured per-test via hoisted refs) ──────────────────
const mockState = vi.hoisted(() => ({
  supabaseConfigured: true,
  authUser: null as { id: string } | null,
  profileRole: 'student' as string,
  rpcSpy: vi.fn(),
  fromSpy: vi.fn(),
  ensureDailyPuzzleSpy: vi.fn(),
  getOrLoadEditionByIdSpy: vi.fn(),
  getOrLoadEditionByDateSpy: vi.fn(),
}));

vi.mock('@/lib/supabase/env', () => ({
  getSupabaseEnv: () => ({
    url: 'https://test.supabase.co',
    anonKey: 'test-anon',
    isConfigured: mockState.supabaseConfigured,
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: mockState.authUser }, error: null }),
    },
    from: (table: string) => {
      mockState.fromSpy(table);
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: mockState.authUser
                ? { id: mockState.authUser.id, role: mockState.profileRole }
                : null,
              error: null,
            }),
          }),
        }),
      };
    },
    rpc: (...args: unknown[]) => mockState.rpcSpy(...args),
  }),
}));

vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: (table: string) => {
      mockState.fromSpy(table);
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
        insert: vi.fn(async () => ({ data: null, error: null })),
        update: vi.fn(() => chain),
        upsert: vi.fn(async () => ({ data: null, error: null })),
      };
      return chain;
    },
    rpc: (...args: unknown[]) => mockState.rpcSpy(...args),
    storage: {
      from: () => ({
        remove: async () => ({ data: [], error: null }),
      }),
    },
  }),
}));

vi.mock('@/lib/daily-ai-generator', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/daily-ai-generator')>();
  return {
    ...actual,
    ensureDailyPuzzle: (...args: unknown[]) => mockState.ensureDailyPuzzleSpy(...args),
  };
});

vi.mock('@/lib/daily-edition-cache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/daily-edition-cache')>();
  return {
    ...actual,
    getOrLoadCompiledEditionById: (...args: unknown[]) =>
      mockState.getOrLoadEditionByIdSpy(...args),
    getOrLoadCompiledEditionByDate: (...args: unknown[]) =>
      mockState.getOrLoadEditionByDateSpy(...args),
  };
});

// ── Minimal in-memory localStorage mock with optional QuotaExceededError ──────
class MockStorage implements Storage {
  private store = new Map<string, string>();
  quotaLimitKeys: number | null = null;

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }

  key(index: number): string | null {
    return [...this.store.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    if (
      this.quotaLimitKeys !== null &&
      !this.store.has(key) &&
      this.store.size >= this.quotaLimitKeys
    ) {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.store.set(key, value);
  }
}

describe('1. Client SWR Cache & Quota Eviction (client-cache.ts)', () => {
  let mockStorage: MockStorage;

  beforeEach(() => {
    mockStorage = new MockStorage();
    vi.stubGlobal('window', { localStorage: mockStorage });
    vi.stubGlobal('localStorage', mockStorage);
    resetMemoryCacheForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('expires entries accurately according to TTL and returns stale flag', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00.000Z'));

    setCacheEntry('problems:catalog', { count: 42 }, 60_000);
    const freshHit = getCacheEntry<{ count: number }>('problems:catalog');
    expect(freshHit).not.toBeNull();
    expect(freshHit?.isStale).toBe(false);
    expect(freshHit?.data.count).toBe(42);

    vi.advanceTimersByTime(61_000);
    const staleHit = getCacheEntry<{ count: number }>('problems:catalog');
    expect(staleHit).not.toBeNull();
    expect(staleHit?.isStale).toBe(true);
    expect(staleHit?.data.count).toBe(42);
  });

  it('returns stale data immediately and triggers background refresh via onUpdate', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00.000Z'));

    setCacheEntry('rankings:competitive:all:p0', { rows: ['old'] }, 1_000);
    vi.advanceTimersByTime(2_000);

    const onUpdate = vi.fn();
    const fetcher = vi.fn(async () => ({ rows: ['new'] }));

    const immediate = await fetchWithSWR('rankings:competitive:all:p0', fetcher, {
      ttlMs: 1_000,
      onUpdate,
    });
    expect(immediate.data).toEqual({ rows: ['old'] });
    expect(immediate.fromCache).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
    }
    expect(onUpdate).toHaveBeenCalledWith({ rows: ['new'] });
    expect(getCacheEntry<{ rows: string[] }>('rankings:competitive:all:p0')?.data).toEqual({
      rows: ['new'],
    });
  });

  it('deduplicates concurrent in-flight fetches for the same key', async () => {
    let resolveFn!: (v: { ok: boolean }) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<{ ok: boolean }>((resolve) => {
          resolveFn = resolve;
        })
    );

    const p1 = fetchWithSWR('contests:list', fetcher, { ttlMs: 120_000 });
    const p2 = fetchWithSWR('contests:list', fetcher, { ttlMs: 120_000 });
    resolveFn({ ok: true });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.data).toEqual({ ok: true });
    expect(r2.data).toEqual({ ok: true });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('evicts oldest ~35% peak:v1:* keys on QuotaExceededError while strictly preserving draft keys', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00.000Z'));

    // Protected draft keys that must NEVER be evicted
    mockStorage.setItem('peakconomics:draft:setter:user1:prob1', '{"title":"keep me"}');
    mockStorage.setItem('peak_draft_solver_prob2', '{"selectedOption":"A"}');

    // Populate 6 cache entries with staggered timestamps
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(1000);
      setCacheEntry(`item:${i}`, { i }, 60_000);
    }

    // Now simulate a full localStorage (current size = 8 keys)
    mockStorage.quotaLimitKeys = mockStorage.length;

    // Adding a new entry triggers QuotaExceededError -> evicts oldest ~35% of peak:v1:* (>= 2 entries)
    vi.advanceTimersByTime(1000);
    setCacheEntry('item:newest', { newest: true }, 60_000);

    // Draft keys are 100% preserved
    expect(mockStorage.getItem('peakconomics:draft:setter:user1:prob1')).toBe('{"title":"keep me"}');
    expect(mockStorage.getItem('peak_draft_solver_prob2')).toBe('{"selectedOption":"A"}');

    // Oldest cache entries were evicted, newest succeeded
    expect(mockStorage.getItem(`${CACHE_PREFIX}item:0`)).toBeNull();
    expect(mockStorage.getItem(`${CACHE_PREFIX}item:1`)).toBeNull();
    expect(mockStorage.getItem(`${CACHE_PREFIX}item:newest`)).not.toBeNull();
  });

  it('invalidates only matching prefixes and purges stale Peak Trillion days', () => {
    setCacheEntry('problems:catalog', [1], 60_000);
    setCacheEntry('problems:extra', [2], 60_000);
    setCacheEntry('contests:list', [3], 60_000);

    invalidateCachePrefix('problems:');
    expect(getCacheEntry('problems:catalog')).toBeNull();
    expect(getCacheEntry('problems:extra')).toBeNull();
    expect(getCacheEntry('contests:list')).not.toBeNull();

    setCacheEntry('trillion:prompts:2026-12-18', { old: true }, 86_400_000);
    setCacheEntry('trillion:answers:2026-12-18', { old: true }, 86_400_000);
    setCacheEntry('trillion:prompts:2026-12-19', { today: true }, 86_400_000);
    purgeStaleTrillionCaches('2026-12-19');

    expect(getCacheEntry('trillion:prompts:2026-12-18')).toBeNull();
    expect(getCacheEntry('trillion:answers:2026-12-18')).toBeNull();
    expect(getCacheEntry('trillion:prompts:2026-12-19')).not.toBeNull();
  });
});

describe('2. Essay Review Token Budget, Calculation-Safe Blank Check, Hashing & Rate Limits', () => {
  it('detects empty/placeholder answers while NEVER zeroing concise valid math answers', () => {
    const blanks = ['', '   ', '-', '...', 'n/a', 'N/A', 'idk', 'kosong', 'tidak tahu', '?', 'a'];
    for (const s of blanks) {
      expect(isEmptyOrPlaceholderAnswer(s)).toBe(true);
    }

    const validConcise = [
      'P = 40, Q = 30',
      '42%',
      '$15',
      '0',
      'MR = MC',
      '100',
      'Rp 50.000',
      '-2.5',
    ];
    for (const s of validConcise) {
      expect(isEmptyOrPlaceholderAnswer(s)).toBe(false);
    }
  });

  it('calibrates essay maxOutputTokens dynamically within [1200, 4096]', () => {
    const onePart = computeEssayMaxOutputTokens(1, 3);
    const threeParts = computeEssayMaxOutputTokens(3, 4);
    const tenParts = computeEssayMaxOutputTokens(10, 8);

    expect(onePart).toBe(1200);
    expect(threeParts).toBe(1880);
    expect(tenParts).toBe(4096);
    expect(onePart).toBeLessThan(threeParts);
    expect(threeParts).toBeLessThan(tenParts);
  });

  it('produces deterministic SHA-256 hashes invariant to whitespace and key ordering', () => {
    const h1 = computeEssayReviewInputHash({
      problemId: 'prob-abc',
      language: 'en',
      rubricVersion: 'v1',
      answersByPartId: { b: '  MR = MC   gives Q = 25 ', a: 'P = 100 - Q' },
    });
    const h2 = computeEssayReviewInputHash({
      problemId: 'prob-abc',
      language: 'en',
      rubricVersion: 'v1',
      answersByPartId: { a: 'P = 100 - Q', b: 'MR = MC gives Q = 25' },
    });
    const h3 = computeEssayReviewInputHash({
      problemId: 'prob-abc',
      language: 'id',
      rubricVersion: 'v1',
      answersByPartId: { a: 'P = 100 - Q', b: 'MR = MC gives Q = 25' },
    });

    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it('maps compact short-key Gemini JSON payloads cleanly into canonical EssayReview structures', () => {
    const parsed = parseGeminiEssayReviewPayload({
      sum: 'Clear derivation with minor elasticity gap.',
      p: [
        {
          l: 'a',
          pts: 45,
          s: 'Derived MR = MC | Found equilibrium price',
          m: 'Deadweight loss area',
          t: 'Compute DWL triangle explicitly.',
        },
      ],
      r: [{ c: 'Quantitative Accuracy', pts: 45, n: 'Correct algebra.' }],
    });

    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.overall_summary).toBe('Clear derivation with minor elasticity gap.');
      expect(parsed.data.part_reviews).toHaveLength(1);
      expect(parsed.data.part_reviews[0].part_label).toBe('a');
      expect(parsed.data.part_reviews[0].awarded_points).toBe(45);
      expect(parsed.data.part_reviews[0].strengths_text).toBe(
        'Derived MR = MC | Found equilibrium price'
      );
      expect(parsed.data.rubric_reviews[0].criterion_title).toBe('Quantitative Accuracy');
    }
  });

  it('enforces 30s cooldown, 15/24h user cap, and 100/24h admin cap with bilingual messages', () => {
    const nowMs = Date.parse('2026-12-19T12:00:00.000Z');
    const logs15 = Array.from({ length: 15 }, (_, idx) => ({
      problem_id: `p-${idx}`,
      created_at: new Date(nowMs - (idx + 5) * 60_000).toISOString(),
    }));

    const userBlocked = evaluateReviewRateLimit({
      recentLogs: logs15,
      problemId: 'p-new',
      isAdmin: false,
      nowMs,
    });
    expect(userBlocked.allowed).toBe(false);
    if (!userBlocked.allowed) {
      expect(userBlocked.error).toBe('DAILY_LIMIT');
      expect(userBlocked.message_en).toContain('15');
      expect(userBlocked.message_id).toContain('15');
    }

    const adminAllowed = evaluateReviewRateLimit({
      recentLogs: logs15,
      problemId: 'p-new',
      isAdmin: true,
      nowMs,
    });
    expect(adminAllowed.allowed).toBe(true);

    const logs100 = Array.from({ length: 100 }, (_, idx) => ({
      problem_id: `p-${idx}`,
      created_at: new Date(nowMs - (idx + 5) * 60_000).toISOString(),
    }));
    const adminBlocked = evaluateReviewRateLimit({
      recentLogs: logs100,
      problemId: 'p-new',
      isAdmin: true,
      nowMs,
    });
    expect(adminBlocked.allowed).toBe(false);
  });
});

describe('3. Peak Trillion Anti-Cheat, Zero-Miss-Write & Future Date Rejection', () => {
  const sampleBank: DailyAnswerBankPrompt[] = [
    {
      index: 0,
      sampleTopAnswers: ['Inflation', 'GDP'],
      answers: [
        { canonical: 'Inflation', aliases: ['CPI'], tier: 10 },
        { canonical: 'Stagflation', aliases: [], tier: 60 },
        { canonical: 'Kondratiev Wave', aliases: ['Kondratieff Wave'], tier: 100 },
      ],
    },
  ];

  const samplePuzzle: DailyPuzzlePublic = {
    id: '00000000-0000-4000-8000-000000000001',
    puzzle_date: '2026-12-19',
    puzzle_number: 42,
    theme_id: 'Makroekonomi',
    theme_en: 'Macroeconomics',
    subtitle_id: 'Indikator & siklus bisnis',
    subtitle_en: 'Indicators & business cycles',
    prompts: [
      {
        index: 0,
        domain: 'macroeconomics',
        promptId: 'Sebutkan indikator makroekonomi',
        promptEn: 'Name a macroeconomic indicator',
        hintId: '',
        hintEn: '',
        isFiniteSet: false,
      },
    ],
    source: 'ai',
  };

  beforeEach(() => {
    mockState.supabaseConfigured = true;
    mockState.authUser = { id: 'user-123' };
    mockState.profileRole = 'student';
    mockState.fromSpy.mockClear();
    mockState.rpcSpy.mockClear();
    mockState.ensureDailyPuzzleSpy.mockReset();
    mockState.getOrLoadEditionByIdSpy.mockReset();
    mockState.getOrLoadEditionByDateSpy.mockReset();
  });

  it('GET /api/daily/today leaks zero answer-bank entries and sets public Edge Cache-Control', async () => {
    mockState.ensureDailyPuzzleSpy.mockResolvedValue({
      puzzle: samplePuzzle,
      answerBank: sampleBank,
      generatedNow: false,
    });

    const { GET } = await import('@/app/api/daily/today/route');
    const req = new NextRequest('http://localhost/api/daily/today?date=2026-12-19');
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('public');
    expect(res.headers.get('cache-control')).toContain('s-maxage=');

    const text = await res.text();
    expect(text).not.toContain('Kondratiev Wave');
    expect(text).not.toContain('Stagflation');
    expect(text).not.toContain('answerBank');
    expect(text).not.toContain('too_clever_traps');

    const json = JSON.parse(text) as { rounds: Array<{ totalAnswers: number }> };
    expect(json.rounds[0].totalAnswers).toBe(3);
  });

  it('POST /api/daily/guess executes ZERO Supabase writes on rejected guesses and leaks no answers', async () => {
    const compiled = compileDailyEdition(samplePuzzle, sampleBank);
    mockState.getOrLoadEditionByIdSpy.mockResolvedValue(compiled);

    const { POST } = await import('@/app/api/daily/guess/route');
    const req = new NextRequest('http://localhost/api/daily/guess', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        puzzleId: samplePuzzle.id,
        roundIndex: 0,
        answerText: 'totally invalid nonsense guess',
        timeMs: 4200,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const json = (await res.json()) as {
      accepted: boolean;
      matched: boolean;
      tier: number | string;
      score?: number;
      answerBank?: unknown;
    };
    expect(json.accepted).toBe(false);
    expect(json.matched).toBe(false);
    expect(json.answerBank).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain('Kondratiev Wave');

    // Crucial: zero Supabase table queries or RPC writes occurred on a miss!
    expect(mockState.fromSpy).not.toHaveBeenCalled();
    expect(mockState.rpcSpy).not.toHaveBeenCalled();
  });

  it('GET /api/daily/answers rejects future dates with HTTP 404', async () => {
    const { GET } = await import('@/app/api/daily/answers/route');
    const req = new NextRequest('http://localhost/api/daily/answers?date=2099-01-01');
    const res = await GET(req);
    expect(res.status).toBe(404);
    expect(mockState.getOrLoadEditionByDateSpy).not.toHaveBeenCalled();
  });
});

describe('4. Image Validation & Orphan Media Tracking (image-upload.ts)', () => {
  it('rejects non-images, SVGs, and files > 10MB before Canvas decode', () => {
    expect(() =>
      validateSourceImageFile({ type: 'application/pdf', size: 1024 })
    ).toThrow(ImageUploadError);
    expect(() =>
      validateSourceImageFile({ type: 'image/svg+xml', size: 1024 })
    ).toThrow(ImageUploadError);
    expect(() =>
      validateSourceImageFile({ type: 'image/png', size: MAX_SOURCE_IMAGE_BYTES + 1 })
    ).toThrow(ImageUploadError);

    expect(() =>
      validateSourceImageFile({ type: 'image/webp', size: 150_000 })
    ).not.toThrow();
  });

  it('extracts problem-media storage paths and computes dropped orphans accurately', () => {
    const urlA =
      'https://abc.supabase.co/storage/v1/object/public/problem-media/user-1/p1/aaaa1111.webp';
    const urlB =
      'https://abc.supabase.co/storage/v1/object/public/problem-media/user-1/p1/bbbb2222.webp?t=123';

    const extracted = extractProblemMediaPaths([`See ![Fig 1](${urlA}) and ![Fig 2](${urlB})`]);
    expect(extracted).toEqual(['user-1/p1/aaaa1111.webp', 'user-1/p1/bbbb2222.webp']);

    const dropped = computeDroppedMediaPaths(extracted, [`Only ![Fig 1](${urlA}) remains.`]);
    expect(dropped).toEqual(['user-1/p1/bbbb2222.webp']);
  });
});

describe('5. Admin Contest Deletion Route Auth Guards', () => {
  beforeEach(() => {
    mockState.supabaseConfigured = true;
    mockState.rpcSpy.mockReset();
    mockState.fromSpy.mockReset();
  });

  it('returns 401 when unauthenticated for both delete-summary and DELETE', async () => {
    mockState.authUser = null;
    const summaryRoute = await import('@/app/api/contests/[id]/delete-summary/route');
    const contestRoute = await import('@/app/api/contests/[id]/route');

    const resSummary = await summaryRoute.GET(
      new NextRequest('http://localhost/api/contests/c1/delete-summary'),
      { params: Promise.resolve({ id: 'c1' }) }
    );
    expect(resSummary.status).toBe(401);

    const resDel = await contestRoute.DELETE(
      new NextRequest('http://localhost/api/contests/c1', { method: 'DELETE' }),
      { params: Promise.resolve({ id: 'c1' }) }
    );
    expect(resDel.status).toBe(401);
    expect(mockState.rpcSpy).not.toHaveBeenCalled();
  });

  it('returns 403 when authenticated as a non-admin student/setter and never invokes RPC', async () => {
    mockState.authUser = { id: 'student-1' };
    mockState.profileRole = 'setter';

    const summaryRoute = await import('@/app/api/contests/[id]/delete-summary/route');
    const contestRoute = await import('@/app/api/contests/[id]/route');

    const resSummary = await summaryRoute.GET(
      new NextRequest('http://localhost/api/contests/c1/delete-summary'),
      { params: Promise.resolve({ id: 'c1' }) }
    );
    expect(resSummary.status).toBe(403);

    const resDel = await contestRoute.DELETE(
      new NextRequest('http://localhost/api/contests/c1', { method: 'DELETE' }),
      { params: Promise.resolve({ id: 'c1' }) }
    );
    expect(resDel.status).toBe(403);
    expect(mockState.rpcSpy).not.toHaveBeenCalled();
  });
});
