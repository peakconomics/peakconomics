import { AnswerKey, JournalLineInput, SubmissionPayload, Verdict } from '@/lib/types';
import { gradeKompleksBsSequence } from '@/lib/osn-formats';

export interface AccountDefinition {
  code: string;
  nameId: string;
  nameEn: string;
  normalSide: 'D' | 'C';
}

export const STANDARD_ACCOUNTS: AccountDefinition[] = [
  { code: '1101', nameId: 'Kas', nameEn: 'Cash', normalSide: 'D' },
  { code: '1102', nameId: 'Piutang Usaha', nameEn: 'Accounts Receivable', normalSide: 'D' },
  { code: '1103', nameId: 'Perlengkapan', nameEn: 'Supplies', normalSide: 'D' },
  { code: '1104', nameId: 'Persediaan Barang Dagang', nameEn: 'Merchandise Inventory', normalSide: 'D' },
  { code: '1105', nameId: 'Asuransi Dibayar di Muka', nameEn: 'Prepaid Insurance', normalSide: 'D' },
  { code: '1201', nameId: 'Peralatan', nameEn: 'Equipment', normalSide: 'D' },
  { code: '1202', nameId: 'Akumulasi Penyusutan Peralatan', nameEn: 'Accumulated Depreciation', normalSide: 'C' },
  { code: '2101', nameId: 'Utang Usaha', nameEn: 'Accounts Payable', normalSide: 'C' },
  { code: '2102', nameId: 'Utang Gaji', nameEn: 'Salaries Payable', normalSide: 'C' },
  { code: '2103', nameId: 'Pendapatan Diterima di Muka', nameEn: 'Unearned Revenue', normalSide: 'C' },
  { code: '2201', nameId: 'Utang Obligasi', nameEn: 'Bonds Payable', normalSide: 'C' },
  { code: '2202', nameId: 'Diskonto Utang Obligasi', nameEn: 'Discount on Bonds Payable', normalSide: 'D' },
  { code: '3101', nameId: 'Modal Pemilik', nameEn: "Owner's Capital", normalSide: 'C' },
  { code: '3102', nameId: 'Saldo Laba', nameEn: 'Retained Earnings', normalSide: 'C' },
  { code: '4101', nameId: 'Penjualan', nameEn: 'Sales Revenue', normalSide: 'C' },
  { code: '4102', nameId: 'Retur & Potongan Penjualan', nameEn: 'Sales Returns & Allowances', normalSide: 'D' },
  { code: '4103', nameId: 'Pendapatan Jasa', nameEn: 'Service Revenue', normalSide: 'C' },
  { code: '5101', nameId: 'Harga Pokok Penjualan (HPP)', nameEn: 'Cost of Goods Sold', normalSide: 'D' },
  { code: '5102', nameId: 'Beban Gaji', nameEn: 'Salaries Expense', normalSide: 'D' },
  { code: '5103', nameId: 'Beban Penyusutan', nameEn: 'Depreciation Expense', normalSide: 'D' },
  { code: '5104', nameId: 'Beban Asuransi', nameEn: 'Insurance Expense', normalSide: 'D' },
  { code: '5105', nameId: 'Beban Bunga', nameEn: 'Interest Expense', normalSide: 'D' },
];

export interface GradingResult {
  verdict: Exclude<Verdict, 'UNSOLVED'>;
  score: number;
  maxScore: number;
  diagnostic: string;
  validationError?: string;
  /** Returned strictly post-submission for MCQ so wrong attempts highlight the true option in green. */
  correctOptionIds?: string[];
  /** Returned strictly post-submission for `kompleks_bs` so rows highlight cleanly against the key. */
  bsExpectedSequence?: string;
  bsRowMatches?: boolean[];
  /** Proportional True/False accuracy fields (`kompleks_bs`). */
  correctCount?: number;
  totalCount?: number;
  scoreRatio?: number;
  statementResults?: boolean[];
  status?: 'solved' | 'partial' | 'incorrect';
}

export function gradeMcq(
  answerKey: Extract<AnswerKey, { format: 'MCQ' }>,
  selectedOptionIds: string[],
  maxScore: number,
  bsSequence?: string
): GradingResult {
  // Handle Kompleks Benar-Salah deterministic sequence ('TFTF', etc.)
  const expectedBs =
    typeof answerKey.bsSequence === 'string' && answerKey.bsSequence.trim()
      ? answerKey.bsSequence.trim()
      : answerKey.options.length === 0 &&
          answerKey.correctOptionIds.length === 1 &&
          /^[TF]{3,5}$/i.test(answerKey.correctOptionIds[0] ?? '')
        ? answerKey.correctOptionIds[0]
        : null;

  if (expectedBs) {
    const submittedBs = (bsSequence ?? selectedOptionIds[0] ?? '').trim();
    const res = gradeKompleksBsSequence(expectedBs, submittedBs, maxScore);
    return {
      verdict: res.isCorrect ? 'AC' : 'WA',
      score: res.score,
      maxScore: res.maxScore,
      diagnostic: res.diagnostic,
      validationError: res.validationError,
      bsExpectedSequence: res.valid ? res.expected : undefined,
      bsRowMatches: res.valid ? res.rowMatches : undefined,
      correctCount: res.valid ? res.correctCount : undefined,
      totalCount: res.valid ? res.totalCount : undefined,
      scoreRatio: res.valid ? res.scoreRatio : undefined,
      statementResults: res.valid ? res.statementResults : undefined,
      status: res.valid ? res.status : undefined,
    };
  }

  if (selectedOptionIds.length === 0) {
    return {
      verdict: 'WA',
      score: 0,
      maxScore,
      diagnostic: 'No option selected.',
      validationError: 'Select at least one option before submitting.',
    };
  }

  const submitted = [...new Set(selectedOptionIds)].sort();
  const expected = [...new Set(answerKey.correctOptionIds)].sort();

  const isExact =
    submitted.length === expected.length &&
    submitted.every((val, idx) => val === expected[idx]);

  return {
    verdict: isExact ? 'AC' : 'WA',
    score: isExact ? maxScore : 0,
    maxScore,
    correctOptionIds: expected,
    diagnostic: isExact
      ? `Exact choice match (${submitted.join(', ')}).`
      : `Selected [${submitted.join(', ')}] does not match the official answer key.`,
  };
}

export function parseNumericInput(rawInput: string): number | null {
  const cleaned = rawInput.trim().replace(/,/g, '').replace(/\s+/g, '');
  if (!cleaned) return null;
  if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function gradeNumeric(
  answerKey: Extract<AnswerKey, { format: 'NUMERIC' }>,
  rawInput: string,
  maxScore: number
): GradingResult & { parsedValue?: number } {
  const parsed = parseNumericInput(rawInput);
  if (parsed === null) {
    return {
      verdict: 'WA',
      score: 0,
      maxScore,
      diagnostic: 'Invalid numeric input.',
      validationError: 'Enter a valid numeric value (digits, optional decimal point and sign).',
    };
  }

  const diff = Math.abs(parsed - answerKey.expected);
  const allowedDiff =
    answerKey.toleranceMode === 'percent'
      ? Math.abs(answerKey.expected) * (answerKey.tolerance / 100)
      : answerKey.tolerance;

  const isAc = diff <= allowedDiff + 1e-9;

  return {
    verdict: isAc ? 'AC' : 'WA',
    score: isAc ? maxScore : 0,
    maxScore,
    parsedValue: parsed,
    diagnostic: isAc
      ? `Submitted ${parsed} ${answerKey.unit} is within tolerance (±${answerKey.tolerance}${answerKey.toleranceMode === 'percent' ? '%' : ` ${answerKey.unit}`}).`
      : `Submitted ${parsed} ${answerKey.unit} is outside the accepted tolerance range.`,
  };
}

export function checkJournalBalance(lines: JournalLineInput[]): {
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
  hasValidAmounts: boolean;
} {
  let totalDebit = 0;
  let totalCredit = 0;
  let hasValidAmounts = lines.length > 0;

  for (const line of lines) {
    const amt = Number(line.amount);
    if (!Number.isFinite(amt) || amt <= 0 || !line.accountCode) {
      hasValidAmounts = false;
      continue;
    }
    if (line.side === 'D') totalDebit += amt;
    else totalCredit += amt;
  }

  const balanced =
    hasValidAmounts &&
    totalDebit > 0 &&
    Math.abs(totalDebit - totalCredit) < 0.01;

  return {
    totalDebit: Math.round(totalDebit * 100) / 100,
    totalCredit: Math.round(totalCredit * 100) / 100,
    balanced,
    hasValidAmounts,
  };
}

function canonicalizeJournalLine(line: JournalLineInput): string {
  const rounded = Math.round(Number(line.amount) * 100) / 100;
  return `${line.accountCode}|${line.side}|${rounded.toFixed(2)}`;
}

export function gradeJournal(
  answerKey: Extract<AnswerKey, { format: 'JOURNAL' }>,
  lines: JournalLineInput[],
  maxScore: number
): GradingResult {
  if (lines.length === 0) {
    return {
      verdict: 'WA',
      score: 0,
      maxScore,
      diagnostic: 'Journal entry is empty.',
      validationError: 'Add at least two balanced Debit/Credit lines.',
    };
  }

  const balanceCheck = checkJournalBalance(lines);
  if (!balanceCheck.hasValidAmounts) {
    return {
      verdict: 'WA',
      score: 0,
      maxScore,
      diagnostic: 'One or more rows have missing accounts or non-positive amounts.',
      validationError: 'All journal rows require an account and an amount > 0.',
    };
  }

  if (!balanceCheck.balanced) {
    return {
      verdict: 'WA',
      score: 0,
      maxScore,
      diagnostic: `Unbalanced entry: Total Debit (${balanceCheck.totalDebit}) != Total Credit (${balanceCheck.totalCredit}).`,
    };
  }

  const submittedTokens = lines.map(canonicalizeJournalLine);
  const expectedTokens = answerKey.expectedLines.map(canonicalizeJournalLine);

  let isExact = false;
  let matchedCount = 0;

  if (answerKey.orderIndependent) {
    const sortedSub = [...submittedTokens].sort();
    const sortedExp = [...expectedTokens].sort();
    isExact =
      sortedSub.length === sortedExp.length &&
      sortedSub.every((tok, i) => tok === sortedExp[i]);

    const expRemaining = [...expectedTokens];
    for (const tok of submittedTokens) {
      const idx = expRemaining.indexOf(tok);
      if (idx !== -1) {
        matchedCount += 1;
        expRemaining.splice(idx, 1);
      }
    }
  } else {
    isExact =
      submittedTokens.length === expectedTokens.length &&
      submittedTokens.every((tok, i) => tok === expectedTokens[i]);
    matchedCount = submittedTokens.filter((tok, i) => tok === expectedTokens[i]).length;
  }

  return {
    verdict: isExact ? 'AC' : 'WA',
    score: isExact ? maxScore : 0,
    maxScore,
    diagnostic: isExact
      ? `Balanced and exact match across all ${expectedTokens.length} journal lines.`
      : `Balanced entry, but matched ${matchedCount}/${expectedTokens.length} expected account/side/amount lines.`,
  };
}

export function createEssaySubmissionPayload(
  answerKey: Extract<AnswerKey, { format: 'ESSAY' }>,
  responses: Record<string, string>
): GradingResult {
  const nonEmpty = Object.values(responses).some((text) => text.trim().length > 0);
  const maxRubricPoints = answerKey.criteria.reduce((sum, c) => sum + c.maxPoints, 0);

  if (!nonEmpty) {
    return {
      verdict: 'PR',
      score: 0,
      maxScore: maxRubricPoints,
      diagnostic: 'Response is empty.',
      validationError: 'Write your analytical response before submitting for rubric audit.',
    };
  }

  // Essays are NEVER fake-graded as AC/WA. They enter PR (Rubric Self-Audit / Peer Review).
  return {
    verdict: 'PR',
    score: 0,
    maxScore: maxRubricPoints,
    diagnostic:
      'Analytical response recorded. Complete the Official Marking Rubric Self-Audit or submit to Community Peer Review.',
  };
}

/** Server-side entry point: grades a payload against the secret answer key. */
export function evaluateSubmission(
  answerKey: AnswerKey,
  points: number,
  payload: SubmissionPayload
): GradingResult {
  if (answerKey.format === 'MCQ' && payload.format === 'MCQ') {
    return gradeMcq(answerKey, payload.selectedOptionIds, points, payload.bsSequence);
  }
  if (answerKey.format === 'NUMERIC' && payload.format === 'NUMERIC') {
    return gradeNumeric(answerKey, payload.rawValue, points);
  }
  if (answerKey.format === 'JOURNAL' && payload.format === 'JOURNAL') {
    return gradeJournal(answerKey, payload.lines, points);
  }
  if (answerKey.format === 'ESSAY' && payload.format === 'ESSAY') {
    return createEssaySubmissionPayload(answerKey, payload.responses);
  }
  throw new Error(`Mismatched problem format (${answerKey.format}) and payload (${payload.format}).`);
}
