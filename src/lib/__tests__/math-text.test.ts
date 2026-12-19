import { describe, expect, it } from 'vitest';
import {
  insertMathSnippet,
  isLikelyInlineMath,
  preprocessMathText,
  renderKatexSafe,
} from '@/lib/math-text';

describe('insertMathSnippet (Whitespace-Guaranteed Formula Insertion)', () => {
  it('separates consecutive inline preset clicks so they NEVER produce $A$$B$', () => {
    const first = insertMathSnippet('', 0, 0, '$MR = MC$');
    expect(first.nextValue).toBe('$MR = MC$ ');
    expect(first.nextCursor).toBe(first.nextValue.length);

    const second = insertMathSnippet(
      first.nextValue,
      first.nextCursor,
      first.nextCursor,
      '$P = 100 - 2Q$'
    );
    expect(second.nextValue).toBe('$MR = MC$ $P = 100 - 2Q$ ');
    expect(second.nextValue).not.toContain('$$');

    // Even when caller passes a string ending immediately with `$` (no trailing space)
    const direct = insertMathSnippet('$A$', 3, 3, '$B$');
    expect(direct.nextValue.trim()).toBe('$A$ $B$');
    expect(direct.nextValue).not.toContain('$$');
  });

  it('inserts surrounding spaces when placing inline math between adjacent words', () => {
    const res = insertMathSnippet('HargaQ', 5, 5, '$P^*$');
    expect(res.nextValue).toBe('Harga $P^*$ Q');
  });

  it('frames display math blocks ($$...$$) with clean blank lines', () => {
    const mid = insertMathSnippet('Diketahui persamaan:Lalu hitung Q.', 20, 20, '$$TC = 100 + 5Q$$', true);
    expect(mid.nextValue).toBe('Diketahui persamaan:\n\n$$TC = 100 + 5Q$$\n\nLalu hitung Q.');

    const atStart = insertMathSnippet('', 0, 0, '$$MR = MC$$', true);
    expect(atStart.nextValue).toBe('$$MR = MC$$\n\n');
  });
});

describe('preprocessMathText (Currency-Safe, Collision-Safe, Malformed-Safe LaTeX)', () => {
  it('escapes currency dollar signs in long Indonesian problem text with zero false warnings', () => {
    const input =
      'Perusahaan membeli mesin seharga $250.000 dengan nilai sisa $15.000 dan biaya operasional $15 per unit selama 5 tahun.';
    const { processed, warnings } = preprocessMathText(input);

    expect(warnings).toEqual([]);
    expect(processed).toContain('\\$250.000');
    expect(processed).toContain('\\$15.000');
    expect(processed).toContain('\\$15');
    expect(processed.replace(/\\\$/g, '')).not.toContain('$');
  });

  it('escapes mixed currency formats ($50, $100, $5.750.000, $12,50, $10M, $2.5B, US$50, $ 20, $10-$20)', () => {
    const input =
      'Harga $50 dan $100, modal awal $5.750.000, harga satuan $12,50, kapitalisasi $10M hingga $2.5B, tarif US$50, biaya $ 20, rentang $10-$20.';
    const { processed, warnings } = preprocessMathText(input);

    expect(warnings).toEqual([]);
    expect(processed).toContain('\\$50');
    expect(processed).toContain('\\$100');
    expect(processed).toContain('\\$5.750.000');
    expect(processed).toContain('\\$12,50');
    expect(processed).toContain('\\$10M');
    expect(processed).toContain('\\$2.5B');
    expect(processed).toContain('US\\$50');
    expect(processed).toContain('\\$ 20');
    expect(processed).toContain('\\$10-\\$20');
  });

  it('repairs accidental mid-line adjacent inline math ($A$$B$ and $A$$B$$C$) while keeping genuine $$...$$ display math', () => {
    const adjacent = 'Gunakan $MR = MC$$P = 100 - 2Q$$Q^* = 20$ lalu periksa.';
    const { processed, warnings } = preprocessMathText(adjacent);
    expect(warnings).toEqual([]);
    expect(processed).toBe('Gunakan $MR = MC$ $P = 100 - 2Q$ $Q^* = 20$ lalu periksa.');

    const display = 'Harga $150.\n$$TC = 250000 + 15Q$$\n\\[MR = MC \\implies P = 100 - 4Q\\]\nGunakan \\(Q_d = 50 - 2P\\) untuk $P^* = 20$.';
    const resDisplay = preprocessMathText(display);
    expect(resDisplay.warnings).toEqual([]);
    expect(resDisplay.processed).toContain('\\$150');
    expect(resDisplay.processed).toContain('$$TC = 250000 + 15Q$$');
    expect(resDisplay.processed).toContain('\\[MR = MC \\implies P = 100 - 4Q\\]');
    expect(resDisplay.processed).toContain('\\(Q_d = 50 - 2P\\)');
    expect(resDisplay.processed).toContain('$P^* = 20$');
  });

  it('preserves real inline LaTeX equations alongside currency values in the same sentence', () => {
    const input =
      'Jika biaya tetap $250.000 dan biaya variabel $15 per unit, sedangkan kurva permintaan adalah $P = 100 - 2Q$ dengan elastisitas $\\varepsilon_d = \\frac{\\%\\Delta Q}{\\%\\Delta P}$, hitung output optimal.';
    const { processed, warnings } = preprocessMathText(input);

    expect(warnings).toEqual([]);
    expect(processed).toContain('\\$250.000');
    expect(processed).toContain('\\$15');
    expect(processed).toContain('$P = 100 - 2Q$');
    expect(processed).toContain('$\\varepsilon_d = \\frac{\\%\\Delta Q}{\\%\\Delta P}$');
  });

  it('preserves fenced code blocks and inline code spans untouched', () => {
    const input = 'Gunakan kode `$250` dan:\n```\nconst price = "$15";\n```\nHarga sebenarnya $250 dan $15.';
    const { processed, warnings } = preprocessMathText(input);

    expect(warnings).toEqual([]);
    expect(processed).toContain('`$250`');
    expect(processed).toContain('const price = "$15";');
    expect(processed).toContain('Harga sebenarnya \\$250 dan \\$15.');
  });

  it('keeps math equations containing already-escaped currency \\$ inside math mode', () => {
    const input = 'Diketahui $FC = \\$250.000$ dan $MC = \\$15$.';
    const { processed, warnings } = preprocessMathText(input);

    expect(warnings).toEqual([]);
    expect(processed).toBe(input);
  });

  it('handles $10 + $20 = $30 currency arithmetic without collapsing into math', () => {
    const input = 'Total pengeluaran adalah $10 + $20 = $30 per hari.';
    const { processed, warnings } = preprocessMathText(input);

    expect(warnings).toEqual([]);
    expect(processed).toContain('\\$10 + \\$20 = \\$30');
  });

  it('guards unclosed $ and $$ delimiters with warnings while keeping surrounding prose intact', () => {
    const unclosedInline = 'Hitung $P = 100 - 2Q untuk pasar persaingan sempurna.';
    const inlineRes = preprocessMathText(unclosedInline);
    expect(inlineRes.warnings.length).toBeGreaterThan(0);
    expect(inlineRes.processed).toContain('\\$P = 100 - 2Q untuk pasar persaingan sempurna.');

    const unclosedDisplay = 'Rumus awal:\n$$TC = 100 + 5Q\nTeks lanjutan tetap terbaca.';
    const displayRes = preprocessMathText(unclosedDisplay);
    expect(displayRes.warnings.length).toBeGreaterThan(0);
    expect(displayRes.processed).toContain('\\$\\$TC = 100 + 5Q');
    expect(displayRes.processed).toContain('Teks lanjutan tetap terbaca.');
  });

  it('detects malformed LaTeX (\\frac{1) and renders a single error fallback with zero duplicated output', () => {
    const malformed = 'Hitung $\\frac{1$ sekarang.';
    const { warnings } = preprocessMathText(malformed);
    expect(warnings.some((w) => /Invalid LaTeX/i.test(w))).toBe(true);

    const rendered = renderKatexSafe('\\frac{1', false);
    expect(rendered.ok).toBe(false);
    expect(rendered.error).toBeTruthy();
    expect(rendered.html).toContain('class="math-error-fallback');
    // Raw expression appears exactly ONCE inside the single fallback code tag (zero duplicated output)
    expect(rendered.html.split('\\frac{1').length - 1).toBe(1);
    expect(rendered.html).not.toContain('katex-html');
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
