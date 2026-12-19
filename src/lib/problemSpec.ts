import { AnswerKey, EssayCriterion, PublicSpec, QuestionFormat } from '@/lib/types';
import {
  getEssayRubricTemplate,
  getKompleks1234Options,
  getSebabAkibatOptions,
  MAX_BS_STATEMENTS,
  MIN_BS_STATEMENTS,
  parseBsSequence,
} from '@/lib/osn-formats';

/** Derives the solver-visible spec from the full (secret) answer key. */
export function derivePublicSpec(key: AnswerKey): PublicSpec {
  switch (key.format) {
    case 'MCQ':
      return {
        format: 'MCQ',
        multiSelect: key.multiSelect,
        options: key.options.map((o) => ({ id: o.id, labelId: o.labelId, labelEn: o.labelEn })),
      };
    case 'NUMERIC':
      return { format: 'NUMERIC', unit: key.unit, tolerance: key.tolerance, toleranceMode: key.toleranceMode };
    case 'JOURNAL':
      return { format: 'JOURNAL', orderIndependent: key.orderIndependent };
    case 'ESSAY':
      return {
        format: 'ESSAY',
        criteria: key.criteria as EssayCriterion[],
        // Never leak model answers into `public_spec`; stored strictly in `problem_secrets` & `problem_keys`
        modelAnswerId: '',
        modelAnswerEn: '',
      };
  }
}

export function defaultAnswerKey(
  format: AnswerKey['format'],
  questionFormat?: QuestionFormat
): AnswerKey {
  switch (format) {
    case 'MCQ': {
      if (questionFormat === 'sebab_akibat') {
        return {
          format: 'MCQ',
          multiSelect: false,
          options: getSebabAkibatOptions(),
          correctOptionIds: [],
        };
      }
      if (questionFormat === 'kompleks_1234') {
        return {
          format: 'MCQ',
          multiSelect: false,
          options: getKompleks1234Options(),
          correctOptionIds: [],
        };
      }
      if (questionFormat === 'kompleks_bs') {
        return {
          format: 'MCQ',
          multiSelect: false,
          options: [],
          correctOptionIds: ['TTTT'],
          bsSequence: 'TTTT',
        };
      }
      return {
        format: 'MCQ',
        multiSelect: false,
        options: [
          { id: 'A', labelId: '', labelEn: '' },
          { id: 'B', labelId: '', labelEn: '' },
          { id: 'C', labelId: '', labelEn: '' },
          { id: 'D', labelId: '', labelEn: '' },
        ],
        correctOptionIds: [],
      };
    }
    case 'NUMERIC':
      return { format: 'NUMERIC', expected: 0, unit: '', tolerance: 0.01, toleranceMode: 'absolute' };
    case 'JOURNAL':
      return {
        format: 'JOURNAL',
        orderIndependent: true,
        expectedLines: [
          { accountCode: '1101', side: 'D', amount: 0 },
          { accountCode: '4103', side: 'C', amount: 0 },
        ],
      };
    case 'ESSAY': {
      const sub = questionFormat === 'derivation' ? 'derivation' : 'case_analysis';
      return {
        format: 'ESSAY',
        criteria: getEssayRubricTemplate(sub),
        modelAnswerId: '',
        modelAnswerEn: '',
      };
    }
  }
}

export interface EssayRubricValidation {
  valid: boolean;
  totalPoints: number;
  hasZeroOrNegativePoints: boolean;
  hasMissingTitle: boolean;
  isSumExactly100: boolean;
  errors: string[];
}

/**
 * Pure deterministic Essay rubric validator:
 * enforces >= 1 criterion, each criterion >= 1 point with a title, and totalPoints === 100.
 */
export function validateEssayRubric(criteria: EssayCriterion[]): EssayRubricValidation {
  const totalPoints = criteria.reduce(
    (sum, c) => sum + (Number.isFinite(c.maxPoints) ? c.maxPoints : 0),
    0
  );
  const hasZeroOrNegativePoints = criteria.some(
    (c) => !Number.isFinite(c.maxPoints) || c.maxPoints < 1
  );
  const hasMissingTitle = criteria.some((c) => !(c.titleId.trim() || c.titleEn.trim()));
  const isSumExactly100 = totalPoints === 100;
  const errors: string[] = [];

  if (criteria.length === 0) {
    errors.push('Add at least one rubric criterion.');
  }
  if (hasZeroOrNegativePoints) {
    errors.push('Every rubric criterion must have at least 1 point.');
  }
  if (hasMissingTitle) {
    errors.push('Every rubric criterion needs a title.');
  }
  if (criteria.length > 0 && !isSumExactly100) {
    errors.push('Rubric points must total exactly 100.');
  }

  return {
    valid: errors.length === 0,
    totalPoints,
    hasZeroOrNegativePoints,
    hasMissingTitle,
    isSumExactly100,
    errors,
  };
}

/** Returns a list of human-readable issues that block publishing. */
export function validateAnswerKey(
  key: AnswerKey,
  questionFormat?: QuestionFormat
): string[] {
  const errors: string[] = [];
  if (key.format === 'MCQ') {
    if (questionFormat === 'kompleks_bs' || typeof key.bsSequence === 'string') {
      const seq = key.bsSequence ?? key.correctOptionIds[0] ?? '';
      const parsed = parseBsSequence(seq);
      if (!parsed || parsed.length < MIN_BS_STATEMENTS || parsed.length > MAX_BS_STATEMENTS) {
        errors.push(`Kompleks Benar-Salah requires ${MIN_BS_STATEMENTS} to ${MAX_BS_STATEMENTS} True/False answers.`);
      }
      return errors;
    }
    if (key.options.length < 2) errors.push('MCQ needs at least 2 options.');
    if (key.options.some((o) => !(o.labelId.trim() || o.labelEn.trim()))) errors.push('Every MCQ option needs text.');
    if (key.correctOptionIds.length === 0) errors.push('Mark at least one correct option.');
    if (!key.multiSelect && key.correctOptionIds.length > 1) errors.push('Single-select MCQ must have exactly one correct option.');
  }
  if (key.format === 'NUMERIC') {
    if (!Number.isFinite(key.expected)) errors.push('Expected numeric answer is required.');
    if (!(key.tolerance >= 0)) errors.push('Tolerance must be ≥ 0.');
  }
  if (key.format === 'JOURNAL') {
    if (key.expectedLines.length < 2) errors.push('Journal needs at least 2 lines.');
    const d = key.expectedLines.filter((l) => l.side === 'D').reduce((s, l) => s + l.amount, 0);
    const c = key.expectedLines.filter((l) => l.side === 'C').reduce((s, l) => s + l.amount, 0);
    if (key.expectedLines.some((l) => !(l.amount > 0))) errors.push('Every journal line needs an amount > 0.');
    if (Math.abs(d - c) >= 0.01) errors.push('Expected journal lines must balance (debits = credits).');
  }
  if (key.format === 'ESSAY') {
    const rubricCheck = validateEssayRubric(key.criteria);
    errors.push(...rubricCheck.errors);
  }
  return errors;
}
