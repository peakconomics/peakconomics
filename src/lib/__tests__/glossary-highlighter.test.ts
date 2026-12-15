import { describe, expect, it } from 'vitest';
import { tokenizeGlossaryText } from '@/lib/glossary-highlighter';

describe('glossary-highlighter — safe tokenization & anti-clutter', () => {
  it('strictly ignores terms inside inline $...$ and display $$...$$ LaTeX math blocks', () => {
    const input =
      'Inline math $DWL = \\frac{1}{2} t \\Delta Q$ and display $$MR = MC$$ must stay untouched, while Deadweight Loss in prose matches.';
    const segments = tokenizeGlossaryText(input, new Set());
    const termSegments = segments.filter((s) => s.type === 'term');

    expect(termSegments).toHaveLength(1);
    expect(termSegments[0].text).toBe('Deadweight Loss');
    expect(termSegments[0].entry.id).toBe('deadweight_loss');

    // Reconstructed text must be byte-for-byte identical to the original input
    expect(segments.map((s) => s.text).join('')).toBe(input);
  });

  it('strictly ignores code spans, URLs, Markdown links, and HTML tags', () => {
    const input =
      'Check `DWL`, [Consumer Surplus](https://example.com/CPI), https://example.com/GDP and <span>Inflation</span> only.';
    const segments = tokenizeGlossaryText(input, new Set());
    const termSegments = segments.filter((s) => s.type === 'term');

    expect(termSegments).toHaveLength(0);
    expect(segments.map((s) => s.text).join('')).toBe(input);
  });

  it('matches longest alias first and respects word boundaries', () => {
    const input = 'In monopoly, Marginal Revenue falls twice as fast as demand, unlike MRTS.';
    const segments = tokenizeGlossaryText(input, new Set());
    const termSegments = segments.filter((s) => s.type === 'term');

    expect(termSegments).toHaveLength(1);
    expect(termSegments[0].text).toBe('Marginal Revenue');
    expect(termSegments[0].entry.id).toBe('marginal_revenue');
  });

  it('highlights only the first occurrence per glossary concept ID (including across aliases)', () => {
    const seen = new Set<string>();
    const firstPass = tokenizeGlossaryText(
      'Excise tax creates Deadweight Loss (also called DWL or Beban Baku).',
      seen
    );
    const firstTerms = firstPass.filter((s) => s.type === 'term');

    expect(firstTerms).toHaveLength(1);
    expect(firstTerms[0].text).toBe('Deadweight Loss');
    expect(firstTerms[0].entry.id).toBe('deadweight_loss');

    // Second paragraph sharing the same seen set must NOT highlight DWL again
    const secondPass = tokenizeGlossaryText('Thus DWL rises quadratically with the tax.', seen);
    expect(secondPass.filter((s) => s.type === 'term')).toHaveLength(0);
  });

  it('guards against matching lowercase 2-3 char acronyms inside prose', () => {
    const input = 'This ad is not aggregate demand, whereas AD shifts right.';
    const segments = tokenizeGlossaryText(input, new Set());
    const termSegments = segments.filter((s) => s.type === 'term');

    // Should match "aggregate demand" (full phrase) rather than lowercase "ad"
    expect(termSegments.some((t) => t.text === 'ad')).toBe(false);
    expect(termSegments).toHaveLength(1);
    expect(termSegments[0].text.toLowerCase()).toBe('aggregate demand');
  });
});
