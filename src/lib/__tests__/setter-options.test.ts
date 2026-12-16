import { describe, expect, it } from 'vitest';
import {
  addMcqOption,
  MAX_MCQ_OPTIONS,
  MIN_MCQ_OPTIONS,
  moveMcqOption,
  removeMcqOption,
  type McqAnswerKey,
} from '@/lib/setter-options';

function makeKey(count = 4, correctOptionIds: string[] = ['D'], multiSelect = false): McqAnswerKey {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
  return {
    format: 'MCQ',
    multiSelect,
    options: letters.slice(0, count).map((id) => ({
      id,
      labelId: `Pilihan ${id}`,
      labelEn: `Choice ${id}`,
    })),
    correctOptionIds,
  };
}

describe('Setter Studio MCQ Option Add / Remove / Reorder Synchronization', () => {
  it('adds options sequentially up to MAX_MCQ_OPTIONS (6, A–F) and caps at 6', () => {
    let key = makeKey(2, ['A']);
    for (let i = 0; i < 8; i += 1) {
      key = addMcqOption(key);
    }
    expect(key.options).toHaveLength(MAX_MCQ_OPTIONS);
    expect(key.options.map((o) => o.id)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });

  it('removes an option before the correct answer, re-indexes A–F in both id & en, and shifts correct_option (D -> C)', () => {
    const initial = makeKey(4, ['D']);
    // Delete index 1 ('B')
    const { key, removedActiveCorrect } = removeMcqOption(initial, 1);

    expect(removedActiveCorrect).toBe(false);
    expect(key.options.map((o) => o.id)).toEqual(['A', 'B', 'C']);
    expect(key.options.map((o) => o.labelId)).toEqual(['Pilihan A', 'Pilihan C', 'Pilihan D']);
    expect(key.options.map((o) => o.labelEn)).toEqual(['Choice A', 'Choice C', 'Choice D']);
    expect(key.correctOptionIds).toEqual(['C']);
  });

  it('clears correctOptionIds and flags removedActiveCorrect when deleting the currently marked correct option', () => {
    const initial = makeKey(4, ['B']);
    const { key, removedActiveCorrect } = removeMcqOption(initial, 1);

    expect(removedActiveCorrect).toBe(true);
    expect(key.options.map((o) => o.id)).toEqual(['A', 'B', 'C']);
    expect(key.correctOptionIds).toEqual([]);
  });

  it('prevents removing below MIN_MCQ_OPTIONS (2, A–B)', () => {
    const two = makeKey(2, ['A']);
    const { key, removedActiveCorrect } = removeMcqOption(two, 0);

    expect(removedActiveCorrect).toBe(false);
    expect(key.options).toHaveLength(MIN_MCQ_OPTIONS);
    expect(key.options.map((o) => o.id)).toEqual(['A', 'B']);
    expect(key.correctOptionIds).toEqual(['A']);
  });

  it('reorders options up/down while keeping A–F labels sequential and correctOptionIds synced', () => {
    const initial = makeKey(4, ['C']);
    // Move 'C' (index 2) up to index 1 -> becomes 'B'
    const movedUp = moveMcqOption(initial, 2, 'up');
    expect(movedUp.options.map((o) => o.id)).toEqual(['A', 'B', 'C', 'D']);
    expect(movedUp.options[1].labelEn).toBe('Choice C');
    expect(movedUp.correctOptionIds).toEqual(['B']);

    // Move 'B' (index 1) back down to index 2 -> becomes 'C'
    const movedDown = moveMcqOption(movedUp, 1, 'down');
    expect(movedDown.options[2].labelEn).toBe('Choice C');
    expect(movedDown.correctOptionIds).toEqual(['C']);
  });
});
