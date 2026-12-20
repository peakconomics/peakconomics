import { describe, expect, it } from 'vitest';
import {
  archiveFormatMicroLabel,
  getEssayRubricTemplate,
  getKompleks1234Options,
  getSebabAkibatOptions,
  gradeKompleksBsSequence,
  MAX_BS_STATEMENTS,
  MIN_BS_STATEMENTS,
  normalizeQuestionFormat,
  parseBsSequence,
  parseKompleks1234Payload,
  parseKompleksBsPayload,
  parseSebabAkibatPayload,
  resizeBsSequence,
  serializeBsSequence,
} from '@/lib/osn-formats';
import { evaluateSubmission } from '@/lib/grading/engine';
import { defaultAnswerKey, validateAnswerKey } from '@/lib/problemSpec';

describe('OSN Question Subtypes & Kompleks Benar-Salah', () => {
  it('generates canonical bilingual A-E options for Sebab-Akibat', () => {
    const opts = getSebabAkibatOptions();
    expect(opts.map((o) => o.id)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(opts[0].labelId).toBe(
      'Pernyataan benar, alasan benar, dan keduanya menunjukkan hubungan sebab akibat.'
    );
    expect(opts[0].labelEn).toBe(
      'Statement is true, reason is true, and the reason explains the statement.'
    );
    expect(opts[1].labelId).toContain('tidak menunjukkan hubungan sebab akibat');
    expect(opts[2].labelEn).toBe('Statement is true and reason is false.');
    expect(opts[3].labelEn).toBe('Statement is false and reason is true.');
    expect(opts[4].labelId).toBe('Pernyataan dan alasan keduanya salah.');
    expect(opts[4].labelEn).toBe('Both statement and reason are false.');
  });

  it('generates canonical bilingual A-E combination options for Kompleks 1-2-3-4', () => {
    const opts = getKompleks1234Options();
    expect(opts.map((o) => o.id)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(opts[0].labelId).toBe('Jika (1), (2), dan (3) benar');
    expect(opts[0].labelEn).toBe('If (1), (2), and (3) are correct');
    expect(opts[1].labelId).toBe('Jika (1) dan (3) benar');
    expect(opts[2].labelEn).toBe('If (2) and (4) are correct');
    expect(opts[3].labelId).toBe('Jika hanya (4) yang benar');
    expect(opts[4].labelId).toBe('Jika semuanya benar');
    expect(opts[4].labelEn).toBe('If all statements are correct');
  });

  it('serializes, parses, resizes, and grades Kompleks Benar-Salah (3 to 5 rows) case-insensitively', () => {
    expect(serializeBsSequence(['T', 'f', true, false])).toBe('TFTF');
    expect(parseBsSequence('tftf', 4)).toEqual(['T', 'F', 'T', 'F']);
    expect(parseBsSequence('TF')).toBeNull(); // < 3 rows rejected
    expect(parseBsSequence('TFTFTF')).toBeNull(); // > 5 rows rejected
    expect(parseBsSequence('TXFT')).toBeNull(); // invalid char rejected
    expect(parseBsSequence('TTT', 4)).toBeNull(); // length mismatch rejected

    expect(resizeBsSequence('TF', 4)).toBe('TFTT');
    expect(resizeBsSequence('TFTFT', 3)).toBe('TFT');

    const exact = gradeKompleksBsSequence('TFTF', 'tftf', 100);
    expect(exact.valid).toBe(true);
    expect(exact.isCorrect).toBe(true);
    expect(exact.score).toBe(100);
    expect(exact.rowMatches).toEqual([true, true, true, true]);

    const partial = gradeKompleksBsSequence('TTFF', 'TFTF', 100);
    expect(partial.valid).toBe(true);
    expect(partial.isCorrect).toBe(false);
    expect(partial.status).toBe('partial');
    expect(partial.correctCount).toBe(2);
    expect(partial.totalCount).toBe(4);
    expect(partial.scoreRatio).toBe(0.5);
    expect(partial.score).toBe(50);
    expect(partial.rowMatches).toEqual([true, false, false, true]);

    const incomplete = gradeKompleksBsSequence('TTFF', 'TT', 100);
    expect(incomplete.valid).toBe(false);
    expect(incomplete.validationError).toBeTruthy();

    // End-to-end grading engine check
    const key = defaultAnswerKey('MCQ', 'kompleks_bs');
    expect(validateAnswerKey(key, 'kompleks_bs')).toEqual([]);
    const ac = evaluateSubmission(key, 100, {
      format: 'MCQ',
      selectedOptionIds: ['tttt'],
      bsSequence: 'tttt',
    });
    expect(ac.verdict).toBe('AC');
    expect(ac.bsExpectedSequence).toBe('TTTT');
    expect(ac.bsRowMatches).toEqual([true, true, true, true]);
  });

  it('safely parses missing or partial format_payload objects without crashing', () => {
    const emptySebab = parseSebabAkibatPayload(null);
    expect(emptySebab).toEqual({
      statement: { id: '', en: '' },
      reason: { id: '', en: '' },
    });

    const partialSebab = parseSebabAkibatPayload({ statement: { id: 'Pernyataan A' } });
    expect(partialSebab.statement).toEqual({ id: 'Pernyataan A', en: '' });
    expect(partialSebab.reason).toEqual({ id: '', en: '' });

    const partial1234 = parseKompleks1234Payload({ statements: [{ id: 'Satu' }] });
    expect(partial1234.statements).toHaveLength(4);
    expect(partial1234.statements[0]).toEqual({ id: 'Satu', en: '' });
    expect(partial1234.statements[3]).toEqual({ id: '', en: '' });

    const emptyBs = parseKompleksBsPayload(undefined);
    expect(emptyBs.statements).toHaveLength(MIN_BS_STATEMENTS);

    const oversizedBs = parseKompleksBsPayload({
      statements: Array.from({ length: 8 }, (_, i) => ({ id: `S${i + 1}`, en: `E${i + 1}` })),
    });
    expect(oversizedBs.statements).toHaveLength(MAX_BS_STATEMENTS);
  });

  it('provides Essay templates, format normalization, and clean archive micro-labels', () => {
    expect(getEssayRubricTemplate('case_analysis').reduce((s, c) => s + c.maxPoints, 0)).toBe(100);
    expect(getEssayRubricTemplate('derivation').reduce((s, c) => s + c.maxPoints, 0)).toBe(100);

    expect(normalizeQuestionFormat(undefined, 'MCQ')).toBe('standard');
    expect(normalizeQuestionFormat(undefined, 'ESSAY')).toBe('case_analysis');
    expect(normalizeQuestionFormat('kompleks_bs', 'MCQ')).toBe('kompleks_bs');

    expect(archiveFormatMicroLabel('MCQ', 'standard')).toBeNull();
    expect(archiveFormatMicroLabel('MCQ', 'sebab_akibat')).toBe('SEBAB-AKIBAT');
    expect(archiveFormatMicroLabel('MCQ', 'kompleks_1234')).toBe('KOMPLEKS 1-2-3-4');
    expect(archiveFormatMicroLabel('MCQ', 'kompleks_bs')).toBe('BENAR-SALAH');
    expect(archiveFormatMicroLabel('ESSAY', 'case_analysis')).toBe('ESSAY');
  });
});
