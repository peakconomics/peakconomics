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
  emoji: string;
  taglineEn: string;
  taglineId: string;
}

export const DAILY_TIER_META: Record<DailyTierPoints, DailyTierMeta> = {
  0: {
    points: 0,
    labelEn: 'Miss',
    labelId: 'Gagal',
    emoji: '❌',
    taglineEn: 'Bounced at the vault door.',
    taglineId: 'Ditolak di pintu brankas.',
  },
  10: {
    points: 10,
    labelEn: 'Pocket Change',
    labelId: 'Receh',
    emoji: '🪙',
    taglineEn: 'Top-of-mind classic — everyone types this first.',
    taglineId: 'Jawaban paling umum — semua orang mengetik ini dulu.',
  },
  15: {
    points: 15,
    labelEn: 'Too Clever',
    labelId: 'Sok Pintar',
    emoji: '🃏',
    taglineEn: 'The classic trap! Obscure-sounding, yet everyone tries it.',
    taglineId: 'Jebakan klasik! Terdengar langka, padahal sering ditebak.',
  },
  30: {
    points: 30,
    labelEn: 'Textbook',
    labelId: 'Buku Teks',
    emoji: '💵',
    taglineEn: 'Solid OSN syllabus pick.',
    taglineId: 'Pilihan mantap sesuai silabus OSN.',
  },
  60: {
    points: 60,
    labelEn: 'Blue Chip',
    labelId: 'Langka',
    emoji: '💎',
    taglineEn: 'Uncommon, high-conviction economics knowledge.',
    taglineId: 'Jarang disebut — wawasan ekonomi yang tajam.',
  },
  85: {
    points: 85,
    labelEn: 'Deep Cut',
    labelId: 'Edisi Khusus',
    emoji: '🏛️',
    taglineEn: 'OSN-N / IEO specialist pick.',
    taglineId: 'Pilihan spesialis setara OSN-N / IEO.',
  },
  100: {
    points: 100,
    labelEn: 'One in a Trillion',
    labelId: 'Satu dari Triliun',
    emoji: '✨',
    taglineEn: 'Ultra-rare vault mint! Pure brilliance.',
    taglineId: 'Temuan super langka! Brankas emas terbuka.',
  },
};

export const DAILY_ROUNDS_COUNT = 7;
export const DAILY_MAX_SCORE = 700;
export const DAILY_PREVIEW_SECONDS = 3;
export const DAILY_ANSWER_SECONDS = 25;
export const DAILY_SERVER_GRACE_SECONDS = 29;
export const DAILY_POSITIVE_TIERS_DESC: readonly DailyPositiveTier[] = [
  100, 85, 60, 30, 15, 10,
] as const;

const LEADING_PREFIXES = [
  'the ',
  'a ',
  'an ',
  'law of ',
  'theory of ',
  'principle of ',
  'curve of ',
  'effect of ',
  'rule of ',
  'paradox of ',
  'kurva ',
  'hukum ',
  'teori ',
  'prinsip ',
  'efek ',
  'paradoks ',
  'rasio ',
  'indeks ',
  'bank sentral ',
];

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
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Strips common leading English/Indonesian articles & domain qualifiers. */
export function stripLeadingQualifiers(normalized: string): string {
  let out = normalized;
  let changed = true;
  while (changed) {
    changed = false;
    for (const prefix of LEADING_PREFIXES) {
      if (out.startsWith(prefix) && out.length - prefix.length >= 3) {
        out = out.slice(prefix.length).trim();
        changed = true;
      }
    }
  }
  return out;
}

/** Classic iterative Levenshtein edit distance (O(min(m,n)) memory). */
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
  distance: number;
}

/**
 * Matches player input against a prompt's tiered answer bank:
 * 1. Exact match on normalized canonical or aliases (full OR qualifier-stripped)
 * 2. Bounded Levenshtein fuzzy match (dist <= 1 for 4–6 chars, dist <= 2 for >= 7 chars)
 * Never fuzzy-matches ultra-short acronyms (<= 3 chars) so random typos never false-match.
 */
export function matchDailyAnswer(
  rawInput: string,
  promptBank: DailyAnswerBankPrompt
): DailyMatchOutcome {
  const norm = normalizeDailyAnswer(rawInput);
  if (!norm || norm.length < 2) {
    return { matched: false, entry: null, matchKind: 'none', distance: Infinity };
  }
  // Reject repeated-char gibberish like "aaaa" or "xxxx"
  if (/^(.)\1{2,}$/.test(norm.replace(/\s+/g, ''))) {
    return { matched: false, entry: null, matchKind: 'none', distance: Infinity };
  }

  const stripped = stripLeadingQualifiers(norm);
  const inputVariants = stripped !== norm ? [norm, stripped] : [norm];

  // Pass 1: Exact match (canonical or any alias)
  for (const entry of promptBank.answers) {
    const candidates = [entry.canonical, ...entry.aliases];
    for (const cand of candidates) {
      const cNorm = normalizeDailyAnswer(cand);
      if (!cNorm) continue;
      const cStripped = stripLeadingQualifiers(cNorm);
      for (const v of inputVariants) {
        if (v === cNorm || v === cStripped) {
          return { matched: true, entry, matchKind: 'exact', distance: 0 };
        }
      }
    }
  }

  // Pass 2: Bounded Levenshtein fuzzy tolerance (skip ultra-short <= 3 char inputs)
  if (norm.length < 4) {
    return { matched: false, entry: null, matchKind: 'none', distance: Infinity };
  }

  let bestEntry: DailyAnswerEntry | null = null;
  let bestDist = Infinity;

  for (const entry of promptBank.answers) {
    const candidates = [entry.canonical, ...entry.aliases];
    for (const cand of candidates) {
      const cNorm = normalizeDailyAnswer(cand);
      if (cNorm.length < 4) continue;
      const cStripped = stripLeadingQualifiers(cNorm);
      const candVariants = cStripped !== cNorm && cStripped.length >= 4 ? [cNorm, cStripped] : [cNorm];

      for (const iv of inputVariants) {
        if (iv.length < 4) continue;
        for (const cv of candVariants) {
          const maxLen = Math.max(iv.length, cv.length);
          const maxAllowed = maxLen >= 7 ? 2 : 1;
          if (Math.abs(iv.length - cv.length) > maxAllowed) continue;

          const dist = levenshtein(iv, cv);
          if (dist <= maxAllowed && dist / maxLen <= 0.25) {
            if (
              dist < bestDist ||
              (dist === bestDist && bestEntry && entry.tier > bestEntry.tier)
            ) {
              bestDist = dist;
              bestEntry = entry;
            }
          }
        }
      }
    }
  }

  if (bestEntry) {
    return { matched: true, entry: bestEntry, matchKind: 'fuzzy', distance: bestDist };
  }

  return { matched: false, entry: null, matchKind: 'none', distance: Infinity };
}

/** Generates a spoiler-free share card for WhatsApp / Discord / X. */
export function buildDailyShareCard(params: {
  puzzleNumber: number;
  theme: string;
  totalScore: number;
  streak: number;
  rounds: DailyRoundResult[];
  uiLang: UiLanguage;
}): string {
  const { puzzleNumber, theme, totalScore, streak, rounds, uiLang } = params;
  const grid = rounds.map((r) => DAILY_TIER_META[r.tier]?.emoji ?? '❌').join('');
  const vaultVal = `$${totalScore}M`;
  const streakLine =
    streak > 0
      ? uiLang === 'id'
        ? ` | 🔥 Streak ${streak}`
        : ` | 🔥 ${streak}-day streak`
      : '';

  return [
    `Peak Trillion #${puzzleNumber} — "${theme}"`,
    `${totalScore}/${DAILY_MAX_SCORE} (${vaultVal}) 🏛️${streakLine}`,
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
