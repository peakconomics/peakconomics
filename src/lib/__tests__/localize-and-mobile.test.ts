import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  isMissingOrCodePlaceholder,
  matchesBilingualProblemSearch,
  resolveLocalizedField,
  resolveLocalizedTitle,
  resolveProblemRowTitle,
  sanitizeProblemTitlePair,
} from '@/lib/localize';
import {
  DEFAULT_SITE_URL,
  getAuthRedirectUrl,
  getSiteHostname,
  getSiteUrl,
} from '@/lib/site-config';
import { CACHE_PREFIX, CACHE_VERSION, cleanupObsoleteCacheEntries } from '@/lib/client-cache';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

describe('localize.ts — Cross-language title fallback & code-placeholder guard', () => {
  it('treats null, empty, whitespace, and exact code matches (alphanumeric & decimal) as missing', () => {
    expect(isMissingOrCodePlaceholder(null, 'PKO-5740')).toBe(true);
    expect(isMissingOrCodePlaceholder(undefined, 'PKO-5740')).toBe(true);
    expect(isMissingOrCodePlaceholder('', 'PKO-5740')).toBe(true);
    expect(isMissingOrCodePlaceholder('   ', 'PKO-5740')).toBe(true);
    expect(isMissingOrCodePlaceholder('PKO-5740', 'PKO-5740')).toBe(true);
    expect(isMissingOrCodePlaceholder('pko-axel', 'PKO-AXEL')).toBe(true);
    expect(isMissingOrCodePlaceholder('  PKO-0.0000034  ', 'PKO-0.0000034')).toBe(true);
    expect(isMissingOrCodePlaceholder('Tariff Incidence', 'PKO-5740')).toBe(false);
    expect(isMissingOrCodePlaceholder('PKO-5740 Tariff Analysis', 'PKO-5740')).toBe(false);
  });

  it('falls back to English title when Indonesian title is null, empty, or code placeholder', () => {
    expect(
      resolveLocalizedTitle({ title_id: null, title_en: 'Tariff Incidence', code: 'PKO-5740' }, 'id')
    ).toEqual({ text: 'Tariff Incidence', isFallback: true, sourceLang: 'en' });

    expect(
      resolveLocalizedTitle({ title_id: '   ', title_en: 'Tariff Incidence', code: 'PKO-5740' }, 'id')
    ).toEqual({ text: 'Tariff Incidence', isFallback: true, sourceLang: 'en' });

    expect(
      resolveLocalizedTitle({ title_id: 'PKO-5740', title_en: 'Tariff Incidence', code: 'PKO-5740' }, 'id')
    ).toEqual({ text: 'Tariff Incidence', isFallback: true, sourceLang: 'en' });

    expect(
      resolveLocalizedTitle({ title_id: 'pko-axel', title_en: 'Market Failure', code: 'PKO-AXEL' }, 'id')
    ).toEqual({ text: 'Market Failure', isFallback: true, sourceLang: 'en' });

    expect(
      resolveLocalizedTitle(
        { title_id: 'PKO-0.0000034', title_en: 'Marginal Utility', code: 'PKO-0.0000034' },
        'id'
      )
    ).toEqual({ text: 'Marginal Utility', isFallback: true, sourceLang: 'en' });
  });

  it('falls back to Indonesian title when English title is missing in EN mode', () => {
    expect(
      resolveLocalizedTitle(
        { title_id: 'Kebijakan Moneter', title_en: '', code: 'PKO-101' },
        'en'
      )
    ).toEqual({ text: 'Kebijakan Moneter', isFallback: true, sourceLang: 'id' });
  });

  it('returns the problem code with isFallback:false when both languages are blank or code placeholders', () => {
    expect(
      resolveLocalizedTitle({ title_id: 'PKO-101', title_en: '   ', code: 'PKO-101' }, 'id')
    ).toEqual({ text: 'PKO-101', isFallback: false, sourceLang: null });
  });

  it('returns the native language title with isFallback:false when both languages exist', () => {
    expect(
      resolveLocalizedTitle(
        { title_id: 'Kebijakan Moneter', title_en: 'Monetary Policy', code: 'PKO-101' },
        'id'
      )
    ).toEqual({ text: 'Kebijakan Moneter', isFallback: false, sourceLang: 'id' });

    expect(
      resolveLocalizedTitle(
        { title_id: 'Kebijakan Moneter', title_en: 'Monetary Policy', code: 'PKO-101' },
        'en'
      )
    ).toEqual({ text: 'Monetary Policy', isFallback: false, sourceLang: 'en' });
  });

  it('resolves statements JSONB rows cleanly via resolveProblemRowTitle', () => {
    const row = {
      code: 'PKO-0.0000034',
      statements: {
        id: { title: 'PKO-0.0000034' },
        en: { title: 'Consumer Surplus Under Price Ceiling' },
      },
    };
    expect(resolveProblemRowTitle(row, 'id')).toEqual({
      text: 'Consumer Surplus Under Price Ceiling',
      isFallback: true,
      sourceLang: 'en',
    });
  });

  it('resolves non-title prose fields without comparing against code', () => {
    expect(
      resolveLocalizedField('', 'English summary text', 'Fallback', { primaryLang: 'id' })
    ).toEqual({ text: 'English summary text', isFallback: true, sourceLang: 'en' });
  });

  it('matches bilingual search across code, title_id, and title_en simultaneously', () => {
    const problem = {
      code: 'PKO-0.0000034',
      statements: {
        id: { title: '' },
        en: { title: 'Ricardian Comparative Advantage' },
      },
    };

    expect(matchesBilingualProblemSearch(problem, '')).toBe(true);
    expect(matchesBilingualProblemSearch(problem, 'ricardian')).toBe(true);
    expect(matchesBilingualProblemSearch(problem, '0.0000034')).toBe(true);
    expect(matchesBilingualProblemSearch(problem, 'PKO-0.0000034')).toBe(true);
    expect(matchesBilingualProblemSearch(problem, 'inflation')).toBe(false);

    const idOnlyProblem = {
      code: 'PKO-AXEL',
      title_id: 'Elastisitas Permintaan Silang',
      title_en: '',
    };
    expect(matchesBilingualProblemSearch(idOnlyProblem, 'elastisitas')).toBe(true);
    expect(matchesBilingualProblemSearch(idOnlyProblem, 'axel')).toBe(true);
  });

  it('sanitizes Setter title pairs without cross-copying or storing code placeholders', () => {
    expect(sanitizeProblemTitlePair('PKO-5740', 'Tariff Incidence', 'PKO-5740')).toEqual({
      valid: true,
      title_id: null,
      title_en: 'Tariff Incidence',
    });

    expect(sanitizeProblemTitlePair('  Keseimbangan Pasar  ', 'pko-axel', 'PKO-AXEL')).toEqual({
      valid: true,
      title_id: 'Keseimbangan Pasar',
      title_en: null,
    });

    const invalid = sanitizeProblemTitlePair('PKO-0.0000034', '   ', 'PKO-0.0000034');
    expect(invalid.valid).toBe(false);
    if (!invalid.valid) {
      expect(invalid.error).toBe('TITLE_REQUIRED');
    }
  });
});

describe('site-config.ts — Canonical peakconomics.my.id domain helpers', () => {
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;

  afterEach(() => {
    if (originalSiteUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SITE_URL;
    } else {
      process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
    }
  });

  it('defaults to https://peakconomics.my.id and peakconomics.my.id when env is unset', () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    expect(DEFAULT_SITE_URL).toBe('https://peakconomics.my.id');
    expect(getSiteUrl()).toBe('https://peakconomics.my.id');
    expect(getSiteHostname()).toBe('peakconomics.my.id');
    expect(getSiteUrl()).not.toContain('vercel.app');
  });

  it('honors NEXT_PUBLIC_SITE_URL and strips trailing slashes', () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://peakconomics.my.id///';
    expect(getSiteUrl()).toBe('https://peakconomics.my.id');
    expect(getSiteHostname()).toBe('peakconomics.my.id');
  });

  it('builds safe OAuth callback redirect URLs on canonical domain and rejects open redirects', () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    expect(getAuthRedirectUrl('/auth/callback?next=%2Fproblems')).toBe(
      'https://peakconomics.my.id/auth/callback?next=%2Fproblems'
    );
    expect(getAuthRedirectUrl('//evil.example/steal')).toBe(
      'https://peakconomics.my.id/'
    );
    expect(getAuthRedirectUrl('https://evil.example')).toBe(
      'https://peakconomics.my.id/'
    );
  });
});

describe('client-cache.ts — Cache v2 bump & obsolete peak:v1:* cleanup', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    (globalThis as { window?: unknown }).window = { localStorage: storage };
  });

  afterEach(() => {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it('uses peak:v3: prefix and removes peak:v1:* & peak:v2:* keys while preserving drafts, sync queues, and preferences', () => {
    expect(CACHE_VERSION).toBe(3);
    expect(CACHE_PREFIX).toBe('peak:v3:');

    storage.setItem('peak:v1:problems:catalog', '{"stale":true}');
    storage.setItem('peak:v1:rankings:competitive:all:p0:s25', '{"stale":true}');
    storage.setItem('peak:v2:problems:catalog', '{"staleLeak":true}');
    storage.setItem('peak:v3:problems:catalog', '{"fresh":true}');
    storage.setItem('peakconomics:draft:user1:prob1', '{"selected":"A"}');
    storage.setItem('peakconomics:contest-sync-queue:u1:c1', '{"p1":{"problemId":"p1","answer":"A","updatedAt":1}}');
    storage.setItem('peakconomics:contest-pending-submit:u1:c1', '{"contestId":"c1"}');
    storage.setItem('peakconomics:problems:pageSize', '25');
    storage.setItem('peakconomics:reader:fontSize', 'md');
    storage.setItem('peakconomics:read-state:v1', '{"slug":true}');
    storage.setItem('peakconomics:read-cache:v1', '{"items":[]}');
    storage.setItem('sb-project-auth-token', '{"access_token":"ok"}');

    const removed = cleanupObsoleteCacheEntries();
    expect(removed).toBe(3);

    expect(storage.getItem('peak:v1:problems:catalog')).toBeNull();
    expect(storage.getItem('peak:v1:rankings:competitive:all:p0:s25')).toBeNull();
    expect(storage.getItem('peak:v2:problems:catalog')).toBeNull();
    expect(storage.getItem('peak:v3:problems:catalog')).toBe('{"fresh":true}');
    expect(storage.getItem('peakconomics:draft:user1:prob1')).toBe('{"selected":"A"}');
    expect(storage.getItem('peakconomics:contest-sync-queue:u1:c1')).toContain('"answer":"A"');
    expect(storage.getItem('peakconomics:contest-pending-submit:u1:c1')).toBe('{"contestId":"c1"}');
    expect(storage.getItem('peakconomics:problems:pageSize')).toBe('25');
    expect(storage.getItem('peakconomics:reader:fontSize')).toBe('md');
    expect(storage.getItem('peakconomics:read-state:v1')).toBe('{"slug":true}');
    expect(storage.getItem('peakconomics:read-cache:v1')).toBe('{"items":[]}');
    expect(storage.getItem('sb-project-auth-token')).toBe('{"access_token":"ok"}');
  });
});
