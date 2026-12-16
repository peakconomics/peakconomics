import { describe, expect, it, vi } from 'vitest';
import {
  buildGeminiGenerateContentUrl,
  callGeminiJson,
  DEFAULT_GEMINI_MODELS,
  getGeminiModelChain,
  normalizeGeminiModelSlug,
} from '@/lib/daily-ai-generator';
import {
  sealPracticePayload,
  unsealPracticePayload,
} from '@/lib/daily-practice-token';

describe('Peak Trillion — Gemini REST Endpoint & 404/503 Fallback Chain', () => {
  it('prioritizes gemini-3.5-flash-lite -> gemini-3.5-flash -> gemini-2.5-flash by default', () => {
    expect(DEFAULT_GEMINI_MODELS).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-2.5-flash',
    ]);
    expect(getGeminiModelChain(null)).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-2.5-flash',
    ]);
  });

  it('normalizes model slugs cleanly and strips accidental models/ prefixes', () => {
    expect(normalizeGeminiModelSlug('gemini-3.5-flash-lite')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModelSlug('models/gemini-3.5-flash')).toBe('gemini-3.5-flash');
    expect(normalizeGeminiModelSlug('/v1beta/models/gemini-2.5-flash:generateContent')).toBe(
      'gemini-2.5-flash'
    );
    expect(normalizeGeminiModelSlug('  models/gemini-2.5-pro  ')).toBe('gemini-2.5-pro');
  });

  it('rejects deprecated Gemini model slugs (gemini-1.5-*, gemini-2.5-flash-lite, gemini-pro)', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(normalizeGeminiModelSlug('gemini-1.5-flash')).toBeNull();
    expect(normalizeGeminiModelSlug('models/gemini-1.5-pro')).toBeNull();
    expect(normalizeGeminiModelSlug('gemini-2.5-flash-lite')).toBeNull();
    expect(normalizeGeminiModelSlug('models/gemini-2.5-flash-lite')).toBeNull();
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

    const url2 = buildGeminiGenerateContentUrl('gemini-3.5-flash');
    expect(url2).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent'
    );
  });

  it('builds an ordered deduplicated fallback chain honoring custom GEMINI_MODEL first', () => {
    expect(getGeminiModelChain('models/gemini-3.5-pro')).toEqual([
      'gemini-3.5-pro',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-2.5-flash',
    ]);
    expect(getGeminiModelChain('gemini-3.5-flash')).toEqual([
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash',
    ]);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(getGeminiModelChain('gemini-2.5-flash-lite')).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-2.5-flash',
    ]);
    warnSpy.mockRestore();
  });

  it('retries seamlessly across the fallback chain on 404 NotFound and passes x-goog-api-key header', async () => {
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
      models: ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash'],
      fetchFn: mockFetch,
    });

    errSpy.mockRestore();

    expect(result.ok).toBe(true);
    expect(result.modelUsed).toBe('gemini-3.5-flash');
    expect(result.data).toEqual({ ok: true, answer: 'Nash Equilibrium' });
    expect(result.attemptedModels).toEqual(['gemini-3.5-flash-lite', 'gemini-3.5-flash']);
    expect(calledUrls).toEqual([
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent',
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
      if (callCount === 2) {
        return new Response('Service Unavailable', { status: 503 });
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
      models: ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash'],
      fetchFn: mockFetch,
    });

    errSpy.mockRestore();

    expect(result.ok).toBe(true);
    expect(result.modelUsed).toBe('gemini-2.5-flash');
    expect(result.data).toEqual({ recovered: true });
    expect(result.attemptedModels).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-2.5-flash',
    ]);
  });

  it('seals and unseals on-demand AI practice tokens securely and rejects tampered tokens', () => {
    const token = sealPracticePayload({
      createdAt: Date.now(),
      prompts: [
        {
          index: 0,
          promptEn: 'Name a market structure',
          promptId: 'Sebutkan struktur pasar',
          domain: 'microeconomics',
          hintEn: 'Microeconomics',
          hintId: 'Mikroekonomi',
        },
      ],
      answerBank: [
        {
          index: 0,
          sampleTopAnswers: ['Contestable Market', 'Bilateral Monopoly'],
          answers: [
            {
              canonical: 'Monopoly',
              aliases: ['Monopoli'],
              tier: 10,
              noteEn: 'Single seller.',
              noteId: 'Penjual tunggal.',
            },
          ],
        },
      ],
    });

    expect(token).not.toContain('Monopoly');
    expect(token).not.toContain('Contestable Market');

    const unsealed = unsealPracticePayload(token);
    expect(unsealed).not.toBeNull();
    expect(unsealed?.answerBank[0].answers[0].canonical).toBe('Monopoly');

    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(unsealPracticePayload(tampered)).toBeNull();
  });
});
