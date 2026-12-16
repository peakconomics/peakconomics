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

function buildSyntheticAnswers(promptIdx: number): DailyAnswerEntry[] {
  const tiers: DailyPositiveTier[] = [
    10, 10, 10, 10,
    15, 15, 15, 15,
    30, 30, 30, 30,
    60, 60, 60, 60,
    85, 85, 85, 85,
    100, 100, 100, 100,
  ];
  return tiers.map((tier, j) => ({
    canonical: `Econ Concept P${promptIdx}-${j}`,
    aliases: [`Konsep Ekonomi P${promptIdx}-${j}`],
    tier,
    noteEn: `Factual economics note for item ${j} in tier ${tier}.`,
    noteId: `Catatan fakta ekonomi untuk butir ${j} di tingkat ${tier}.`,
  }));
}

function buildValidBroadPuzzle(themeEn = 'Microeconomics', themeId = 'Mikroekonomi'): GeneratedDailyPuzzle {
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
      sampleTopAnswers: [`Econ Concept P${i}-20`, `Econ Concept P${i}-21`],
      answers: buildSyntheticAnswers(i),
    })),
  };
}

describe('Peak Trillion — Broad Pillar Rotation & Strict Anti-Accounting Validation', () => {
  it('accepts a valid broad-pillar Microeconomics puzzle with 7 prompts and all 6 tiers', () => {
    const puzzle = buildValidBroadPuzzle('Microeconomics', 'Mikroekonomi');
    const result = validateDailyPuzzlePayload(puzzle);
    expect(result.ok, result.ok ? '' : result.error).toBe(true);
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

    // When all 7 have appeared, selects the one used longest ago (index 6 in newest-first list)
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
    // 1. Accounting theme name
    const acctTheme = buildValidBroadPuzzle('Accounting', 'Akuntansi');
    expect(validateDailyPuzzlePayload(acctTheme).ok).toBe(false);

    // 2. Non-pillar narrow theme
    const narrowTheme = buildValidBroadPuzzle('Central Banks & Monetary Legends', 'Bank Sentral');
    expect(validateDailyPuzzlePayload(narrowTheme).ok).toBe(false);

    // 3. Accounting domain enum value on a prompt
    const acctDomain = structuredClone(buildValidBroadPuzzle()) as unknown as {
      prompts: { domain: string }[];
    };
    acctDomain.prompts[2].domain = 'accounting';
    expect(validateDailyPuzzlePayload(acctDomain).ok).toBe(false);

    // 4. Bookkeeping / PSAK / FIFO / Journal prompt text disguised under Finance
    const disguised = buildValidBroadPuzzle('Finance', 'Keuangan');
    disguised.prompts[3].promptEn = 'Name a balance sheet current asset or FIFO depreciation method';
    const disguisedRes = validateDailyPuzzlePayload(disguised);
    expect(disguisedRes.ok).toBe(false);
    if (!disguisedRes.ok) {
      expect(disguisedRes.error).toMatch(/accounting/i);
    }

    // Direct detector checks (EN + ID)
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

  it('rejects payloads containing an invalid tier point value (e.g., 25)', () => {
    const cloned = structuredClone(buildValidBroadPuzzle());
    (cloned.answerBank[0].answers[0] as { tier: number }).tier = 25;
    expect(validateDailyPuzzlePayload(cloned).ok).toBe(false);
  });

  it('rejects prompts missing at least 2 "Too Clever" (15-pt) traps or 3 "One in a Trillion" (100-pt) gems', () => {
    const noTraps = structuredClone(buildValidBroadPuzzle());
    noTraps.answerBank[0].answers = noTraps.answerBank[0].answers.map((a) =>
      a.tier === 15 ? { ...a, tier: 30 as const } : a
    );
    const trapRes = validateDailyPuzzlePayload(noTraps);
    expect(trapRes.ok).toBe(false);
    if (!trapRes.ok) expect(trapRes.error).toMatch(/Too Clever/i);

    const fewTrillion = structuredClone(buildValidBroadPuzzle());
    let kept = 0;
    fewTrillion.answerBank[0].answers = fewTrillion.answerBank[0].answers.map((a) => {
      if (a.tier === 100) {
        kept += 1;
        if (kept > 2) return { ...a, tier: 85 as const };
      }
      return a;
    });
    const trilRes = validateDailyPuzzlePayload(fewTrillion);
    expect(trilRes.ok).toBe(false);
    if (!trilRes.ok) expect(trilRes.error).toMatch(/One in a Trillion/i);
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
