import { describe, expect, it } from 'vitest';
import {
  AiArbiterVerdictSchema,
  containsAccountingContent,
  GeneratedDailyPuzzle,
  PEAK_TRILLION_PILLARS,
  selectNextBroadPillar,
  validateDailyPuzzlePayload,
} from '@/lib/daily-ai-schema';
import type { DailyAnswerEntry, DailyPositiveTier } from '@/lib/types';

function buildSyntheticAnswers(promptIdx: number, count = 12): DailyAnswerEntry[] {
  const cycle: DailyPositiveTier[] = [10, 15, 30, 60, 85, 100];
  return Array.from({ length: count }, (_, j) => {
    const tier = cycle[j % cycle.length];
    return {
      canonical: `Econ Concept P${promptIdx}-${j}`,
      aliases: [`Konsep Ekonomi P${promptIdx}-${j}`],
      tier,
      noteEn: `Factual economics note for item ${j} in tier ${tier}.`,
      noteId: `Catatan fakta ekonomi untuk butir ${j} di tingkat ${tier}.`,
    };
  });
}

function buildValidBroadPuzzle(
  themeEn = 'Microeconomics',
  themeId = 'Mikroekonomi',
  answersPerPrompt = 12
): GeneratedDailyPuzzle {
  return {
    themeEn,
    themeId,
    subtitleEn: 'Explore elasticity, market structures, game theory, and consumer paradoxes.',
    subtitleId: 'Jelajahi elastisitas, struktur pasar, teori permainan, dan paradoks konsumen.',
    prompts: Array.from({ length: 7 }, (_, i) => ({
      index: i,
      promptEn: `Name an economics concept for angle #${i + 1}`,
      promptId: `Sebutkan konsep ekonomi untuk sudut pandang #${i + 1}`,
      domain: 'microeconomics' as const,
      hintEn: 'Standard microeconomics or IEO scope',
      hintId: 'Cakupan mikroekonomi standar atau IEO',
    })),
    answerBank: Array.from({ length: 7 }, (_, i) => ({
      index: i,
      sampleTopAnswers: [`Econ Concept P${i}-5`, `Econ Concept P${i}-11`],
      answers: buildSyntheticAnswers(i, answersPerPrompt),
    })),
  };
}

describe('Peak Trillion — Broad Pillar Rotation & Strict Anti-Accounting Validation', () => {
  it('accepts a valid broad-pillar puzzle with 12+ answers per prompt and 3+ distinct tiers', () => {
    const minValid = buildValidBroadPuzzle('Microeconomics', 'Mikroekonomi', 12);
    const minRes = validateDailyPuzzlePayload(minValid);
    expect(minRes.ok, minRes.ok ? '' : minRes.error).toBe(true);

    const richValid = buildValidBroadPuzzle('Macroeconomics', 'Makroekonomi', 28);
    const richRes = validateDailyPuzzlePayload(richValid);
    expect(richRes.ok, richRes.ok ? '' : richRes.error).toBe(true);
  });

  it('cycles smoothly across all 7 allowed broad economics pillars without Accounting', () => {
    expect(PEAK_TRILLION_PILLARS).toHaveLength(7);
    for (const p of PEAK_TRILLION_PILLARS) {
      expect(containsAccountingContent(`${p.themeEn} ${p.themeId} ${p.focusEn}`)).toBe(false);
    }

    const first = selectNextBroadPillar([]);
    expect(first.themeEn).toBe('Microeconomics');

    const second = selectNextBroadPillar(['Microeconomics']);
    expect(second.themeEn).toBe('Macroeconomics');

    const allSevenNewestFirst = [
      'Economic History',
      'Development',
      'International',
      'Monetary',
      'Finance',
      'Macroeconomics',
      'Microeconomics',
    ];
    expect(selectNextBroadPillar(allSevenNewestFirst).themeEn).toBe('Microeconomics');
  });

  it('strictly rejects Accounting themes, Accounting domains, and bookkeeping prompts', () => {
    const acctTheme = buildValidBroadPuzzle('Accounting', 'Akuntansi');
    expect(validateDailyPuzzlePayload(acctTheme).ok).toBe(false);

    const narrowTheme = buildValidBroadPuzzle('Central Banks & Monetary Legends', 'Bank Sentral');
    expect(validateDailyPuzzlePayload(narrowTheme).ok).toBe(false);

    const acctDomain = structuredClone(buildValidBroadPuzzle()) as unknown as {
      prompts: { domain: string }[];
    };
    acctDomain.prompts[2].domain = 'accounting';
    expect(validateDailyPuzzlePayload(acctDomain).ok).toBe(false);

    const disguised = buildValidBroadPuzzle('Finance', 'Keuangan');
    disguised.prompts[3].promptEn = 'Name a balance sheet current asset or FIFO depreciation method';
    const disguisedRes = validateDailyPuzzlePayload(disguised);
    expect(disguisedRes.ok).toBe(false);
    if (!disguisedRes.ok) {
      expect(disguisedRes.error).toMatch(/accounting/i);
    }

    expect(containsAccountingContent('Jurnal Penyesuaian Akuntansi')).toBe(true);
    expect(containsAccountingContent('PSAK 71 and IFRS standards')).toBe(true);
    expect(containsAccountingContent('LIFO inventory valuation')).toBe(true);
    expect(containsAccountingContent('Monetary policy & open market operations')).toBe(false);
  });

  it('rejects payloads with fewer than 7 prompts cleanly without throwing', () => {
    const broken = {
      ...buildValidBroadPuzzle(),
      prompts: buildValidBroadPuzzle().prompts.slice(0, 6),
    };
    const res = validateDailyPuzzlePayload(broken);
    expect(res.ok).toBe(false);
  });

  it('rejects prompts with fewer than 12 answers or invalid tier values', () => {
    const tooFew = buildValidBroadPuzzle('Microeconomics', 'Mikroekonomi', 11);
    expect(validateDailyPuzzlePayload(tooFew).ok).toBe(false);

    const badTier = structuredClone(buildValidBroadPuzzle());
    (badTier.answerBank[0].answers[0] as { tier: number }).tier = 25;
    expect(validateDailyPuzzlePayload(badTier).ok).toBe(false);
  });

  it('requires at least 3 distinct rarity tiers per prompt', () => {
    const flatTiers = structuredClone(buildValidBroadPuzzle('Finance', 'Keuangan', 14));
    flatTiers.answerBank[0].answers = flatTiers.answerBank[0].answers.map((a, idx) => ({
      ...a,
      tier: idx % 2 === 0 ? (10 as const) : (30 as const),
    }));
    const res = validateDailyPuzzlePayload(flatTiers);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/3 distinct rarity tiers/i);

    // Exactly 3 distinct tiers (10, 30, 100) with 12 items passes cleanly
    const threeTiers = structuredClone(buildValidBroadPuzzle('Finance', 'Keuangan', 12));
    threeTiers.answerBank[0].answers = threeTiers.answerBank[0].answers.map((a, idx) => ({
      ...a,
      tier: ([10, 30, 100] as const)[idx % 3],
    }));
    expect(validateDailyPuzzlePayload(threeTiers).ok).toBe(true);
  });

  it('validates AI Arbiter verdict responses cleanly', () => {
    const valid = AiArbiterVerdictSchema.safeParse({
      valid: true,
      canonical: 'Central Bank of Iceland',
      tier: 100,
      noteEn: 'Iceland’s central monetary authority (Sedlabanki Islands).',
      noteId: 'Otoritas moneter sentral Islandia (Sedlabanki Islands).',
    });
    expect(valid.success).toBe(true);

    const invalidTier = AiArbiterVerdictSchema.safeParse({
      valid: true,
      canonical: 'Bad Tier',
      tier: 45,
    });
    expect(invalidTier.success).toBe(false);
  });
});
