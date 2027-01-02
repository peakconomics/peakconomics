import type {
  EssayCriterion,
  McqOption,
  ProblemFormat,
  QuestionFormat,
  UiLanguage,
} from '@/lib/types';
import {
  computeContestTfPoints,
  gradeTrueFalse,
  type TfStatusBucket,
} from '@/lib/tf-grading';

export interface BilingualPair {
  id: string;
  en: string;
}

export interface SebabAkibatPayload {
  statement: BilingualPair;
  reason: BilingualPair;
}

export interface Kompleks1234Payload {
  statements: [BilingualPair, BilingualPair, BilingualPair, BilingualPair];
}

export interface KompleksBsPayload {
  statements: BilingualPair[];
}

export const MIN_BS_STATEMENTS = 3;
export const MAX_BS_STATEMENTS = 5;

export const MCQ_QUESTION_FORMATS: readonly QuestionFormat[] = [
  'standard',
  'sebab_akibat',
  'kompleks_1234',
  'kompleks_bs',
] as const;

export const ESSAY_QUESTION_FORMATS: readonly QuestionFormat[] = [
  'case_analysis',
  'derivation',
] as const;

export const ALL_QUESTION_FORMATS: readonly QuestionFormat[] = [
  ...MCQ_QUESTION_FORMATS,
  ...ESSAY_QUESTION_FORMATS,
] as const;

/** Canonical OSN Sebab-Akibat options (A through E) in Bahasa Indonesia and English. */
export function getSebabAkibatOptions(): McqOption[] {
  return [
    {
      id: 'A',
      labelId: 'Pernyataan benar, alasan benar, dan keduanya menunjukkan hubungan sebab akibat.',
      labelEn: 'Statement is true, reason is true, and the reason explains the statement.',
    },
    {
      id: 'B',
      labelId: 'Pernyataan benar, alasan benar, tetapi keduanya tidak menunjukkan hubungan sebab akibat.',
      labelEn: 'Statement is true, reason is true, but the reason does not explain the statement.',
    },
    {
      id: 'C',
      labelId: 'Pernyataan benar dan alasan salah.',
      labelEn: 'Statement is true and reason is false.',
    },
    {
      id: 'D',
      labelId: 'Pernyataan salah dan alasan benar.',
      labelEn: 'Statement is false and reason is true.',
    },
    {
      id: 'E',
      labelId: 'Pernyataan dan alasan keduanya salah.',
      labelEn: 'Both statement and reason are false.',
    },
  ];
}

/** Canonical OSN Kompleks 1-2-3-4 combination options (A through E) in Bahasa Indonesia and English. */
export function getKompleks1234Options(): McqOption[] {
  return [
    {
      id: 'A',
      labelId: 'Jika (1), (2), dan (3) benar',
      labelEn: 'If (1), (2), and (3) are correct',
    },
    {
      id: 'B',
      labelId: 'Jika (1) dan (3) benar',
      labelEn: 'If (1) and (3) are correct',
    },
    {
      id: 'C',
      labelId: 'Jika (2) dan (4) benar',
      labelEn: 'If (2) and (4) are correct',
    },
    {
      id: 'D',
      labelId: 'Jika hanya (4) yang benar',
      labelEn: 'If only (4) is correct',
    },
    {
      id: 'E',
      labelId: 'Jika semuanya benar',
      labelEn: 'If all statements are correct',
    },
  ];
}

/** Pre-filled OSN Essay rubric templates for Case Analysis and Curve & Derivation subsections. */
export function getEssayRubricTemplate(subsection: 'case_analysis' | 'derivation'): EssayCriterion[] {
  if (subsection === 'derivation') {
    return [
      {
        id: 'c1',
        titleId: 'Model & Persamaan Awal',
        titleEn: 'Model Setup & Equations',
        maxPoints: 30,
        guidanceId: 'Menuliskan fungsi, kondisi ekuilibrium, atau identitas ekonomi dengan tepat.',
        guidanceEn: 'States the relevant functions, equilibrium conditions, or economic identities accurately.',
      },
      {
        id: 'c2',
        titleId: 'Penurunan Matematis & Pergeseran Kurva',
        titleEn: 'Mathematical Derivation & Curve Shift',
        maxPoints: 40,
        guidanceId: 'Langkah aljabar dan arah pergeseran kurva runtut, benar, dan lengkap.',
        guidanceEn: 'Algebraic steps and curve shift directions are complete, logical, and accurate.',
      },
      {
        id: 'c3',
        titleId: 'Hasil Akhir & Interpretasi Ekonomi',
        titleEn: 'Final Result & Economic Interpretation',
        maxPoints: 30,
        guidanceId: 'Nilai akhir tepat disertai penjelasan intuisi ekonomi yang jelas.',
        guidanceEn: 'Final numerical or graphical result is accurate with clear economic interpretation.',
      },
    ];
  }

  return [
    {
      id: 'c1',
      titleId: 'Identifikasi Konsep & Masalah',
      titleEn: 'Concept & Issue Identification',
      maxPoints: 30,
      guidanceId: 'Mengidentifikasi fenomena ekonomi dan teori yang relevan dengan kasus.',
      guidanceEn: 'Identifies the core economic phenomenon and relevant theory from the case.',
    },
    {
      id: 'c2',
      titleId: 'Analisis Kausal & Bukti Kasus',
      titleEn: 'Causal Analysis & Case Evidence',
      maxPoints: 40,
      guidanceId: 'Menjelaskan mekanisme sebab-akibat dengan merujuk data atau fakta pada kasus.',
      guidanceEn: 'Explains causal mechanisms clearly using data or facts provided in the case.',
    },
    {
      id: 'c3',
      titleId: 'Implikasi Kebijakan & Kesimpulan',
      titleEn: 'Policy Implications & Conclusion',
      maxPoints: 30,
      guidanceId: 'Menyajikan rekomendasi kebijakan atau dampak lanjutan yang terukur dan logis.',
      guidanceEn: 'Presents logical policy trade-offs, recommendations, or broader economic consequences.',
    },
  ];
}

export function normalizeQuestionFormat(
  raw: unknown,
  problemFormat: ProblemFormat
): QuestionFormat {
  if (
    raw === 'standard' ||
    raw === 'sebab_akibat' ||
    raw === 'kompleks_1234' ||
    raw === 'kompleks_bs' ||
    raw === 'case_analysis' ||
    raw === 'derivation'
  ) {
    return raw;
  }
  return problemFormat === 'ESSAY' ? 'case_analysis' : 'standard';
}

function readBilingualPair(raw: unknown): BilingualPair {
  if (typeof raw === 'string') {
    return { id: raw, en: raw };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as { id?: unknown; en?: unknown };
    return {
      id: typeof obj.id === 'string' ? obj.id : '',
      en: typeof obj.en === 'string' ? obj.en : '',
    };
  }
  return { id: '', en: '' };
}

export function defaultSebabAkibatPayload(): SebabAkibatPayload {
  return {
    statement: { id: '', en: '' },
    reason: { id: '', en: '' },
  };
}

export function defaultKompleks1234Payload(): Kompleks1234Payload {
  return {
    statements: [
      { id: '', en: '' },
      { id: '', en: '' },
      { id: '', en: '' },
      { id: '', en: '' },
    ],
  };
}

export function defaultKompleksBsPayload(count = 4): KompleksBsPayload {
  const safeCount = Math.max(MIN_BS_STATEMENTS, Math.min(MAX_BS_STATEMENTS, Math.round(count)));
  return {
    statements: Array.from({ length: safeCount }, () => ({ id: '', en: '' })),
  };
}

/** Safely parses a `sebab_akibat` payload without throwing on null, missing, or malformed shapes. */
export function parseSebabAkibatPayload(raw: unknown): SebabAkibatPayload {
  if (!raw || typeof raw !== 'object') return defaultSebabAkibatPayload();
  const obj = raw as {
    statement?: unknown;
    premise?: unknown;
    reason?: unknown;
    statement_id?: unknown;
    statement_en?: unknown;
    premise_id?: unknown;
    premise_en?: unknown;
    reason_id?: unknown;
    reason_en?: unknown;
  };
  const fromStatement = readBilingualPair(obj.statement);
  const fromPremise = readBilingualPair(obj.premise);
  const statement: BilingualPair = {
    id:
      fromStatement.id.trim()
        ? fromStatement.id
        : fromPremise.id.trim()
          ? fromPremise.id
          : typeof obj.statement_id === 'string' && obj.statement_id.trim()
            ? obj.statement_id
            : typeof obj.premise_id === 'string'
              ? obj.premise_id
              : '',
    en:
      fromStatement.en.trim()
        ? fromStatement.en
        : fromPremise.en.trim()
          ? fromPremise.en
          : typeof obj.statement_en === 'string' && obj.statement_en.trim()
            ? obj.statement_en
            : typeof obj.premise_en === 'string'
              ? obj.premise_en
              : '',
  };

  const fromReason = readBilingualPair(obj.reason);
  const reason: BilingualPair = {
    id: fromReason.id.trim() ? fromReason.id : typeof obj.reason_id === 'string' ? obj.reason_id : '',
    en: fromReason.en.trim() ? fromReason.en : typeof obj.reason_en === 'string' ? obj.reason_en : '',
  };

  return { statement, reason };
}

/** Returns `true` when `format_payload` carries a non-empty `PERNYATAAN` (in either `id` or `en`). */
export function hasSebabAkibatPremise(raw: unknown): boolean {
  const parsed = parseSebabAkibatPayload(raw);
  return Boolean(parsed.statement.id.trim() || parsed.statement.en.trim());
}

/** Safely parses a `kompleks_1234` payload, always returning exactly 4 bilingual rows. */
export function parseKompleks1234Payload(raw: unknown): Kompleks1234Payload {
  const arr =
    raw && typeof raw === 'object' && Array.isArray((raw as { statements?: unknown }).statements)
      ? ((raw as { statements: unknown[] }).statements ?? [])
      : [];
  return {
    statements: [
      readBilingualPair(arr[0]),
      readBilingualPair(arr[1]),
      readBilingualPair(arr[2]),
      readBilingualPair(arr[3]),
    ],
  };
}

/** Safely parses a `kompleks_bs` payload, normalizing row count to 3..5 statements. */
export function parseKompleksBsPayload(raw: unknown): KompleksBsPayload {
  const arr =
    raw && typeof raw === 'object' && Array.isArray((raw as { statements?: unknown }).statements)
      ? ((raw as { statements: unknown[] }).statements ?? [])
      : [];
  const parsed = arr.slice(0, MAX_BS_STATEMENTS).map(readBilingualPair);
  while (parsed.length < MIN_BS_STATEMENTS) {
    parsed.push({ id: '', en: '' });
  }
  return { statements: parsed };
}

/** Normalizes a True/False sequence into deterministic uppercase `'TFTF'` format. */
export function serializeBsSequence(
  entries: ReadonlyArray<'T' | 'F' | 't' | 'f' | boolean>
): string {
  return entries
    .map((v) => {
      if (typeof v === 'boolean') return v ? 'T' : 'F';
      return v.toUpperCase() === 'T' ? 'T' : 'F';
    })
    .join('');
}

/** Parses and validates a True/False sequence (3 to 5 characters, case-insensitive). */
export function parseBsSequence(
  raw: string | null | undefined,
  expectedLength?: number
): Array<'T' | 'F'> | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase();
  if (!/^[TF]+$/.test(cleaned)) return null;
  if (cleaned.length < MIN_BS_STATEMENTS || cleaned.length > MAX_BS_STATEMENTS) return null;
  if (typeof expectedLength === 'number' && cleaned.length !== expectedLength) return null;
  return cleaned.split('') as Array<'T' | 'F'>;
}

/** Resizes a T/F sequence cleanly when rows are added/removed in Setter Studio. */
export function resizeBsSequence(current: string | undefined, nextLength: number): string {
  const safeLen = Math.max(MIN_BS_STATEMENTS, Math.min(MAX_BS_STATEMENTS, nextLength));
  const chars = (current ?? '')
    .toUpperCase()
    .split('')
    .filter((c): c is 'T' | 'F' => c === 'T' || c === 'F');
  while (chars.length < safeLen) chars.push('T');
  return chars.slice(0, safeLen).join('');
}

/** Proportional case-insensitive grading for `kompleks_bs` matching `public.grade_tf_sequence()`. */
export function gradeKompleksBsSequence(
  expectedSeq: string,
  submittedSeq: string,
  maxScore: number
): {
  valid: boolean;
  isCorrect: boolean;
  score: number;
  maxScore: number;
  correctCount: number;
  totalCount: number;
  scoreRatio: number;
  scorePct: number;
  status: TfStatusBucket;
  expected: string;
  submitted: string;
  rowMatches: boolean[];
  statementResults: boolean[];
  diagnostic: string;
  validationError?: string;
} {
  const expected = expectedSeq.trim().toUpperCase();
  const submitted = submittedSeq.trim().toUpperCase();

  if (!/^[TF]{3,5}$/.test(expected)) {
    return {
      valid: false,
      isCorrect: false,
      score: 0,
      maxScore,
      correctCount: 0,
      totalCount: 0,
      scoreRatio: 0,
      scorePct: 0,
      status: 'incorrect',
      expected,
      submitted,
      rowMatches: [],
      statementResults: [],
      diagnostic: 'Answer key sequence is not configured.',
      validationError: 'Answer key sequence is invalid.',
    };
  }

  const graded = gradeTrueFalse(expected, submitted);
  if (!graded.valid) {
    return {
      valid: false,
      isCorrect: false,
      score: 0,
      maxScore,
      correctCount: 0,
      totalCount: expected.length,
      scoreRatio: 0,
      scorePct: 0,
      status: 'incorrect',
      expected,
      submitted,
      rowMatches: [],
      statementResults: [],
      diagnostic: 'Incomplete True/False selection.',
      validationError:
        graded.validationError ??
        `Select True or False for all ${expected.length} statements before submitting.`,
    };
  }

  const proportionalScore = computeContestTfPoints(maxScore, graded.scoreRatio);

  return {
    valid: true,
    isCorrect: graded.isCorrect,
    score: proportionalScore,
    maxScore,
    correctCount: graded.correctCount,
    totalCount: graded.totalCount,
    scoreRatio: graded.scoreRatio,
    scorePct: graded.scorePct,
    status: graded.status,
    expected: graded.expectedNorm,
    submitted: graded.submittedNorm,
    rowMatches: graded.statementResults,
    statementResults: graded.statementResults,
    diagnostic: `${graded.correctCount} / ${graded.totalCount} statements correct (${graded.scorePct}%).`,
  };
}

/** Human-readable OSN subsection label for UI headers, Setter Studio, and filters. */
export function questionFormatLabel(
  questionFormat: QuestionFormat | undefined,
  problemFormat: ProblemFormat,
  uiLang: UiLanguage
): string {
  const qf = normalizeQuestionFormat(questionFormat, problemFormat);
  switch (qf) {
    case 'sebab_akibat':
      return uiLang === 'id' ? 'Sebab-Akibat' : 'Cause and Effect';
    case 'kompleks_1234':
      return uiLang === 'id' ? 'Kompleks 1-2-3-4' : 'Multi-Statement (1-2-3-4)';
    case 'kompleks_bs':
      return uiLang === 'id' ? 'Kompleks Benar-Salah' : 'True / False Statements';
    case 'case_analysis':
      return uiLang === 'id' ? 'Analisis Kasus' : 'Case Analysis';
    case 'derivation':
      return uiLang === 'id' ? 'Kurva & Perhitungan' : 'Curves & Calculations';
    default:
      if (problemFormat === 'NUMERIC') return 'Numeric';
      if (problemFormat === 'JOURNAL') return 'Journal';
      return uiLang === 'id' ? 'Pilihan Ganda' : 'Multiple Choice';
  }
}

/**
 * Exact localized format label for the `/problems` archive TYPE / FORMAT column
 * (replaces generic `MCQ` everywhere in the archive table and mobile cards).
 */
export function archiveFormatLabel(
  problemFormat: ProblemFormat,
  questionFormat: QuestionFormat | undefined,
  uiLang: UiLanguage
): string {
  if (problemFormat === 'ESSAY') return uiLang === 'id' ? 'Esai' : 'Essay';
  if (problemFormat === 'NUMERIC') return 'Numeric';
  if (problemFormat === 'JOURNAL') return 'Journal';
  const qf = normalizeQuestionFormat(questionFormat, problemFormat);
  switch (qf) {
    case 'sebab_akibat':
      return uiLang === 'id' ? 'Sebab-Akibat' : 'Cause & Effect';
    case 'kompleks_1234':
      return uiLang === 'id' ? 'Kompleks 1-2-3-4' : 'Multi-Statement';
    case 'kompleks_bs':
      return uiLang === 'id' ? 'Benar-Salah' : 'True/False';
    default:
      return uiLang === 'id' ? 'Pilihan Ganda' : 'Multiple Choice';
  }
}

/**
 * Compact uppercase micro-label for specialized formats in the `/problems` archive table.
 * Returns `null` for regular standard MCQ rows to keep the table visually quiet.
 */
export function archiveFormatMicroLabel(
  problemFormat: ProblemFormat,
  questionFormat: QuestionFormat | undefined
): string | null {
  if (problemFormat === 'ESSAY') return 'ESSAY';
  if (problemFormat === 'NUMERIC') return 'NUMERIC';
  if (problemFormat === 'JOURNAL') return 'JOURNAL';
  const qf = normalizeQuestionFormat(questionFormat, problemFormat);
  switch (qf) {
    case 'sebab_akibat':
      return 'SEBAB-AKIBAT';
    case 'kompleks_1234':
      return 'KOMPLEKS 1-2-3-4';
    case 'kompleks_bs':
      return 'BENAR-SALAH';
    default:
      return null;
  }
}
