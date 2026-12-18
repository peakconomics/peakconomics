import { z } from 'zod';
import { deepNormalizeAnswer } from '@/lib/daily-autocorrect';
import type {
  DailyAnswerBankPrompt,
  DailyAnswerEntry,
  DailyPositiveTier,
  DailyPromptPublic,
  PeakTrillionDomain,
} from '@/lib/types';

export const OPEN_PROMPT_MIN_ANSWERS = 40;
export const FINITE_SET_MIN_ANSWERS = 5;
export const DEEP_BANK_MIN_RARE_PLUS_DEEP_CUT = 100;
export const DEEP_BANK_MIN_PER_HIGH_TIER = 45;

export interface BroadEconPillar {
  themeEn: string;
  themeId: string;
  defaultDomain: PeakTrillionDomain;
  focusEn: string;
  focusId: string;
}

/**
 * Broad 1–2 word Krillion-style economics pillars for Peak Trillion.
 * Accounting is strictly excluded by design.
 */
export const PEAK_TRILLION_PILLARS: readonly BroadEconPillar[] = [
  {
    themeEn: 'Microeconomics',
    themeId: 'Mikroekonomi',
    defaultDomain: 'microeconomics',
    focusEn:
      'Market structures, elasticity, consumer & producer behavior, externalities, game theory, behavioral biases, famous microeconomic curves and paradoxes.',
    focusId:
      'Struktur pasar, elastisitas, perilaku konsumen & produsen, eksternalitas, teori permainan, bias perilaku, dan kurva mikroekonomi terkenal.',
  },
  {
    themeEn: 'Macroeconomics',
    themeId: 'Makroekonomi',
    defaultDomain: 'macroeconomics',
    focusEn:
      'Inflation, unemployment, GDP & growth models, business cycles, fiscal policy, macroeconomic indicators, and macro schools of thought.',
    focusId:
      'Inflasi, pengangguran, PDB & model pertumbuhan, siklus bisnis, kebijakan fiskal, indikator makro, dan mazhab ekonomi makro.',
  },
  {
    themeEn: 'Finance',
    themeId: 'Keuangan',
    defaultDomain: 'financial_literacy',
    focusEn:
      'Financial instruments, stock exchanges, valuation & investment concepts, derivatives, market crises, currencies, and global financial institutions.',
    focusId:
      'Instrumen keuangan, bursa efek, konsep valuasi & investasi, derivatif, krisis pasar, mata uang, dan lembaga keuangan global.',
  },
  {
    themeEn: 'Monetary',
    themeId: 'Moneter',
    defaultDomain: 'macroeconomics',
    focusEn:
      'Central banks, interest rate benchmarks, money-supply tools, hyperinflation episodes, banking systems, and sovereign reserve currencies.',
    focusId:
      'Bank sentral, suku bunga acuan, instrumen uang beredar, episode hiperinflasi, sistem perbankan, dan mata uang cadangan.',
  },
  {
    themeEn: 'International',
    themeId: 'Internasional',
    defaultDomain: 'international',
    focusEn:
      'Trade blocs, exchange rate regimes, balance of payments, tariffs & quotas, global economic organizations, and major exporting economies.',
    focusId:
      'Blok perdagangan, rezim nilai tukar, neraca pembayaran, tarif & kuota, organisasi ekonomi global, dan negara eksportir utama.',
  },
  {
    themeEn: 'Development',
    themeId: 'Pembangunan',
    defaultDomain: 'macroeconomics',
    focusEn:
      'Inequality indices, poverty metrics, growth theories, ASEAN & Indonesian economic milestones, urbanization, and demographic concepts.',
    focusId:
      'Indeks ketimpangan, metrik kemiskinan, teori pertumbuhan, tonggak ekonomi ASEAN & Indonesia, urbanisasi, dan demografi.',
  },
  {
    themeEn: 'Economic History',
    themeId: 'Sejarah Ekonomi',
    defaultDomain: 'macroeconomics',
    focusEn:
      'Nobel laureates in economics, historic bubbles & crashes, iconic economic thinkers, Bretton Woods, and landmark global economic treaties.',
    focusId:
      'Peraih Nobel Ekonomi, gelembung & krisis bersejarah, pemikir ekonomi ikonik, Bretton Woods, dan perjanjian ekonomi global.',
  },
] as const;

const ALLOWED_PILLAR_NAMES_EN = new Set(
  PEAK_TRILLION_PILLARS.map((p) => p.themeEn.toLowerCase())
);

/**
 * Picks the least-recently-used broad pillar based on recent `daily_puzzles.theme_en` history
 * (ordered newest-first) so consecutive days rotate cleanly across all 7 pillars.
 */
export function selectNextBroadPillar(recentThemesNewestFirst: string[]): BroadEconPillar {
  const normalizedRecent = recentThemesNewestFirst.map((t) => t.trim().toLowerCase());

  for (const pillar of PEAK_TRILLION_PILLARS) {
    if (!normalizedRecent.includes(pillar.themeEn.toLowerCase())) {
      return pillar;
    }
  }

  let bestPillar = PEAK_TRILLION_PILLARS[0];
  let oldestLastSeenIdx = -1;

  for (const pillar of PEAK_TRILLION_PILLARS) {
    const idx = normalizedRecent.indexOf(pillar.themeEn.toLowerCase());
    if (idx > oldestLastSeenIdx) {
      oldestLastSeenIdx = idx;
      bestPillar = pillar;
    }
  }

  return bestPillar;
}

/**
 * Strict accounting/bookkeeping keyword detector to guarantee Peak Trillion
 * never generates Accounting themes or prompts.
 */
const ACCOUNTING_FORBIDDEN_RE =
  /\b(accounting|akuntansi|bookkeeping|pembukuan|journal\s+entr(?:y|ies)|jurnal\s+(?:umum|penyesuaian|penutup|pembalik|khusus)|balance\s+sheet|neraca\s+saldo|laporan\s+posisi\s+keuangan|income\s+statement|laporan\s+laba\s+rugi|depreciation|penyusutan|amortization|amortisasi|fifo|lifo|psak|ifrs|gaap|general\s+ledger|buku\s+besar|trial\s+balance|chart\s+of\s+accounts|daftar\s+akun|double[\s-]entry|pembukuan\s+berpasangan|accrual\s+basis|cash\s+basis|petty\s+cash|kas\s+kecil|bank\s+reconciliation|rekonsiliasi\s+bank|cost\s+of\s+goods\s+sold|harga\s+pokok\s+penjualan)\b/i;

export function containsAccountingContent(text: string): boolean {
  return ACCOUNTING_FORBIDDEN_RE.test(text);
}

/** Strictly excludes 'accounting' from Peak Trillion domains. */
export const DailyDomainSchema = z.enum([
  'microeconomics',
  'macroeconomics',
  'international',
  'financial_literacy',
  'mathematical_economics',
]);

export const DailyPositiveTierSchema = z.union([
  z.literal(10),
  z.literal(15),
  z.literal(30),
  z.literal(60),
  z.literal(85),
  z.literal(100),
]);

export const DailyPromptPublicSchema = z
  .object({
    index: z.number().int().min(0).max(6),
    promptEn: z.string().trim().min(6).max(160),
    promptId: z.string().trim().min(6).max(160),
    domain: DailyDomainSchema,
    hintEn: z.string().trim().min(3).max(140),
    hintId: z.string().trim().min(3).max(140),
    isFiniteSet: z.boolean().default(false),
    estimatedTotalAnswers: z.number().int().min(3).max(5000).default(60),
  })
  .superRefine((val, ctx) => {
    const combined = `${val.promptEn} ${val.promptId} ${val.hintEn} ${val.hintId}`;
    if (containsAccountingContent(combined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Prompt ${val.index} contains forbidden accounting/bookkeeping terminology.`,
      });
    }
  });

/** Step A Schema: Broad Pillar Theme + 7 Diverse Non-Accounting Prompts (with `isFiniteSet`). */
export const DailyThemeAndPromptsSchema = z
  .object({
    themeEn: z.string().trim().min(4).max(60),
    themeId: z.string().trim().min(4).max(60),
    subtitleEn: z.string().trim().min(6).max(180),
    subtitleId: z.string().trim().min(6).max(180),
    prompts: z.array(DailyPromptPublicSchema).length(7),
  })
  .superRefine((val, ctx) => {
    if (!ALLOWED_PILLAR_NAMES_EN.has(val.themeEn.toLowerCase())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['themeEn'],
        message: `Theme "${val.themeEn}" must be one of the 7 broad economics pillars: ${PEAK_TRILLION_PILLARS.map((p) => p.themeEn).join(', ')}.`,
      });
    }

    if (
      containsAccountingContent(
        `${val.themeEn} ${val.themeId} ${val.subtitleEn} ${val.subtitleId}`
      )
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['themeEn'],
        message: 'Accounting themes and bookkeeping content are strictly excluded from Peak Trillion.',
      });
    }

    if (val.prompts.length !== 7) return;
    for (let i = 0; i < 7; i++) {
      if (val.prompts[i]?.index !== i) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Prompt at position ${i} must have index ${i}.`,
        });
      }
    }
  });

export type DailyThemeAndPrompts = z.infer<typeof DailyThemeAndPromptsSchema>;

export const DailyAnswerEntrySchema = z.object({
  canonical: z.string().trim().min(1).max(120),
  aliases: z.array(z.string().trim().min(1).max(120)).max(24).default([]),
  tier: DailyPositiveTierSchema,
  noteEn: z.string().trim().max(240).optional(),
  noteId: z.string().trim().max(240).optional(),
});

export const DailyAnswerBankPromptSchema = z.object({
  index: z.number().int().min(0).max(6),
  answers: z.array(DailyAnswerEntrySchema).min(FINITE_SET_MIN_ANSWERS).max(600),
  sampleTopAnswers: z.array(z.string().trim().min(1).max(120)).min(1).max(6),
});

/** Legacy verbose Step B schema (kept for backwards compatibility with existing mocks/parsers). */
export const SinglePromptAnswersResponseSchema = z.object({
  answers: z.array(DailyAnswerEntrySchema).min(1).max(600),
  sampleTopAnswers: z.array(z.string().trim().min(1).max(120)).max(6).optional(),
});

/**
 * Ultra-compact pipe-delimited Step B schema for Krillion-scale deep banks (175-250+ answers/round).
 * Each string is `"Canonical Name"` or `"Canonical Name|Alias 1|Alias 2"`.
 * Strictly zero per-answer explanation fields.
 */
export const CompactTieredBankSchema = z.object({
  common: z.array(z.string()).default([]),
  too_clever: z.array(z.string()).default([]),
  uncommon: z.array(z.string()).default([]),
  rare: z.array(z.string()).default([]),
  deep_cut: z.array(z.string()).default([]),
  one_in_a_trillion: z.array(z.string()).default([]),
  sampleTopAnswers: z.array(z.string().trim().min(1).max(120)).max(6).optional(),
});

export type CompactTieredBank = z.infer<typeof CompactTieredBankSchema>;

const COMPACT_TIER_KEYS: ReadonlyArray<{
  key: keyof Pick<
    CompactTieredBank,
    'one_in_a_trillion' | 'deep_cut' | 'rare' | 'uncommon' | 'too_clever' | 'common'
  >;
  tier: DailyPositiveTier;
}> = [
  { key: 'one_in_a_trillion', tier: 100 },
  { key: 'deep_cut', tier: 85 },
  { key: 'rare', tier: 60 },
  { key: 'uncommon', tier: 30 },
  { key: 'too_clever', tier: 15 },
  { key: 'common', tier: 10 },
];

/**
 * Parses a single compact pipe-delimited string (`"US Dollar|USD|Dollar"`) into a minimal
 * `{ canonical, aliases, tier }` entry with ZERO explanation fields.
 * Filters out empty strings, malformed tokens, and forbidden accounting terms.
 */
export function parseCompactPipeEntry(
  raw: string,
  tier: DailyPositiveTier
): DailyAnswerEntry | null {
  if (typeof raw !== 'string') return null;
  const parts = raw
    .split('|')
    .map((s) => s.trim())
    .filter((s) => s.length >= 1 && s.length <= 120);

  if (parts.length === 0) return null;

  const canonical = parts[0];
  const canonNorm = deepNormalizeAnswer(canonical);
  if (!canonNorm) return null;
  if (containsAccountingContent(canonical)) return null;

  const seenAliases = new Set<string>([canonNorm]);
  const aliases: string[] = [];

  for (let i = 1; i < parts.length && aliases.length < 24; i++) {
    const alias = parts[i];
    const aliasNorm = deepNormalizeAnswer(alias);
    if (!aliasNorm || seenAliases.has(aliasNorm)) continue;
    if (containsAccountingContent(alias)) continue;
    seenAliases.add(aliasNorm);
    aliases.push(alias);
  }

  return {
    canonical,
    aliases,
    tier,
  };
}

/**
 * Strips any legacy `noteEn`/`noteId` fields so newly stored banks stay lean and minimal.
 */
function toMinimalAnswerEntry(entry: DailyAnswerEntry): DailyAnswerEntry {
  return {
    canonical: entry.canonical,
    aliases: [...entry.aliases],
    tier: entry.tier,
  };
}

/**
 * Deduplicates answer entries across tiers by normalized canonical name.
 * When the same canonical appears in multiple tiers, keeps the higher-assigned tier
 * (or first occurrence on tie) and merges any additional unique aliases cleanly.
 */
export function deduplicateAnswerEntries(entries: DailyAnswerEntry[]): DailyAnswerEntry[] {
  const byKey = new Map<string, DailyAnswerEntry>();
  const order: string[] = [];

  for (const rawEntry of entries) {
    const entry = toMinimalAnswerEntry(rawEntry);
    const key = deepNormalizeAnswer(entry.canonical);
    if (!key) continue;

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, entry);
      order.push(key);
      continue;
    }

    // Merge unique aliases cleanly; promote tier if incoming entry has a higher assigned tier
    const seen = new Set<string>([
      key,
      ...existing.aliases.map((a) => deepNormalizeAnswer(a)),
    ]);
    const mergedAliases = [...existing.aliases];
    for (const a of entry.aliases) {
      const aNorm = deepNormalizeAnswer(a);
      if (aNorm && !seen.has(aNorm) && mergedAliases.length < 24) {
        seen.add(aNorm);
        mergedAliases.push(a);
      }
    }

    if (entry.tier > existing.tier) {
      byKey.set(key, {
        canonical: entry.canonical,
        aliases: mergedAliases,
        tier: entry.tier,
      });
    } else {
      existing.aliases = mergedAliases;
    }
  }

  return order.map((k) => byKey.get(k)!);
}

/**
 * Deterministic hard cap guaranteeing EVERY round has STRICTLY ONE `One in a Trillion` (+100) answer:
 * - If > 1 entries have `tier === 100`: keeps index 0 at `100` and demotes indices `1..n` into `85` (`Deep Cut`).
 * - If 0 entries have `tier === 100`: promotes the last (most obscure) entry from `85` (`Deep Cut`)
 *   — or the last entry of the highest available tier — into `100`.
 */
export function enforceSingleOneInATrillion(entries: DailyAnswerEntry[]): DailyAnswerEntry[] {
  const deduped = deduplicateAnswerEntries(entries);
  if (deduped.length === 0) return [];

  const trillionIndices: number[] = [];
  for (let i = 0; i < deduped.length; i++) {
    if (deduped[i].tier === 100) trillionIndices.push(i);
  }

  if (trillionIndices.length === 1) {
    return deduped;
  }

  const out = deduped.map((e) => ({ ...e, aliases: [...e.aliases] }));

  if (trillionIndices.length > 1) {
    // Keep index 0 as the sole +100 signature answer; demote extras to Deep Cut (+85)
    for (let k = 1; k < trillionIndices.length; k++) {
      out[trillionIndices[k]].tier = 85;
    }
    return out;
  }

  // Zero +100 entries -> promote the last/most obscure entry from Deep Cut (or highest available tier)
  const promotionOrder: DailyPositiveTier[] = [85, 60, 30, 15, 10];
  for (const tier of promotionOrder) {
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i].tier === tier) {
        out[i].tier = 100;
        return out;
      }
    }
  }

  return out;
}

/**
 * Parses a compact 6-tier pipe-delimited response object into a flat, cross-tier deduplicated
 * `DailyAnswerEntry[]` array, enforcing strictly 1 `One in a Trillion` (+100) answer
 * (demoting any extras into `Deep Cut` +85, or promoting from `Deep Cut` if missing).
 */
export function parseCompactTieredBank(
  raw: CompactTieredBank,
  options?: { enforceSingleTrillion?: boolean }
): DailyAnswerEntry[] {
  const shouldEnforce = options?.enforceSingleTrillion !== false;
  const collected: DailyAnswerEntry[] = [];

  // Process `one_in_a_trillion` first so index 0 wins any cross-tier tie, and extras demote to 85
  const rawTrillions = raw.one_in_a_trillion ?? [];
  let keptTrillion = false;
  for (const str of rawTrillions) {
    const targetTier: DailyPositiveTier = !shouldEnforce || !keptTrillion ? 100 : 85;
    const parsed = parseCompactPipeEntry(str, targetTier);
    if (parsed) {
      if (targetTier === 100) keptTrillion = true;
      collected.push(parsed);
    }
  }

  for (const { key, tier } of COMPACT_TIER_KEYS) {
    if (key === 'one_in_a_trillion') continue;
    const items = raw[key] ?? [];
    for (const str of items) {
      const parsed = parseCompactPipeEntry(str, tier);
      if (parsed) collected.push(parsed);
    }
  }

  const deduped = deduplicateAnswerEntries(collected);
  return shouldEnforce ? enforceSingleOneInATrillion(deduped) : deduped;
}

/**
 * Unified Stage 2 parser accepting BOTH the compact pipe-delimited 6-tier object
 * AND the legacy `{ answers: [...] }` object cleanly.
 */
export function parseStage2BankResponse(
  raw: unknown,
  options?: { enforceSingleTrillion?: boolean }
):
  | { ok: true; answers: DailyAnswerEntry[]; sampleTopAnswers?: string[] }
  | { ok: false; error: string } {
  const shouldEnforce = options?.enforceSingleTrillion !== false;
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Stage 2 response must be a JSON object.' };
  }

  const obj = raw as Record<string, unknown>;
  const hasCompactKeys =
    'common' in obj ||
    'too_clever' in obj ||
    'uncommon' in obj ||
    'rare' in obj ||
    'deep_cut' in obj ||
    'one_in_a_trillion' in obj;

  if (hasCompactKeys) {
    const parsedCompact = CompactTieredBankSchema.safeParse(obj);
    if (!parsedCompact.success) {
      return {
        ok: false,
        error: parsedCompact.error.issues[0]?.message ?? 'Invalid compact tiered bank JSON.',
      };
    }
    const entries = parseCompactTieredBank(parsedCompact.data, {
      enforceSingleTrillion: shouldEnforce,
    });
    if (entries.length === 0) {
      return { ok: false, error: 'Compact tiered bank produced zero valid entries.' };
    }
    return {
      ok: true,
      answers: entries,
      sampleTopAnswers: parsedCompact.data.sampleTopAnswers,
    };
  }

  const parsedLegacy = SinglePromptAnswersResponseSchema.safeParse(obj);
  if (!parsedLegacy.success) {
    return {
      ok: false,
      error: parsedLegacy.error.issues[0]?.message ?? 'Invalid Stage 2 answers JSON.',
    };
  }

  const deduped = deduplicateAnswerEntries(parsedLegacy.data.answers);
  return {
    ok: true,
    answers: shouldEnforce ? enforceSingleOneInATrillion(deduped) : deduped,
    sampleTopAnswers: parsedLegacy.data.sampleTopAnswers,
  };
}

export interface DeepBankExpansionAssessment {
  needsExpansion: boolean;
  totalCount: number;
  rareCount: number;
  deepCutCount: number;
  rarePlusDeepCut: number;
  oneInATrillionCount: number;
  missingRare: number;
  missingDeepCut: number;
}

/**
 * Evaluates whether an open-ended round requires an automatic Stage 2 expansion pass
 * to achieve Krillion-scale depth (`Rare + Deep Cut >= 100`, with `>= 45` in each).
 * Always returns `needsExpansion: false` when `isFiniteSet === true` so closed sets
 * (e.g., G7, ASEAN, OPEC) are NEVER padded with fabricated entries.
 */
export function evaluateDeepBankExpansionNeed(
  entries: DailyAnswerEntry[],
  options: { isFiniteSet?: boolean }
): DeepBankExpansionAssessment {
  let rareCount = 0;
  let deepCutCount = 0;
  let oneInATrillionCount = 0;

  for (const entry of entries) {
    if (entry.tier === 60) rareCount += 1;
    else if (entry.tier === 85) deepCutCount += 1;
    else if (entry.tier === 100) oneInATrillionCount += 1;
  }

  const rarePlusDeepCut = rareCount + deepCutCount;
  const missingRare = Math.max(0, DEEP_BANK_MIN_PER_HIGH_TIER - rareCount);
  const missingDeepCut = Math.max(0, DEEP_BANK_MIN_PER_HIGH_TIER - deepCutCount);

  if (options.isFiniteSet) {
    return {
      needsExpansion: false,
      totalCount: entries.length,
      rareCount,
      deepCutCount,
      rarePlusDeepCut,
      oneInATrillionCount,
      missingRare: 0,
      missingDeepCut: 0,
    };
  }

  const needsExpansion =
    rarePlusDeepCut < DEEP_BANK_MIN_RARE_PLUS_DEEP_CUT ||
    rareCount < DEEP_BANK_MIN_PER_HIGH_TIER ||
    deepCutCount < DEEP_BANK_MIN_PER_HIGH_TIER;

  return {
    needsExpansion,
    totalCount: entries.length,
    rareCount,
    deepCutCount,
    rarePlusDeepCut,
    oneInATrillionCount,
    missingRare,
    missingDeepCut,
  };
}

/** Validates one prompt's answer bank respecting the Finite-Set Bypass rule. */
export function validatePromptAnswerBank(
  bank: DailyAnswerBankPrompt,
  options: { isFiniteSet?: boolean }
): { ok: true } | { ok: false; error: string } {
  const isFinite = Boolean(options.isFiniteSet);
  const minCount = isFinite ? FINITE_SET_MIN_ANSWERS : OPEN_PROMPT_MIN_ANSWERS;

  if (bank.answers.length < minCount) {
    return {
      ok: false,
      error: isFinite
        ? `Prompt ${bank.index} (finite set) must contain at least ${FINITE_SET_MIN_ANSWERS} answers (got ${bank.answers.length}).`
        : `Prompt ${bank.index} (open set) must contain at least ${OPEN_PROMPT_MIN_ANSWERS} answers (got ${bank.answers.length}).`,
    };
  }

  const distinctTiers = new Set(bank.answers.map((a) => a.tier));
  const minTiers = isFinite ? 3 : 4;
  if (distinctTiers.size < minTiers) {
    return {
      ok: false,
      error: `Prompt ${bank.index} must span at least ${minTiers} distinct rarity tiers (got ${distinctTiers.size}).`,
    };
  }

  return { ok: true };
}

export const GeneratedDailyPuzzleSchema = z
  .object({
    themeEn: z.string().trim().min(4).max(60),
    themeId: z.string().trim().min(4).max(60),
    subtitleEn: z.string().trim().min(6).max(180),
    subtitleId: z.string().trim().min(6).max(180),
    prompts: z.array(DailyPromptPublicSchema).length(7),
    answerBank: z.array(DailyAnswerBankPromptSchema).length(7),
  })
  .superRefine((val, ctx) => {
    if (!ALLOWED_PILLAR_NAMES_EN.has(val.themeEn.toLowerCase())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['themeEn'],
        message: `Theme "${val.themeEn}" must be one of the 7 broad economics pillars: ${PEAK_TRILLION_PILLARS.map((p) => p.themeEn).join(', ')}.`,
      });
    }

    if (
      containsAccountingContent(
        `${val.themeEn} ${val.themeId} ${val.subtitleEn} ${val.subtitleId}`
      )
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['themeEn'],
        message: 'Accounting themes and bookkeeping content are strictly excluded from Peak Trillion.',
      });
    }

    if (val.prompts.length !== 7 || val.answerBank.length !== 7) return;

    for (let i = 0; i < 7; i++) {
      const prompt = val.prompts[i];
      const bank = val.answerBank[i];

      if (prompt?.index !== i) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['prompts', i, 'index'],
          message: `Prompt at position ${i} must have index ${i}.`,
        });
      }
      if (bank?.index !== i) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['answerBank', i, 'index'],
          message: `AnswerBank at position ${i} must have index ${i}.`,
        });
      }

      if (prompt && bank) {
        const check = validatePromptAnswerBank(bank, { isFiniteSet: prompt.isFiniteSet });
        if (!check.ok) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['answerBank', i, 'answers'],
            message: check.error,
          });
        }
      }
    }
  });

export type GeneratedDailyPuzzle = z.infer<typeof GeneratedDailyPuzzleSchema>;

export const AiArbiterVerdictSchema = z.object({
  valid: z.boolean(),
  canonical: z.string().trim().min(1).max(120).default(''),
  tier: DailyPositiveTierSchema.optional(),
  noteEn: z.string().trim().max(240).default(''),
  noteId: z.string().trim().max(240).default(''),
});

export type AiArbiterVerdict = {
  valid: boolean;
  canonical: string;
  tier?: DailyPositiveTier;
  noteEn: string;
  noteId: string;
};

export function validateDailyPuzzlePayload(raw: unknown):
  | { ok: true; data: GeneratedDailyPuzzle }
  | { ok: false; error: string } {
  const parsed = GeneratedDailyPuzzleSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      error: first ? `${first.path.join('.')}: ${first.message}` : 'Invalid daily puzzle schema.',
    };
  }
  return { ok: true, data: parsed.data };
}

export type GeneratedDailyPuzzleTyped = Omit<GeneratedDailyPuzzle, 'prompts' | 'answerBank'> & {
  prompts: DailyPromptPublic[];
  answerBank: DailyAnswerBankPrompt[];
};
