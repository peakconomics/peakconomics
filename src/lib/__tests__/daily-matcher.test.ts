import { describe, expect, it } from 'vitest';
import {
  buildDailyShareCard,
  getCompletedAnswerExplorer,
  getJakartaDateString,
  groupAnswersByTier,
  levenshtein,
  matchDailyAnswer,
  normalizeDailyAnswer,
  shiftDateString,
  stripLeadingQualifiers,
} from '@/lib/daily-matcher';
import type { DailyAnswerBankPrompt, DailyRoundResult } from '@/lib/types';

const SAMPLE_BANK: DailyAnswerBankPrompt = {
  index: 0,
  sampleTopAnswers: ['Sveriges Riksbank', 'Norges Bank'],
  answers: [
    {
      canonical: 'Bank Indonesia',
      aliases: ['BI'],
      tier: 10,
      noteEn: 'Indonesia central bank.',
      noteId: 'Bank sentral Indonesia.',
    },
    {
      canonical: 'Federal Reserve',
      aliases: ['The Fed', 'Fed', 'US Federal Reserve'],
      tier: 10,
      noteEn: 'US central bank.',
      noteId: 'Bank sentral AS.',
    },
    {
      canonical: 'Bank of Japan',
      aliases: ['BoJ', 'Bank Jepang'],
      tier: 15,
      noteEn: 'Classic Too Clever pick.',
      noteId: 'Pilihan Sok Pintar klasik.',
    },
    {
      canonical: 'Deadweight Loss',
      aliases: ['DWL', 'Kerugian Bobot Mati', 'Beban Baku'],
      tier: 15,
      noteEn: 'Classic micro trap.',
      noteId: 'Jebakan mikro klasik.',
    },
    {
      canonical: 'Phillips Curve',
      aliases: ['Kurva Phillips'],
      tier: 30,
      noteEn: 'Inflation-unemployment tradeoff.',
      noteId: 'Hubungan inflasi dan pengangguran.',
    },
    {
      canonical: 'Reserve Bank of New Zealand',
      aliases: ['RBNZ'],
      tier: 60,
      noteEn: 'First central bank with inflation targeting.',
      noteId: 'Bank sentral pertama dengan inflation targeting.',
    },
    {
      canonical: 'Deutsche Bundesbank',
      aliases: ['Bundesbank'],
      tier: 85,
      noteEn: 'Historic German central bank.',
      noteId: 'Bank sentral bersejarah Jerman.',
    },
    {
      canonical: 'John Maynard Keynes',
      aliases: ['Keynes', 'J.M. Keynes'],
      tier: 15,
      noteEn: 'Macro founder.',
      noteId: 'Pelopor ekonomi makro.',
    },
    {
      canonical: 'Sveriges Riksbank',
      aliases: ['Riksbank', 'Bank Sentral Swedia'],
      tier: 100,
      noteEn: 'Oldest central bank in the world.',
      noteId: 'Bank sentral tertua di dunia.',
    },
    {
      canonical: 'Norges Bank',
      aliases: ['Central Bank of Norway'],
      tier: 100,
      noteEn: 'Norway central bank.',
      noteId: 'Bank sentral Norwegia.',
    },
  ],
};

describe('Peak Trillion — Normalization & Levenshtein', () => {
  it('normalizes casing, accents, ampersands, and punctuation cleanly', () => {
    expect(normalizeDailyAnswer('  Supply & Demand!! ')).toBe('supply and demand');
    expect(normalizeDailyAnswer("People’s Bank of China")).toBe('peoples bank of china');
    expect(normalizeDailyAnswer('Banco de México')).toBe('banco de mexico');
  });

  it('strips leading English and Indonesian articles/qualifiers', () => {
    expect(stripLeadingQualifiers('the fed')).toBe('fed');
    expect(stripLeadingQualifiers('kurva phillips')).toBe('phillips');
    expect(stripLeadingQualifiers('law of diminishing returns')).toBe('diminishing returns');
  });

  it('computes exact Levenshtein edit distance', () => {
    expect(levenshtein('keynes', 'keynes')).toBe(0);
    expect(levenshtein('keyns', 'keynes')).toBe(1);
    expect(levenshtein('riksbnk', 'riksbank')).toBe(1);
    expect(levenshtein('abc', 'xyz')).toBe(3);
  });

  it('computes Asia/Jakarta calendar dates and shifts dates cleanly across month boundaries', () => {
    expect(getJakartaDateString(new Date('2026-05-01T18:00:00Z'))).toBe('2026-05-02');
    expect(shiftDateString('2026-02-28', 1)).toBe('2026-03-01');
    expect(shiftDateString('2026-01-01', -1)).toBe('2025-12-31');
  });
});

describe('Peak Trillion — Answer Matching & Tier Resolution', () => {
  it('matches exact canonical names and bilingual Indonesian/English aliases', () => {
    const bi = matchDailyAnswer('BI', SAMPLE_BANK);
    expect(bi.matched).toBe(true);
    expect(bi.matchKind).toBe('exact');
    expect(bi.entry?.canonical).toBe('Bank Indonesia');
    expect(bi.entry?.tier).toBe(10);

    const dwlId = matchDailyAnswer('kerugian bobot mati', SAMPLE_BANK);
    expect(dwlId.matched).toBe(true);
    expect(dwlId.entry?.canonical).toBe('Deadweight Loss');
    expect(dwlId.entry?.tier).toBe(15);

    const riks = matchDailyAnswer('Bank Sentral Swedia', SAMPLE_BANK);
    expect(riks.matched).toBe(true);
    expect(riks.entry?.canonical).toBe('Sveriges Riksbank');
    expect(riks.entry?.tier).toBe(100);
  });

  it('matches answers with leading prefixes stripped ("The Federal Reserve", "Kurva Phillips")', () => {
    const fed = matchDailyAnswer('The Federal Reserve', SAMPLE_BANK);
    expect(fed.matched).toBe(true);
    expect(fed.entry?.canonical).toBe('Federal Reserve');

    const phillips = matchDailyAnswer('Phillips', SAMPLE_BANK);
    expect(phillips.matched).toBe(true);
    expect(phillips.entry?.canonical).toBe('Phillips Curve');
  });

  it('tolerates bounded typos via Levenshtein distance', () => {
    const keynesTypo = matchDailyAnswer('Keyns', SAMPLE_BANK);
    expect(keynesTypo.matched).toBe(true);
    expect(keynesTypo.matchKind).toBe('fuzzy');
    expect(keynesTypo.entry?.canonical).toBe('John Maynard Keynes');

    const riksTypo = matchDailyAnswer('Sveriges Riksbnk', SAMPLE_BANK);
    expect(riksTypo.matched).toBe(true);
    expect(riksTypo.matchKind).toBe('fuzzy');
    expect(riksTypo.entry?.canonical).toBe('Sveriges Riksbank');
    expect(riksTypo.entry?.tier).toBe(100);
  });

  it('resolves "Too Clever" (15-pt) trap answers accurately', () => {
    const boj = matchDailyAnswer('Bank of Japan', SAMPLE_BANK);
    expect(boj.matched).toBe(true);
    expect(boj.entry?.tier).toBe(15);

    const keynes = matchDailyAnswer('Keynes', SAMPLE_BANK);
    expect(keynes.matched).toBe(true);
    expect(keynes.entry?.tier).toBe(15);
  });

  it('rejects empty strings, single letters, repeated-char garbage, and short acronym typos', () => {
    expect(matchDailyAnswer('', SAMPLE_BANK).matched).toBe(false);
    expect(matchDailyAnswer('a', SAMPLE_BANK).matched).toBe(false);
    expect(matchDailyAnswer('aaaaaaa', SAMPLE_BANK).matched).toBe(false);
    expect(matchDailyAnswer('xxxx', SAMPLE_BANK).matched).toBe(false);
    expect(matchDailyAnswer('BK', SAMPLE_BANK).matched).toBe(false);
    expect(matchDailyAnswer('Fex', SAMPLE_BANK).matched).toBe(false);
    expect(matchDailyAnswer('completely random unrelated text', SAMPLE_BANK).matched).toBe(false);
  });

  it('builds a clean spoiler-free share card without leaking answers', () => {
    const rounds: DailyRoundResult[] = [
      { index: 0, answerText: 'Sveriges Riksbank', matchedCanonical: 'Sveriges Riksbank', tier: 100, points: 100, noteEn: '', noteId: '', timeMs: 8000, timedOut: false, arbiterUsed: false },
      { index: 1, answerText: 'Bank of Japan', matchedCanonical: 'Bank of Japan', tier: 15, points: 15, noteEn: '', noteId: '', timeMs: 6000, timedOut: false, arbiterUsed: false },
      { index: 2, answerText: '', matchedCanonical: null, tier: 0, points: 0, noteEn: '', noteId: '', timeMs: 25000, timedOut: true, arbiterUsed: false },
    ];
    const card = buildDailyShareCard({
      puzzleNumber: 14,
      theme: 'Monetary',
      totalScore: 115,
      streak: 4,
      rounds,
      uiLang: 'en',
    });

    expect(card).toContain('Peak Trillion No. 14');
    expect(card).toContain('115/700 ($115M)');
    expect(card).toContain('◆ ◇ □');
    expect(card).toContain('4-day streak');
    expect(card).not.toContain('Sveriges Riksbank');
    expect(card).not.toContain('Bank of Japan');
  });
});

describe('Peak Trillion — Post-Run Answer Explorer Security Gate & Tier Grouping', () => {
  it('groups valid answers in strict descending rarity order (100 -> 85 -> 60 -> 30 -> 15 -> 10) sorted alphabetically', () => {
    // Include an intentional duplicate canonical entry to verify deduplication
    const withDup = [
      ...SAMPLE_BANK.answers,
      {
        canonical: 'sveriges riksbank',
        aliases: [],
        tier: 100 as const,
        noteEn: 'Duplicate.',
        noteId: 'Duplikat.',
      },
    ];
    const grouped = groupAnswersByTier(withDup);

    expect(grouped.map((g) => g.tier)).toEqual([100, 85, 60, 30, 15, 10]);
    expect(grouped[0].entries.map((e) => e.canonical)).toEqual([
      'Norges Bank',
      'Sveriges Riksbank',
    ]);
    expect(grouped[5].entries.map((e) => e.canonical)).toEqual([
      'Bank Indonesia',
      'Federal Reserve',
    ]);
  });

  it('strictly refuses to expose answerBank before round 7 completion and unlocks it once completed', () => {
    const bank: DailyAnswerBankPrompt[] = [
      { ...SAMPLE_BANK, index: 1 },
      { ...SAMPLE_BANK, index: 0 },
    ];

    // Before round 7 completion: MUST return null (zero leak)
    expect(getCompletedAnswerExplorer(bank, false)).toBeNull();
    expect(getCompletedAnswerExplorer(null, true)).toBeNull();

    // After round 7 completion: returns sorted full bank
    const unlocked = getCompletedAnswerExplorer(bank, true);
    expect(unlocked).not.toBeNull();
    expect(unlocked?.map((b) => b.index)).toEqual([0, 1]);
    expect(unlocked?.[0].answers.length).toBe(SAMPLE_BANK.answers.length);
  });
});
