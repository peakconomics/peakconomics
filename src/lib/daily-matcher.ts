import {
  autocorrectDailyAnswer,
  damerauLevenshtein,
  deepNormalizeAnswer,
  stripLeadingQualifiers,
} from '@/lib/daily-autocorrect';
import type {
  DailyAnswerBankPrompt,
  DailyAnswerEntry,
  DailyPositiveTier,
  DailyRoundResult,
  DailyTierGroup,
  DailyTierPoints,
  UiLanguage,
} from '@/lib/types';

export interface DailyTierMeta {
  points: DailyTierPoints;
  labelEn: string;
  labelId: string;
  shortEn: string;
  shortId: string;
  /** Clean monochrome geometric glyph for spoiler-free text sharing (zero OS emojis). */
  emoji: string;
  taglineEn: string;
  taglineId: string;
}

export const DAILY_TIER_META: Record<DailyTierPoints, DailyTierMeta> = {
  0: {
    points: 0,
    labelEn: 'Miss',
    labelId: 'Gagal',
    shortEn: 'Miss',
    shortId: 'Gagal',
    emoji: '□',
    taglineEn: 'No accepted answer recorded for this round.',
    taglineId: 'Belum ada jawaban valid tercatat pada ronde ini.',
  },
  10: {
    points: 10,
    labelEn: 'Pocket Change',
    labelId: 'Receh',
    shortEn: 'Pocket',
    shortId: 'Receh',
    emoji: '▪',
    taglineEn: 'The most common top-of-mind answer.',
    taglineId: 'Jawaban paling umum yang pertama kali muncul.',
  },
  15: {
    points: 15,
    labelEn: 'Too Clever',
    labelId: 'Sok Pintar',
    shortEn: 'Too Clever',
    shortId: 'Sok Pintar',
    emoji: '◇',
    taglineEn: 'A frequent instinct among players trying to be obscure.',
    taglineId: 'Pilihan yang terasa langka namun kerap ditebak peserta lain.',
  },
  30: {
    points: 30,
    labelEn: 'Textbook',
    labelId: 'Buku Teks',
    shortEn: 'Textbook',
    shortId: 'Buku Teks',
    emoji: '●',
    taglineEn: 'A solid standard economics syllabus answer.',
    taglineId: 'Jawaban mantap sesuai silabus standar ekonomi.',
  },
  60: {
    points: 60,
    labelEn: 'Blue Chip',
    labelId: 'Langka',
    shortEn: 'Blue Chip',
    shortId: 'Langka',
    emoji: '▲',
    taglineEn: 'An uncommon, well-informed selection.',
    taglineId: 'Pilihan yang jarang disebut dengan wawasan kuat.',
  },
  85: {
    points: 85,
    labelEn: 'Deep Cut',
    labelId: 'Edisi Khusus',
    shortEn: 'Deep Cut',
    shortId: 'Khusus',
    emoji: '■',
    taglineEn: 'A specialist OSN-N and IEO caliber pick.',
    taglineId: 'Pilihan spesialis setara tingkat OSN-N dan IEO.',
  },
  100: {
    points: 100,
    labelEn: 'One in a Trillion',
    labelId: 'Satu dari Triliun',
    shortEn: 'Trillion',
    shortId: 'Triliun',
    emoji: '◆',
    taglineEn: 'An exceptionally rare, valid specialist answer.',
    taglineId: 'Jawaban valid yang sangat langka dan presisi.',
  },
};

export const DAILY_ROUNDS_COUNT = 7;
export const DAILY_MAX_SCORE = 700;
export const DAILY_PREVIEW_SECONDS = 3;
export const DAILY_ANSWER_SECONDS = 25;
export const DAILY_SERVER_GRACE_SECONDS = 28; // 25s active clock + 3s network grace
export const DAILY_MAX_WRONG_ATTEMPTS_PER_ROUND = 15;
export const DAILY_POSITIVE_TIERS_DESC: readonly DailyPositiveTier[] = [
  100, 85, 60, 30, 15, 10,
] as const;

export { damerauLevenshtein, stripLeadingQualifiers };

/** Returns YYYY-MM-DD in Asia/Jakarta (UTC+7). */
export function getJakartaDateString(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below
  }
  const shifted = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

/** Adds/subtracts integer days from a YYYY-MM-DD calendar date string cleanly in UTC. */
export function shiftDateString(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/** Normalizes raw player input for comparison (lowercase, ASCII-folded, clean spacing). */
export function normalizeDailyAnswer(raw: string): string {
  return deepNormalizeAnswer(raw);
}

/** Classic iterative Levenshtein edit distance (kept for backwards test compatibility). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let s = a;
  let t = b;
  if (s.length > t.length) {
    s = b;
    t = a;
  }

  let prev = new Array<number>(s.length + 1);
  let curr = new Array<number>(s.length + 1);
  for (let i = 0; i <= s.length; i++) prev[i] = i;

  for (let j = 1; j <= t.length; j++) {
    curr[0] = j;
    const tc = t.charCodeAt(j - 1);
    for (let i = 1; i <= s.length; i++) {
      const cost = s.charCodeAt(i - 1) === tc ? 0 : 1;
      curr[i] = Math.min(prev[i] + 1, curr[i - 1] + 1, prev[i - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[s.length];
}

export interface DailyMatchOutcome {
  matched: boolean;
  entry: DailyAnswerEntry | null;
  matchKind: 'exact' | 'fuzzy' | 'none';
  wasAutocorrected: boolean;
  distance: number;
}

/**
 * Matches player input against a prompt's tiered answer bank via the server-side
 * Damerau-Levenshtein autocorrect engine (`src/lib/daily-autocorrect.ts`).
 */
export function matchDailyAnswer(
  rawInput: string,
  promptBank: DailyAnswerBankPrompt
): DailyMatchOutcome {
  const res = autocorrectDailyAnswer(rawInput, promptBank);
  return {
    matched: res.matched,
    entry: res.entry,
    matchKind: res.matchKind === 'autocorrect' ? 'fuzzy' : res.matchKind,
    wasAutocorrected: res.wasAutocorrected,
    distance: res.distance,
  };
}

/** Generates a spoiler-free editorial share card using clean geometric blocks (zero raw emojis). */
export function buildDailyShareCard(params: {
  puzzleNumber: number;
  theme: string;
  totalScore: number;
  streak: number;
  rounds: DailyRoundResult[];
  uiLang: UiLanguage;
}): string {
  const { puzzleNumber, theme, totalScore, streak, rounds, uiLang } = params;
  const grid = rounds.map((r) => DAILY_TIER_META[r.tier]?.emoji ?? '□').join(' ');
  const vaultVal = `$${totalScore}M`;
  const streakLine =
    streak > 0
      ? uiLang === 'id'
        ? ` · ${streak} hari berturut-turut`
        : ` · ${streak}-day streak`
      : '';

  return [
    `Peak Trillion No. ${String(puzzleNumber).padStart(2, '0')} — ${theme}`,
    `${totalScore}/${DAILY_MAX_SCORE} (${vaultVal})${streakLine}`,
    grid,
    'peakconomics.com/daily',
  ].join('\n');
}

/**
 * Groups a single prompt's valid answers cleanly by rarity tier from rarest (100) to most common (10),
 * sorting entries alphabetically within each tier and deduplicating canonical labels.
 */
export function groupAnswersByTier(answers: DailyAnswerEntry[]): DailyTierGroup[] {
  const buckets = new Map<DailyPositiveTier, DailyAnswerEntry[]>();
  for (const tier of DAILY_POSITIVE_TIERS_DESC) {
    buckets.set(tier, []);
  }

  const seenCanonical = new Set<string>();
  for (const entry of answers) {
    const key = normalizeDailyAnswer(entry.canonical);
    if (!key || seenCanonical.has(key)) continue;
    seenCanonical.add(key);
    const list = buckets.get(entry.tier);
    if (list) list.push(entry);
  }

  const groups: DailyTierGroup[] = [];
  for (const tier of DAILY_POSITIVE_TIERS_DESC) {
    const entries = (buckets.get(tier) ?? []).sort((a, b) =>
      a.canonical.localeCompare(b.canonical, 'en', { sensitivity: 'base' })
    );
    if (entries.length > 0) {
      groups.push({ tier, entries });
    }
  }
  return groups;
}

/**
 * Security gate: ONLY exposes the full answer bank once all 7 rounds are completed.
 * Returns `null` unconditionally while a run is still in progress.
 */
export function getCompletedAnswerExplorer(
  answerBank: DailyAnswerBankPrompt[] | null | undefined,
  isCompleted: boolean
): DailyAnswerBankPrompt[] | null {
  if (!isCompleted || !answerBank || answerBank.length === 0) {
    return null;
  }
  return [...answerBank].sort((a, b) => a.index - b.index);
}
