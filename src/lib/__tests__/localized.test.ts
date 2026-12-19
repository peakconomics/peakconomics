import { describe, expect, it } from 'vitest';
import {
  domainLabel,
  resolveBilingualPair,
  resolveLocalizedText,
  resolveProblemContent,
  resolveProblemTitle,
} from '@/lib/i18n/dictionary';
import { normalizeProblemRow, normalizeProblemRows } from '@/lib/problems-api';

describe('Safe Bilingual Resolution & Problem Normalization', () => {
  it('resolveLocalizedText handles objects, plain strings, null, and undefined without throwing', () => {
    expect(resolveLocalizedText({ id: 'Elastisitas', en: 'Elasticity' }, 'en')).toBe('Elasticity');
    expect(resolveLocalizedText({ id: 'Elastisitas', en: 'Elasticity' }, 'id')).toBe('Elastisitas');
    expect(resolveLocalizedText({ id: 'Hanya ID' }, 'en')).toBe('Hanya ID');
    expect(resolveLocalizedText({ en: 'English Only' }, 'id')).toBe('English Only');
    expect(resolveLocalizedText({ id: '', en: 'Fallback EN' }, 'id')).toBe('Fallback EN');
    expect(resolveLocalizedText('Plain string value', 'en')).toBe('Plain string value');
    expect(resolveLocalizedText('Plain string value', 'id')).toBe('Plain string value');
    expect(resolveLocalizedText(null, 'en')).toBe('');
    expect(resolveLocalizedText(undefined, 'id', 'Fallback')).toBe('Fallback');
    expect(resolveLocalizedText({}, 'en', 'Untitled')).toBe('Untitled');
  });

  it('resolveBilingualPair picks preferred language and falls back cleanly', () => {
    expect(resolveBilingualPair('Opsi A', 'Option A', 'en')).toBe('Option A');
    expect(resolveBilingualPair('Opsi A', '', 'en')).toBe('Opsi A');
    expect(resolveBilingualPair(undefined, 'Only EN', 'id')).toBe('Only EN');
    expect(resolveBilingualPair(undefined, undefined, 'en', 'A')).toBe('A');
  });

  it('resolveProblemContent never crashes when editorials is undefined (problems_public view regression)', () => {
    // Reproduces the exact crash: problems_public strips `editorials` for anti-cheat
    const publicProblemRow = {
      code: 'PKC-4012',
      statements: {
        id: { title: 'Keseimbangan Pasar', body: 'Diketahui $Q_d = 100 - 2P$.' },
        en: { title: '', body: '' },
      },
      // editorials intentionally omitted (undefined)
    };

    const resolvedEn = resolveProblemContent(publicProblemRow, 'en');
    expect(resolvedEn.langUsed).toBe('id');
    expect(resolvedEn.isFallback).toBe(true);
    expect(resolvedEn.statement.title).toBe('Keseimbangan Pasar');
    expect(resolvedEn.statement.body).toBe('Diketahui $Q_d = 100 - 2P$.');
    expect(resolvedEn.editorial).toBe('');
    expect(resolvedEn.hasId).toBe(true);
    expect(resolvedEn.hasEn).toBe(false);
  });

  it('resolveProblemContent handles nullish or string statements and editorials gracefully', () => {
    const missingEverything = resolveProblemContent({ code: 'PKC-9999' }, 'en');
    expect(missingEverything.statement.title).toBe('PKC-9999');
    expect(missingEverything.statement.body).toBe('');
    expect(missingEverything.editorial).toBe('');

    const plainStrings = resolveProblemContent(
      {
        code: 'PKC-1001',
        title: 'Legacy Plain Title',
        statements: 'Plain markdown body',
        editorials: 'Plain editorial note',
      },
      'en'
    );
    expect(plainStrings.statement.title).toBe('Legacy Plain Title');
    expect(plainStrings.statement.body).toBe('Plain markdown body');
    expect(plainStrings.editorial).toBe('Plain editorial note');
  });

  it('resolveProblemTitle works across bilingual statements, single-language proposals, top-level strings, and missing fields', () => {
    expect(
      resolveProblemTitle(
        { code: 'PKC-101', statements: { id: { title: 'Judul ID', body: '' }, en: { title: '', body: '' } } },
        'en',
        'PKC-101'
      )
    ).toBe('Judul ID');

    expect(
      resolveProblemTitle(
        { code: 'PKC-102', statements: { id: { title: '', body: '' }, en: { title: 'EN Title', body: '' } } },
        'id',
        'PKC-102'
      )
    ).toBe('EN Title');

    expect(resolveProblemTitle({ code: 'PKC-103', title: 'Direct Title' }, 'en')).toBe('Direct Title');
    expect(resolveProblemTitle({ code: 'PKC-104', statements: null }, 'en')).toBe('PKC-104');
    expect(resolveProblemTitle(undefined, 'en', 'Fallback')).toBe('Fallback');
  });

  it('normalizeProblemRow normalizes partial problems_public rows, missing tags, and nested MCQ option labels', () => {
    const rawFromPublicView = {
      id: 'prob-1',
      code: 'PKC-5001',
      author_id: 'user-1',
      domain: 'microeconomics',
      tags: null,
      format: 'MCQ',
      osn_level: 'OSN-P',
      rating: 1400,
      points: 100,
      suggested_minutes: 5,
      statements: { id: { title: 'Soal Baru', body: 'Hitung MR.' } },
      // editorials omitted by problems_public
      public_spec: {
        format: 'MCQ',
        multiSelect: false,
        options: [
          { id: 'A', label: { id: 'Rp 10.000', en: 'IDR 10,000' } },
          { id: 'B', label: 'Rp 20.000' },
        ],
      },
      status: 'published',
    };

    const normalized = normalizeProblemRow(rawFromPublicView);
    expect(normalized.editorials).toEqual({ id: '', en: '' });
    expect(normalized.statements.en).toEqual({ title: '', body: '' });
    expect(normalized.statements.id?.title).toBe('Soal Baru');
    expect(normalized.tags).toEqual([]);
    expect(normalized.public_spec.format).toBe('MCQ');
    if (normalized.public_spec.format === 'MCQ') {
      expect(normalized.public_spec.options).toEqual([
        { id: 'A', labelId: 'Rp 10.000', labelEn: 'IDR 10,000' },
        { id: 'B', labelId: 'Rp 20.000', labelEn: 'Rp 20.000' },
      ]);
    }

    // Mapping normalized rows with resolveProblemContent must never throw
    const mapped = normalizeProblemRows([rawFromPublicView, { id: 'prob-2', code: 'PKC-5002' }]).map((p) =>
      resolveProblemContent(p, 'en')
    );
    expect(mapped).toHaveLength(2);
    expect(mapped[0].statement.title).toBe('Soal Baru');
    expect(mapped[1].statement.title).toBe('PKC-5002');
  });

  it('domainLabel safely normalizes legacy accounting, unknown, or empty domains to Microeconomics', () => {
    expect(domainLabel('en', 'microeconomics')).toBe('Microeconomics');
    expect(domainLabel('id', 'microeconomics')).toBe('Mikroekonomi');
    expect(domainLabel('en', 'accounting')).toBe('Microeconomics');
    expect(domainLabel('id', 'akuntansi')).toBe('Mikroekonomi');
    expect(domainLabel('en', 'custom_domain')).toBe('Microeconomics');
    expect(domainLabel('en', undefined)).toBe('');
  });
});
