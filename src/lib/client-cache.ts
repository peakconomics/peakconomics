'use client';

/**
 * Typed dual-layer client cache (in-memory Map + localStorage) with SWR
 * revalidation, in-flight request deduplication, and safe LRU quota eviction.
 *
 * All cache entries live strictly under `peak:v2:*` so user draft keys
 * (`peakconomics:draft:*`, `peak_draft_*`), reader preferences, and offline
 * reading caches (`peakconomics:read-*`) are NEVER touched or evicted.
 */

export const CACHE_PREFIX = 'peak:v3:';
export const OBSOLETE_CACHE_PREFIXES = ['peak:v1:', 'peak:v2:'] as const;
export const CACHE_VERSION = 3 as const;

export interface CacheEnvelope<T> {
  v: 3;
  data: T;
  cachedAt: number;
  expiresAt: number;
  lastAccessedAt: number;
  etag?: string;
}

export interface CacheReadResult<T> {
  data: T;
  isStale: boolean;
  etag?: string;
}

const memoryStore = new Map<string, CacheEnvelope<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();
let obsoleteCleanupRan = false;

function fullStorageKey(key: string): string {
  return `${CACHE_PREFIX}${key}`;
}

function getStorageSafe(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * One-time SSR-safe cleanup deleting strictly obsolete `peak:v1:*` keys.
 * NEVER touches Supabase auth keys, `peakconomics:draft:*`,
 * `peakconomics:problems:pageSize`, `peakconomics:reader:fontSize`,
 * `peakconomics:read-state:v1`, or `peakconomics:read-cache:v1`.
 */
export function cleanupObsoleteCacheEntries(): number {
  const storage = getStorageSafe();
  if (!storage) return 0;

  let removed = 0;
  try {
    const toDelete: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k) continue;
      if (OBSOLETE_CACHE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
        toDelete.push(k);
      }
    }
    for (const k of toDelete) {
      storage.removeItem(k);
      removed += 1;
    }
  } catch {
    // Fail silently if storage is blocked
  }
  return removed;
}

function ensureObsoleteCacheCleaned(): void {
  if (obsoleteCleanupRan || typeof window === 'undefined') return;
  obsoleteCleanupRan = true;
  cleanupObsoleteCacheEntries();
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

function parseEnvelope<T>(raw: string | null): CacheEnvelope<T> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CacheEnvelope<T>>;
    if (
      parsed &&
      parsed.v === CACHE_VERSION &&
      'data' in parsed &&
      typeof parsed.cachedAt === 'number' &&
      typeof parsed.expiresAt === 'number'
    ) {
      return {
        v: CACHE_VERSION,
        data: parsed.data as T,
        cachedAt: parsed.cachedAt,
        expiresAt: parsed.expiresAt,
        lastAccessedAt:
          typeof parsed.lastAccessedAt === 'number' ? parsed.lastAccessedAt : parsed.cachedAt,
        etag: typeof parsed.etag === 'string' ? parsed.etag : undefined,
      };
    }
  } catch {
    // ignore corrupt JSON
  }
  return null;
}

/**
 * Evicts the oldest 35% (minimum 1 entry) of `peak:v1:*` entries sorted by
 * `lastAccessedAt` ascending. NEVER touches keys outside `peak:v1:*`.
 */
function evictOldestCacheEntries(storage: Storage): number {
  const candidates: Array<{ storageKey: string; lastAccessedAt: number }> = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || !k.startsWith(CACHE_PREFIX)) continue;
      const env = parseEnvelope<unknown>(storage.getItem(k));
      candidates.push({
        storageKey: k,
        lastAccessedAt: env?.lastAccessedAt ?? 0,
      });
    }
  } catch {
    return 0;
  }

  if (candidates.length === 0) return 0;
  candidates.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);

  const evictCount = Math.max(1, Math.ceil(candidates.length * 0.35));
  let removed = 0;
  for (let i = 0; i < evictCount && i < candidates.length; i++) {
    const k = candidates[i].storageKey;
    try {
      storage.removeItem(k);
      memoryStore.delete(k.slice(CACHE_PREFIX.length));
      removed += 1;
    } catch {
      // ignore individual removal failure
    }
  }
  return removed;
}

export function getCacheEntry<T>(key: string, nowMs: number = Date.now()): CacheReadResult<T> | null {
  ensureObsoleteCacheCleaned();
  const memHit = memoryStore.get(key) as CacheEnvelope<T> | undefined;
  if (memHit) {
    memHit.lastAccessedAt = nowMs;
    return {
      data: memHit.data,
      isStale: nowMs >= memHit.expiresAt,
      etag: memHit.etag,
    };
  }

  const storage = getStorageSafe();
  if (!storage) return null;

  try {
    const raw = storage.getItem(fullStorageKey(key));
    const parsed = parseEnvelope<T>(raw);
    if (!parsed) return null;

    parsed.lastAccessedAt = nowMs;
    memoryStore.set(key, parsed);
    try {
      storage.setItem(fullStorageKey(key), JSON.stringify(parsed));
    } catch {
      // non-fatal touch failure
    }

    return {
      data: parsed.data,
      isStale: nowMs >= parsed.expiresAt,
      etag: parsed.etag,
    };
  } catch {
    return null;
  }
}

export function setCacheEntry<T>(
  key: string,
  data: T,
  ttlMs: number,
  etag?: string,
  nowMs: number = Date.now()
): void {
  ensureObsoleteCacheCleaned();
  const safeTtl = Math.max(0, Number.isFinite(ttlMs) ? ttlMs : 0);
  const envelope: CacheEnvelope<T> = {
    v: CACHE_VERSION,
    data,
    cachedAt: nowMs,
    expiresAt: nowMs + safeTtl,
    lastAccessedAt: nowMs,
    ...(etag ? { etag } : {}),
  };

  memoryStore.set(key, envelope);

  const storage = getStorageSafe();
  if (!storage) return;

  const serialized = JSON.stringify(envelope);
  const targetKey = fullStorageKey(key);

  try {
    storage.setItem(targetKey, serialized);
  } catch (err) {
    if (isQuotaError(err)) {
      const evicted = evictOldestCacheEntries(storage);
      if (evicted > 0) {
        try {
          storage.setItem(targetKey, serialized);
        } catch {
          // Keep value safely in memoryStore without throwing unhandled error
        }
      }
    }
  }
}

export function invalidateCacheKey(key: string): void {
  memoryStore.delete(key);
  inFlightRequests.delete(key);
  const storage = getStorageSafe();
  if (!storage) return;
  try {
    storage.removeItem(fullStorageKey(key));
  } catch {
    // ignore
  }
}

export function invalidateCachePrefix(prefix: string): void {
  for (const key of [...memoryStore.keys()]) {
    if (key.startsWith(prefix)) {
      memoryStore.delete(key);
    }
  }
  for (const key of [...inFlightRequests.keys()]) {
    if (key.startsWith(prefix)) {
      inFlightRequests.delete(key);
    }
  }

  const storage = getStorageSafe();
  if (!storage) return;

  const fullPrefix = fullStorageKey(prefix);
  const toDelete: string[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(fullPrefix)) {
        toDelete.push(k);
      }
    }
    for (const k of toDelete) {
      storage.removeItem(k);
    }
  } catch {
    // ignore
  }
}

/**
 * Purges Peak Trillion cache entries (`trillion:*`) from previous calendar dates
 * while keeping today's edition keys intact.
 */
export function purgeStaleTrillionCaches(todayDateStr: string): void {
  const keepPrompts = `trillion:prompts:${todayDateStr}`;
  const keepAnswers = `trillion:answers:${todayDateStr}`;

  for (const key of [...memoryStore.keys()]) {
    if (key.startsWith('trillion:') && key !== keepPrompts && key !== keepAnswers) {
      memoryStore.delete(key);
    }
  }

  const storage = getStorageSafe();
  if (!storage) return;

  const fullTrillionPrefix = fullStorageKey('trillion:');
  const keepFullPrompts = fullStorageKey(keepPrompts);
  const keepFullAnswers = fullStorageKey(keepAnswers);
  const toDelete: string[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (
        k &&
        k.startsWith(fullTrillionPrefix) &&
        k !== keepFullPrompts &&
        k !== keepFullAnswers
      ) {
        toDelete.push(k);
      }
    }
    for (const k of toDelete) {
      storage.removeItem(k);
    }
  } catch {
    // ignore
  }
}

/** Clears in-memory cache state (useful in unit tests). */
export function resetMemoryCacheForTests(): void {
  memoryStore.clear();
  inFlightRequests.clear();
  obsoleteCleanupRan = false;
}

function runDeduplicated<T>(key: string, fetcher: () => Promise<T>, ttlMs: number): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const promise = fetcher()
    .then((fresh) => {
      setCacheEntry(key, fresh, ttlMs);
      return fresh;
    })
    .finally(() => {
      inFlightRequests.delete(key);
    });

  inFlightRequests.set(key, promise);
  return promise;
}

export async function fetchWithSWR<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: { ttlMs: number; onUpdate?: (fresh: T) => void }
): Promise<{ data: T; fromCache: boolean }> {
  const cached = getCacheEntry<T>(key);

  if (cached && !cached.isStale) {
    return { data: cached.data, fromCache: true };
  }

  if (cached && cached.isStale) {
    const prevSerialized = (() => {
      try {
        return JSON.stringify(cached.data);
      } catch {
        return '';
      }
    })();

    void runDeduplicated(key, fetcher, options.ttlMs)
      .then((fresh) => {
        if (!options.onUpdate) return;
        try {
          if (JSON.stringify(fresh) !== prevSerialized) {
            options.onUpdate(fresh);
          }
        } catch {
          options.onUpdate(fresh);
        }
      })
      .catch(() => {
        // Silently retain stale cached data when background refresh fails
      });

    return { data: cached.data, fromCache: true };
  }

  const fresh = await runDeduplicated(key, fetcher, options.ttlMs);
  return { data: fresh, fromCache: false };
}
