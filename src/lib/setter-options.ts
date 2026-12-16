import type { AnswerKey, McqOption } from '@/lib/types';

export type McqAnswerKey = Extract<AnswerKey, { format: 'MCQ' }>;

export const MIN_MCQ_OPTIONS = 2;
export const MAX_MCQ_OPTIONS = 6;
export const MCQ_OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

export interface McqOptionMutationResult {
  key: McqAnswerKey;
  /** True when the user deleted an option that was marked as a correct answer. */
  removedActiveCorrect: boolean;
}

/** Re-indexes MCQ options sequentially (`A`..`F`) while remapping `correctOptionIds` accurately. */
export function normalizeMcqOptions(key: McqAnswerKey): McqAnswerKey {
  const bounded = (key.options ?? []).slice(0, MAX_MCQ_OPTIONS);
  const oldIdToNewId = new Map<string, string>();
  const reindexed: McqOption[] = bounded.map((opt, idx) => {
    const nextId = MCQ_OPTION_LETTERS[idx] ?? String.fromCharCode(65 + idx);
    oldIdToNewId.set(opt.id, nextId);
    return {
      ...opt,
      id: nextId,
      labelId: opt.labelId ?? '',
      labelEn: opt.labelEn ?? '',
    };
  });

  const remappedCorrect: string[] = [];
  for (const oldId of key.correctOptionIds ?? []) {
    const mapped = oldIdToNewId.get(oldId);
    if (mapped && !remappedCorrect.includes(mapped)) {
      remappedCorrect.push(mapped);
    }
  }

  return {
    ...key,
    options: reindexed,
    correctOptionIds: key.multiSelect ? remappedCorrect : remappedCorrect.slice(0, 1),
  };
}

/** Appends a new blank bilingual option up to the 6-option (`A`–`F`) limit. */
export function addMcqOption(key: McqAnswerKey): McqAnswerKey {
  const normalized = normalizeMcqOptions(key);
  if (normalized.options.length >= MAX_MCQ_OPTIONS) {
    return normalized;
  }
  const nextId = MCQ_OPTION_LETTERS[normalized.options.length];
  return {
    ...normalized,
    options: [...normalized.options, { id: nextId, labelId: '', labelEn: '' }],
  };
}

/**
 * Removes an MCQ option at `index` (enforcing minimum 2 options), sequentially re-labels remaining
 * options `A`..`F` in both `id` and `en` simultaneously, and shifts `correctOptionIds` cleanly.
 * If the removed option was marked correct, it is cleared and `removedActiveCorrect` is flagged.
 */
export function removeMcqOption(
  key: McqAnswerKey,
  index: number
): McqOptionMutationResult {
  const normalized = normalizeMcqOptions(key);
  if (
    normalized.options.length <= MIN_MCQ_OPTIONS ||
    index < 0 ||
    index >= normalized.options.length
  ) {
    return { key: normalized, removedActiveCorrect: false };
  }

  const removedOpt = normalized.options[index];
  const wasCorrect = normalized.correctOptionIds.includes(removedOpt.id);

  // Track logical correctness by surviving option object before re-labeling A..F
  const surviving = normalized.options.filter((_, i) => i !== index);
  const survivingCorrectOldIds = new Set(
    normalized.correctOptionIds.filter((id) => id !== removedOpt.id)
  );

  const nextOptions: McqOption[] = [];
  const nextCorrectIds: string[] = [];

  surviving.forEach((opt, idx) => {
    const nextId = MCQ_OPTION_LETTERS[idx];
    nextOptions.push({ ...opt, id: nextId });
    if (survivingCorrectOldIds.has(opt.id)) {
      nextCorrectIds.push(nextId);
    }
  });

  return {
    key: {
      ...normalized,
      options: nextOptions,
      correctOptionIds: normalized.multiSelect ? nextCorrectIds : nextCorrectIds.slice(0, 1),
    },
    removedActiveCorrect: wasCorrect,
  };
}

/** Moves an MCQ option up or down by one slot while preserving sequential `A`–`F` labels & correct sync. */
export function moveMcqOption(
  key: McqAnswerKey,
  index: number,
  direction: 'up' | 'down'
): McqAnswerKey {
  const normalized = normalizeMcqOptions(key);
  const targetIdx = direction === 'up' ? index - 1 : index + 1;
  if (
    index < 0 ||
    index >= normalized.options.length ||
    targetIdx < 0 ||
    targetIdx >= normalized.options.length
  ) {
    return normalized;
  }

  const correctSet = new Set(normalized.correctOptionIds);
  const reordered = [...normalized.options];
  const temp = reordered[index];
  reordered[index] = reordered[targetIdx];
  reordered[targetIdx] = temp;

  const nextOptions: McqOption[] = [];
  const nextCorrectIds: string[] = [];

  reordered.forEach((opt, idx) => {
    const nextId = MCQ_OPTION_LETTERS[idx];
    nextOptions.push({ ...opt, id: nextId });
    if (correctSet.has(opt.id)) {
      nextCorrectIds.push(nextId);
    }
  });

  return {
    ...normalized,
    options: nextOptions,
    correctOptionIds: normalized.multiSelect ? nextCorrectIds : nextCorrectIds.slice(0, 1),
  };
}
