import { describe, expect, it } from 'vitest';
import {
  acknowledgeSyncedUpdates,
  clearPendingFinalSubmit,
  enqueueAnswerUpdate,
  getNextSyncBackoffMs,
  isTransientConnectivityError,
  readPendingFinalSubmit,
  readSyncQueue,
  writePendingFinalSubmit,
  writeSyncQueue,
  type SimpleStorageAdapter,
} from '@/lib/contest-sync-queue';

function createMemoryStorage(): SimpleStorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe('contest-sync-queue deduplication, stale-ack protection & offline hold', () => {
  it('deduplicates rapid edits to the same question, keeping only the latest timestamp', () => {
    let q = enqueueAnswerUpdate({}, 'p1', 'A', 1000);
    q = enqueueAnswerUpdate(q, 'p1', 'B', 1200);
    q = enqueueAnswerUpdate(q, 'p1', 'C', 1100); // out-of-order older edit ignored
    q = enqueueAnswerUpdate(q, 'p2', 'D', 1300);

    expect(Object.keys(q)).toEqual(['p1', 'p2']);
    expect(q.p1.answer).toBe('B');
    expect(q.p1.updatedAt).toBe(1200);
    expect(q.p2.answer).toBe('D');
  });

  it('preserves newer edits when a stale server acknowledgment arrives', () => {
    let q = enqueueAnswerUpdate({}, 'p1', 'A', 1000);
    q = enqueueAnswerUpdate(q, 'p2', 'B', 1000);

    // User edits p1 while the 1000ms batch is in flight
    q = enqueueAnswerUpdate(q, 'p1', 'C', 2000);

    // Server acks the older 1000ms batch
    const afterAck = acknowledgeSyncedUpdates(q, [
      { problemId: 'p1', updatedAt: 1000 },
      { problemId: 'p2', updatedAt: 1000 },
    ]);

    expect(afterAck.p2).toBeUndefined();
    expect(afterAck.p1).toEqual({ problemId: 'p1', answer: 'C', updatedAt: 2000 });
  });

  it('follows exponential backoff schedule 2s -> 5s -> 10s -> 30s (capped at 30s)', () => {
    expect(getNextSyncBackoffMs(0)).toBe(2000);
    expect(getNextSyncBackoffMs(1)).toBe(5000);
    expect(getNextSyncBackoffMs(2)).toBe(10000);
    expect(getNextSyncBackoffMs(3)).toBe(30000);
    expect(getNextSyncBackoffMs(8)).toBe(30000);
  });

  it('classifies transient connectivity / gateway errors vs business 4xx errors', () => {
    expect(isTransientConnectivityError({ isAbort: true })).toBe(true);
    expect(isTransientConnectivityError({ isNetworkError: true })).toBe(true);
    expect(isTransientConnectivityError({ status: 502 })).toBe(true);
    expect(isTransientConnectivityError({ status: 503 })).toBe(true);
    expect(isTransientConnectivityError({ status: 504 })).toBe(true);
    expect(isTransientConnectivityError({ status: 400 })).toBe(false);
    expect(isTransientConnectivityError({ status: 403 })).toBe(false);
  });

  it('persists and restores both sync queue and offline pending final submit cleanly', () => {
    const store = createMemoryStorage();
    const q = enqueueAnswerUpdate({}, 'p1', 'TFFT', 5000);
    writeSyncQueue('u1', 'c1', q, store);
    expect(readSyncQueue('u1', 'c1', store)).toEqual(q);

    const pendingSubmit = {
      contestId: 'c1',
      userId: 'u1',
      reason: 'manual' as const,
      flaggedIds: ['p1'],
      requestedAt: 5500,
    };
    writePendingFinalSubmit('u1', 'c1', pendingSubmit, store);
    expect(readPendingFinalSubmit('u1', 'c1', store)).toEqual(pendingSubmit);

    clearPendingFinalSubmit('u1', 'c1', store);
    expect(readPendingFinalSubmit('u1', 'c1', store)).toBeNull();
  });
});
