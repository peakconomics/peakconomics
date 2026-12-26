import { describe, expect, it } from 'vitest';
import { formatProblemCode, resolveLocalizedTitle } from '@/lib/localize';

describe('localize — formatProblemCode & CNT- double-prefix guard', () => {
  it('NEVER prepends PKC- or PKO- onto CNT- codes', () => {
    expect(formatProblemCode('CNT-0001', false)).toBe('CNT-0001');
    expect(formatProblemCode('CNT-0001', true)).toBe('CNT-0001');
    expect(formatProblemCode(' cnt-0042 ', false)).toBe('CNT-0042');
  });

  it('strips accidental legacy double-prefix PKC-CNT- / PKO-CNT- cleanly', () => {
    expect(formatProblemCode('PKC-CNT-0001', false)).toBe('CNT-0001');
    expect(formatProblemCode('PKO-CNT-0007', true)).toBe('CNT-0007');
  });

  it('preserves existing PKO- and PKC- prefixes unchanged', () => {
    expect(formatProblemCode('PKO-1001', false)).toBe('PKO-1001');
    expect(formatProblemCode('PKC-2002', true)).toBe('PKC-2002');
  });

  it('prepends PKO- / PKC- only for bare unprefixed codes when isOfficial is boolean', () => {
    expect(formatProblemCode('0105', true)).toBe('PKO-0105');
    expect(formatProblemCode('0105', false)).toBe('PKC-0105');
    expect(formatProblemCode('0105')).toBe('0105');
    expect(formatProblemCode('')).toBe('');
    expect(formatProblemCode(null)).toBe('');
  });

  it('resolves localized title with fallback without displaying raw CNT code when opposite language exists', () => {
    const res = resolveLocalizedTitle(
      { code: 'CNT-0001', title_id: 'Keseimbangan Pasar Kompetitif', title_en: '' },
      'en'
    );
    expect(res.text).toBe('Keseimbangan Pasar Kompetitif');
    expect(res.isFallback).toBe(true);
    expect(res.sourceLang).toBe('id');
  });
});
