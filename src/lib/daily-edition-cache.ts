import type { SupabaseClient } from '@supabase/supabase-js';
import { buildDailyAnswerIndex, type DailyAnswerIndex } from '@/lib/daily-autocorrect';
import { enforceSingleOneInATrillion } from '@/lib/daily-ai-schema';
import type { DailyAnswerBankPrompt, DailyPuzzlePublic } from '@/lib/types';

export const DAILY_PUZZLE_COLUMNS =
  'id, puzzle_date, puzzle_number, theme_en, theme_id, subtitle_en, subtitle_id, prompts, source, created_at';

export interface CompiledEditionIndex {
  puzzle: DailyPuzzlePublic;
  answerBank: DailyAnswerBankPrompt[];
  /** Pre-compiled O(1) exact + length-bucketed fuzzy index per round (0..6). */
  roundIndexes: (DailyAnswerIndex | undefined)[];
  /** The single `+100` One in a Trillion canonical answer for each round (0..6). */
  oneInATrillionByRound: (string | null)[];
  compiledAt: number;
  expiresAt: number;
}

const EDITION_CACHE_TTL_MS = 15 * 60_000; // 15 minutes
const EDITION_CACHE_MAX_ENTRIES = 16;

const cacheByPuzzleId = new Map<string, CompiledEditionIndex>();
const puzzleIdByDate = new Map<string, string>();

/**
 * Compiles a puzzle's 7-round answer bank once into O(1) exact maps + length-bucketed fuzzy indexes,
 * guaranteeing strictly 1 `One in a Trillion` (+100) answer per round even on legacy saved editions.
 */
export function compileDailyEdition(
  puzzle: DailyPuzzlePublic,
  rawAnswerBank: DailyAnswerBankPrompt[],
  nowMs: number = Date.now()
): CompiledEditionIndex {
  const normalizedBank: DailyAnswerBankPrompt[] = [...rawAnswerBank]
    .sort((a, b) => a.index - b.index)
    .map((round) => {
      const enforced = enforceSingleOneInATrillion(round.answers);
      const soleTrillion = enforced.find((e) => e.tier === 100)?.canonical ?? null;
      const sampleTop = soleTrillion
        ? [soleTrillion, ...enforced.filter((e) => e.tier === 85).slice(0, 2).map((e) => e.canonical)]
        : round.sampleTopAnswers;
      return {
        index: round.index,
        answers: enforced,
        sampleTopAnswers: sampleTop.slice(0, 3),
      };
    });

  const roundIndexes: (DailyAnswerIndex | undefined)[] = [];
  const oneInATrillionByRound: (string | null)[] = [];

  for (const round of normalizedBank) {
    roundIndexes[round.index] = buildDailyAnswerIndex(round);
    const trillion = round.answers.find((e) => e.tier === 100);
    oneInATrillionByRound[round.index] = trillion?.canonical ?? null;
  }

  return {
    puzzle,
    answerBank: normalizedBank,
    roundIndexes,
    oneInATrillionByRound,
    compiledAt: nowMs,
    expiresAt: nowMs + EDITION_CACHE_TTL_MS,
  };
}

/**
 * Pre-warms the module-level RAM cache for an edition so subsequent guess submissions
 * execute in <3ms with ZERO database reads.
 */
export function warmCompiledEdition(
  puzzle: DailyPuzzlePublic,
  answerBank: DailyAnswerBankPrompt[]
): CompiledEditionIndex {
  if (!cacheByPuzzleId.has(puzzle.id) && cacheByPuzzleId.size >= EDITION_CACHE_MAX_ENTRIES) {
    const oldestKey = cacheByPuzzleId.keys().next().value;
    if (oldestKey) {
      const evicted = cacheByPuzzleId.get(oldestKey);
      cacheByPuzzleId.delete(oldestKey);
      if (evicted && puzzleIdByDate.get(evicted.puzzle.puzzle_date) === oldestKey) {
        puzzleIdByDate.delete(evicted.puzzle.puzzle_date);
      }
    }
  }

  const prevIdForDate = puzzleIdByDate.get(puzzle.puzzle_date);
  if (prevIdForDate && prevIdForDate !== puzzle.id) {
    cacheByPuzzleId.delete(prevIdForDate);
  }

  const compiled = compileDailyEdition(puzzle, answerBank);
  cacheByPuzzleId.set(puzzle.id, compiled);
  puzzleIdByDate.set(puzzle.puzzle_date, puzzle.id);
  return compiled;
}

/** Synchronous cache lookup by `puzzleId` (returns `null` on miss or TTL expiry). */
export function getCachedEditionById(puzzleId: string): CompiledEditionIndex | null {
  const hit = cacheByPuzzleId.get(puzzleId);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cacheByPuzzleId.delete(puzzleId);
    if (puzzleIdByDate.get(hit.puzzle.puzzle_date) === puzzleId) {
      puzzleIdByDate.delete(hit.puzzle.puzzle_date);
    }
    return null;
  }
  return hit;
}

/** Synchronous cache lookup by `puzzleDate` (YYYY-MM-DD). */
export function getCachedEditionByDate(puzzleDate: string): CompiledEditionIndex | null {
  const puzzleId = puzzleIdByDate.get(puzzleDate);
  if (!puzzleId) return null;
  return getCachedEditionById(puzzleId);
}

/** Invalidates cached edition(s) immediately when an admin regenerates or clears a daily puzzle. */
export function invalidateCompiledEdition(target?: {
  puzzleId?: string | null;
  puzzleDate?: string | null;
}): void {
  if (!target) {
    cacheByPuzzleId.clear();
    puzzleIdByDate.clear();
    return;
  }

  if (target.puzzleId) {
    const existing = cacheByPuzzleId.get(target.puzzleId);
    cacheByPuzzleId.delete(target.puzzleId);
    if (existing && puzzleIdByDate.get(existing.puzzle.puzzle_date) === target.puzzleId) {
      puzzleIdByDate.delete(existing.puzzle.puzzle_date);
    }
  }

  if (target.puzzleDate) {
    const idForDate = puzzleIdByDate.get(target.puzzleDate);
    puzzleIdByDate.delete(target.puzzleDate);
    if (idForDate) {
      cacheByPuzzleId.delete(idForDate);
    }
  }
}

/**
 * Loads a compiled edition from RAM if hot; on a cold serverless instance, performs ONE parallel
 * fetch of `daily_puzzles` + `daily_puzzle_secrets`, compiles all 7 rounds once, and caches in RAM.
 */
export async function getOrLoadCompiledEditionById(
  service: SupabaseClient,
  puzzleId: string
): Promise<CompiledEditionIndex | null> {
  const cached = getCachedEditionById(puzzleId);
  if (cached) return cached;

  const [{ data: puzzleRow }, { data: secretRow }] = await Promise.all([
    service.from('daily_puzzles').select(DAILY_PUZZLE_COLUMNS).eq('id', puzzleId).maybeSingle(),
    service
      .from('daily_puzzle_secrets')
      .select('answer_bank')
      .eq('puzzle_id', puzzleId)
      .maybeSingle(),
  ]);

  if (!puzzleRow || !secretRow?.answer_bank) {
    return null;
  }

  return warmCompiledEdition(
    puzzleRow as DailyPuzzlePublic,
    secretRow.answer_bank as DailyAnswerBankPrompt[]
  );
}

/**
 * Loads a compiled edition by `puzzle_date` (YYYY-MM-DD) using RAM cache first.
 */
export async function getOrLoadCompiledEditionByDate(
  service: SupabaseClient,
  puzzleDate: string
): Promise<CompiledEditionIndex | null> {
  const cached = getCachedEditionByDate(puzzleDate);
  if (cached) return cached;

  const { data: puzzleRow } = await service
    .from('daily_puzzles')
    .select(DAILY_PUZZLE_COLUMNS)
    .eq('puzzle_date', puzzleDate)
    .maybeSingle();

  if (!puzzleRow) return null;

  const { data: secretRow } = await service
    .from('daily_puzzle_secrets')
    .select('answer_bank')
    .eq('puzzle_id', puzzleRow.id)
    .maybeSingle();

  if (!secretRow?.answer_bank) return null;

  return warmCompiledEdition(
    puzzleRow as DailyPuzzlePublic,
    secretRow.answer_bank as DailyAnswerBankPrompt[]
  );
}
