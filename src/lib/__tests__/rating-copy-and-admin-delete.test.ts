import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getRatingChartEmptyCopy } from '@/lib/rating-chart-copy';
import {
  callAdminDeleteSubmission,
  canDeleteSubmissions,
  evaluateAdminDeleteSubmission,
} from '@/lib/admin-submissions';

describe('RatingHistoryChart viewer-aware copy (getRatingChartEmptyCopy)', () => {
  it('uses third-person English copy when viewing another player with 1 rated entry', () => {
    const copy = getRatingChartEmptyCopy({
      eventCount: 1,
      isOwnProfile: false,
      targetHandle: 'nadhira',
      track: 'competitive',
      uiLang: 'en',
    });

    expect(copy.headline).toBe(
      '1 rated entry logged for @nadhira. A second rated entry is needed to plot a trendline.'
    );
    expect(copy.headline.toLowerCase()).not.toContain('your rating');
    expect(copy.headline.toLowerCase()).not.toContain('complete one more');
    expect(copy.detail).toBeNull();
  });

  it('uses third-person Indonesian copy when viewing another player with 1 rated entry', () => {
    const copy = getRatingChartEmptyCopy({
      eventCount: 1,
      isOwnProfile: false,
      targetHandle: '@Faiii',
      track: 'competitive',
      uiLang: 'id',
    });

    // Leading @ should be normalized so we never render @@Faiii
    expect(copy.headline).toBe(
      '1 catatan berperingkat untuk @Faiii. Butuh 1 catatan berperingkat lagi untuk menampilkan garis tren.'
    );
    expect(copy.detail).toBeNull();
  });

  it('uses own-profile copy when the signed-in user views their own 1-entry chart', () => {
    const enCopy = getRatingChartEmptyCopy({
      eventCount: 1,
      isOwnProfile: true,
      targetHandle: 'Faiii',
      track: 'competitive',
      uiLang: 'en',
    });
    const idCopy = getRatingChartEmptyCopy({
      eventCount: 1,
      isOwnProfile: true,
      targetHandle: 'Faiii',
      track: 'casual',
      uiLang: 'id',
    });

    expect(enCopy.headline).toContain('complete one more to plot your rating trend');
    expect(idCopy.headline).toContain('1 percobaan berating tercatat');
  });

  it('uses third-person copy when viewing another player with 0 rated entries on both tracks', () => {
    const compEn = getRatingChartEmptyCopy({
      eventCount: 0,
      isOwnProfile: false,
      targetHandle: 'budi_osn',
      track: 'competitive',
      uiLang: 'en',
    });
    const casualId = getRatingChartEmptyCopy({
      eventCount: 0,
      isOwnProfile: false,
      targetHandle: 'budi_osn',
      track: 'casual',
      uiLang: 'id',
    });

    expect(compEn.headline).toBe('No rated entries logged for @budi_osn on this track yet.');
    expect(compEn.detail).toContain('this player');
    expect(compEn.detail?.toLowerCase()).not.toContain('your ');

    expect(casualId.headline).toBe('Belum ada catatan rating untuk @budi_osn pada jalur ini.');
    expect(casualId.detail).toContain('pengguna');
  });

  it('uses own-profile guidance copy when the signed-in user has 0 rated entries', () => {
    const ownEn = getRatingChartEmptyCopy({
      eventCount: 0,
      isOwnProfile: true,
      targetHandle: 'Faiii',
      track: 'casual',
      uiLang: 'en',
    });

    expect(ownEn.headline).toBe('No rated history logged on this track yet.');
    expect(ownEn.detail).toContain('Casual Elo');
  });
});

describe('Admin submission deletion authorization', () => {
  it('allows only authenticated users with role === admin', () => {
    expect(canDeleteSubmissions('user-admin-1', 'admin')).toBe(true);
    expect(
      evaluateAdminDeleteSubmission({
        callerUserId: 'user-admin-1',
        callerRole: 'admin',
        submissionExists: true,
      })
    ).toEqual({ allowed: true });
  });

  it('rejects non-admin roles including setter, reviewer, student, and user', () => {
    for (const role of ['user', 'student', 'setter', 'reviewer', '', null, undefined]) {
      expect(canDeleteSubmissions('user-123', role)).toBe(false);
      const decision = evaluateAdminDeleteSubmission({
        callerUserId: 'user-123',
        callerRole: role,
        submissionExists: true,
      });
      expect(decision.allowed).toBe(false);
      expect(decision.errorCode).toBe('forbidden_admin_only');
      expect(decision.message).toBe('Forbidden: admin access required');
    }
  });

  it('rejects unauthenticated callers even if role string is admin', () => {
    expect(canDeleteSubmissions(null, 'admin')).toBe(false);
    expect(canDeleteSubmissions('', 'admin')).toBe(false);
    const decision = evaluateAdminDeleteSubmission({
      callerUserId: null,
      callerRole: 'admin',
    });
    expect(decision.allowed).toBe(false);
    expect(decision.errorCode).toBe('forbidden_admin_only');
  });

  it('returns submission_not_found when an admin targets a missing submission', () => {
    const decision = evaluateAdminDeleteSubmission({
      callerUserId: 'admin-1',
      callerRole: 'admin',
      submissionExists: false,
    });
    expect(decision.allowed).toBe(false);
    expect(decision.errorCode).toBe('submission_not_found');
  });

  it('calls the admin_delete_submission RPC and maps errors cleanly', async () => {
    const rpcSuccess = vi.fn().mockResolvedValue({
      data: {
        deleted: true,
        id: 'sub-1',
        user_id: 'u-2',
        problem_id: 'p-3',
        was_rated: true,
        rating_track: 'competitive',
      },
      error: null,
    });
    const clientOk = { rpc: rpcSuccess } as unknown as SupabaseClient;

    const okRes = await callAdminDeleteSubmission(clientOk, 'sub-1', 'en');
    expect(rpcSuccess).toHaveBeenCalledWith('admin_delete_submission', {
      p_submission_id: 'sub-1',
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.data.deleted).toBe(true);
      expect(okRes.data.was_rated).toBe(true);
    }

    const rpcForbidden = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'Forbidden: admin access required' },
    });
    const clientForbidden = { rpc: rpcForbidden } as unknown as SupabaseClient;

    const errId = await callAdminDeleteSubmission(clientForbidden, 'sub-1', 'id');
    expect(errId.ok).toBe(false);
    if (!errId.ok) {
      expect(errId.error).toContain('hanya admin');
    }

    const rpcNotFound = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'submission_not_found' },
    });
    const clientMissing = { rpc: rpcNotFound } as unknown as SupabaseClient;

    const errMissing = await callAdminDeleteSubmission(clientMissing, 'sub-missing', 'en');
    expect(errMissing.ok).toBe(false);
    if (!errMissing.ok) {
      expect(errMissing.error).toBe('Submission was not found.');
    }
  });
});
