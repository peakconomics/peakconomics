import type { UiLanguage, UnlockedEditorialPayload, UserRole } from '@/lib/types';

export interface EditorialAccessInput {
  viewerUserId: string | null | undefined;
  viewerRole: UserRole | string | null | undefined;
  problemAuthorId: string | null | undefined;
  submissionCount: number;
}

export interface EditorialAccessDecision {
  canAccess: boolean;
  hasAttempted: boolean;
  isAuthor: boolean;
  isAdmin: boolean;
  isAuthorOrAdminPreview: boolean;
  reason: 'attempted' | 'author' | 'admin' | 'locked';
}

export const LOCKED_EDITORIAL_PAYLOAD: UnlockedEditorialPayload = {
  locked: true,
  unlocked: false,
  has_attempted: false,
  is_author_or_admin_preview: false,
  access_reason: null,
  editorial_id: null,
  editorial_en: null,
  editorials: null,
  diagram_config: null,
  model_answer_id: null,
  model_answer_en: null,
  essay_part_keys: null,
};

/**
 * Pure mirror of `public.get_problem_editorial(p_problem_id)` authorization rules.
 * Access is granted ONLY if:
 *   1. Viewer is signed in AND has >= 1 submission on this problem, OR
 *   2. Viewer has `role === 'admin'`, OR
 *   3. Viewer is the problem's author (`viewerUserId === problemAuthorId`).
 * Logged-out visitors and unattempted non-admin/non-author users (including setters/reviewers)
 * are strictly locked out.
 */
export function evaluateEditorialAccess(
  input: EditorialAccessInput
): EditorialAccessDecision {
  const uid = input.viewerUserId?.trim() || null;
  const hasAttempted = Boolean(uid && input.submissionCount > 0);
  const isAdmin = Boolean(uid && input.viewerRole === 'admin');
  const isAuthor = Boolean(uid && input.problemAuthorId && uid === input.problemAuthorId);
  const canAccess = hasAttempted || isAdmin || isAuthor;
  const isAuthorOrAdminPreview = !hasAttempted && (isAdmin || isAuthor);

  const reason: EditorialAccessDecision['reason'] = hasAttempted
    ? 'attempted'
    : isAuthor
      ? 'author'
      : isAdmin
        ? 'admin'
        : 'locked';

  return {
    canAccess,
    hasAttempted,
    isAuthor,
    isAdmin,
    isAuthorOrAdminPreview,
    reason,
  };
}

/**
 * Defense-in-depth sanitizer ensuring unattempted unauthorized callers NEVER receive
 * editorial text, worked solutions, model answers, or editorial diagrams.
 */
export function sanitizeEditorialPayload(
  raw: Partial<UnlockedEditorialPayload> | null | undefined,
  access: EditorialAccessDecision
): UnlockedEditorialPayload {
  if (!access.canAccess || !raw || raw.locked === true || !raw.unlocked) {
    return LOCKED_EDITORIAL_PAYLOAD;
  }

  const editorialId =
    typeof raw.editorial_id === 'string'
      ? raw.editorial_id
      : typeof raw.editorials?.id === 'string'
        ? raw.editorials.id
        : '';
  const editorialEn =
    typeof raw.editorial_en === 'string'
      ? raw.editorial_en
      : typeof raw.editorials?.en === 'string'
        ? raw.editorials.en
        : '';

  return {
    locked: false,
    unlocked: true,
    has_attempted: access.hasAttempted,
    is_author_or_admin_preview: access.isAuthorOrAdminPreview,
    access_reason: access.reason === 'locked' ? null : access.reason,
    editorial_id: editorialId,
    editorial_en: editorialEn,
    editorials: { id: editorialId, en: editorialEn },
    diagram_config: raw.diagram_config ?? null,
    model_answer_id: raw.model_answer_id ?? null,
    model_answer_en: raw.model_answer_en ?? null,
    essay_part_keys: Array.isArray(raw.essay_part_keys) ? raw.essay_part_keys : null,
  };
}

export function getLockedEditorialCopy(uiLang: UiLanguage): string {
  return uiLang === 'id'
    ? 'Pembahasan terkunci — kirim jawaban pertama Anda untuk membuka pembahasan lengkap dan diagram interaktif.'
    : 'Editorial locked — submit your first attempt to unlock the full solution and interactive diagram.';
}
