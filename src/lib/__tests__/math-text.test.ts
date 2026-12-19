import { describe, expect, it } from 'vitest';
import { extractAndConvertLatexTables } from '@/lib/latex-table';
import {
  insertMathSnippet,
  isLikelyInlineMath,
  LITERAL_DOLLAR_TOKEN,
  normalizeLatexDelimitersForMarkdown,
  preprocessMathText,
  renderKatexSafe,
  tokenizeMathDocument,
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

  it('keeps currency signs inside GFM Markdown table cells isolated from adjacent cells and formulas', () => {
    const tableMd = [
      '| Tahun | Biaya Tetap | Biaya Variabel | Persamaan |',
      '| --- | --- | --- | --- |',
      '| 2024 | $250.000 | $15 | $TC = 250.000 + 15Q$ |',
      '|2025|$100|$P = 10 - Q$|',
    ].join('\n');

    const { processed, warnings } = preprocessMathText(tableMd);
    expect(warnings).toEqual([]);
    expect(processed).toContain('| 2024 | \\$250.000 | \\$15 | $TC = 250.000 + 15Q$ |');
    expect(processed).toContain('|2025|\\$100|$P = 10 - Q$|');
  });

  it('converts \\(...\\) and \\[...\\] LaTeX delimiters for Markdown/KaTeX while preserving code spans', () => {
    const input = 'Inline \\(MC = MR\\) dan blok \\[Q^* = \\frac{a - c}{2b}\\] serta `\\(not_math\\)`.';
    const normalized = normalizeLatexDelimitersForMarkdown(input);
    expect(normalized).toContain('$MC = MR$');
    expect(normalized).toContain('$$\nQ^* = \\frac{a - c}{2b}\n$$');
    expect(normalized).toContain('`\\(not_math\\)`');
  });
});

describe('Section 7.D: Character-level math, escaped currency, inline KaTeX & LaTeX table suite', () => {
  it('1. renders \\$0.80 as literal $0.80 with zero warnings and zero error boxes', () => {
    const doc = tokenizeMathDocument('Each subscriber contributes \\$0.80.');
    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toEqual([]);
    const restored = doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$');
    expect(restored).toBe('Each subscriber contributes $0.80.');
    expect(restored).not.toContain('math-error-fallback');
  });

  it('2. renders \\$1/mo and \\$1/\\text{mo} cleanly as currency without opening math mode or inverting parity', () => {
    const doc = tokenizeMathDocument(
      'Plans cost \\$1/mo or \\$1/\\text{mo}, and subsequent $Q_d = 100 - P$ stays valid math.'
    );
    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(1);
    expect(doc.mathTokens[0].expr).toBe('Q_d = 100 - P');
    expect(doc.mathTokens[0].ok).toBe(true);
    const restored = doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$');
    expect(restored).toContain('Plans cost $1/mo or $1/mo, and subsequent %%MATH_INLINE_0%% stays valid math.');
    expect(restored).not.toContain('\\text{mo}');
  });

  it('3. handles exact Part c) regression input with \\$0.80 currency and complex summation KaTeX math', () => {
    const input =
      "Instead of pooling every subscriber's \\$0.80 into a single global pot where bot accounts siphon value, each subscriber's \\$0.80 share is divided only among $u$'s own plays, so $R_i = \\sum_u 0.80 \\cdot \\frac{q_{u,i}}{Q_u}$ (where $q_{u,i}$ is user $u$'s plays of track $i$ and $Q_u$ is user $u$'s total plays).";
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens.every((tok) => tok.ok)).toBe(true);
    const exprs = doc.mathTokens.map((t) => t.expr);
    expect(exprs).toContain('R_i = \\sum_u 0.80 \\cdot \\frac{q_{u,i}}{Q_u}');
    expect(exprs).toContain('q_{u,i}');
    expect(exprs).toContain('Q_u');
    expect(exprs).toContain('u');
    expect(exprs).toContain('i');

    const restored = doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$');
    expect(restored).toContain("Instead of pooling every subscriber's $0.80 into a single global pot");
    expect(restored).toContain("each subscriber's $0.80 share is divided only among");
    expect(restored).not.toContain('math-error-fallback');
  });

  it('4. preserves unescaped currency pair in one sentence as plain prose with zero math spans', () => {
    const input = "On the $1 pass, each subscriber's $0.80 share stays isolated.";
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(0);
    expect(doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$')).toBe(input);
  });

  it('5. keeps currency amounts literal while rendering mixed inline math in the same sentence', () => {
    const input = 'If price drops from $20 to $15, then $Q_d = 100 - 2P$ yields $Q_d = 70$.';
    const doc = tokenizeMathDocument(input);

    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(2);
    expect(doc.mathTokens[0].expr).toBe('Q_d = 100 - 2P');
    expect(doc.mathTokens[0].ok).toBe(true);
    expect(doc.mathTokens[1].expr).toBe('Q_d = 70');
    expect(doc.mathTokens[1].ok).toBe(true);
    const restored = doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$');
    expect(restored).toContain('If price drops from $20 to $15, then %%MATH_INLINE_0%% yields %%MATH_INLINE_1%%.');
  });

  it('6. renders short inline subscript $Q_{bot}$ with zero overflow-x class and zero .katex-display wrapper', () => {
    const doc = tokenizeMathDocument('As $Q_{bot}$ rises, dilution increases.');
    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(1);
    const tok = doc.mathTokens[0];
    expect(tok.displayMode).toBe(false);
    expect(tok.ok).toBe(true);
    expect(tok.html).toContain('katex');
    expect(tok.html).not.toContain('overflow-x');
    expect(tok.html).not.toContain('katex-display');
  });

  it('7. splits consecutive adjacent formulas $MR = MC$$P = 100 - 2Q$ into two valid inline math renders', () => {
    const doc = tokenizeMathDocument('$MR = MC$$P = 100 - 2Q$');
    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(2);
    expect(doc.mathTokens[0].expr).toBe('MR = MC');
    expect(doc.mathTokens[0].ok).toBe(true);
    expect(doc.mathTokens[1].expr).toBe('P = 100 - 2Q');
    expect(doc.mathTokens[1].ok).toBe(true);
    expect(doc.processed).toBe('$MR = MC$ $P = 100 - 2Q$');
  });

  it('8. renders display math block $$E_d = \\frac{\\Delta Q}{\\Delta P} \\cdot \\frac{P}{Q}$$ inside .katex-display', () => {
    const doc = tokenizeMathDocument('$$E_d = \\frac{\\Delta Q}{\\Delta P} \\cdot \\frac{P}{Q}$$');
    expect(doc.warnings).toEqual([]);
    expect(doc.mathTokens).toHaveLength(1);
    expect(doc.mathTokens[0].displayMode).toBe(true);
    expect(doc.mathTokens[0].ok).toBe(true);
    expect(doc.mathTokens[0].html).toContain('katex-display');
  });

  it('9. leaves prose readable and records a syntax warning on an unclosed inline delimiter', () => {
    const doc = tokenizeMathDocument('Calculate $P = 100 - 2Q for Q = 10');
    expect(doc.warnings.length).toBeGreaterThan(0);
    expect(doc.mathTokens).toHaveLength(0);
    expect(doc.markdown.replaceAll(LITERAL_DOLLAR_TOKEN, '$')).toBe(
      'Calculate $P = 100 - 2Q for Q = 10'
    );
  });

  it('10. outputs a single .math-error-fallback with zero duplicated raw text for malformed LaTeX ($\\frac{1$)', () => {
    const doc = tokenizeMathDocument('$\\frac{1$');
    expect(doc.warnings.length).toBeGreaterThan(0);
    expect(doc.mathTokens).toHaveLength(1);
    const tok = doc.mathTokens[0];
    expect(tok.ok).toBe(false);
    expect(tok.html).toContain('math-error-fallback');
    expect(tok.html.split('\\frac{1').length - 1).toBe(1);
    expect(tok.html).not.toContain('katex-html');
  });

  it('11. parses full \\begin{table} + \\begin{tabular} with nested p{...} colSpec, caption, bold headers, \\& unescaping, and inline cell math', () => {
    const latexTable = `\\begin{table}[h!]
\\centering
\\caption{Why Maimai Haven Bans Pandora Paradox Stream Farming}
\\begin{tabular}{p{3.4cm}p{5.2cm}p{5.0cm}}
\\hline
\\textbf{Dimension} & \\textbf{Mechanism} & \\textbf{Platform Impact} \\\\
\\hline
Catalog Retention & $s_i = \\frac{Q_i}{Q_{\\text{total}}}$ falls as $Q_{bot}$ rises & Hit artists face lower payouts \\\\
\\hline
Legal \\& Fraud Risk & Violates licensing & Audits and chargebacks \\\\
\\hline
\\end{tabular}
\\end{table}`;

    const extracted = extractAndConvertLatexTables(latexTable);
    expect(extracted.textWithPlaceholders.trim()).toBe('%%LATEX_TABLE_0%%');
    expect(extracted.tables).toHaveLength(1);

    const tbl = extracted.tables[0];
    expect(tbl.caption).toBe('Why Maimai Haven Bans Pandora Paradox Stream Farming');
    expect(tbl.headers).toEqual(['**Dimension**', '**Mechanism**', '**Platform Impact**']);
    expect(tbl.rows).toHaveLength(2);
    expect(tbl.rows[0]).toEqual([
      'Catalog Retention',
      '$s_i = \\frac{Q_i}{Q_{\\text{total}}}$ falls as $Q_{bot}$ rises',
      'Hit artists face lower payouts',
    ]);
    expect(tbl.rows[1]).toEqual([
      'Legal & Fraud Risk',
      'Violates licensing',
      'Audits and chargebacks',
    ]);

    // Verify cell math compiles cleanly via tokenizeMathDocument with zero warnings
    const cellDoc = tokenizeMathDocument(tbl.rows[0][1]);
    expect(cellDoc.warnings).toEqual([]);
    expect(cellDoc.mathTokens).toHaveLength(2);
    expect(cellDoc.mathTokens[0].ok).toBe(true);
    expect(cellDoc.mathTokens[1].ok).toBe(true);
    expect(cellDoc.mathTokens[1].expr).toBe('Q_{bot}');

    // Also verify full document tokenization reports zero warnings on the whole table
    const fullDoc = tokenizeMathDocument(latexTable);
    expect(fullDoc.warnings).toEqual([]);
    expect(fullDoc.tables).toHaveLength(1);
  });
});
