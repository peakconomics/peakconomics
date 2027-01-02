import { describe, expect, it } from 'vitest';
import { findLeakedSecretKeys, stripProblemSecrets } from '@/lib/contest-sanitizer';

describe('contest-sanitizer — stripProblemSecrets & findLeakedSecretKeys', () => {
  it('strips secrets from standard MCQ while keeping display fields intact', () => {
    const raw = {
      id: 'p-mcq-1',
      code: 'CNT-0001',
      domain: 'microeconomics',
      format: 'MCQ',
      question_format: 'standard',
      rating: 1300,
      points: 100,
      statements: {
        id: { title: 'Elastisitas Harga', body: 'Hitung elastisitas permintaan.' },
        en: { title: 'Price Elasticity', body: 'Compute price elasticity of demand.' },
      },
      public_spec: {
        format: 'MCQ',
        multiSelect: false,
        options: [
          { id: 'A', labelId: 'Elastis', labelEn: 'Elastic', is_correct: true },
          { id: 'B', labelId: 'Inelastis', labelEn: 'Inelastic', is_correct: false },
        ],
      },
      answer_key: { correctOptionIds: ['A'] },
      correct_option: 'A',
      editorial_id: 'Rahasia pembahasan ID',
      editorial_en: 'Secret editorial EN',
      editorials: { id: 'Rahasia pembahasan ID', en: 'Secret editorial EN' },
      diagram_config: { version: 2 },
      hint_id: 'Petunjuk rahasia',
      hint_en: 'Secret hint',
    };

    const clean = stripProblemSecrets(raw);
    expect(findLeakedSecretKeys(clean)).toEqual([]);
    const json = JSON.stringify(clean);
    expect(json).not.toContain('Rahasia pembahasan ID');
    expect(json).not.toContain('Secret editorial EN');
    expect(json).not.toContain('is_correct');
    expect(json).not.toContain('answer_key');
    expect(clean.code).toBe('CNT-0001');
    expect(clean.public_spec.format).toBe('MCQ');
    if (clean.public_spec.format === 'MCQ') {
      expect(clean.public_spec.options).toHaveLength(2);
      expect(clean.public_spec.options[0].labelEn).toBe('Elastic');
    }
  });

  it('strips secrets from sebab_akibat and kompleks_1234', () => {
    const sebabRaw = {
      id: 'p-sa-1',
      code: 'CNT-0002',
      domain: 'macroeconomics',
      format: 'MCQ',
      question_format: 'sebab_akibat',
      statements: { id: { title: 'Inflasi', body: '' }, en: { title: 'Inflation', body: '' } },
      format_payload: {
        premise: { id: 'Premis ID', en: 'Premise EN' },
        reason: { id: 'Alasan ID', en: 'Reason EN' },
        answer_key: 'B',
        correct_key: 'B',
      },
      editorial_id: 'Pembahasan sebab akibat',
    };
    const k1234Raw = {
      id: 'p-k1234-1',
      code: 'CNT-0003',
      domain: 'monetary',
      format: 'MCQ',
      question_format: 'kompleks_1234',
      statements: { id: { title: 'BI Rate', body: '' }, en: { title: 'Policy Rate', body: '' } },
      format_payload: {
        statements: [
          { id: 'Pernyataan 1', en: 'Statement 1', is_true: true },
          { id: 'Pernyataan 2', en: 'Statement 2', isTrue: false },
          { id: 'Pernyataan 3', en: 'Statement 3', is_true: true },
          { id: 'Pernyataan 4', en: 'Statement 4', isTrue: false },
        ],
      },
      answer_key: { correctOptionIds: ['B'] },
      editorial_en: 'Secret multi-statement editorial',
    };

    const cleanSebab = stripProblemSecrets(sebabRaw);
    const clean1234 = stripProblemSecrets(k1234Raw);

    expect(findLeakedSecretKeys(cleanSebab)).toEqual([]);
    expect(findLeakedSecretKeys(clean1234)).toEqual([]);
    expect(JSON.stringify(cleanSebab)).not.toContain('correct_key');
    expect(JSON.stringify(clean1234)).not.toContain('is_true');
    expect(JSON.stringify(clean1234)).not.toContain('isTrue');
  });

  it('strips nested is_true / isTrue flags from kompleks_bs true/false rows', () => {
    const raw = {
      id: 'p-bs-1',
      code: 'CNT-0004',
      domain: 'international',
      format: 'MCQ',
      question_format: 'kompleks_bs',
      statements: { id: { title: 'Tarif', body: 'Tentukan benar atau salah.' }, en: { title: 'Tariff', body: 'Mark true or false.' } },
      format_payload: {
        statements: [
          { id: 'Tarif menurunkan impor', en: 'Tariff lowers imports', is_true: true },
          { id: 'Tarif menaikkan surplus konsumen', en: 'Tariff raises CS', isTrue: false },
        ],
        rows: [
          { id: 'Baris 1', en: 'Row 1', is_true: true },
        ],
        true_false_rows: [
          { id: 'TF 1', en: 'TF Row 1', is_true: false, isTrue: false },
        ],
        bsSequence: 'TFT',
      },
      answer_key: { bsSequence: 'TFT' },
    };

    const clean = stripProblemSecrets(raw);
    expect(findLeakedSecretKeys(clean)).toEqual([]);
    const json = JSON.stringify(clean);
    expect(json).not.toContain('is_true');
    expect(json).not.toContain('isTrue');
    expect(json).not.toContain('bsSequence');
    expect(json).toContain('Tariff lowers imports');
  });

  it('strips nested reference_key, model_answer, and key_points from multi-part ESSAY', () => {
    const raw = {
      id: 'p-essay-1',
      code: 'CNT-0005',
      domain: 'development',
      format: 'ESSAY',
      question_format: 'case_analysis',
      statements: { id: { title: 'Ketimpangan', body: 'Analisis kurva Lorenz.' }, en: { title: 'Inequality', body: 'Analyze Lorenz curve.' } },
      public_spec: {
        format: 'ESSAY',
        modelAnswerId: 'Jawaban model rahasia',
        modelAnswerEn: 'Secret model answer',
        criteria: [
          { id: 'c1', titleId: 'Analisis', titleEn: 'Analysis', maxPoints: 50, guidanceId: '', guidanceEn: '' },
        ],
      },
      essay_parts: [
        {
          id: 'part-a',
          label: 'a',
          prompt_id: 'Hitung Gini',
          prompt_en: 'Compute Gini',
          max_points: 50,
          reference_key: 'SECRET_REF_KEY_A',
          model_answer: 'SECRET_MODEL_A',
          key_points_id: 'Poin kunci A',
        },
        {
          id: 'part-b',
          label: 'b',
          prompt_id: 'Saran kebijakan',
          prompt_en: 'Policy recommendation',
          max_points: 50,
          referenceKey: 'SECRET_REF_KEY_B',
          grading_notes: 'Internal grader note',
        },
      ],
      essay_part_keys: [
        { part_id: 'part-a', label: 'a', key_points_id: 'Rahasia', key_points_en: 'Secret' },
      ],
    };

    const clean = stripProblemSecrets(raw);
    expect(findLeakedSecretKeys(clean)).toEqual([]);
    const json = JSON.stringify(clean);
    expect(json).not.toContain('SECRET_REF_KEY_A');
    expect(json).not.toContain('SECRET_MODEL_A');
    expect(json).not.toContain('SECRET_REF_KEY_B');
    expect(json).not.toContain('Secret model answer');
    expect(json).not.toContain('Internal grader note');
    expect(clean.essay_parts).toHaveLength(2);
    expect(clean.essay_parts?.[0].prompt_en).toBe('Compute Gini');
  });
});
