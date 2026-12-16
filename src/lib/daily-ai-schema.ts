import { z } from 'zod';
import type {
  DailyAnswerBankPrompt,
  DailyPositiveTier,
  DailyPromptPublic,
  PeakTrillionDomain,
} from '@/lib/types';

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

  // First prefer any pillar that has NOT appeared at all in recent history
  for (const pillar of PEAK_TRILLION_PILLARS) {
    if (!normalizedRecent.includes(pillar.themeEn.toLowerCase())) {
      return pillar;
    }
  }

  // Otherwise pick the pillar whose most recent appearance was longest ago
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

export const DailyAnswerEntrySchema = z.object({
  canonical: z.string().trim().min(2).max(100),
  aliases: z.array(z.string().trim().min(1).max(100)).max(24).default([]),
  tier: DailyPositiveTierSchema,
  noteEn: z.string().trim().min(4).max(200),
  noteId: z.string().trim().min(4).max(200),
});

export const DailyAnswerBankPromptSchema = z
  .object({
    index: z.number().int().min(0).max(6),
    answers: z.array(DailyAnswerEntrySchema).min(24).max(120),
    sampleTopAnswers: z.array(z.string().trim().min(2).max(100)).min(2).max(6),
  })
  .superRefine((val, ctx) => {
    const tooCleverCount = val.answers.filter((a) => a.tier === 15).length;
    const trillionCount = val.answers.filter((a) => a.tier === 100).length;
    const distinctTiers = new Set(val.answers.map((a) => a.tier));

    if (tooCleverCount < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Prompt ${val.index} must contain at least 2 "Too Clever" (15-pt) trap answers.`,
      });
    }
    if (trillionCount < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Prompt ${val.index} must contain at least 3 "One in a Trillion" (100-pt) answers.`,
      });
    }
    if (distinctTiers.size < 6) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Prompt ${val.index} must span all 6 positive rarity tiers (10, 15, 30, 60, 85, 100).`,
      });
    }
  });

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
      if (val.prompts[i]?.index !== i) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Prompt at position ${i} must have index ${i}.`,
        });
      }
      if (val.answerBank[i]?.index !== i) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `AnswerBank at position ${i} must have index ${i}.`,
        });
      }
    }
  });

export type GeneratedDailyPuzzle = z.infer<typeof GeneratedDailyPuzzleSchema>;

export const AiArbiterVerdictSchema = z.object({
  valid: z.boolean(),
  canonical: z.string().trim().min(1).max(100).default(''),
  tier: DailyPositiveTierSchema.optional(),
  noteEn: z.string().trim().max(200).default(''),
  noteId: z.string().trim().max(200).default(''),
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

export interface GeneratedDailyPuzzleTyped extends GeneratedDailyPuzzle {
  prompts: DailyPromptPublic[];
  answerBank: DailyAnswerBankPrompt[];
}
