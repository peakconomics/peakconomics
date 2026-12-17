import { describe, expect, it } from 'vitest';
import { isLikelyInlineMath, preprocessMathText } from '@/lib/math-text';

describe('preprocessMathText (Currency-Safe LaTeX Pre-Processor)', () => {
  it('escapes currency dollar signs in long Indonesian problem text so prose is never sent to KaTeX', () => {
    const input =
      'Perusahaan membeli mesin seharga $250.000 dengan nilai sisa $15.000 dan biaya operasional $15 per unit selama 5 tahun.';
    const output = preprocessMathText(input);

    expect(output).toContain('\\$250.000');
    expect(output).toContain('\\$15.000');
    expect(output).toContain('\\$15');
    // Zero unescaped `$` remaining in currency-only prose
    expect(output.replace(/\\\$/g, '')).not.toContain('$');
  });

  it('escapes mixed currency formats ($5.750.000, $12,50, $10M, $2.5B, US$50, $ 20, $10-$20)', () => {
    const input =
      'Modal awal $5.750.000, harga satuan $12,50, kapitalisasi $10M hingga $2.5B, tarif US$50, biaya $ 20, rentang $10-$20.';
    const output = preprocessMathText(input);

    expect(output).toContain('\\$5.750.000');
    expect(output).toContain('\\$12,50');
    expect(output).toContain('\\$10M');
    expect(output).toContain('\\$2.5B');
    expect(output).toContain('US\\$50');
    expect(output).toContain('\\$ 20');
    expect(output).toContain('\\$10-\\$20');
  });

  it('preserves real inline LaTeX equations alongside currency values in the same sentence', () => {
    const input =
      'Jika biaya tetap $250.000 dan biaya variabel $15 per unit, sedangkan kurva permintaan adalah $P = 100 - 2Q$ dengan elastisitas $\\varepsilon_d = \\frac{\\%\\Delta Q}{\\%\\Delta P}$, hitung output optimal.';
    const output = preprocessMathText(input);

    expect(output).toContain('\\$250.000');
    expect(output).toContain('\\$15');
    expect(output).toContain('$P = 100 - 2Q$');
    expect(output).toContain('$\\varepsilon_d = \\frac{\\%\\Delta Q}{\\%\\Delta P}$');
  });

  it('preserves display math ($$...$$, \\[...\\]) and inline \\(...\\) blocks completely untouched', () => {
    const input = [
      'Harga pasar $150 dan biaya $40.',
      '$$TC = 250000 + 15Q$$',
      '\\[MR = MC \\implies P = 100 - 4Q\\]',
      'Gunakan \\(Q_d = 50 - 2P\\) untuk mencari $P^* = 20$.',
    ].join('\n');

    const output = preprocessMathText(input);

    expect(output).toContain('\\$150');
    expect(output).toContain('\\$40');
    expect(output).toContain('$$TC = 250000 + 15Q$$');
    expect(output).toContain('\\[MR = MC \\implies P = 100 - 4Q\\]');
    expect(output).toContain('\\(Q_d = 50 - 2P\\)');
    expect(output).toContain('$P^* = 20$');
  });

  it('preserves fenced code blocks and inline code spans untouched', () => {
    const input = 'Gunakan kode `$250` dan:\n```\nconst price = "$15";\n```\nHarga sebenarnya $250 dan $15.';
    const output = preprocessMathText(input);

    expect(output).toContain('`$250`');
    expect(output).toContain('const price = "$15";');
    expect(output).toContain('Harga sebenarnya \\$250 dan \\$15.');
  });

  it('keeps math equations that contain already-escaped currency \\$ inside math mode', () => {
    const input = 'Diketahui $FC = \\$250.000$ dan $MC = \\$15$.';
    const output = preprocessMathText(input);

    expect(output).toBe(input);
  });

  it('handles $10 + $20 = $30 currency arithmetic without collapsing into math', () => {
    const input = 'Total pengeluaran adalah $10 + $20 = $30 per hari.';
    const output = preprocessMathText(input);

    expect(output).toContain('\\$10 + \\$20 = \\$30');
  });

  it('rejects long prose and multiline spans in isLikelyInlineMath while allowing real formulas', () => {
    expect(isLikelyInlineMath('P = 100 - 2Q', ' ')).toBe(true);
    expect(isLikelyInlineMath('f(x, y) = x^{0.5} y^{0.5}', '.')).toBe(true);
    expect(isLikelyInlineMath('\\text{Total Cost} = FC + VC', ' ')).toBe(true);
    expect(isLikelyInlineMath('250.000 dengan nilai sisa ', '1')).toBe(false);
    expect(isLikelyInlineMath('15 per unit selama lima tahun', ' ')).toBe(false);
    expect(isLikelyInlineMath('line one\nline two', ' ')).toBe(false);
  });
});
