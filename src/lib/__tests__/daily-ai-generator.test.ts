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
  it('normalizes model slugs cleanly and strips accidental models/ prefixes', () => {
    expect(normalizeGeminiModelSlug('gemini-2.5-flash')).toBe('gemini-2.5-flash');
    expect(normalizeGeminiModelSlug('models/gemini-2.5-flash')).toBe('gemini-2.5-flash');
    expect(normalizeGeminiModelSlug('/v1beta/models/gemini-2.5-flash-lite:generateContent')).toBe(
      'gemini-2.5-flash-lite'
    );
    expect(normalizeGeminiModelSlug('  models/gemini-2.5-pro  ')).toBe('gemini-2.5-pro');
  });

  it('rejects deprecated Gemini model slugs (gemini-1.5-*, gemini-pro) that cause 404', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(normalizeGeminiModelSlug('gemini-1.5-flash')).toBeNull();
    expect(normalizeGeminiModelSlug('models/gemini-1.5-pro')).toBeNull();
    expect(normalizeGeminiModelSlug('gemini-pro')).toBeNull();
    warnSpy.mockRestore();
  });

  it('constructs exact v1beta REST URLs with zero duplicate models/ segments and no URL key leak', () => {
    const url1 = buildGeminiGenerateContentUrl('models/gemini-2.5-flash');
    expect(url1).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
    );
    expect(url1).not.toContain('models/models/');
    expect(url1).not.toContain('?key=');

    const url2 = buildGeminiGenerateContentUrl('gemini-2.5-flash-lite');
    expect(url2).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent'
    );
  });

  it('builds an ordered deduplicated fallback chain honoring custom GEMINI_MODEL first', () => {
    expect(getGeminiModelChain(null)).toEqual([...DEFAULT_GEMINI_MODELS]);
    expect(getGeminiModelChain('models/gemini-2.5-pro')).toEqual([
      'gemini-2.5-pro',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
    ]);
    expect(getGeminiModelChain('gemini-2.5-flash')).toEqual([
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
    ]);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(getGeminiModelChain('gemini-1.5-flash')).toEqual([
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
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

      if (url.includes('gemini-2.5-flash:generateContent')) {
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
      models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
      fetchFn: mockFetch,
    });

    errSpy.mockRestore();

    expect(result.ok).toBe(true);
    expect(result.modelUsed).toBe('gemini-2.5-flash-lite');
    expect(result.data).toEqual({ ok: true, answer: 'Nash Equilibrium' });
    expect(result.attemptedModels).toEqual(['gemini-2.5-flash', 'gemini-2.5-flash-lite']);
    expect(calledUrls).toEqual([
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent',
    ]);
    expect(calledHeaders[0]['x-goog-api-key']).toBe('test-key-123');
    expect(calledHeaders[1]['x-goog-api-key']).toBe('test-key-123');
  });

  it('retries cleanly on transient 503 Service Unavailable across models', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let callCount = 0;

    const mockFetch = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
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
      models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
      fetchFn: mockFetch,
    });

    errSpy.mockRestore();

    expect(result.ok).toBe(true);
    expect(result.modelUsed).toBe('gemini-2.5-flash-lite');
    expect(result.data).toEqual({ recovered: true });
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

    // Flip a character to confirm AES-GCM auth tag rejects tampering
    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(unsealPracticePayload(tampered)).toBeNull();
  });
});
