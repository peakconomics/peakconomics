import { describe, expect, it } from 'vitest';
import {
  AiArbiterVerdictSchema,
  validateDailyPuzzlePayload,
} from '@/lib/daily-ai-schema';
import {
  CURATED_DAILY_PACKS,
  selectCuratedFallbackPack,
} from '@/lib/daily-fallback-puzzles';

describe('Peak Trillion — AI Puzzle Zod Schema & Curated Fallback Validation', () => {
  it('validates all 5 built-in curated bilingual packs with zero schema violations', () => {
    expect(CURATED_DAILY_PACKS).toHaveLength(5);

    for (const pack of CURATED_DAILY_PACKS) {
      const result = validateDailyPuzzlePayload(pack);
      expect(result.ok, `Pack "${pack.packKey}" failed: ${result.ok ? '' : result.error}`).toBe(true);
      expect(pack.prompts).toHaveLength(7);
      expect(pack.answerBank).toHaveLength(7);
    }
  });

  it('rotates deterministically across curated fallback packs by calendar date', () => {
    const p1 = selectCuratedFallbackPack('2026-05-01');
    const p2 = selectCuratedFallbackPack('2026-05-02');
    expect(p1.packKey).toBe(selectCuratedFallbackPack('2026-05-01').packKey);
    expect(p1.packKey).not.toBe(p2.packKey);
  });

  it('rejects payloads with fewer than 7 prompts', () => {
    const broken = {
      ...CURATED_DAILY_PACKS[0],
      prompts: CURATED_DAILY_PACKS[0].prompts.slice(0, 6),
    };
    const res = validateDailyPuzzlePayload(broken);
    expect(res.ok).toBe(false);
  });

  it('rejects payloads containing an invalid tier point value (e.g., 25)', () => {
    const cloned = structuredClone(CURATED_DAILY_PACKS[0]);
    (cloned.answerBank[0].answers[0] as { tier: number }).tier = 25;
    const res = validateDailyPuzzlePayload(cloned);
    expect(res.ok).toBe(false);
  });

  it('rejects prompts missing at least 2 "Too Clever" (15-pt) trap answers', () => {
    const cloned = structuredClone(CURATED_DAILY_PACKS[0]);
    cloned.answerBank[0].answers = cloned.answerBank[0].answers.map((a) =>
      a.tier === 15 ? { ...a, tier: 30 as const } : a
    );
    const res = validateDailyPuzzlePayload(cloned);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/Too Clever/i);
    }
  });

  it('rejects prompts missing at least 3 "One in a Trillion" (100-pt) answers', () => {
    const cloned = structuredClone(CURATED_DAILY_PACKS[0]);
    let kept = 0;
    cloned.answerBank[0].answers = cloned.answerBank[0].answers.map((a) => {
      if (a.tier === 100) {
        kept += 1;
        if (kept > 2) return { ...a, tier: 85 as const };
      }
      return a;
    });
    const res = validateDailyPuzzlePayload(cloned);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/One in a Trillion/i);
    }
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
