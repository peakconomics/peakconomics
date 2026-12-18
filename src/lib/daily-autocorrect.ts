import type { DailyAnswerBankPrompt, DailyAnswerEntry } from '@/lib/types';

/**
 * Server-side Peak Trillion Autocorrect & Fuzzy Matching Engine.
 *
 * Security: runs strictly on the server against `daily_puzzle_secrets` so answer keys
 * are NEVER shipped to the browser for autocomplete suggestions.
 */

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

/** UK <-> US & common Indonesian <-> English economics token canonicalization pairs. */
const SPELLING_TOKEN_MAP: Record<string, string> = {
  // UK -> US
  behavioural: 'behavioral',
  behaviour: 'behavior',
  monetisation: 'monetization',
  globalisation: 'globalization',
  privatisation: 'privatization',
  nationalisation: 'nationalization',
  stabilisation: 'stabilization',
  liberalisation: 'liberalization',
  capitalisation: 'capitalization',
  optimisation: 'optimization',
  specialisation: 'specialization',
  dollarisation: 'dollarization',
  securitisation: 'securitization',
  amortisation: 'amortization',
  realise: 'realize',
  analyse: 'analyze',
  organise: 'organize',
  subsidise: 'subsidize',
  centre: 'center',
  centres: 'centers',
  labour: 'labor',
  favour: 'favor',
  favourable: 'favorable',
  defence: 'defense',
  programme: 'program',
  cheque: 'check',
  // Bilingual ID -> EN core economics stems
  inflasi: 'inflation',
  deflasi: 'deflation',
  stagflasi: 'stagflation',
  hiperinflasi: 'hyperinflation',
  elastisitas: 'elasticity',
  monopoli: 'monopoly',
  oligopoli: 'oligopoly',
  monopsoni: 'monopsony',
  eksternalitas: 'externality',
  subsidi: 'subsidy',
  tarif: 'tariff',
  kuota: 'quota',
  resesi: 'recession',
  depresi: 'depression',
  ekonomi: 'economics',
  ekonom: 'economist',
  pengangguran: 'unemployment',
  pertumbuhan: 'growth',
  kemiskinan: 'poverty',
  ketimpangan: 'inequality',
  perdagangan: 'trade',
  obligasi: 'bond',
  saham: 'stock',
  derivatif: 'derivative',
  krisis: 'crisis',
};

const ROMAN_NUMERAL_TOKENS = new Set(['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x']);

/** Basic ASCII normalization: lowercase, diacritics stripped, punctuation collapsed. */
export function deepNormalizeAnswer(raw: string): string {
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

/** Applies UK/US and bilingual economics spelling harmonization on normalized text. */
export function canonicalizeSpelling(normalized: string): string {
  if (!normalized) return '';
  return normalized
    .split(' ')
    .map((tok) => SPELLING_TOKEN_MAP[tok] ?? tok)
    .join(' ');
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

/**
 * Extracts a numeric + Roman-numeral signature (e.g., `"m1"` -> `"1"`, `"basel iii"` -> `"iii"`).
 * Used to guarantee strings with different numbers (M1 vs M2, Basel II vs Basel III, G7 vs G20)
 * NEVER fuzzy-match across each other.
 */
export function extractNumericSignature(normalized: string): string {
  const markers: string[] = [];
  for (const tok of normalized.split(' ')) {
    if (!tok) continue;
    const digits = tok.match(/\d+/g);
    if (digits) {
      markers.push(...digits);
    } else if (ROMAN_NUMERAL_TOKENS.has(tok)) {
      markers.push(tok);
    }
  }
  return markers.sort().join('|');
}

/**
 * True Optimal String Alignment / Damerau-Levenshtein distance using 3 rolling rows (zero 2D matrix allocation)
 * with optional `maxDist` early-exit cutoff for sub-millisecond fuzzy matching.
 * Adjacent transpositions (e.g., `"inflatoin"` -> `"inflation"`, `"freidman"` -> `"friedman"`)
 * count as edit distance 1 rather than 2.
 */
export function damerauLevenshtein(a: string, b: string, maxDist?: number): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (maxDist !== undefined && Math.abs(m - n) > maxDist) {
    return maxDist + 1;
  }

  let prev2 = new Int32Array(n + 1);
  let prev1 = new Int32Array(n + 1);
  let curr = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) prev1[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = i;
    const ai = a.charCodeAt(i - 1);
    const aiPrev = i > 1 ? a.charCodeAt(i - 2) : -1;

    for (let j = 1; j <= n; j++) {
      const bj = b.charCodeAt(j - 1);
      const cost = ai === bj ? 0 : 1;
      let best = prev1[j] + 1; // deletion
      const ins = curr[j - 1] + 1; // insertion
      if (ins < best) best = ins;
      const sub = prev1[j - 1] + cost; // substitution
      if (sub < best) best = sub;

      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && aiPrev === bj) {
        const trans = prev2[j - 2] + 1; // adjacent transposition
        if (trans < best) best = trans;
      }
      curr[j] = best;
      if (best < rowMin) rowMin = best;
    }

    if (maxDist !== undefined && rowMin > maxDist) {
      return maxDist + 1;
    }

    const tmp = prev2;
    prev2 = prev1;
    prev1 = curr;
    curr = tmp;
  }

  return prev1[n];
}

/** Length-scaled maximum edit distance threshold for non-acronym strings (>= 5 chars). */
export function maxAllowedEditDistance(maxLen: number): number {
  if (maxLen <= 4) return 0; // Strict acronym / short-word protection
  if (maxLen <= 7) return 1;
  if (maxLen <= 13) return 2;
  return 3;
}

/** Detects whether a raw candidate token looks like an uppercase acronym (e.g., GDP, CPI, OPEC, M1). */
function extractProtectedAcronyms(rawCandidate: string): Set<string> {
  const out = new Set<string>();
  for (const tok of rawCandidate.split(/[^A-Za-z0-9]+/)) {
    if (tok.length >= 2 && tok.length <= 5 && /^[A-Z0-9]+$/.test(tok) && /[A-Z]/.test(tok)) {
      out.add(tok.toLowerCase());
    }
  }
  return out;
}

function getAllPermutations<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr];
  const result: T[][] = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    for (const perm of getAllPermutations(rest)) {
      result.push([arr[i], ...perm]);
    }
  }
  return result;
}

interface TokenMatchScore {
  distance: number;
  reordered: boolean;
}

/**
 * Computes single-token edit distance under strict acronym & numeric protection.
 * Returns `-1` if the two tokens are forbidden from fuzzy-matching.
 */
function scoreTokenPair(
  it: string,
  ct: string,
  protectedAcronyms: Set<string>
): number {
  if (it === ct) return 0;

  // Never fuzzy-match across differing numbers or Roman numerals
  if (extractNumericSignature(it) !== extractNumericSignature(ct)) {
    return -1;
  }

  // Strictly protect all-caps acronyms (GDP, GNP, CPI, PPI, OPEC, M1, etc.)
  if (protectedAcronyms.has(ct) || protectedAcronyms.has(it)) {
    return -1;
  }

  const tokMaxLen = it.length > ct.length ? it.length : ct.length;
  // Short <= 3 char tokens must match verbatim so "Nominal GDP" never matches "Nominal GNP"
  if (tokMaxLen <= 3) {
    return -1;
  }

  // Allow distance 1 on a 4-char non-acronym word inside a multi-word phrase (e.g., "Los" -> "Loss")
  const tokAllowed = tokMaxLen === 4 ? 1 : maxAllowedEditDistance(tokMaxLen);
  if (Math.abs(it.length - ct.length) > tokAllowed) {
    return -1;
  }

  const d = damerauLevenshtein(it, ct, tokAllowed);
  if (d > tokAllowed || d / tokMaxLen > 0.34) {
    return -1;
  }
  return d;
}

const PERM_INDEX_2: readonly (readonly number[])[] = [
  [0, 1],
  [1, 0],
];
const PERM_INDEX_3: readonly (readonly number[])[] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];
const PERM_INDEX_4: readonly (readonly number[])[] = getAllPermutations([0, 1, 2, 3]);

/**
 * Evaluates multi-word token-level matching (2–4 tokens) supporting swapped word order
 * (e.g. `"Friedman Milton"` -> `"Milton Friedman"`) and per-word typos (`"Deadwieght Los"` -> `"Deadweight Loss"`),
 * while strictly protecting short acronyms (`<= 3` chars or all-caps candidate acronyms).
 * Uses pre-split token arrays and an O(k^2) validity gate (zero recursive allocations).
 */
function matchMultiWordTokens(
  inTokens: string[],
  candTokens: string[],
  maxTotalDist: number,
  protectedAcronyms: Set<string>
): TokenMatchScore | null {
  const k = inTokens.length;
  if (k < 2 || k > 4 || k !== candTokens.length || maxTotalDist === 0) {
    return null;
  }

  // Fast O(k^2) pairwise gate: if any input token matches ZERO candidate tokens, reject immediately!
  const pairDist = new Int8Array(k * k);
  for (let i = 0; i < k; i++) {
    let anyForRow = false;
    const it = inTokens[i];
    const rowOffset = i * k;
    for (let j = 0; j < k; j++) {
      const d = scoreTokenPair(it, candTokens[j], protectedAcronyms);
      pairDist[rowOffset + j] = d;
      if (d >= 0) anyForRow = true;
    }
    if (!anyForRow) return null;
  }

  const perms = k === 2 ? PERM_INDEX_2 : k === 3 ? PERM_INDEX_3 : PERM_INDEX_4;
  let best: TokenMatchScore | null = null;

  for (let p = 0; p < perms.length; p++) {
    const perm = perms[p];
    let totalDist = 0;
    let valid = true;
    let reordered = false;

    for (let i = 0; i < k; i++) {
      const j = perm[i];
      if (j !== i) reordered = true;
      const d = pairDist[i * k + j];
      if (d < 0) {
        valid = false;
        break;
      }
      totalDist += d;
      if (totalDist > maxTotalDist) {
        valid = false;
        break;
      }
    }

    if (!valid) continue;

    if (
      !best ||
      totalDist < best.distance ||
      (totalDist === best.distance && best.reordered && !reordered)
    ) {
      best = { distance: totalDist, reordered };
    }
  }

  return best;
}

export interface AutocorrectMatchOutcome {
  matched: boolean;
  entry: DailyAnswerEntry | null;
  matchKind: 'exact' | 'autocorrect' | 'none';
  wasAutocorrected: boolean;
  distance: number;
}

export interface IndexedFuzzyVariant {
  entry: DailyAnswerEntry;
  text: string;
  length: number;
  tokens: string[];
  numericSig: string;
  protectedAcronyms: Set<string>;
}

export interface DailyAnswerIndex {
  /** O(1) lookup map across normalized, spelling-harmonized, and qualifier-stripped canonical + alias keys. */
  exactMap: Map<string, DailyAnswerEntry>;
  /** Length-bucketed pre-normalized variants (>= 5 chars) for sub-3ms Levenshtein matching across 250+ answer banks. */
  fuzzyBuckets: Map<number, IndexedFuzzyVariant[]>;
  /** Number of entries indexed (used to auto-invalidate cache if bank is mutated in place). */
  entryCount: number;
}

const promptIndexCache = new WeakMap<DailyAnswerBankPrompt, DailyAnswerIndex>();

function computeNormalizedVariants(raw: string): string[] {
  const norm = deepNormalizeAnswer(raw);
  if (!norm) return [];
  const harm = canonicalizeSpelling(norm);
  const stripped = stripLeadingQualifiers(norm);
  const harmStripped = stripLeadingQualifiers(harm);
  return Array.from(new Set([norm, harm, stripped, harmStripped].filter(Boolean)));
}

/**
 * Exact mathematically tight candidate-length range `[minLen, maxLen]` that can satisfy
 * `|inputLen - candLen| <= maxAllowedEditDistance(max(inputLen, candLen))`.
 */
export function getFuzzyBucketRange(inputLen: number): [number, number] {
  const minLen = Math.max(5, inputLen - maxAllowedEditDistance(inputLen));
  let maxLen = inputLen;
  for (let delta = 1; delta <= 3; delta += 1) {
    const candidateLen = inputLen + delta;
    if (delta <= maxAllowedEditDistance(candidateLen)) {
      maxLen = candidateLen;
    }
  }
  return [minLen, maxLen];
}

/**
 * Builds an indexed lookup structure for a prompt's answer bank:
 * - O(1) `exactMap` covering canonical names and all aliases across normalization variants.
 * - Length-bucketed `fuzzyBuckets` so Damerau-Levenshtein typo matching only scans candidates
 *   within ±maxAllowed characters (<3ms even on 250+ answer banks).
 */
export function buildDailyAnswerIndex(promptBank: DailyAnswerBankPrompt): DailyAnswerIndex {
  const exactMap = new Map<string, DailyAnswerEntry>();
  const fuzzyBuckets = new Map<number, IndexedFuzzyVariant[]>();

  for (const entry of promptBank.answers) {
    const rawCandidates = [entry.canonical, ...entry.aliases];
    for (const rawCand of rawCandidates) {
      const variants = computeNormalizedVariants(rawCand);
      if (variants.length === 0) continue;

      for (const v of variants) {
        const existing = exactMap.get(v);
        // Preserve first / higher-assigned tier cleanly on any alias overlap
        if (!existing || entry.tier > existing.tier) {
          exactMap.set(v, entry);
        }
      }

      const cNorm = variants[0];
      if (cNorm.length <= 4) continue; // Never autocorrect into a short acronym (<= 4 chars)

      const protectedAcronyms = extractProtectedAcronyms(rawCand);
      for (const text of variants) {
        if (text.length < 5) continue;
        const len = text.length;
        const bucket = fuzzyBuckets.get(len);
        const item: IndexedFuzzyVariant = {
          entry,
          text,
          length: len,
          tokens: text.split(' ').filter(Boolean),
          numericSig: extractNumericSignature(text),
          protectedAcronyms,
        };
        if (bucket) {
          bucket.push(item);
        } else {
          fuzzyBuckets.set(len, [item]);
        }
      }
    }
  }

  const built: DailyAnswerIndex = {
    exactMap,
    fuzzyBuckets,
    entryCount: promptBank.answers.length,
  };
  promptIndexCache.set(promptBank, built);
  return built;
}

function getCachedAnswerIndex(promptBank: DailyAnswerBankPrompt): DailyAnswerIndex {
  const cached = promptIndexCache.get(promptBank);
  if (cached && cached.entryCount === promptBank.answers.length) {
    return cached;
  }
  return buildDailyAnswerIndex(promptBank);
}

/**
 * Ultra-fast deterministic matcher operating directly on a pre-compiled `DailyAnswerIndex`:
 * 1. O(1) exact/alias lookup via `index.exactMap` (<1ms).
 * 2. Strict short-word & acronym guard (`length <= 4` requires exact match ONLY).
 * 3. Length-bucketed Damerau-Levenshtein & token-level multi-word autocorrect (<3ms on 250+ entries).
 */
export function matchCompiledRound(
  rawInput: string,
  index: DailyAnswerIndex
): AutocorrectMatchOutcome {
  const norm = deepNormalizeAnswer(rawInput);
  if (!norm || norm.length < 2) {
    return { matched: false, entry: null, matchKind: 'none', wasAutocorrected: false, distance: Infinity };
  }

  // Reject repeated-char gibberish like "aaaa" or "xxxx"
  if (/^(.)\1{2,}$/.test(norm.replace(/\s+/g, ''))) {
    return { matched: false, entry: null, matchKind: 'none', wasAutocorrected: false, distance: Infinity };
  }

  const inputVariants = computeNormalizedVariants(rawInput);

  // ── PASS 1: O(1) Indexed Exact Match (zero edit distance) ──
  for (const iv of inputVariants) {
    const hit = index.exactMap.get(iv);
    if (hit) {
      return {
        matched: true,
        entry: hit,
        matchKind: 'exact',
        wasAutocorrected: false,
        distance: 0,
      };
    }
  }

  // ── STRICT SHORT-WORD & ACRONYM GUARD (length <= 4 requires exact match ONLY) ──
  if (norm.length <= 4) {
    return { matched: false, entry: null, matchKind: 'none', wasAutocorrected: false, distance: Infinity };
  }

  // ── PASS 2: Length-Bucketed Damerau-Levenshtein & Token-Level Multi-Word Autocorrect ──
  const longInputs = inputVariants
    .filter((iv) => iv.length >= 5)
    .map((text) => {
      const tokens = text.split(' ').filter(Boolean);
      const [minBucket, maxBucket] = getFuzzyBucketRange(text.length);
      return {
        text,
        length: text.length,
        tokens,
        tokenSet: new Set(tokens),
        numericSig: extractNumericSignature(text),
        minBucket,
        maxBucket,
      };
    });

  let bestEntry: DailyAnswerEntry | null = null;
  let bestDist = Infinity;
  let bestPenalty = Infinity; // lower is better (prefers exact-order over reordered on ties)

  for (const inp of longInputs) {
    for (let bucketLen = inp.minBucket; bucketLen <= inp.maxBucket; bucketLen += 1) {
      const bucket = index.fuzzyBuckets.get(bucketLen);
      if (!bucket) continue;

      for (const cv of bucket) {
        // Never fuzzy-match across different numbers or Roman numerals (M1 vs M2, Basel II vs III)
        if (inp.numericSig !== cv.numericSig) continue;

        const { entry, protectedAcronyms } = cv;

        // 2A. Multi-word token matcher (handles swapped order + per-word typos + acronym protection)
        if (
          inp.tokens.length >= 2 &&
          inp.tokens.length === cv.tokens.length &&
          inp.tokens.length <= 4
        ) {
          const maxPhraseLen = Math.max(inp.length, cv.length);
          const maxPhraseDist = maxAllowedEditDistance(maxPhraseLen);
          if (Math.abs(inp.length - cv.length) > maxPhraseDist) {
            continue;
          }

          const tokRes = matchMultiWordTokens(
            inp.tokens,
            cv.tokens,
            maxPhraseDist,
            protectedAcronyms
          );
          if (tokRes) {
            const penalty = tokRes.distance * 2 + (tokRes.reordered ? 0.5 : 0);
            if (
              penalty < bestPenalty ||
              (penalty === bestPenalty && bestEntry && entry.tier > bestEntry.tier)
            ) {
              bestPenalty = penalty;
              bestDist = tokRes.distance;
              bestEntry = entry;
            }
          }
          // Do not bypass token acronym protection via loose full-string distance on equal-length multi-word phrases
          continue;
        }

        // 2B. Full-string Damerau-Levenshtein (single words or differing spacing like "stag flation")
        const maxLen = Math.max(inp.length, cv.length);
        const maxAllowed = maxAllowedEditDistance(maxLen);
        if (maxAllowed === 0 || Math.abs(inp.length - cv.length) > maxAllowed) continue;

        // Ensure any protected acronym token in the candidate isn't silently mutated
        if (protectedAcronyms.size > 0) {
          let missingAcronym = false;
          for (const acro of protectedAcronyms) {
            if (!inp.tokenSet.has(acro)) {
              missingAcronym = true;
              break;
            }
          }
          if (missingAcronym) continue;
        }

        const dist = damerauLevenshtein(inp.text, cv.text, maxAllowed);
        if (dist <= maxAllowed && dist / maxLen <= 0.3) {
          const penalty = dist * 2;
          if (
            penalty < bestPenalty ||
            (penalty === bestPenalty && bestEntry && entry.tier > bestEntry.tier)
          ) {
            bestPenalty = penalty;
            bestDist = dist;
            bestEntry = entry;
          }
        }
      }
    }
  }

  if (bestEntry) {
    return {
      matched: true,
      entry: bestEntry,
      matchKind: 'autocorrect',
      wasAutocorrected: true,
      distance: bestDist,
    };
  }

  return { matched: false, entry: null, matchKind: 'none', wasAutocorrected: false, distance: Infinity };
}

/**
 * Server-side autocorrect & matching against a prompt's answer bank:
 * 1. O(1) exact match via indexed `Map` on deep-normalized, spelling-harmonized, or qualifier-stripped canonical/aliases (`wasAutocorrected: false`).
 * 2. Strict acronym & short-word protection (`length <= 4` requires exact match `distance === 0`; differing digits/Roman numerals rejected).
 * 3. Length-bucketed token-level multi-word matching (swapped word order + per-word typos) and full-string Damerau-Levenshtein matching (`wasAutocorrected: true`).
 */
export function autocorrectDailyAnswer(
  rawInput: string,
  promptBank: DailyAnswerBankPrompt
): AutocorrectMatchOutcome {
  const index = getCachedAnswerIndex(promptBank);
  return matchCompiledRound(rawInput, index);
}
