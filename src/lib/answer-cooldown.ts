import { ANSWER_COOLDOWN_SECONDS } from '@/lib/constants';

/** In-memory fallback when `window.sessionStorage` is unavailable or blocked. */
const memoryCooldownStore = new Map<string, number>();

/** Exact storage key scoped strictly to `(userId || 'guest', problemId)`. */
export function getCooldownStorageKey(
  userId: string | null | undefined,
  problemId: string
): string {
  const normalizedUser = userId && userId.trim() ? userId.trim() : 'guest';
  return `cooldown:${normalizedUser}:${problemId}`;
}

function readExpiresAt(key: string): number | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(key);
      if (raw !== null) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          memoryCooldownStore.set(key, parsed);
          return parsed;
        }
      }
    }
  } catch {
    // Fall back to in-memory store when sessionStorage throws (private mode, SSR, etc.)
  }
  const mem = memoryCooldownStore.get(key);
  return typeof mem === 'number' && Number.isFinite(mem) ? mem : null;
}

function writeExpiresAt(key: string, expiresAtMs: number): void {
  memoryCooldownStore.set(key, expiresAtMs);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(key, String(expiresAtMs));
    }
  } catch {
    // Ignore storage quota / security errors; memory fallback remains active
  }
}

function removeExpiresAt(key: string): void {
  memoryCooldownStore.delete(key);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore
  }
}

/**
 * Starts (or synchronizes) a per-question cooldown timer for `(userId, problemId)`.
 * Never affects any other problem ID.
 */
export function startQuestionCooldown(
  userId: string | null | undefined,
  problemId: string,
  seconds: number = ANSWER_COOLDOWN_SECONDS,
  nowMs: number = Date.now()
): number {
  const key = getCooldownStorageKey(userId, problemId);
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : ANSWER_COOLDOWN_SECONDS;
  if (safeSeconds <= 0) {
    removeExpiresAt(key);
    return nowMs;
  }
  const expiresAt = nowMs + Math.ceil(safeSeconds * 1000);
  writeExpiresAt(key, expiresAt);
  return expiresAt;
}

/**
 * Returns remaining whole cooldown seconds (`0` when expired or unset) for `(userId, problemId)`.
 * Survives page refreshes when `sessionStorage` is available.
 */
export function getRemainingCooldownSeconds(
  userId: string | null | undefined,
  problemId: string,
  nowMs: number = Date.now()
): number {
  const key = getCooldownStorageKey(userId, problemId);
  const expiresAt = readExpiresAt(key);
  if (!expiresAt) return 0;
  const remainingMs = expiresAt - nowMs;
  if (remainingMs <= 0) {
    removeExpiresAt(key);
    return 0;
  }
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

/** Clears cooldown state for a specific `(userId, problemId)` pair. */
export function clearQuestionCooldown(
  userId: string | null | undefined,
  problemId: string
): void {
  removeExpiresAt(getCooldownStorageKey(userId, problemId));
}
