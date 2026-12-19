/**
 * Safe, SSR-tolerant `localStorage` draft persistence helpers for:
 *  - Problem Setter Studio (`peak_draft_setter_${userId}_${problemId ?? 'new'}`)
 *  - Contest Question Modal (`peak_draft_contest_q_${userId}_${contestId ?? 'new'}_${editingQuestionId ?? 'new'}`)
 *  - Essay Solver Answers (`peak_essay_ans_${userId ?? 'guest'}_${contestId ?? 'archive'}_${problemId}`)
 */

export const EDITOR_DRAFT_DEBOUNCE_MS = 800;
export const ESSAY_ANSWER_DEBOUNCE_MS = 600;

export function getSetterDraftKey(userId: string, problemId?: string | null): string {
  return `peak_draft_setter_${userId}_${problemId || 'new'}`;
}

export function getContestQuestionDraftKey(
  userId: string,
  contestId?: string | null,
  editingQuestionId?: string | null
): string {
  return `peak_draft_contest_q_${userId}_${contestId || 'new'}_${editingQuestionId || 'new'}`;
}

export function getEssayAnswerDraftKey(
  userId: string | null | undefined,
  contestId: string | null | undefined,
  problemId: string
): string {
  return `peak_essay_ans_${userId || 'guest'}_${contestId || 'archive'}_${problemId}`;
}

export function readLocalDraft<T>(key: string): T | null {
  if (typeof window === 'undefined' || !key) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw || !raw.trim()) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as T;
  } catch {
    return null;
  }
}

export function writeLocalDraft<T>(key: string, data: T): boolean {
  if (typeof window === 'undefined' || !key) return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function clearLocalDraft(key: string): void {
  if (typeof window === 'undefined' || !key) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore storage quota/privacy mode errors
  }
}
