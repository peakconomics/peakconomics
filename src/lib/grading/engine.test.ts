import { describe, expect, it } from 'vitest';
import {
  checkJournalBalance,
  createEssaySubmissionPayload,
  gradeJournal,
  gradeMcq,
  gradeNumeric,
  parseNumericInput,
} from './engine';
import { getRatingTier } from '@/lib/rating';
import { resolveProblemContent } from '@/lib/i18n/dictionary';
import { AnswerKey } from '@/lib/types';
import { derivePublicSpec, validateAnswerKey } from '@/lib/problemSpec';

describe('Grading Engine (Deterministic Auto-Grading + Honest Essay Boundaries)', () => {
  it('grades single and multi-select MCQ accurately', () => {
    const singleMcq: Extract<AnswerKey, { format: 'MCQ' }> = {
      format: 'MCQ',
      multiSelect: false,
      options: [
        { id: 'A', labelId: 'A', labelEn: 'A' },
        { id: 'B', labelId: 'B', labelEn: 'B' },
      ],
      correctOptionIds: ['B'],
    };

    expect(gradeMcq(singleMcq, ['B'], 100)).toMatchObject({ verdict: 'AC', score: 100 });
    expect(gradeMcq(singleMcq, ['A'], 100)).toMatchObject({ verdict: 'WA', score: 0 });
    expect(gradeMcq(singleMcq, [], 100).validationError).toBeTruthy();

    const multiMcq: Extract<AnswerKey, { format: 'MCQ' }> = {
      format: 'MCQ',
      multiSelect: true,
      options: [
        { id: 'A', labelId: 'A', labelEn: 'A' },
        { id: 'B', labelId: 'B', labelEn: 'B' },
        { id: 'C', labelId: 'C', labelEn: 'C' },
      ],
      correctOptionIds: ['A', 'C'],
    };

    expect(gradeMcq(multiMcq, ['C', 'A'], 200)).toMatchObject({ verdict: 'AC', score: 200 });
    expect(gradeMcq(multiMcq, ['A'], 200)).toMatchObject({ verdict: 'WA', score: 0 });
    expect(gradeMcq(multiMcq, ['A', 'B', 'C'], 200)).toMatchObject({ verdict: 'WA', score: 0 });
  });

  it('parses and grades NUMERIC inputs with absolute and percentage tolerances', () => {
    expect(parseNumericInput('11,716,594')).toBe(11716594);
    expect(parseNumericInput(' -4.25 ')).toBe(-4.25);
    expect(parseNumericInput('abc')).toBeNull();
    expect(parseNumericInput('')).toBeNull();

    const absKey: Extract<AnswerKey, { format: 'NUMERIC' }> = {
      format: 'NUMERIC',
      expected: 1.29,
      unit: '',
      tolerance: 0.02,
      toleranceMode: 'absolute',
    };

    expect(gradeNumeric(absKey, '1.29', 150)).toMatchObject({ verdict: 'AC', score: 150 });
    expect(gradeNumeric(absKey, '1.31', 150)).toMatchObject({ verdict: 'AC', score: 150 });
    expect(gradeNumeric(absKey, '1.32', 150)).toMatchObject({ verdict: 'WA', score: 0 });
    expect(gradeNumeric(absKey, 'not-a-number', 150).validationError).toBeTruthy();

    const pctKey: Extract<AnswerKey, { format: 'NUMERIC' }> = {
      format: 'NUMERIC',
      expected: 1000,
      unit: 'Rp',
      tolerance: 1,
      toleranceMode: 'percent',
    };

    expect(gradeNumeric(pctKey, '1010', 100)).toMatchObject({ verdict: 'AC', score: 100 });
    expect(gradeNumeric(pctKey, '990', 100)).toMatchObject({ verdict: 'AC', score: 100 });
    expect(gradeNumeric(pctKey, '1011', 100)).toMatchObject({ verdict: 'WA', score: 0 });
  });

  it('validates JOURNAL debit/credit balance and canonicalized row equality', () => {
    const journalKey: Extract<AnswerKey, { format: 'JOURNAL' }> = {
      format: 'JOURNAL',
      orderIndependent: true,
      expectedLines: [
        { accountCode: '5104', side: 'D', amount: 8000000 },
        { accountCode: '1105', side: 'C', amount: 8000000 },
      ],
    };

    const unbalanced = checkJournalBalance([
      { accountCode: '5104', side: 'D', amount: 8000000 },
      { accountCode: '1105', side: 'C', amount: 7500000 },
    ]);
    expect(unbalanced.balanced).toBe(false);
    expect(
      gradeJournal(
        journalKey,
        [
          { accountCode: '5104', side: 'D', amount: 8000000 },
          { accountCode: '1105', side: 'C', amount: 7500000 },
        ],
        200
      )
    ).toMatchObject({ verdict: 'WA', score: 0 });

    // Order-independent exact match
    expect(
      gradeJournal(
        journalKey,
        [
          { accountCode: '1105', side: 'C', amount: 8000000 },
          { accountCode: '5104', side: 'D', amount: 8000000 },
        ],
        200
      )
    ).toMatchObject({ verdict: 'AC', score: 200 });

    // Strict order mode rejects swapped order
    const strictKey = { ...journalKey, orderIndependent: false };
    expect(
      gradeJournal(
        strictKey,
        [
          { accountCode: '1105', side: 'C', amount: 8000000 },
          { accountCode: '5104', side: 'D', amount: 8000000 },
        ],
        200
      )
    ).toMatchObject({ verdict: 'WA', score: 0 });
  });

  it('never fake-grades ESSAY submissions as AC or WA, always returning PR', () => {
    const essayKey: Extract<AnswerKey, { format: 'ESSAY' }> = {
      format: 'ESSAY',
      criteria: [
        {
          id: 'c1',
          titleId: 'Mekanisme Transmisi',
          titleEn: 'Transmission Mechanism',
          maxPoints: 10,
          guidanceId: 'Jelaskan kurs & suku bunga.',
          guidanceEn: 'Explain exchange rate & interest rate.',
        },
        {
          id: 'c2',
          titleId: 'Dampak Output',
          titleEn: 'Output Impact',
          maxPoints: 15,
          guidanceId: 'Analisis kurva IS-LM.',
          guidanceEn: 'Analyze IS-LM curve.',
        },
      ],
      modelAnswerId: 'Contoh jawaban',
      modelAnswerEn: 'Sample model answer',
    };

    const result = createEssaySubmissionPayload(essayKey, {
      a: 'Kenaikan BI Rate menekan inflasi impor melalui apresiasi Rupiah.',
    });
    expect(result.verdict).toBe('PR');
    expect(result.maxScore).toBe(25);
    expect(result.score).toBe(0);

    const emptyResult = createEssaySubmissionPayload(essayKey, { a: '   ' });
    expect(emptyResult.validationError).toBeTruthy();
  });
});

describe('Rating Tiers & Bilingual Fallback Resolution', () => {
  it('maps OSN rating boundaries accurately', () => {
    expect(getRatingTier(0).id).toBe('osn-k');
    expect(getRatingTier(1199).id).toBe('osn-k');
    expect(getRatingTier(1200).id).toBe('osn-p');
    expect(getRatingTier(1499).id).toBe('osn-p');
    expect(getRatingTier(1500).id).toBe('osn-n');
    expect(getRatingTier(1799).id).toBe('osn-n');
    expect(getRatingTier(1800).id).toBe('pelatnas');
    expect(getRatingTier(2099).id).toBe('pelatnas');
    expect(getRatingTier(2100).id).toBe('ieo-gm');
    expect(getRatingTier(2400).hasGrandmasterRing).toBe(true);
  });

  it('reports fallback when a problem only has an Indonesian statement', () => {
    const idOnlyProblem = {
      statements: {
        id: { title: 'Analisis Neraca Saldo', body: 'Soal berbahasa Indonesia.' },
      },
      editorials: {
        id: 'Pembahasan Bahasa Indonesia.',
      },
    };

    const enView = resolveProblemContent(idOnlyProblem, 'en');
    expect(enView.isFallback).toBe(true);
    expect(enView.langUsed).toBe('id');
    expect(enView.statement?.title).toBe('Analisis Neraca Saldo');

    const idView = resolveProblemContent(idOnlyProblem, 'id');
    expect(idView.isFallback).toBe(false);
    expect(idView.langUsed).toBe('id');
  });
});

describe('Problem spec helpers', () => {
  it('never leaks the secret MCQ key into the public spec', () => {
    const key: AnswerKey = {
      format: 'MCQ',
      multiSelect: false,
      options: [
        { id: 'A', labelId: 'a', labelEn: 'a', explanationEn: 'secret hint' },
        { id: 'B', labelId: 'b', labelEn: 'b' },
      ],
      correctOptionIds: ['B'],
    };
    const spec = derivePublicSpec(key);
    expect(JSON.stringify(spec)).not.toContain('correctOptionIds');
    expect(JSON.stringify(spec)).not.toContain('secret hint');
  });

  it('validates unbalanced journal keys and empty MCQ keys', () => {
    expect(
      validateAnswerKey({
        format: 'JOURNAL',
        orderIndependent: true,
        expectedLines: [
          { accountCode: '1101', side: 'D', amount: 100 },
          { accountCode: '4103', side: 'C', amount: 90 },
        ],
      }).length
    ).toBeGreaterThan(0);
    expect(
      validateAnswerKey({
        format: 'MCQ',
        multiSelect: false,
        options: [
          { id: 'A', labelId: 'x', labelEn: '' },
          { id: 'B', labelId: 'y', labelEn: '' },
        ],
        correctOptionIds: [],
      }).length
    ).toBeGreaterThan(0);
  });
});
