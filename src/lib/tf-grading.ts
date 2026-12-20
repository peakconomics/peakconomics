export type TfStatusBucket = 'solved' | 'partial' | 'incorrect';

export interface TfGradingResult {
  valid: boolean;
  expectedNorm: string;
  submittedNorm: string;
  correctCount: number;
  totalCount: number;
  scoreRatio: number;
  scorePct: number;
  statementResults: boolean[];
  status: TfStatusBucket;
  isCorrect: boolean;
  validationError?: string;
}

/**
 * Normalizes a single True/False token (`'T'`, `'F'`, `'B'`, `'S'`, `'true'`, `'false'`, boolean).
 * Returns `'T'`, `'F'`, or `null` if invalid.
 */
export function normalizeTfToken(raw: unknown): 'T' | 'F' | null {
  if (typeof raw === 'boolean') return raw ? 'T' : 'F';
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase();
  if (cleaned === 'T' || cleaned === 'B' || cleaned === 'TRUE' || cleaned === 'BENAR') {
    return 'T';
  }
  if (cleaned === 'F' || cleaned === 'S' || cleaned === 'FALSE' || cleaned === 'SALAH') {
    return 'F';
  }
  return null;
}

/**
 * Normalizes a sequence of True/False tokens (either a compact string like `'TFTF'`/`'BSBS'`
 * or an array of booleans/strings) into an array of `'T' | 'F'`.
 */
export function normalizeTfSequence(
  input: string | ReadonlyArray<unknown> | null | undefined
): Array<'T' | 'F'> | null {
  if (typeof input === 'string') {
    const trimmed = input.trim().toUpperCase();
    if (!trimmed) return null;
    const mapped: Array<'T' | 'F'> = [];
    for (const ch of trimmed) {
      const tok = normalizeTfToken(ch);
      if (!tok) return null;
      mapped.push(tok);
    }
    return mapped.length > 0 ? mapped : null;
  }

  if (Array.isArray(input)) {
    if (input.length === 0) return null;
    const mapped: Array<'T' | 'F'> = [];
    for (const item of input) {
      const tok = normalizeTfToken(item);
      if (!tok) return null;
      mapped.push(tok);
    }
    return mapped;
  }

  return null;
}

/**
 * Pure proportional True/False grader matching `public.grade_tf_sequence()` identically.
 *
 * - `scoreRatio = correctCount / totalCount` clamped to `[0, 1]`
 * - `status = 'solved'` iff `correctCount === totalCount`
 * - `status = 'partial'` iff `0 < correctCount < totalCount`
 * - `status = 'incorrect'` iff `correctCount === 0`
 */
export function gradeTrueFalse(
  expectedInput: string | ReadonlyArray<unknown>,
  submittedInput: string | ReadonlyArray<unknown>
): TfGradingResult {
  const expectedArr = normalizeTfSequence(expectedInput);
  if (!expectedArr || expectedArr.length === 0) {
    return {
      valid: false,
      expectedNorm: '',
      submittedNorm: typeof submittedInput === 'string' ? submittedInput.trim().toUpperCase() : '',
      correctCount: 0,
      totalCount: 0,
      scoreRatio: 0,
      scorePct: 0,
      statementResults: [],
      status: 'incorrect',
      isCorrect: false,
      validationError: 'Answer key sequence is not configured.',
    };
  }

  const expectedNorm = expectedArr.join('');
  const submittedArr = normalizeTfSequence(submittedInput);

  if (!submittedArr || submittedArr.length !== expectedArr.length) {
    return {
      valid: false,
      expectedNorm,
      submittedNorm: typeof submittedInput === 'string' ? submittedInput.trim().toUpperCase() : '',
      correctCount: 0,
      totalCount: expectedArr.length,
      scoreRatio: 0,
      scorePct: 0,
      statementResults: [],
      status: 'incorrect',
      isCorrect: false,
      validationError: `Select True or False for all ${expectedArr.length} statements before submitting.`,
    };
  }

  const submittedNorm = submittedArr.join('');
  const statementResults = expectedArr.map((exp, idx) => submittedArr[idx] === exp);
  const correctCount = statementResults.filter(Boolean).length;
  const totalCount = expectedArr.length;
  const rawRatio = totalCount > 0 ? correctCount / totalCount : 0;
  const scoreRatio = Math.min(1, Math.max(0, Math.round(rawRatio * 10000) / 10000));
  const scorePct = Math.round(scoreRatio * 100);
  const isCorrect = correctCount === totalCount;
  const status: TfStatusBucket = isCorrect
    ? 'solved'
    : correctCount > 0
      ? 'partial'
      : 'incorrect';

  return {
    valid: true,
    expectedNorm,
    submittedNorm,
    correctCount,
    totalCount,
    scoreRatio,
    scorePct,
    statementResults,
    status,
    isCorrect,
  };
}

/** Computes proportional contest points for a True/False submission: `Math.round(maxPoints * scoreRatio)`. */
export function computeContestTfPoints(maxPoints: number, scoreRatio: number): number {
  const safeMax = Number.isFinite(maxPoints) ? Math.max(0, maxPoints) : 0;
  const safeRatio = Number.isFinite(scoreRatio) ? Math.min(1, Math.max(0, scoreRatio)) : 0;
  return Math.round(safeMax * safeRatio);
}
