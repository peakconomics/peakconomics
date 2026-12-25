/**
 * Strictly client-side reading state and offline article LRU cache (`localStorage`).
 * Zero database writes, SSR-safe (`typeof window === 'undefined'`), and resilient to
 * `QuotaExceededError` or disabled private-browsing storage.
 */

export const READ_STATE_STORAGE_KEY = 'peakconomics:read-state:v1';
export const READ_CACHE_STORAGE_KEY = 'peakconomics:read-cache:v1';

export const MAX_SCROLL_SLUGS = 30;
export const MAX_OFFLINE_READABLES = 15;

export interface ReadState {
  bookmarks: string[];
  readSlugs: string[];
  scrollBySlug: Record<string, number>;
}

export interface OfflineReadableCacheEntry<T = unknown> {
  slug: string;
  updatedAt: string;
  cachedAt: number;
  data: T;
}

const EMPTY_READ_STATE: ReadState = {
  bookmarks: [],
  readSlugs: [],
  scrollBySlug: {},
};

function getStorageSafe(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

function sanitizeSlugList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const slug = entry.trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

function sanitizeScrollMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  const entries = Object.entries(raw as Record<string, unknown>);
  for (const [slug, val] of entries.slice(-MAX_SCROLL_SLUGS)) {
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      out[slug] = Math.round(val);
    }
  }
  return out;
}

export function getReadState(): ReadState {
  const storage = getStorageSafe();
  if (!storage) return { bookmarks: [], readSlugs: [], scrollBySlug: {} };

  try {
    const raw = storage.getItem(READ_STATE_STORAGE_KEY);
    if (!raw) return { bookmarks: [], readSlugs: [], scrollBySlug: {} };
    const parsed = JSON.parse(raw) as Partial<ReadState>;
    return {
      bookmarks: sanitizeSlugList(parsed?.bookmarks),
      readSlugs: sanitizeSlugList(parsed?.readSlugs),
      scrollBySlug: sanitizeScrollMap(parsed?.scrollBySlug),
    };
  } catch {
    return { ...EMPTY_READ_STATE, bookmarks: [], readSlugs: [], scrollBySlug: {} };
  }
}

function writeReadState(state: ReadState): void {
  const storage = getStorageSafe();
  if (!storage) return;
  try {
    storage.setItem(READ_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Fail silently if storage is blocked or full
  }
}

export function toggleBookmark(slug: string): ReadState {
  const clean = slug.trim();
  const state = getReadState();
  if (!clean) return state;

  const exists = state.bookmarks.includes(clean);
  const nextBookmarks = exists
    ? state.bookmarks.filter((s) => s !== clean)
    : [clean, ...state.bookmarks];

  const next: ReadState = { ...state, bookmarks: nextBookmarks };
  writeReadState(next);
  return next;
}

export function toggleMarkedRead(slug: string): ReadState {
  const clean = slug.trim();
  const state = getReadState();
  if (!clean) return state;

  const exists = state.readSlugs.includes(clean);
  const nextReadSlugs = exists
    ? state.readSlugs.filter((s) => s !== clean)
    : [clean, ...state.readSlugs];

  const next: ReadState = { ...state, readSlugs: nextReadSlugs };
  writeReadState(next);
  return next;
}

export function saveScrollPosition(slug: string, scrollY: number): ReadState {
  const clean = slug.trim();
  const state = getReadState();
  if (!clean || !Number.isFinite(scrollY) || scrollY < 0) return state;

  // Delete and re-insert to preserve insertion order for 30-slug cap
  const nextMap: Record<string, number> = { ...state.scrollBySlug };
  delete nextMap[clean];
  nextMap[clean] = Math.round(scrollY);

  const keys = Object.keys(nextMap);
  if (keys.length > MAX_SCROLL_SLUGS) {
    const excess = keys.length - MAX_SCROLL_SLUGS;
    for (let i = 0; i < excess; i++) {
      delete nextMap[keys[i]];
    }
  }

  const next: ReadState = { ...state, scrollBySlug: nextMap };
  writeReadState(next);
  return next;
}

export function readScrollPosition(slug: string): number {
  const clean = slug.trim();
  if (!clean) return 0;
  const state = getReadState();
  const val = state.scrollBySlug[clean];
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : 0;
}

function readOfflineCacheArray<T>(): OfflineReadableCacheEntry<T>[] {
  const storage = getStorageSafe();
  if (!storage) return [];
  try {
    const raw = storage.getItem(READ_CACHE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfflineReadableCacheEntry<T> =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof (item as OfflineReadableCacheEntry).slug === 'string' &&
            typeof (item as OfflineReadableCacheEntry).updatedAt === 'string' &&
            typeof (item as OfflineReadableCacheEntry).cachedAt === 'number' &&
            'data' in item
        )
    );
  } catch {
    return [];
  }
}

export function getOfflineReadable<T>(slug: string): OfflineReadableCacheEntry<T> | null {
  const clean = slug.trim();
  if (!clean) return null;
  const list = readOfflineCacheArray<T>();
  const found = list.find((entry) => entry.slug === clean);
  return found ?? null;
}

export function listOfflineReadables<T>(): OfflineReadableCacheEntry<T>[] {
  return readOfflineCacheArray<T>();
}

/**
 * Stores an opened published readable in the client-side LRU cache (max 15 items).
 * On `QuotaExceededError`, iteratively evicts the oldest half until `setItem` succeeds.
 */
export function putOfflineReadable<T>(
  slug: string,
  updatedAt: string,
  data: T,
  nowMs: number = Date.now()
): OfflineReadableCacheEntry<T>[] {
  const clean = slug.trim();
  if (!clean) return readOfflineCacheArray<T>();

  const existing = readOfflineCacheArray<T>().filter((entry) => entry.slug !== clean);
  let next: OfflineReadableCacheEntry<T>[] = [
    { slug: clean, updatedAt, cachedAt: nowMs, data },
    ...existing,
  ].slice(0, MAX_OFFLINE_READABLES);

  const storage = getStorageSafe();
  if (!storage) return next;

  while (next.length > 0) {
    try {
      storage.setItem(READ_CACHE_STORAGE_KEY, JSON.stringify(next));
      return next;
    } catch (err) {
      if (!isQuotaError(err)) {
        return next;
      }
      if (next.length === 1) {
        // Even a single entry doesn't fit — clear cache gracefully and exit
        try {
          storage.removeItem(READ_CACHE_STORAGE_KEY);
        } catch {
          // ignore
        }
        return [];
      }
      const keepCount = Math.max(1, Math.floor(next.length / 2));
      next = next.slice(0, keepCount);
    }
  }

  return next;
}

export function removeOfflineReadable(slug: string): void {
  const clean = slug.trim();
  if (!clean) return;
  const storage = getStorageSafe();
  if (!storage) return;
  const remaining = readOfflineCacheArray<unknown>().filter((e) => e.slug !== clean);
  try {
    storage.setItem(READ_CACHE_STORAGE_KEY, JSON.stringify(remaining));
  } catch {
    // ignore
  }
}
