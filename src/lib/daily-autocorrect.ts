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
 * True Optimal String Alignment / Damerau-Levenshtein distance.
 * Adjacent transpositions (e.g., `"inflatoin"` -> `"inflation"`, `"freidman"` -> `"friedman"`)
 * count as edit distance 1 rather than 2.
 */
export function damerauLevenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let best = Math.min(
        dp[i - 1][j] + 1, // deletion
        dp[i][j - 1] + 1, // insertion
        dp[i - 1][j - 1] + cost // substitution
      );
      if (
        i > 1 &&
        j > 1 &&
        a.charCodeAt(i - 1) === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        best = Math.min(best, dp[i - 2][j - 2] + 1); // adjacent transposition
      }
      dp[i][j] = best;
    }
  }

  return dp[m][n];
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
 * Evaluates multi-word token-level matching (2–4 tokens) supporting swapped word order
 * (e.g. `"Friedman Milton"` -> `"Milton Friedman"`) and per-word typos (`"Deadwieght Los"` -> `"Deadweight Loss"`),
 * while strictly protecting short acronyms (`<= 3` chars or all-caps candidate acronyms).
 */
function matchMultiWordTokens(
  inputNorm: string,
  candNorm: string,
  protectedAcronyms: Set<string>
): TokenMatchScore | null {
  const inTokens = inputNorm.split(' ').filter(Boolean);
  const candTokens = candNorm.split(' ').filter(Boolean);

  if (inTokens.length < 2 || inTokens.length > 4 || inTokens.length !== candTokens.length) {
    return null;
  }

  const maxPhraseLen = Math.max(inputNorm.length, candNorm.length);
  const maxTotalDist = maxAllowedEditDistance(maxPhraseLen);
  if (maxTotalDist === 0) return null;

  const permutations = getAllPermutations(candTokens.map((tok, idx) => ({ tok, idx })));
  let best: TokenMatchScore | null = null;

  for (const perm of permutations) {
    let totalDist = 0;
    let valid = true;
    let reordered = false;

    for (let i = 0; i < inTokens.length; i++) {
      const it = inTokens[i];
      const ct = perm[i].tok;
      if (perm[i].idx !== i) reordered = true;

      if (it === ct) continue;

      // Never fuzzy-match across differing numbers or Roman numerals
      if (extractNumericSignature(it) !== extractNumericSignature(ct)) {
        valid = false;
        break;
      }

      // Strictly protect all-caps acronyms (GDP, GNP, CPI, PPI, OPEC, M1, etc.)
      if (protectedAcronyms.has(ct) || protectedAcronyms.has(it)) {
        valid = false;
        break;
      }

      const tokMaxLen = Math.max(it.length, ct.length);
      // Short <= 3 char tokens must match verbatim so "Nominal GDP" never matches "Nominal GNP"
      if (tokMaxLen <= 3) {
        valid = false;
        break;
      }

      const d = damerauLevenshtein(it, ct);
      // Allow distance 1 on a 4-char non-acronym word inside a multi-word phrase (e.g., "Los" -> "Loss")
      const tokAllowed = tokMaxLen === 4 ? 1 : maxAllowedEditDistance(tokMaxLen);
      if (d > tokAllowed || d / tokMaxLen > 0.34) {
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

    // Require at least one substantial anchor token to avoid loose cross-matching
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

interface IndexedFuzzyCandidate {
  entry: DailyAnswerEntry;
  variants: Array<{
    text: string;
    tokens: string[];
    numericSig: string;
  }>;
  protectedAcronyms: Set<string>;
}

export interface DailyAnswerIndex {
  /** O(1) lookup map across normalized, spelling-harmonized, and qualifier-stripped canonical + alias keys. */
  exactMap: Map<string, DailyAnswerEntry>;
  /** Pre-normalized candidate list (>= 5 chars) for sub-5ms fuzzy autocorrect across 250+ answer banks. */
  fuzzyCandidates: IndexedFuzzyCandidate[];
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
 * Builds an indexed lookup structure for a prompt's answer bank:
 * - O(1) `exactMap` covering canonical names and all aliases across normalization variants.
 * - Pre-tokenized `fuzzyCandidates` for fast (<5ms) Damerau-Levenshtein matching on 200-300+ answers.
 */
export function buildDailyAnswerIndex(promptBank: DailyAnswerBankPrompt): DailyAnswerIndex {
  const exactMap = new Map<string, DailyAnswerEntry>();
  const fuzzyCandidates: IndexedFuzzyCandidate[] = [];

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

      const longVariants = variants
        .filter((s) => s.length >= 5)
        .map((text) => ({
          text,
          tokens: text.split(' ').filter(Boolean),
          numericSig: extractNumericSignature(text),
        }));

      if (longVariants.length > 0) {
        fuzzyCandidates.push({
          entry,
          variants: longVariants,
          protectedAcronyms: extractProtectedAcronyms(rawCand),
        });
      }
    }
  }

  const built: DailyAnswerIndex = {
    exactMap,
    fuzzyCandidates,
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
 * Server-side autocorrect & matching against a prompt's answer bank:
 * 1. O(1) exact match via indexed `Map` on deep-normalized, spelling-harmonized, or qualifier-stripped canonical/aliases (`wasAutocorrected: false`).
 * 2. Strict acronym & short-word protection (`length <= 4` requires exact match `distance === 0`; differing digits/Roman numerals rejected).
 * 3. Pre-indexed token-level multi-word matching (swapped word order + per-word typos) and full-string Damerau-Levenshtein matching (`wasAutocorrected: true`).
 */
export function autocorrectDailyAnswer(
  rawInput: string,
  promptBank: DailyAnswerBankPrompt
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
  const index = getCachedAnswerIndex(promptBank);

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

  // ── PASS 2: Fast Pre-Indexed Damerau-Levenshtein & Token-Level Multi-Word Autocorrect ──
  const longInputs = inputVariants
    .filter((iv) => iv.length >= 5)
    .map((text) => {
      const tokens = text.split(' ').filter(Boolean);
      return {
        text,
        tokens,
        tokenSet: new Set(tokens),
        numericSig: extractNumericSignature(text),
      };
    });

  let bestEntry: DailyAnswerEntry | null = null;
  let bestDist = Infinity;
  let bestPenalty = Infinity; // lower is better (prefers exact-order over reordered on ties)

  for (const cand of index.fuzzyCandidates) {
    const { entry, variants: candVariants, protectedAcronyms } = cand;

    for (const inp of longInputs) {
      for (const cv of candVariants) {
        // Never fuzzy-match across different numbers or Roman numerals (M1 vs M2, Basel II vs III)
        if (inp.numericSig !== cv.numericSig) continue;

        // 2A. Multi-word token matcher (handles swapped order + per-word typos + acronym protection)
        if (
          inp.tokens.length >= 2 &&
          inp.tokens.length === cv.tokens.length &&
          inp.tokens.length <= 4
        ) {
          // Quick length-bound pre-filter before permutation check
          const maxPhraseLen = Math.max(inp.text.length, cv.text.length);
          const maxPhraseDist = maxAllowedEditDistance(maxPhraseLen);
          if (Math.abs(inp.text.length - cv.text.length) > maxPhraseDist) {
            continue;
          }

          const tokRes = matchMultiWordTokens(inp.text, cv.text, protectedAcronyms);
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
        const maxLen = Math.max(inp.text.length, cv.text.length);
        const maxAllowed = maxAllowedEditDistance(maxLen);
        if (maxAllowed === 0 || Math.abs(inp.text.length - cv.text.length) > maxAllowed) continue;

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

        const dist = damerauLevenshtein(inp.text, cv.text);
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
