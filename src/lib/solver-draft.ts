/**
 * Synchronous & debounced `localStorage` draft persistence for the Problem Solver
 * and Contest Exam Solver so toggling Full-Screen Mode (`requestFullscreen`, `Escape`,
 * browser chrome exit, or split-view changes) NEVER loses typed answers or selections.
 *
 * Exact storage key format:
 *   `peakconomics:draft:${userId || 'guest'}:${problemId}:${contestId || 'practice'}`
 */

export const SOLVER_DRAFT_DEBOUNCE_MS = 200;

export type SolverDraftPayload = {
  version: 1;
  updatedAt: number;
  selectedOption: string | null;
  bsAnswers: Record<number, 'T' | 'F'>;
  essayAnswers: Record<string, string>;
  legacyEssayText: string;
};

export function getSolverDraftKey(
  userId: string | null | undefined,
  problemId: string,
  contestId?: string | null
): string {
  const uid = userId && userId.trim().length > 0 ? userId.trim() : 'guest';
  const cid = contestId && contestId.trim().length > 0 ? contestId.trim() : 'practice';
  return `peakconomics:draft:${uid}:${problemId}:${cid}`;
}

export function createEmptySolverDraft(): SolverDraftPayload {
  return {
    version: 1,
    updatedAt: Date.now(),
    selectedOption: null,
    bsAnswers: {},
    essayAnswers: {},
    legacyEssayText: '',
  };
}

export function hasSolverDraftContent(draft: SolverDraftPayload | null | undefined): boolean {
  if (!draft) return false;
  if (draft.selectedOption && draft.selectedOption.trim().length > 0) return true;
  if (draft.bsAnswers && Object.keys(draft.bsAnswers).length > 0) return true;
  if (draft.legacyEssayText && draft.legacyEssayText.length > 0) return true;
  if (draft.essayAnswers && Object.values(draft.essayAnswers).some((v) => typeof v === 'string' && v.length > 0)) {
    return true;
  }
  return false;
}

export function normalizeSolverDraftPayload(raw: unknown): SolverDraftPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) return null;

  const selectedOption =
    typeof obj.selectedOption === 'string' && obj.selectedOption.length > 0
      ? obj.selectedOption
      : null;

  const bsAnswers: Record<number, 'T' | 'F'> = {};
  if (obj.bsAnswers && typeof obj.bsAnswers === 'object' && !Array.isArray(obj.bsAnswers)) {
    for (const [k, v] of Object.entries(obj.bsAnswers as Record<string, unknown>)) {
      const idx = Number(k);
      if (Number.isInteger(idx) && idx >= 0 && (v === 'T' || v === 'F')) {
        bsAnswers[idx] = v;
      }
    }
  }

  const essayAnswers: Record<string, string> = {};
  if (obj.essayAnswers && typeof obj.essayAnswers === 'object' && !Array.isArray(obj.essayAnswers)) {
    for (const [k, v] of Object.entries(obj.essayAnswers as Record<string, unknown>)) {
      if (typeof v === 'string') {
        essayAnswers[k] = v;
      }
    }
  }

  const legacyEssayText = typeof obj.legacyEssayText === 'string' ? obj.legacyEssayText : '';
  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now();

  return {
    version: 1,
    updatedAt,
    selectedOption,
    bsAnswers,
    essayAnswers,
    legacyEssayText,
  };
}

export function readSolverDraft(key: string): SolverDraftPayload | null {
  if (typeof window === 'undefined' || !key) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return normalizeSolverDraftPayload(parsed);
  } catch {
    return null;
  }
}

export function writeSolverDraft(key: string, payload: SolverDraftPayload): boolean {
  if (typeof window === 'undefined' || !key) return false;
  try {
    const toSave: SolverDraftPayload = {
      version: 1,
      updatedAt: Date.now(),
      selectedOption: payload.selectedOption ?? null,
      bsAnswers: payload.bsAnswers ?? {},
      essayAnswers: payload.essayAnswers ?? {},
      legacyEssayText: payload.legacyEssayText ?? '',
    };
    window.localStorage.setItem(key, JSON.stringify(toSave));
    return true;
  } catch {
    return false;
  }
}

export function clearSolverDraft(key: string): void {
  if (typeof window === 'undefined' || !key) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

/**
 * Helper to serialize/deserialize `selectedOption` (`string | null`) cleanly
 * for both single-select (`"A"`) and multi-select (`"A,C"`) MCQ questions.
 */
export function serializeSelectedOptions(ids: string[]): string | null {
  const clean = ids.map((s) => s.trim()).filter(Boolean);
  return clean.length > 0 ? clean.join(',') : null;
}

export function parseSelectedOptions(raw: string | null | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
