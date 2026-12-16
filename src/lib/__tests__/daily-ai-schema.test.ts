import { describe, expect, it } from 'vitest';
import {
  AiArbiterVerdictSchema,
  containsAccountingContent,
  FINITE_SET_MIN_ANSWERS,
  GeneratedDailyPuzzle,
  OPEN_PROMPT_MIN_ANSWERS,
  PEAK_TRILLION_PILLARS,
  selectNextBroadPillar,
  validateDailyPuzzlePayload,
  validatePromptAnswerBank,
} from '@/lib/daily-ai-schema';
import type { DailyAnswerEntry, DailyPositiveTier } from '@/lib/types';

function buildSyntheticAnswers(promptIdx: number, count: number): DailyAnswerEntry[] {
  const cycle: DailyPositiveTier[] = [10, 15, 30, 60, 85, 100];
  return Array.from({ length: count }, (_, j) => {
    const tier = cycle[j % cycle.length];
    return {
      canonical: `Econ Concept P${promptIdx}-${j}`,
      aliases: [`Konsep Ekonomi P${promptIdx}-${j}`],
      tier,
      noteEn: `Factual economics note for item ${j}.`,
      noteId: `Catatan fakta ekonomi untuk butir ${j}.`,
    };
  });
}

function buildValidBroadPuzzle(
  themeEn = 'Microeconomics',
  themeId = 'Mikroekonomi',
  answersPerPrompt = 42,
  finitePromptIndex?: { idx: number; count: number }
): GeneratedDailyPuzzle {
  return {
    themeEn,
    themeId,
    subtitleEn: 'Explore elasticity, market structures, game theory, and consumer paradoxes.',
    subtitleId: 'Jelajahi elastisitas, struktur pasar, teori permainan, dan paradoks konsumen.',
    prompts: Array.from({ length: 7 }, (_, i) => {
      const isFinite = finitePromptIndex?.idx === i;
      return {
        index: i,
        promptEn: isFinite
          ? 'Name an OPEC member country'
          : `Name an economics concept for angle #${i + 1}`,
        promptId: isFinite
          ? 'Sebutkan negara anggota OPEC'
          : `Sebutkan konsep ekonomi untuk sudut pandang #${i + 1}`,
        domain: 'microeconomics' as const,
        hintEn: isFinite ? 'Current OPEC members' : 'Standard microeconomics or IEO scope',
        hintId: isFinite ? 'Anggota OPEC saat ini' : 'Cakupan mikroekonomi standar atau IEO',
        isFiniteSet: isFinite,
        estimatedTotalAnswers: isFinite ? finitePromptIndex!.count : 80,
      };
    }),
    answerBank: Array.from({ length: 7 }, (_, i) => {
      const count = finitePromptIndex?.idx === i ? finitePromptIndex.count : answersPerPrompt;
      return {
        index: i,
        sampleTopAnswers: [`Econ Concept P${i}-5`, `Econ Concept P${i}-11`],
        answers: buildSyntheticAnswers(i, count),
      };
    }),
  };
}

describe('Peak Trillion — 40+ Open Sets, Finite-Set Bypass & Anti-Accounting Schema', () => {
  it('accepts open prompts (isFiniteSet: false) with >= 40 answers and rejects < 40 answers', () => {
    expect(OPEN_PROMPT_MIN_ANSWERS).toBe(40);

    const validOpen = buildValidBroadPuzzle('Microeconomics', 'Mikroekonomi', 42);
    const okRes = validateDailyPuzzlePayload(validOpen);
    expect(okRes.ok, okRes.ok ? '' : okRes.error).toBe(true);

    const tooSmallOpen = buildValidBroadPuzzle('Microeconomics', 'Mikroekonomi', 32);
    const failRes = validateDailyPuzzlePayload(tooSmallOpen);
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) {
      expect(failRes.error).toMatch(/at least 40 answers/i);
    }
  });

  it('bypasses the 40-answer minimum cleanly when isFiniteSet === true (e.g., 12 OPEC countries)', () => {
    expect(FINITE_SET_MIN_ANSWERS).toBe(5);

    const withOpecFinite = buildValidBroadPuzzle('International', 'Internasional', 44, {
      idx: 2,
      count: 12,
    });
    const okRes = validateDailyPuzzlePayload(withOpecFinite);
    expect(okRes.ok, okRes.ok ? '' : okRes.error).toBe(true);

    // Finite set still enforces a reasonable minimum floor (>= 5)
    const tinyFinite = validatePromptAnswerBank(
      {
        index: 2,
        sampleTopAnswers: ['Equatorial Guinea'],
        answers: buildSyntheticAnswers(2, 4),
      },
      { isFiniteSet: true }
    );
    expect(tinyFinite.ok).toBe(false);
  });

  it('cycles smoothly across all 7 allowed broad economics pillars without Accounting', () => {
    expect(PEAK_TRILLION_PILLARS).toHaveLength(7);
    for (const p of PEAK_TRILLION_PILLARS) {
      expect(containsAccountingContent(`${p.themeEn} ${p.themeId} ${p.focusEn}`)).toBe(false);
    }

    expect(selectNextBroadPillar([]).themeEn).toBe('Microeconomics');
    expect(selectNextBroadPillar(['Microeconomics']).themeEn).toBe('Macroeconomics');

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
    const acctTheme = buildValidBroadPuzzle('Accounting', 'Akuntansi', 42);
    expect(validateDailyPuzzlePayload(acctTheme).ok).toBe(false);

    const narrowTheme = buildValidBroadPuzzle('Central Banks & Monetary Legends', 'Bank Sentral', 42);
    expect(validateDailyPuzzlePayload(narrowTheme).ok).toBe(false);

    const acctDomain = structuredClone(buildValidBroadPuzzle()) as unknown as {
      prompts: { domain: string }[];
    };
    acctDomain.prompts[2].domain = 'accounting';
    expect(validateDailyPuzzlePayload(acctDomain).ok).toBe(false);

    const disguised = buildValidBroadPuzzle('Finance', 'Keuangan', 42);
    disguised.prompts[3].promptEn = 'Name a balance sheet current asset or FIFO depreciation method';
    const disguisedRes = validateDailyPuzzlePayload(disguised);
    expect(disguisedRes.ok).toBe(false);
    if (!disguisedRes.ok) {
      expect(disguisedRes.error).toMatch(/accounting/i);
    }

    expect(containsAccountingContent('Jurnal Penyesuaian Akuntansi')).toBe(true);
    expect(containsAccountingContent('PSAK 71 and IFRS standards')).toBe(true);
    expect(containsAccountingContent('Monetary policy & open market operations')).toBe(false);
  });

  it('rejects payloads with fewer than 7 prompts or invalid tier values cleanly without throwing', () => {
    const broken = {
      ...buildValidBroadPuzzle(),
      prompts: buildValidBroadPuzzle().prompts.slice(0, 6),
    };
    expect(validateDailyPuzzlePayload(broken).ok).toBe(false);

    const badTier = structuredClone(buildValidBroadPuzzle());
    (badTier.answerBank[0].answers[0] as { tier: number }).tier = 25;
    expect(validateDailyPuzzlePayload(badTier).ok).toBe(false);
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
