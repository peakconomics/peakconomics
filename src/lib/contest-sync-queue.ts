export interface QueuedAnswerEntry {
  problemId: string;
  answer: string;
  updatedAt: number;
}

export type ContestSyncQueueMap = Record<string, QueuedAnswerEntry>;

export interface SyncAckItem {
  problemId: string;
  updatedAt: number;
}

export interface PendingFinalSubmitState {
  contestId: string;
  userId: string;
  reason: 'manual' | 'timeout' | 'tab_violation';
  flaggedIds: string[];
  requestedAt: number;
}

export interface SimpleStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const SYNC_BACKOFF_SCHEDULE_MS = [2000, 5000, 10000, 30000] as const;
export const SYNC_REQUEST_TIMEOUT_MS = 10_000;

export function getContestSyncQueueKey(userId: string, contestId: string): string {
  return `peakconomics:contest-sync-queue:${userId}:${contestId}`;
}

export function getContestPendingSubmitKey(userId: string, contestId: string): string {
  return `peakconomics:contest-pending-submit:${userId}:${contestId}`;
}

/**
 * Exponential backoff schedule: 2s -> 5s -> 10s -> 30s (max 30s).
 */
export function getNextSyncBackoffMs(attemptIndex: number): number {
  if (attemptIndex <= 0) return SYNC_BACKOFF_SCHEDULE_MS[0];
  const idx = Math.min(attemptIndex, SYNC_BACKOFF_SCHEDULE_MS.length - 1);
  return SYNC_BACKOFF_SCHEDULE_MS[idx];
}

/**
 * Deduplicates answer updates per `problemId`, keeping the latest `updatedAt`.
 */
export function enqueueAnswerUpdate(
  queue: ContestSyncQueueMap,
  problemId: string,
  answer: string,
  updatedAt: number
): ContestSyncQueueMap {
  const existing = queue[problemId];
  if (existing && existing.updatedAt > updatedAt) {
    return queue;
  }
  return {
    ...queue,
    [problemId]: {
      problemId,
      answer,
      updatedAt,
    },
  };
}

/**
 * Removes acknowledged entries ONLY when `ack.updatedAt >= entry.updatedAt`,
 * guaranteeing that any newer edit made while a request was in flight is preserved.
 */
export function acknowledgeSyncedUpdates(
  queue: ContestSyncQueueMap,
  acks: readonly SyncAckItem[]
): ContestSyncQueueMap {
  if (acks.length === 0) return queue;
  const next: ContestSyncQueueMap = { ...queue };
  let changed = false;

  for (const ack of acks) {
    const entry = next[ack.problemId];
    if (entry && ack.updatedAt >= entry.updatedAt) {
      delete next[ack.problemId];
      changed = true;
    }
  }

  return changed ? next : queue;
}

export function getPendingQueueList(queue: ContestSyncQueueMap): QueuedAnswerEntry[] {
  return Object.values(queue).sort((a, b) => a.updatedAt - b.updatedAt);
}

/**
 * Classifies network failures, 10s AbortController timeouts, and 502/503/504 gateway
 * errors as transient connectivity failures (which NEVER count as Tab-Lock strikes).
 */
export function isTransientConnectivityError(input: {
  status?: number | null;
  isAbort?: boolean;
  isNetworkError?: boolean;
}): boolean {
  if (input.isAbort || input.isNetworkError) return true;
  const st = input.status;
  if (st === 0 || st === 502 || st === 503 || st === 504) return true;
  return false;
}

function resolveDefaultStorage(): SimpleStorageAdapter | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readSyncQueue(
  userId: string,
  contestId: string,
  storage?: SimpleStorageAdapter | null
): ContestSyncQueueMap {
  const store = storage === undefined ? resolveDefaultStorage() : storage;
  if (!store) return {};
  try {
    const raw = store.getItem(getContestSyncQueueKey(userId, contestId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: ContestSyncQueueMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        v &&
        typeof v === 'object' &&
        typeof (v as QueuedAnswerEntry).problemId === 'string' &&
        typeof (v as QueuedAnswerEntry).answer === 'string' &&
        typeof (v as QueuedAnswerEntry).updatedAt === 'number'
      ) {
        out[k] = v as QueuedAnswerEntry;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writeSyncQueue(
  userId: string,
  contestId: string,
  queue: ContestSyncQueueMap,
  storage?: SimpleStorageAdapter | null
): void {
  const store = storage === undefined ? resolveDefaultStorage() : storage;
  if (!store) return;
  try {
    const key = getContestSyncQueueKey(userId, contestId);
    if (Object.keys(queue).length === 0) {
      store.removeItem(key);
    } else {
      store.setItem(key, JSON.stringify(queue));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function clearSyncQueue(
  userId: string,
  contestId: string,
  storage?: SimpleStorageAdapter | null
): void {
  const store = storage === undefined ? resolveDefaultStorage() : storage;
  if (!store) return;
  try {
    store.removeItem(getContestSyncQueueKey(userId, contestId));
  } catch {
    // ignore
  }
}

export function readPendingFinalSubmit(
  userId: string,
  contestId: string,
  storage?: SimpleStorageAdapter | null
): PendingFinalSubmitState | null {
  const store = storage === undefined ? resolveDefaultStorage() : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(getContestPendingSubmitKey(userId, contestId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingFinalSubmitState>;
    if (
      parsed &&
      typeof parsed.contestId === 'string' &&
      typeof parsed.userId === 'string' &&
      (parsed.reason === 'manual' ||
        parsed.reason === 'timeout' ||
        parsed.reason === 'tab_violation') &&
      typeof parsed.requestedAt === 'number'
    ) {
      return {
        contestId: parsed.contestId,
        userId: parsed.userId,
        reason: parsed.reason,
        flaggedIds: Array.isArray(parsed.flaggedIds)
          ? parsed.flaggedIds.filter((x): x is string => typeof x === 'string')
          : [],
        requestedAt: parsed.requestedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function writePendingFinalSubmit(
  userId: string,
  contestId: string,
  state: PendingFinalSubmitState,
  storage?: SimpleStorageAdapter | null
): void {
  const store = storage === undefined ? resolveDefaultStorage() : storage;
  if (!store) return;
  try {
    store.setItem(getContestPendingSubmitKey(userId, contestId), JSON.stringify(state));
  } catch {
    // ignore
  }
}

export function clearPendingFinalSubmit(
  userId: string,
  contestId: string,
  storage?: SimpleStorageAdapter | null
): void {
  const store = storage === undefined ? resolveDefaultStorage() : storage;
  if (!store) return;
  try {
    store.removeItem(getContestPendingSubmitKey(userId, contestId));
  } catch {
    // ignore
  }
}
