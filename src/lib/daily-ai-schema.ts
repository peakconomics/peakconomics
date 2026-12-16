import { z } from 'zod';
import type {
  DailyAnswerBankPrompt,
  DailyPositiveTier,
  DailyPromptPublic,
} from '@/lib/types';

export const DailyDomainSchema = z.enum([
  'microeconomics',
  'macroeconomics',
  'accounting',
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

export const DailyPromptPublicSchema = z.object({
  index: z.number().int().min(0).max(6),
  promptEn: z.string().trim().min(6).max(160),
  promptId: z.string().trim().min(6).max(160),
  domain: DailyDomainSchema,
  hintEn: z.string().trim().min(3).max(140),
  hintId: z.string().trim().min(3).max(140),
});

export const DailyAnswerEntrySchema = z.object({
  canonical: z.string().trim().min(2).max(100),
  aliases: z.array(z.string().trim().min(1).max(100)).max(24).default([]),
  tier: DailyPositiveTierSchema,
  noteEn: z.string().trim().min(4).max(180),
  noteId: z.string().trim().min(4).max(180),
});

export const DailyAnswerBankPromptSchema = z
  .object({
    index: z.number().int().min(0).max(6),
    answers: z.array(DailyAnswerEntrySchema).min(12).max(90),
    sampleTopAnswers: z.array(z.string().trim().min(2).max(100)).min(2).max(5),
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
    if (distinctTiers.size < 5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Prompt ${val.index} must span at least 5 distinct rarity tiers.`,
      });
    }
  });

export const GeneratedDailyPuzzleSchema = z
  .object({
    themeEn: z.string().trim().min(4).max(100),
    themeId: z.string().trim().min(4).max(100),
    subtitleEn: z.string().trim().min(6).max(180),
    subtitleId: z.string().trim().min(6).max(180),
    prompts: z.array(DailyPromptPublicSchema).length(7),
    answerBank: z.array(DailyAnswerBankPromptSchema).length(7),
  })
  .superRefine((val, ctx) => {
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
  noteEn: z.string().trim().max(180).default(''),
  noteId: z.string().trim().max(180).default(''),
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

export interface CuratedDailyPack extends GeneratedDailyPuzzle {
  packKey: string;
  prompts: DailyPromptPublic[];
  answerBank: DailyAnswerBankPrompt[];
}
