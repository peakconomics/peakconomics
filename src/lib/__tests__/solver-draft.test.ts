import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearSolverDraft,
  createEmptySolverDraft,
  getSolverDraftKey,
  hasSolverDraftContent,
  parseSelectedOptions,
  readSolverDraft,
  serializeSelectedOptions,
  writeSolverDraft,
  type SolverDraftPayload,
} from '@/lib/solver-draft';

describe('solver-draft persistence helper', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
    };
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: mockStorage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    store.clear();
  });

  it('builds the exact peakconomics:draft storage key for practice, contest, and guest sessions', () => {
    expect(getSolverDraftKey('user-123', 'prob-99', null)).toBe(
      'peakconomics:draft:user-123:prob-99:practice'
    );
    expect(getSolverDraftKey(null, 'prob-99', undefined)).toBe(
      'peakconomics:draft:guest:prob-99:practice'
    );
    expect(getSolverDraftKey('user-123', 'prob-99', 'contest-42')).toBe(
      'peakconomics:draft:user-123:prob-99:contest-42'
    );
  });

  it('persists and restores MCQ, Kompleks Benar-Salah, multi-part essay, and legacy essay state across fullscreen exit', () => {
    const key = getSolverDraftKey('user-1', 'prob-essay', null);
    const draft: SolverDraftPayload = {
      version: 1,
      updatedAt: 1700000000000,
      selectedOption: 'B',
      bsAnswers: { 0: 'T', 1: 'F', 2: 'T' },
      essayAnswers: {
        part_a: 'Elastisitas permintaan bersifat elastis karena $|E_d| > 1$.',
        part_b: 'Kurva penawaran bergeser ke kiri.',
      },
      legacyEssayText: 'Analisis lengkap keseimbangan pasar.',
    };

    expect(hasSolverDraftContent(draft)).toBe(true);
    expect(writeSolverDraft(key, draft)).toBe(true);

    const restored = readSolverDraft(key);
    expect(restored).not.toBeNull();
    expect(restored?.selectedOption).toBe('B');
    expect(restored?.bsAnswers).toEqual({ 0: 'T', 1: 'F', 2: 'T' });
    expect(restored?.essayAnswers).toEqual(draft.essayAnswers);
    expect(restored?.legacyEssayText).toBe('Analisis lengkap keseimbangan pasar.');

    // Clearing draft strictly after confirmed server submit removes the key cleanly
    clearSolverDraft(key);
    expect(readSolverDraft(key)).toBeNull();
  });

  it('safely returns null on corrupt JSON or mismatched payload version', () => {
    const key = getSolverDraftKey('user-1', 'prob-1', null);
    store.set(key, '{not valid json');
    expect(readSolverDraft(key)).toBeNull();

    store.set(key, JSON.stringify({ version: 2, selectedOption: 'A' }));
    expect(readSolverDraft(key)).toBeNull();
  });

  it('serializes and parses single and multi-select MCQ options and detects empty drafts', () => {
    expect(hasSolverDraftContent(createEmptySolverDraft())).toBe(false);
    expect(serializeSelectedOptions([])).toBeNull();
    expect(serializeSelectedOptions(['A'])).toBe('A');
    expect(serializeSelectedOptions(['A', 'C'])).toBe('A,C');
    expect(parseSelectedOptions('A,C')).toEqual(['A', 'C']);
    expect(parseSelectedOptions(null)).toEqual([]);
  });
});
