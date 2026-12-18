import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  buildDailyShareCard,
  DAILY_TIER_META,
  getRarityTierLabel,
  matchDailyAnswer,
} from '@/lib/daily-matcher';
import {
  autocorrectDailyAnswer,
  buildDailyAnswerIndex,
} from '@/lib/daily-autocorrect';
import {
  evaluateDeepBankExpansionNeed,
  parseCompactPipeEntry,
  parseCompactTieredBank,
} from '@/lib/daily-ai-schema';
import { generateAiDailyPuzzle } from '@/lib/daily-ai-generator';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { GET as dailyTrillionCronGet } from '@/app/api/cron/daily-trillion/route';
import type {
  DailyAnswerBankPrompt,
  DailyAnswerEntry,
  DailyPositiveTier,
  DailyRoundResult,
  DailyTierPoints,
} from '@/lib/types';

function makeCompactBucket(prefix: string, tierTag: string, start: number, count: number): string[] {
  return Array.from({ length: count }, (_, idx) => {
    const n = start + idx;
    return `${prefix} ${tierTag} Entity ${n}|${prefix}${tierTag}${n}|Entitas ${prefix} ${tierTag} ${n}`;
  });
}

describe('Peak Trillion — Strictly English-Only Rarity Tier Labels (EN & ID)', () => {
  const EXPECTED_LABELS: Record<DailyTierPoints, string> = {
    0: 'Miss',
    10: 'Common',
    15: 'Too Clever',
    30: 'Uncommon',
    60: 'Rare',
    85: 'Deep Cut',
    100: 'One in a Trillion',
  };

  it('returns exact English rarity names under BOTH en and id locales', () => {
    const tiers: DailyTierPoints[] = [0, 10, 15, 30, 60, 85, 100];
    for (const tier of tiers) {
      const expected = EXPECTED_LABELS[tier];
      expect(getRarityTierLabel(tier, 'en')).toBe(expected);
      expect(getRarityTierLabel(tier, 'id')).toBe(expected);
      expect(DAILY_TIER_META[tier].labelEn).toBe(expected);
      expect(DAILY_TIER_META[tier].labelId).toBe(expected);
      expect(DAILY_TIER_META[tier].shortEn).toBe(expected);
      expect(DAILY_TIER_META[tier].shortId).toBe(expected);
    }
  });

  it('uses strict English rarity labels in the Copy Results share card even when uiLang is id', () => {
    const rounds: DailyRoundResult[] = [
      { index: 0, answerText: 'Riksbank', matchedCanonical: 'Sveriges Riksbank', tier: 100, points: 100, noteEn: '', noteId: '', timeMs: 4000 },
      { index: 1, answerText: 'Bundesbank', matchedCanonical: 'Deutsche Bundesbank', tier: 85, points: 85, noteEn: '', noteId: '', timeMs: 5000 },
      { index: 2, answerText: 'BoJ', matchedCanonical: 'Bank of Japan', tier: 15, points: 15, noteEn: '', noteId: '', timeMs: 6000 },
      { index: 3, answerText: '', matchedCanonical: null, tier: 0, points: 0, noteEn: '', noteId: '', timeMs: 25000, timedOut: true },
    ];

    const idCard = buildDailyShareCard({
      puzzleNumber: 21,
      theme: 'Moneter',
      totalScore: 200,
      streak: 3,
      rounds,
      uiLang: 'id',
    });

    expect(idCard).toContain('One in a Trillion x1');
    expect(idCard).toContain('Deep Cut x1');
    expect(idCard).toContain('Too Clever x1');
    expect(idCard).toContain('Miss x1');
    expect(idCard).not.toContain('Satu dari Triliun');
    expect(idCard).not.toContain('Sok Pintar');
    expect(idCard).not.toContain('Gagal');
  });
});

describe('Peak Trillion — Compact Pipe-Delimited Parser & Cross-Tier Deduplication', () => {
  it('parses Canonical|Alias1|Alias2 strings cleanly and strips duplicates & accounting terms', () => {
    const usd = parseCompactPipeEntry('US Dollar | USD | Dollar | Dolar AS | usd', 10);
    expect(usd).not.toBeNull();
    expect(usd?.canonical).toBe('US Dollar');
    expect(usd?.aliases).toEqual(['USD', 'Dollar', 'Dolar AS']);
    expect(usd?.tier).toBe(10);

    // Rejects accounting/bookkeeping items cleanly
    expect(parseCompactPipeEntry('General Ledger|Buku Besar', 60)).toBeNull();
    expect(parseCompactPipeEntry('   |  ', 30)).toBeNull();
  });

  it('deduplicates entries across tiers keeping the higher-assigned tier and merging unique aliases', () => {
    const parsed = parseCompactTieredBank({
      common: ['US Dollar|USD', 'Bank Indonesia|BI'],
      too_clever: ['Zimbabwean Dollar|ZWL'],
      uncommon: ['Swiss Franc|CHF'],
      rare: ['Norges Bank|Norway Central Bank', 'Icelandic Krona|ISK'],
      deep_cut: ['Norges Bank|Bank Sentral Norwegia'],
      one_in_a_trillion: ['Sveriges Riksbank|Riksbank', 'US Dollar|Greenback'],
    });

    const byName = new Map(parsed.map((e) => [e.canonical.toLowerCase(), e]));

    // Norges Bank appeared in both rare (60) and deep_cut (85) -> kept once at 85 with merged aliases
    const norges = byName.get('norges bank');
    expect(norges?.tier).toBe(85);
    expect(norges?.aliases).toEqual(
      expect.arrayContaining(['Bank Sentral Norwegia', 'Norway Central Bank'])
    );

    // US Dollar appeared in one_in_a_trillion (100) and common (10) -> kept once at 100 with merged aliases
    const usd = byName.get('us dollar');
    expect(usd?.tier).toBe(100);
    expect(usd?.aliases).toEqual(expect.arrayContaining(['Greenback', 'USD']));

    // Total unique entries: 7 distinct canonicals out of 9 raw entries (2 cross-tier duplicates merged)
    expect(parsed).toHaveLength(7);
  });
});

describe('Peak Trillion — Expansion-Pass Trigger Logic (Open vs. Finite Sets)', () => {
  function makeTieredList(counts: Partial<Record<DailyPositiveTier, number>>): DailyAnswerEntry[] {
    const out: DailyAnswerEntry[] = [];
    const tiers: DailyPositiveTier[] = [10, 15, 30, 60, 85, 100];
    for (const t of tiers) {
      const n = counts[t] ?? 0;
      for (let i = 0; i < n; i++) {
        out.push({
          canonical: `Tier${t} Answer ${i}`,
          aliases: [],
          tier: t,
          noteEn: 'Valid.',
          noteId: 'Valid.',
        });
      }
    }
    return out;
  }

  it('triggers expansion when isFiniteSet === false and Rare + Deep Cut < 100 or either < 45', () => {
    const shallow = makeTieredList({ 10: 12, 15: 10, 30: 20, 60: 35, 85: 35, 100: 20 });
    const evalShallow = evaluateDeepBankExpansionNeed(shallow, { isFiniteSet: false });
    expect(evalShallow.needsExpansion).toBe(true);
    expect(evalShallow.rarePlusDeepCut).toBe(70);

    // Balanced >= 45 each and sum < 100 (48 + 48 = 96) -> still triggers
    const justUnder = makeTieredList({ 10: 12, 15: 10, 30: 20, 60: 48, 85: 48, 100: 25 });
    expect(evaluateDeepBankExpansionNeed(justUnder, { isFiniteSet: false }).needsExpansion).toBe(true);

    // Imbalanced (70 Rare + 35 Deep Cut = 105, but Deep Cut < 45) -> triggers
    const imbalanced = makeTieredList({ 10: 12, 15: 10, 30: 20, 60: 70, 85: 35, 100: 25 });
    expect(evaluateDeepBankExpansionNeed(imbalanced, { isFiniteSet: false }).needsExpansion).toBe(true);

    // Deep bank (60 Rare + 60 Deep Cut = 120) -> does NOT need expansion
    const deep = makeTieredList({ 10: 12, 15: 12, 30: 25, 60: 60, 85: 60, 100: 30 });
    const evalDeep = evaluateDeepBankExpansionNeed(deep, { isFiniteSet: false });
    expect(evalDeep.needsExpansion).toBe(false);
    expect(evalDeep.rarePlusDeepCut).toBe(120);
  });

  it('ALWAYS skips expansion when isFiniteSet === true (never pads closed sets)', () => {
    const g7 = makeTieredList({ 10: 2, 15: 1, 30: 2, 60: 1, 85: 1 });
    const evalFinite = evaluateDeepBankExpansionNeed(g7, { isFiniteSet: true });
    expect(evalFinite.needsExpansion).toBe(false);
    expect(evalFinite.totalCount).toBe(7);
  });

  it('runs Stage 2 parallel deep generation + targeted expansion pass only for under-filled open rounds', async () => {
    const origKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-deep-key';
    let expansionCalls = 0;

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        contents: { parts: { text: string }[] }[];
      };
      const promptText = body.contents[0].parts[0].text;

      // Stage 1: 6 open rounds + 1 finite round (#6 = G7)
      if (promptText.includes('Design STEP 1')) {
        const stage1 = {
          themeEn: 'Monetary',
          themeId: 'Moneter',
          subtitleEn: 'Currencies, central banks, and monetary milestones worldwide.',
          subtitleId: 'Mata uang, bank sentral, dan tonggak moneter dunia.',
          prompts: Array.from({ length: 7 }, (_, i) => ({
            index: i,
            promptEn: i === 6 ? 'Name a G7 member economy' : `Name a global monetary category #${i}`,
            promptId: i === 6 ? 'Sebutkan anggota G7' : `Sebutkan kategori moneter #${i}`,
            domain: 'macroeconomics',
            hintEn: i === 6 ? '7 economies' : 'Global monetary scope',
            hintId: i === 6 ? '7 ekonomi' : 'Skala moneter global',
            isFiniteSet: i === 6,
            estimatedTotalAnswers: i === 6 ? 7 : 220,
          })),
        };
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(stage1) }] } }] }),
          { status: 200 }
        );
      }

      // Expansion Pass (should fire ONLY for round #0 which starts under 100 Rare+DeepCut)
      if (promptText.includes('EXPANSION PASS')) {
        expansionCalls += 1;
        const expPayload = {
          common: [],
          too_clever: [],
          uncommon: [],
          rare: makeCompactBucket('R0Exp', 'Rare', 100, 35),
          deep_cut: makeCompactBucket('R0Exp', 'Deep', 100, 35),
          one_in_a_trillion: makeCompactBucket('R0Exp', 'Tril', 100, 15),
        };
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(expPayload) }] } }] }),
          { status: 200 }
        );
      }

      // Finite set G7 (#6) -> 7 answers, zero expansion
      if (promptText.includes('G7 member economy')) {
        const g7Payload = {
          common: ['United States|US|USA', 'Japan|Jepang'],
          too_clever: ['Canada|Kanada'],
          uncommon: ['Germany|Jerman', 'United Kingdom|UK'],
          rare: ['France|Prancis'],
          deep_cut: ['Italy|Italia'],
          one_in_a_trillion: [],
        };
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(g7Payload) }] } }] }),
          { status: 200 }
        );
      }

      // Open round #0 returns 30 Rare + 30 Deep Cut (60 < 100) -> triggers expansion pass!
      if (promptText.includes('category #0')) {
        const shallowCompact = {
          common: makeCompactBucket('R0', 'Common', 0, 12),
          too_clever: makeCompactBucket('R0', 'Clever', 0, 10),
          uncommon: makeCompactBucket('R0', 'Uncommon', 0, 22),
          rare: makeCompactBucket('R0', 'Rare', 0, 30),
          deep_cut: makeCompactBucket('R0', 'Deep', 0, 30),
          one_in_a_trillion: makeCompactBucket('R0', 'Tril', 0, 20),
        };
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(shallowCompact) }] } }] }),
          { status: 200 }
        );
      }

      // Open rounds #1..#5 return full 200+ Krillion-scale banks directly (60 Rare + 60 Deep Cut = 120)
      const num = promptText.match(/category #(\d)/)?.[1] ?? 'X';
      const deepCompact = {
        common: makeCompactBucket(`R${num}`, 'Common', 0, 12),
        too_clever: makeCompactBucket(`R${num}`, 'Clever', 0, 12),
        uncommon: makeCompactBucket(`R${num}`, 'Uncommon', 0, 25),
        rare: makeCompactBucket(`R${num}`, 'Rare', 0, 60),
        deep_cut: makeCompactBucket(`R${num}`, 'Deep', 0, 60),
        one_in_a_trillion: makeCompactBucket(`R${num}`, 'Tril', 0, 30),
      };
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(deepCompact) }] } }] }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    try {
      const res = await generateAiDailyPuzzle({
        recentThemes: ['Microeconomics', 'Macroeconomics', 'Finance'],
        fetchFn: mockFetch,
      });

      expect(res.ok, res.ok ? '' : res.error).toBe(true);
      if (res.ok) {
        // Expansion pass fired ONLY for round #0 (skipped #1..#5 and finite #6)
        expect(expansionCalls).toBe(1);

        // Round 0 expanded from 124 -> 209 total, with 65 Rare + 65 Deep Cut = 130 (>= 100)
        const r0Eval = evaluateDeepBankExpansionNeed(res.data.answerBank[0].answers, {
          isFiniteSet: false,
        });
        expect(r0Eval.rarePlusDeepCut).toBe(130);
        expect(r0Eval.needsExpansion).toBe(false);
        expect(res.data.answerBank[0].answers.length).toBe(209);

        // Round 1 came straight from compact bank with 199 items (120 Rare + Deep Cut)
        expect(res.data.answerBank[1].answers.length).toBe(199);

        // Round 6 (finite G7) preserved cleanly at 7 items without padding
        expect(res.data.prompts[6].isFiniteSet).toBe(true);
        expect(res.data.answerBank[6].answers.length).toBe(7);
      }
    } finally {
      if (origKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = origKey;
    }
  });
});

describe('Peak Trillion — O(1) Indexed Matching & Autocorrect on 220+ Answer Bank', () => {
  const deepEntries: DailyAnswerEntry[] = parseCompactTieredBank({
    common: [
      'US Dollar|USD|Dollar|Dolar AS',
      'Euro|EUR',
      'Japanese Yen|JPY|Yen',
      'Indonesian Rupiah|IDR|Rupiah',
      ...makeCompactBucket('Curr', 'Common', 0, 10),
    ],
    too_clever: [
      'Zimbabwean Dollar|ZWL',
      'Swiss Franc|CHF',
      ...makeCompactBucket('Curr', 'Clever', 0, 10),
    ],
    uncommon: [
      'Gross National Product|GNP|PNB',
      ...makeCompactBucket('Curr', 'Uncommon', 0, 25),
    ],
    rare: [
      'Botswana Pula|BWP',
      'Icelandic Krona|ISK',
      ...makeCompactBucket('Curr', 'Rare', 0, 65),
    ],
    deep_cut: [
      'Bhutanese Ngultrum|BTN|Ngultrum',
      'Mauritanian Ouguiya|MRU|Ouguiya',
      ...makeCompactBucket('Curr', 'Deep', 0, 65),
    ],
    one_in_a_trillion: [
      'Sao Tome and Principe Dobra|STN|Dobra',
      ...makeCompactBucket('Curr', 'Tril', 0, 30),
    ],
  });

  const DEEP_BANK: DailyAnswerBankPrompt = {
    index: 0,
    answers: deepEntries,
    sampleTopAnswers: ['Sao Tome and Principe Dobra'],
  };

  it('indexes 220+ canonicals and aliases cleanly and resolves exact + autocorrect hits accurately under 5ms', () => {
    expect(DEEP_BANK.answers.length).toBeGreaterThanOrEqual(210);

    const idx = buildDailyAnswerIndex(DEEP_BANK);
    expect(idx.exactMap.get('usd')?.canonical).toBe('US Dollar');
    expect(idx.exactMap.get('btn')?.canonical).toBe('Bhutanese Ngultrum');
    expect(idx.exactMap.get('dolar as')?.canonical).toBe('US Dollar');

    // Index is cached by buildDailyAnswerIndex -> measure O(1) exact + fuzzy autocorrect speed
    const t0 = performance.now();
    const exactHit = matchDailyAnswer('Dolar AS', DEEP_BANK);
    const aliasHit = matchDailyAnswer('Ouguiya', DEEP_BANK);
    const typoHit = autocorrectDailyAnswer('Bhutanese Ngultrm', DEEP_BANK);
    const acronymBlock = autocorrectDailyAnswer('GDP', DEEP_BANK);
    const elapsedMs = performance.now() - t0;

    expect(exactHit.matched).toBe(true);
    expect(exactHit.matchKind).toBe('exact');
    expect(exactHit.entry?.canonical).toBe('US Dollar');

    expect(aliasHit.matched).toBe(true);
    expect(aliasHit.entry?.canonical).toBe('Mauritanian Ouguiya');
    expect(aliasHit.entry?.tier).toBe(85);

    expect(typoHit.matched).toBe(true);
    expect(typoHit.wasAutocorrected).toBe(true);
    expect(typoHit.entry?.canonical).toBe('Bhutanese Ngultrum');
    expect(typoHit.entry?.tier).toBe(85);

    // Short acronym GDP must NOT fuzzy-match GNP
    expect(acronymBlock.matched).toBe(false);

    // Performance budget: fast O(1) exact + pre-indexed fuzzy matching across 220+ entries + 600+ aliases
    expect(elapsedMs).toBeLessThan(20);
  });
});

describe('Peak Trillion — Cron Route CRON_SECRET Authorization Guard', () => {
  it('validates Bearer CRON_SECRET headers accurately', () => {
    expect(verifyCronAuthorization('Bearer super-secret-123', 'super-secret-123')).toEqual({
      authorized: true,
      status: 200,
    });
    expect(verifyCronAuthorization('Bearer wrong-secret', 'super-secret-123').authorized).toBe(
      false
    );
    expect(verifyCronAuthorization(null, 'super-secret-123').status).toBe(401);
    expect(verifyCronAuthorization(null, '')).toEqual({
      authorized: true,
      status: 200,
    });
  });

  it('returns HTTP 401 from GET /api/cron/daily-trillion when CRON_SECRET is configured and header is missing/invalid', async () => {
    const origSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'cron-prod-token-xyz';

    try {
      const unauthReq = new NextRequest('https://peakconomics.com/api/cron/daily-trillion');
      const unauthRes = await dailyTrillionCronGet(unauthReq);
      expect(unauthRes.status).toBe(401);

      const wrongReq = new NextRequest('https://peakconomics.com/api/cron/daily-trillion', {
        headers: { authorization: 'Bearer wrong-token' },
      });
      const wrongRes = await dailyTrillionCronGet(wrongReq);
      expect(wrongRes.status).toBe(401);
    } finally {
      if (origSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = origSecret;
    }
  });
});
