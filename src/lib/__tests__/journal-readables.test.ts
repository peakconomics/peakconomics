import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { validateAndNormalizePdfUrl } from '@/lib/pdf-url';
import {
  extractTocHeadings,
  slugifyReadableTitle,
  validateDiagramConfigSafe,
} from '@/lib/readables';
import { defaultDiagramConfig } from '@/lib/econ-models';
import {
  getOfflineReadable,
  getReadState,
  listOfflineReadables,
  MAX_OFFLINE_READABLES,
  MAX_SCROLL_SLUGS,
  putOfflineReadable,
  readScrollPosition,
  saveScrollPosition,
  toggleBookmark,
  toggleMarkedRead,
} from '@/lib/read-storage';

const mockGetUser = vi.fn();
const mockGetServiceClient = vi.fn();
const mockGetPublicClient = vi.fn();

vi.mock('@/lib/supabase/env', () => ({
  getSupabaseEnv: () => ({
    url: 'https://example.supabase.co',
    anonKey: 'anon-key',
    serviceKey: 'service-key',
    isConfigured: true,
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: mockGetUser,
    },
  }),
}));

vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => mockGetServiceClient(),
}));

vi.mock('@/lib/supabase/public', () => ({
  getPublicSupabaseClient: () => mockGetPublicClient(),
}));

import { GET as getReadables, POST as postReadable } from '@/app/api/readables/route';
import {
  PATCH as patchReadable,
  DELETE as deleteReadable,
} from '@/app/api/readables/[slug]/route';

const ADMIN_UUID = '11111111-1111-4111-8111-111111111111';
const USER_UUID = '22222222-2222-4222-8222-222222222222';
const READABLE_UUID = '44444444-4444-4444-8444-444444444444';

function makeRequest(url: string, init?: { method?: string; body?: unknown }) {
  return new NextRequest(url, {
    method: init?.method ?? 'GET',
    headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

function makeMockLocalStorage(options?: { maxBytes?: number }) {
  const store = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      if (options?.maxBytes !== undefined && value.length > options.maxBytes) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(key, value);
    },
  };
  return storage;
}

describe('validateAndNormalizePdfUrl', () => {
  it('normalizes Google Drive /file/d/.../view and /open?id= URLs into preview/view/download links', () => {
    const fileId = '1aBcDeFgHiJkLmNoPqRsTuVwXyZ012345';

    const shareRes = validateAndNormalizePdfUrl(
      `https://drive.google.com/file/d/${fileId}/view?usp=sharing`
    );
    expect(shareRes.valid).toBe(true);
    if (shareRes.valid) {
      expect(shareRes.provider).toBe('google_drive');
      expect(shareRes.fileId).toBe(fileId);
      expect(shareRes.embedUrl).toBe(`https://drive.google.com/file/d/${fileId}/preview`);
      expect(shareRes.openUrl).toBe(`https://drive.google.com/file/d/${fileId}/view`);
      expect(shareRes.downloadUrl).toBe(
        `https://drive.google.com/uc?export=download&id=${fileId}`
      );
    }

    const openRes = validateAndNormalizePdfUrl(
      `https://drive.google.com/open?id=${fileId}`
    );
    expect(openRes.valid).toBe(true);
    if (openRes.valid) {
      expect(openRes.provider).toBe('google_drive');
      expect(openRes.embedUrl).toBe(`https://drive.google.com/file/d/${fileId}/preview`);
      expect(openRes.downloadUrl).toBe(
        `https://drive.google.com/uc?export=download&id=${fileId}`
      );
    }
  });

  it('accepts Cloudflare R2 and direct HTTPS .pdf URLs cleanly', () => {
    const r2 = validateAndNormalizePdfUrl(
      'https://pub-abc123.r2.dev/notes/osn-micro-2026.pdf'
    );
    expect(r2.valid).toBe(true);
    if (r2.valid) {
      expect(r2.provider).toBe('cloudflare_r2');
      expect(r2.downloadUrl).toBe('https://pub-abc123.r2.dev/notes/osn-micro-2026.pdf');
    }

    const direct = validateAndNormalizePdfUrl(
      'https://www.imf.org/external/pubs/ft/fandd/basics/gdp.pdf'
    );
    expect(direct.valid).toBe(true);
    if (direct.valid) {
      expect(direct.provider).toBe('direct_https');
      expect(direct.downloadUrl).toBe(
        'https://www.imf.org/external/pubs/ft/fandd/basics/gdp.pdf'
      );
    }

    const directNoExt = validateAndNormalizePdfUrl('https://docs.example.org/view/report');
    expect(directNoExt.valid).toBe(true);
    if (directNoExt.valid) {
      expect(directNoExt.downloadUrl).toBeNull();
    }
  });

  it('rejects insecure schemes, private/loopback hosts, credentials, spaces, and >500 char URLs', () => {
    const blocked = [
      'http://example.com/a.pdf',
      'javascript:alert(1)',
      'data:application/pdf;base64,JVBERi0xLjQ=',
      'blob:https://example.com/1234',
      'https://localhost/a.pdf',
      'https://192.168.1.1/a.pdf',
      'https://127.0.0.1/a.pdf',
      'https://10.0.0.5/a.pdf',
      'https://172.16.0.1/a.pdf',
      'https://169.254.169.254/latest/meta-data',
      'https://0.0.0.0/a.pdf',
      'https://[::1]/a.pdf',
      'https://user:pass@example.com/a.pdf',
      'https://example.com/has space.pdf',
      `https://example.com/${'a'.repeat(500)}.pdf`,
    ];

    for (const candidate of blocked) {
      const res = validateAndNormalizePdfUrl(candidate);
      expect(res.valid, `Expected ${candidate} to be rejected`).toBe(false);
    }
  });
});

describe('read-storage.ts (Client-Only Reading State & LRU Offline Cache)', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
  });

  it('handles SSR (window === undefined) gracefully without throwing', () => {
    delete (globalThis as Record<string, unknown>).window;
    expect(getReadState()).toEqual({ bookmarks: [], readSlugs: [], scrollBySlug: {} });
    expect(toggleBookmark('elasticity-primer').bookmarks).toEqual(['elasticity-primer']);
    expect(readScrollPosition('elasticity-primer')).toBe(0);
    expect(getOfflineReadable('elasticity-primer')).toBeNull();
    expect(putOfflineReadable('elasticity-primer', '2026-12-25T00:00:00Z', { ok: true })).toHaveLength(1);
  });

  it('caps LRU offline cache at 15 entries and survives QuotaExceededError via oldest-half eviction', () => {
    const mockStorage = makeMockLocalStorage();
    (globalThis as Record<string, unknown>).window = { localStorage: mockStorage };

    for (let i = 1; i <= 20; i++) {
      putOfflineReadable(`slug-${i}`, '2026-12-25T00:00:00Z', { idx: i });
    }

    const cached = listOfflineReadables<{ idx: number }>();
    expect(cached).toHaveLength(MAX_OFFLINE_READABLES);
    expect(cached[0].slug).toBe('slug-20');
    expect(cached[cached.length - 1].slug).toBe('slug-6');
    expect(getOfflineReadable('slug-1')).toBeNull();

    // Test QuotaExceededError eviction
    const constrainedStorage = makeMockLocalStorage({ maxBytes: 420 });
    (globalThis as Record<string, unknown>).window = { localStorage: constrainedStorage };

    for (let i = 1; i <= 8; i++) {
      putOfflineReadable(`q-${i}`, '2026-12-25T00:00:00Z', { payload: 'x'.repeat(60) });
    }
    const survived = listOfflineReadables<{ payload: string }>();
    expect(survived.length).toBeGreaterThanOrEqual(1);
    expect(survived.length).toBeLessThan(8);
    expect(survived[0].slug).toBe('q-8');
  });

  it('persists bookmarks, marked-read toggles, and caps scrollBySlug at 30 entries', () => {
    const mockStorage = makeMockLocalStorage();
    (globalThis as Record<string, unknown>).window = { localStorage: mockStorage };

    toggleBookmark('gdp-notes');
    toggleMarkedRead('gdp-notes');
    expect(getReadState().bookmarks).toContain('gdp-notes');
    expect(getReadState().readSlugs).toContain('gdp-notes');

    toggleBookmark('gdp-notes');
    expect(getReadState().bookmarks).not.toContain('gdp-notes');

    for (let i = 1; i <= 35; i++) {
      saveScrollPosition(`art-${i}`, i * 100);
    }
    const scrollKeys = Object.keys(getReadState().scrollBySlug);
    expect(scrollKeys).toHaveLength(MAX_SCROLL_SLUGS);
    expect(readScrollPosition('art-35')).toBe(3500);
    expect(readScrollPosition('art-1')).toBe(0);
  });
});

describe('TOC Heading Extraction & Diagram Validation', () => {
  it('extracts ## and ### headings outside code fences with deduplicated IDs', () => {
    const md = [
      '## Elasticity Basics',
      'Text here',
      '```md',
      '## Not A Real Heading',
      '```',
      '### Formula',
      '## Elasticity Basics',
    ].join('\n');

    const headings = extractTocHeadings(md);
    expect(headings).toEqual([
      { id: 'elasticity-basics', level: 2, text: 'Elasticity Basics' },
      { id: 'formula', level: 3, text: 'Formula' },
      { id: 'elasticity-basics-2', level: 2, text: 'Elasticity Basics' },
    ]);
    expect(slugifyReadableTitle('IS-LM & Monetary Policy (2026)!')).toBe(
      'is-lm-monetary-policy-2026'
    );
  });

  it('validates canonical diagram configs and safely skips invalid or oversized JSON', () => {
    const valid = defaultDiagramConfig('supply-demand');
    expect(validateDiagramConfigSafe(valid)).not.toBeNull();
    expect(validateDiagramConfigSafe({ model: 'not-a-model' })).toBeNull();
    expect(
      validateDiagramConfigSafe({
        ...valid,
        captionEn: 'x'.repeat(20_000),
      })
    ).toBeNull();
  });
});

describe('Readables API Authorization, Slim Projection & Validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /api/readables (guest) sets public Edge Cache-Control and strips body/diagram/external_url', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const slimRow = {
      id: READABLE_UUID,
      slug: 'elasticity-primer',
      content_type: 'guide',
      title_id: 'Dasar Elastisitas',
      title_en: 'Elasticity Primer',
      excerpt_id: 'Ringkasan elastisitas.',
      excerpt_en: 'Elasticity overview.',
      domain: 'microeconomics',
      reading_minutes: 6,
      source_label: 'Peakconomics',
      file_meta: null,
      author_display: 'Editorial',
      is_featured: true,
      is_published: true,
      published_at: '2026-12-25T08:00:00.000Z',
      updated_at: '2026-12-25T08:00:00.000Z',
    };

    const mockClient = {
      from: () => ({
        select: () => ({
          order: () => ({
            order: () => ({
              limit: () => ({
                eq: async () => ({ data: [slimRow], error: null }),
              }),
            }),
          }),
          eq: () => ({
            order: () => ({
              order: () => ({
                limit: async () => ({ data: [slimRow], error: null }),
              }),
            }),
          }),
        }),
      }),
    };
    mockGetServiceClient.mockReturnValue(mockClient);

    const listRes = await getReadables(makeRequest('http://localhost/api/readables'));
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get('cache-control')).toBe(
      'public, s-maxage=300, stale-while-revalidate=3600'
    );
    const listJson = (await listRes.json()) as { items: Array<Record<string, unknown>> };
    expect(listJson.items).toHaveLength(1);
    expect(listJson.items[0]).not.toHaveProperty('body_id');
    expect(listJson.items[0]).not.toHaveProperty('body_en');
    expect(listJson.items[0]).not.toHaveProperty('diagram_config');
    expect(listJson.items[0]).not.toHaveProperty('related_problem_codes');
    expect(listJson.items[0]).not.toHaveProperty('external_url');

    const featuredRes = await getReadables(
      makeRequest('http://localhost/api/readables?featured=1')
    );
    expect(featuredRes.status).toBe(200);
    const featuredJson = (await featuredRes.json()) as { item: Record<string, unknown> };
    expect(featuredJson.item.slug).toBe('elasticity-primer');
    expect(featuredJson.item).not.toHaveProperty('body_en');
  });

  it('rejects unauthenticated (401) and non-admin (403) writes on POST, PATCH, and DELETE', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });

    expect(
      (
        await postReadable(
          makeRequest('http://localhost/api/readables', { method: 'POST', body: {} })
        )
      ).status
    ).toBe(401);

    expect(
      (
        await patchReadable(
          makeRequest('http://localhost/api/readables/elasticity-primer', {
            method: 'PATCH',
            body: { is_featured: true },
          }),
          { params: Promise.resolve({ slug: 'elasticity-primer' }) }
        )
      ).status
    ).toBe(401);

    expect(
      (
        await deleteReadable(
          makeRequest('http://localhost/api/readables/elasticity-primer', {
            method: 'DELETE',
          }),
          { params: Promise.resolve({ slug: 'elasticity-primer' }) }
        )
      ).status
    ).toBe(401);

    // Authenticated non-admin -> 403
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_UUID } } });
    mockGetServiceClient.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { role: 'student' }, error: null }),
          }),
        }),
      }),
    });

    expect(
      (
        await postReadable(
          makeRequest('http://localhost/api/readables', { method: 'POST', body: {} })
        )
      ).status
    ).toBe(403);
  });

  it('returns 400 for reserved slug "new" and private CNT- problem codes in related_problem_codes', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: ADMIN_UUID } } });
    mockGetServiceClient.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { role: 'admin' }, error: null }),
          }),
        }),
      }),
    });

    const reservedRes = await postReadable(
      makeRequest('http://localhost/api/readables', {
        method: 'POST',
        body: {
          slug: 'new',
          content_type: 'article',
          title_id: 'Judul',
          title_en: 'Title',
          excerpt_id: 'Ringkasan',
          excerpt_en: 'Excerpt',
          domain: 'microeconomics',
        },
      })
    );
    expect(reservedRes.status).toBe(400);
    expect(((await reservedRes.json()) as { error: string }).error).toBe('SLUG_RESERVED');

    const privateCodeRes = await postReadable(
      makeRequest('http://localhost/api/readables', {
        method: 'POST',
        body: {
          slug: 'macro-notes',
          content_type: 'guide',
          title_id: 'Catatan Makro',
          title_en: 'Macro Notes',
          excerpt_id: 'Ringkasan makro',
          excerpt_en: 'Macro overview',
          domain: 'macroeconomics',
          related_problem_codes: ['CNT-2026-01'],
        },
      })
    );
    expect(privateCodeRes.status).toBe(400);
    expect(((await privateCodeRes.json()) as { error: string }).error).toBe(
      'PRIVATE_PROBLEM_CODE_FORBIDDEN'
    );
  });
});
