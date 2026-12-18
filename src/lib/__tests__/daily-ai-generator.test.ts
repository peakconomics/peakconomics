import { describe, expect, it, vi } from 'vitest';
import {
  buildGeminiGenerateContentUrl,
  callGeminiJson,
  DEFAULT_GEMINI_MODELS,
  generateAiDailyPuzzle,
  getGeminiModelChain,
  normalizeGeminiModelSlug,
} from '@/lib/daily-ai-generator';
import type { DailyAnswerEntry, DailyPositiveTier } from '@/lib/types';

function makeEntries(prefix: string, start: number, count: number): DailyAnswerEntry[] {
  const tiers: DailyPositiveTier[] = [10, 15, 30, 60, 85, 100];
  return Array.from({ length: count }, (_, idx) => {
    const n = start + idx;
    return {
      canonical: `${prefix} Item ${n}`,
      aliases: [`${prefix} ID ${n}`],
      tier: tiers[n % tiers.length],
      noteEn: `Concise note ${n}.`,
      noteId: `Catatan singkat ${n}.`,
    };
  });
}

describe('Peak Trillion — Gemini REST Endpoint, 404 Fallback & 2-Step Parallel Pipeline', () => {
  it('prioritizes gemini-3.5-flash-lite -> gemini-3.6-flash by default', () => {
    expect(DEFAULT_GEMINI_MODELS).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.6-flash',
    ]);
    expect(getGeminiModelChain(null)).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.6-flash',
    ]);
  });

  it('normalizes model slugs cleanly and strips accidental models/ prefixes', () => {
    expect(normalizeGeminiModelSlug('gemini-3.5-flash-lite')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModelSlug('models/gemini-3.6-flash')).toBe('gemini-3.6-flash');
    expect(normalizeGeminiModelSlug('/v1beta/models/gemini-3.6-flash:generateContent')).toBe(
      'gemini-3.6-flash'
    );
    expect(normalizeGeminiModelSlug('  models/gemini-3.6-pro  ')).toBe('gemini-3.6-pro');
  });

  it('rejects deprecated Gemini model slugs (gemini-1.5-*, gemini-2.5-*, gemini-3.5-flash, gemini-pro)', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(normalizeGeminiModelSlug('gemini-1.5-flash')).toBeNull();
    expect(normalizeGeminiModelSlug('models/gemini-1.5-pro')).toBeNull();
    expect(normalizeGeminiModelSlug('gemini-2.5-flash')).toBeNull();
    expect(normalizeGeminiModelSlug('gemini-2.5-flash-lite')).toBeNull();
    expect(normalizeGeminiModelSlug('models/gemini-2.5-pro')).toBeNull();
    expect(normalizeGeminiModelSlug('gemini-3.5-flash')).toBeNull();
    expect(normalizeGeminiModelSlug('gemini-pro')).toBeNull();
    warnSpy.mockRestore();
  });

  it('constructs exact v1beta REST URLs with zero duplicate models/ segments and no URL key leak', () => {
    const url1 = buildGeminiGenerateContentUrl('models/gemini-3.5-flash-lite');
    expect(url1).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
    );
    expect(url1).not.toContain('models/models/');
    expect(url1).not.toContain('?key=');

    const url2 = buildGeminiGenerateContentUrl('gemini-3.6-flash');
    expect(url2).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent'
    );
  });

  it('builds an ordered deduplicated fallback chain honoring valid custom GEMINI_MODEL and ignoring deprecated ones', () => {
    expect(getGeminiModelChain('models/gemini-3.6-pro')).toEqual([
      'gemini-3.6-pro',
      'gemini-3.5-flash-lite',
      'gemini-3.6-flash',
    ]);
    expect(getGeminiModelChain('gemini-3.6-flash')).toEqual([
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
    ]);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(getGeminiModelChain('gemini-2.5-flash')).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.6-flash',
    ]);
    expect(getGeminiModelChain('gemini-1.5-flash')).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.6-flash',
    ]);
    expect(getGeminiModelChain('gemini-3.5-flash')).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.6-flash',
    ]);
    warnSpy.mockRestore();
  });

  it('retries seamlessly from gemini-3.5-flash-lite to gemini-3.6-flash on 404 NotFound and passes x-goog-api-key header', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const calledUrls: string[] = [];
    const calledHeaders: Record<string, string>[] = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calledUrls.push(url);
      calledHeaders.push((init?.headers as Record<string, string>) ?? {});

      if (url.includes('gemini-3.5-flash-lite:generateContent')) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'Not Found' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ ok: true, answer: 'Nash Equilibrium' }) }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const result = await callGeminiJson('Return JSON', {
      timeoutMs: 5_000,
      apiKey: 'test-key-123',
      models: ['gemini-3.5-flash-lite', 'gemini-3.6-flash'],
      fetchFn: mockFetch,
    });

    errSpy.mockRestore();

    expect(result.ok).toBe(true);
    expect(result.modelUsed).toBe('gemini-3.6-flash');
    expect(result.data).toEqual({ ok: true, answer: 'Nash Equilibrium' });
    expect(result.attemptedModels).toEqual(['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
    expect(calledUrls).toEqual([
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent',
    ]);
    expect(calledHeaders[0]['x-goog-api-key']).toBe('test-key-123');
    expect(calledHeaders[1]['x-goog-api-key']).toBe('test-key-123');
  });

  it('retries cleanly on transient 503 or "no longer available to new users" responses', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let callCount = 0;

    const mockFetch = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          'This model is no longer available to new users. Please update your code.',
          { status: 400 }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"recovered":true}' }] } }],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const result = await callGeminiJson('Return JSON', {
      timeoutMs: 5_000,
      apiKey: 'test-key',
      models: ['gemini-3.5-flash-lite', 'gemini-3.6-flash'],
      fetchFn: mockFetch,
    });

    errSpy.mockRestore();

    expect(result.ok).toBe(true);
    expect(result.modelUsed).toBe('gemini-3.6-flash');
    expect(result.data).toEqual({ recovered: true });
  });

  it('runs the 2-step parallel pipeline with finite-set bypass and automatic top-up for open prompts', async () => {
    const origKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-pipeline-key';

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = String(init?.body ?? '');
      const parsedBody = JSON.parse(bodyStr) as {
        contents: { parts: { text: string }[] }[];
      };
      const promptText = parsedBody.contents[0].parts[0].text;

      // Step A: Theme + 7 prompts (prompt 1 is finite set OPEC, prompt 0 triggers top-up)
      if (promptText.includes('Design STEP 1')) {
        const stepAResp = {
          themeEn: 'International',
          themeId: 'Internasional',
          subtitleEn: 'Explore global trade blocs, currencies, and sovereign economies.',
          subtitleId: 'Jelajahi blok perdagangan global, mata uang, dan ekonomi dunia.',
          prompts: Array.from({ length: 7 }, (_, i) => ({
            index: i,
            promptEn: i === 1 ? 'Name an OPEC member country' : `Name an international econ topic #${i}`,
            promptId: i === 1 ? 'Sebutkan anggota OPEC' : `Sebutkan topik internasional #${i}`,
            domain: 'international',
            hintEn: i === 1 ? 'Current OPEC members' : 'Global scope',
            hintId: i === 1 ? 'Anggota OPEC saat ini' : 'Skala global',
            isFiniteSet: i === 1,
            estimatedTotalAnswers: i === 1 ? 12 : 70,
          })),
        };
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(stepAResp) }] } }] }),
          { status: 200 }
        );
      }

      // Step B Top-Up / Expansion pass for prompt 0
      if (promptText.includes('ALREADY COLLECTED')) {
        const isPrompt0 = promptText.includes('topic #0');
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        answers: isPrompt0 ? makeEntries('P0', 30, 16) : [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      // Step B Finite set (OPEC -> 12 answers)
      if (promptText.includes('OPEC member country')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        sampleTopAnswers: ['OPEC Item 5', 'OPEC Item 11'],
                        answers: makeEntries('OPEC', 0, 12),
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      // Step B Open prompt 0 returns 30 first (triggering automatic top-up to 46!)
      if (promptText.includes('topic #0')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        sampleTopAnswers: ['P0 Item 5', 'P0 Item 11'],
                        answers: makeEntries('P0', 0, 30),
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      // Remaining open prompts return 45 answers directly
      const matchNum = promptText.match(/topic #(\d)/)?.[1] ?? 'X';
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      sampleTopAnswers: [`P${matchNum} Item 5`, `P${matchNum} Item 11`],
                      answers: makeEntries(`P${matchNum}`, 0, 45),
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    try {
      const res = await generateAiDailyPuzzle({
        recentThemes: ['Microeconomics', 'Macroeconomics', 'Finance', 'Monetary'],
        fetchFn: mockFetch,
      });

      expect(res.ok, res.ok ? '' : res.error).toBe(true);
      if (res.ok) {
        expect(res.data.themeEn).toBe('International');
        expect(res.data.prompts).toHaveLength(7);
        expect(res.data.answerBank).toHaveLength(7);
        // Prompt 0 topped up from 30 -> 46
        expect(res.data.answerBank[0].answers.length).toBe(46);
        // Prompt 1 finite-set OPEC bypassed 40-min with 12 entries
        expect(res.data.prompts[1].isFiniteSet).toBe(true);
        expect(res.data.answerBank[1].answers.length).toBe(12);
        // Open prompt 2 has 45 entries
        expect(res.data.answerBank[2].answers.length).toBe(45);
      }
    } finally {
      if (origKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = origKey;
    }
  });
});
