import type { SupabaseClient } from '@supabase/supabase-js';
import type { UiLanguage, UserRole } from '@/lib/types';

export interface AdminDeleteAuthInput {
  callerUserId: string | null | undefined;
  callerRole: UserRole | string | null | undefined;
  submissionExists?: boolean;
}

export interface AdminDeleteAuthDecision {
  allowed: boolean;
  errorCode?: 'forbidden_admin_only' | 'submission_not_found';
  message?: string;
}

export interface AdminDeleteSubmissionResult {
  deleted: boolean;
  id: string;
  user_id: string;
  problem_id: string;
  was_rated: boolean;
  rating_track: string;
}

/** Pure helper checking whether the caller has strict Admin privileges to delete submissions. */
export function canDeleteSubmissions(
  callerUserId: string | null | undefined,
  callerRole: UserRole | string | null | undefined
): boolean {
  return Boolean(callerUserId && callerRole === 'admin');
}

/** Pure unit-testable mirror of `public.admin_delete_submission()` authorization rules. */
export function evaluateAdminDeleteSubmission(
  input: AdminDeleteAuthInput
): AdminDeleteAuthDecision {
  if (!canDeleteSubmissions(input.callerUserId, input.callerRole)) {
    return {
      allowed: false,
      errorCode: 'forbidden_admin_only',
      message: 'Forbidden: admin access required',
    };
  }
  if (input.submissionExists === false) {
    return {
      allowed: false,
      errorCode: 'submission_not_found',
      message: 'Submission not found.',
    };
  }
  return { allowed: true };
}

export async function callAdminDeleteSubmission(
  supabase: SupabaseClient,
  submissionId: string,
  uiLang: UiLanguage
): Promise<{ ok: true; data: AdminDeleteSubmissionResult } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc('admin_delete_submission', {
    p_submission_id: submissionId,
  });

  if (error) {
    if (/Forbidden|admin access required/i.test(error.message)) {
      return {
        ok: false,
        error:
          uiLang === 'id'
            ? 'Akses ditolak: hanya admin yang dapat menghapus pengumpulan.'
            : 'Forbidden: admin access required.',
      };
    }
    if (/submission_not_found/i.test(error.message)) {
      return {
        ok: false,
        error:
          uiLang === 'id'
            ? 'Pengumpulan sudah tidak ditemukan.'
            : 'Submission was not found.',
      };
    }
    return { ok: false, error: error.message };
  }

  return { ok: true, data: data as AdminDeleteSubmissionResult };
}
