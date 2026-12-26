import { describe, expect, it } from 'vitest';
import { LITERAL_DOLLAR_TOKEN, tokenizeMathDocument } from '@/lib/math-text';

describe('math-tokenizer — Pandoc-compatible inline math, digit-leading equations & currency guard (12+ cases)', () => {
  it('1. renders digit-leading equilibrium derivation with \\Rightarrow as KaTeX inline math without absorbing trailing period', () => {
    const input =
      '$50.000 - 3P = -20.000 + 5(P - 500) \\Rightarrow 50.000 - 3P = -22.500 + 5P \\Rightarrow 8P = 72.500 \\Rightarrow P = 9.062,5$.';
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(1);
    expect(doc.mathTokens[0].displayMode).toBe(false);
    expect(doc.mathTokens[0].ok).toBe(true);
    expect(doc.mathTokens[0].expr).toBe(
      '50.000 - 3P = -20.000 + 5(P - 500) \\Rightarrow 50.000 - 3P = -22.500 + 5P \\Rightarrow 8P = 72.500 \\Rightarrow P = 9.062,5'
    );
    expect(doc.mathTokens[0].html).toContain('katex');
    expect(doc.markdown).toBe('%%MATH_INLINE_0%%.');
  });

  it('2. keeps "$0.80 single global pot $1 pass" as plain text (zero math spans)', () => {
    const input = '$0.80 single global pot $1 pass';
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(0);
    expect(doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$')).toBe(input);
  });

  it('3. keeps "$50 and $20" as plain text (zero math spans)', () => {
    const input = '$50 and $20';
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(0);
    expect(doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$')).toBe(input);
  });

  it("4. renders \"$Q_d = Q'_s$\" as valid inline math", () => {
    const input = "$Q_d = Q'_s$";
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(1);
    expect(doc.mathTokens[0].ok).toBe(true);
    expect(doc.mathTokens[0].expr).toBe("Q_d = Q'_s");
  });

  it('5. preserves escaped literal \\$50 in prose alongside inline math $Q = 10 - P$', () => {
    const input = 'Price is \\$50 and $Q = 10 - P$';
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(1);
    expect(doc.mathTokens[0].ok).toBe(true);
    expect(doc.mathTokens[0].expr).toBe('Q = 10 - P');
    expect(doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$')).toBe(
      'Price is $50 and %%MATH_INLINE_0%%'
    );
  });

  it('6. renders inline math containing escaped dollar sign "$P = \\$50$" cleanly', () => {
    const input = '$P = \\$50$';
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(1);
    expect(doc.mathTokens[0].ok).toBe(true);
    expect(doc.mathTokens[0].expr).toBe('P = \\$50');
    expect(doc.mathTokens[0].html).toContain('katex');
  });

  it('7. extracts display math "$$MC = \\frac{dTC}{dQ}$$" without splitting into empty inline spans', () => {
    const input = '$$MC = \\frac{dTC}{dQ}$$';
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(1);
    expect(doc.mathTokens[0].displayMode).toBe(true);
    expect(doc.mathTokens[0].ok).toBe(true);
    expect(doc.mathTokens[0].expr).toBe('MC = \\frac{dTC}{dQ}');
    expect(doc.mathTokens[0].html).toContain('katex-display');
  });

  it('8. keeps "Cost is $10.00-$20.00 per unit" as plain text (closing $ followed by ASCII digit)', () => {
    const input = 'Cost is $10.00-$20.00 per unit';
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(0);
    expect(doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$')).toBe(input);
  });

  it('9. keeps "A lone $100 fee applies." as plain text with zero warnings', () => {
    const input = 'A lone $100 fee applies.';
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(0);
    expect(doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$')).toBe(input);
  });

  it('10. parses two spans separated by a blank line, and NEVER matches an inline span crossing a blank line', () => {
    const separate = '$5 + 3$\n\nanother $x = 2$';
    const docSep = tokenizeMathDocument(separate);
    expect(docSep.warnings).toEqual([]);
    expect(docSep.mathTokens).toHaveLength(2);
    expect(docSep.mathTokens[0].expr).toBe('5 + 3');
    expect(docSep.mathTokens[1].expr).toBe('x = 2');

    const crossed = '$5 + 3\n\nstill text$';
    const docCross = tokenizeMathDocument(crossed);
    expect(docCross.mathTokens).toHaveLength(0);
  });

  it('11. renders JSON.parse-decoded double-escaped LaTeX (\\\\Rightarrow, \\\\rightarrow, \\\\frac{1}{2}, \\\\beta) intact', () => {
    const rawJson = JSON.stringify({
      editorial:
        'Step: $x = \\frac{1}{2} \\Rightarrow \\beta \\rightarrow 1$.',
    });
    const parsed = JSON.parse(rawJson) as { editorial: string };
    const doc = tokenizeMathDocument(parsed.editorial);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(1);
    expect(doc.mathTokens[0].ok).toBe(true);
    expect(doc.mathTokens[0].expr).toBe('x = \\frac{1}{2} \\Rightarrow \\beta \\rightarrow 1');
  });

  it('12. renders digit-leading compound interest equation "$100(1 + r)^t = 200$" as KaTeX inline math', () => {
    const input = '$100(1 + r)^t = 200$';
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(1);
    expect(doc.mathTokens[0].displayMode).toBe(false);
    expect(doc.mathTokens[0].ok).toBe(true);
    expect(doc.mathTokens[0].expr).toBe('100(1 + r)^t = 200');
  });

  it('13. rejects digit-leading plain number "$50.00" with no closing delimiter and keeps plain text', () => {
    const input = 'Total price is $50.00 today.';
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(0);
    expect(doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$')).toBe(input);
  });
});
