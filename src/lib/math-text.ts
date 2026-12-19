/**
 * Deterministic 3-phase LaTeX table, currency-safe math tokenizer, and KaTeX renderer
 * plus whitespace-guaranteed formula insertion helper (`insertMathSnippet`).
 *
 * Phases in `tokenizeMathDocument`:
 *   1. Extract `\begin{table}...\end{table}` and `\begin{tabular}...\end{tabular}` blocks
 *      before Markdown parsing (`extractAndConvertLatexTables`).
 *   2. Single-pass character-by-character scanner outside fenced code blocks & inline code:
 *      - Escaped dollar `\$` outside math -> `%%LITERAL_DOLLAR%%` (never opens/closes math).
 *      - Display math `$$...$$` and `\[...\]` -> `%%MATH_DISPLAY_N%%`.
 *      - Strict Pandoc/GFM inline math `$...$` and `\(...\)` -> `%%MATH_INLINE_N%%`
 *        with standalone currency rejection (`$1`, `$0.80`, `$1/mo`, `$1/\text{mo}`),
 *        prose guard (3+ consecutive alphabetic words), table cell pipe boundary safety,
 *        and adjacent inline math separation (`$A$$B$` -> `$A$ $B$`).
 *   3. Per-expression KaTeX validation/rendering (`katex.renderToString(..., { throwOnError: true })`)
 *      with single inline `.math-error-fallback` on `ParseError` and zero duplicated raw output.
 */

import katex from 'katex';
import { extractAndConvertLatexTables, type ParsedLatexTable } from './latex-table';

const CURRENCY_PREFIX_RE = /(?:US|USD|AU|AUD|CA|CAD|HK|HKD|SG|SGD|NZ|NZD)$/;
const STANDALONE_CURRENCY_LITERAL_RE =
  /^\$\d[\d,.]*(?:(?:\s*(?:k|m|b|t|K|M|B|T))|(?:\/(?:mo|yr|month|year|day|hr|unit))|(?:\/\\text\{[^}]+\}))?(?![A-Za-z_^{}\\]|\s*[=+\-*/<>])/;
const CURRENCY_AFTER_DOLLAR_RE = /^\d[\d.,]*(?:\s?[KMBTkmb])?(?:$|[\s,.;:!?)\]|/\-–—])/;
const CURRENCY_UNIT_TEXT_RE = /^(\d[\d,.]*\/)\\text\{([^}]+)\}/;
const CODE_SPAN_OR_FENCE_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;

export const LITERAL_DOLLAR_TOKEN = '%%LITERAL_DOLLAR%%';

export interface MathToken {
  id: string;
  displayMode: boolean;
  expr: string;
  ok: boolean;
  html: string;
  error: string | null;
}

export interface TokenizedMathDocument {
  /** Markdown with `%%LATEX_TABLE_N%%`, `%%MATH_INLINE_N%%`, `%%MATH_DISPLAY_N%%`, and `%%LITERAL_DOLLAR%%`. */
  markdown: string;
  /** Backwards-compatible Markdown string with escaped `\$` currency signs and separated math delimiters. */
  processed: string;
  mathTokens: MathToken[];
  tables: ParsedLatexTable[];
  warnings: string[];
}

export interface MathPreprocessResult {
  processed: string;
  warnings: string[];
  tables?: ParsedLatexTable[];
}

export interface MathInsertResult {
  nextValue: string;
  nextCursor: number;
}

export interface KatexRenderResult {
  ok: boolean;
  html: string;
  error: string | null;
}

/**
 * Inserts an inline (`$...$`) or display (`$$...$$`) math snippet into `value`
 * at `[selectionStart, selectionEnd]` with guaranteed surrounding whitespace:
 * - Consecutive inline insertions ALWAYS yield `$A$ $B$` (never `$A$$B$`).
 * - Display insertions are cleanly framed with `\n\n` blank lines.
 */
export function insertMathSnippet(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  snippet: string,
  isDisplay?: boolean
): MathInsertResult {
  const safeValue = value ?? '';
  const start = Math.max(0, Math.min(selectionStart, safeValue.length));
  const end = Math.max(start, Math.min(selectionEnd, safeValue.length));
  const before = safeValue.slice(0, start);
  const after = safeValue.slice(end);
  const trimmedSnippet = snippet.trim();
  const display =
    typeof isDisplay === 'boolean'
      ? isDisplay
      : /^\$\$[\s\S]*\$\$$/.test(trimmedSnippet) || /^\\\[[\s\S]*\\\]$/.test(trimmedSnippet);

  if (display) {
    let prefix = '';
    if (start > 0) {
      if (before.endsWith('\n\n')) {
        prefix = '';
      } else if (before.endsWith('\n')) {
        prefix = '\n';
      } else {
        prefix = '\n\n';
      }
    }

    let suffix = '\n\n';
    if (after.startsWith('\n\n')) {
      suffix = '';
    } else if (after.startsWith('\n')) {
      suffix = '\n';
    }

    const inserted = `${prefix}${trimmedSnippet}${suffix}`;
    const nextValue = `${before}${inserted}${after}`;
    const nextCursor = start + inserted.length;
    return { nextValue, nextCursor };
  }

  // Inline snippet (`$...$` or quick symbol)
  const needsLeadingSpace = start > 0 && !/\s/.test(safeValue[start - 1]);
  const needsTrailingSpaceMid = end < safeValue.length && !/\s/.test(safeValue[end]);
  const atEndOfString = end === safeValue.length;

  const prefix = needsLeadingSpace ? ' ' : '';
  const suffix = needsTrailingSpaceMid || atEndOfString ? ' ' : '';
  const inserted = `${prefix}${snippet}${suffix}`;
  const nextValue = `${before}${inserted}${after}`;
  const nextCursor = start + inserted.length;
  return { nextValue, nextCursor };
}

/**
 * Strip LaTeX commands and `\text{...}` / `\mathrm{...}` blocks so prose heuristics
 * inspect only raw un-commanded alphabetic words.
 */
function stripLatexCommands(inner: string): string {
  return inner
    .replace(
      /\\(?:text|textrm|textbf|textit|mathrm|mathbf|mathit|mathsf|mathtt|operatorname|mbox)\s*\{[^{}]*\}/g,
      ' '
    )
    .replace(/\\[a-zA-Z]+/g, ' ');
}

/**
 * Heuristic determining whether `inner` inside single `$ ... $` is genuine
 * inline LaTeX math rather than currency amounts or accidental prose between
 * two dollar signs.
 */
export function isLikelyInlineMath(inner: string, charAfterClose?: string): boolean {
  if (!inner || inner.length === 0) return false;

  // Single `$ ... $` must never span multiple lines
  if (inner.includes('\n') || inner.includes('\r')) return false;

  // Strict Pandoc/GFM inline-math boundary rule: no leading or trailing whitespace
  if (/^\s/.test(inner) || /\s$/.test(inner)) return false;

  // Closing `$` followed immediately by a digit indicates another currency sign (e.g. `$1 ... $0.80`)
  if (charAfterClose && /^\d/.test(charAfterClose)) return false;

  const hasLatexCommand = /\\[a-zA-Z]+/.test(inner);
  const hasMathOperator = /[=<>+\-*/^_|~∑∫√±×÷≤≥≠≈∈∉⊂⊃∪∩]/.test(inner);

  // Overly long single-dollar span without explicit LaTeX commands is almost certainly prose
  if (inner.length > 140 && !hasLatexCommand) return false;

  const plain = stripLatexCommands(inner);

  // Sentence-style punctuation followed by a multi-letter word inside `$...$` indicates prose
  if (/[.!?;]\s+[A-Za-z]/.test(plain)) return false;
  if (/,\s+[A-Za-z]{2,}/.test(plain)) return false;

  // Currency number followed by space and a plain word OR immediately terminated by table pipe `|`
  if (/^\d[\d.,]*(?:\s?[KMBTkmb])?\s+[A-Za-z]{2,}/.test(plain)) return false;
  if (/^\d[\d.,]*(?:\s?[KMBTkmb])?\s*\|/.test(plain)) return false;

  // Prose guard: 3 or more consecutive alphabetic words (>=2 chars each) outside LaTeX commands
  if (/(?:^|[^A-Za-z])[A-Za-z]{2,}\s+[A-Za-z]{2,}\s+[A-Za-z]{2,}(?:$|[^A-Za-z])/.test(plain)) {
    return false;
  }

  // 2 consecutive plain words (>=3 chars each) with zero LaTeX commands and zero math operators -> prose
  if (
    !hasLatexCommand &&
    !hasMathOperator &&
    /(?:^|[^A-Za-z])[A-Za-z]{3,}\s+[A-Za-z]{3,}(?:$|[^A-Za-z])/.test(plain)
  ) {
    return false;
  }

  return true;
}

/**
 * Escapes HTML special characters for safe fallback markup.
 */
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Renders a single KaTeX expression inside `try / catch` with `throwOnError: true`.
 * On `ParseError`, returns a single inline `<code class="math-error-fallback ...">`
 * with zero duplicated raw LaTeX text.
 */
export function renderKatexSafe(expr: string, displayMode: boolean): KatexRenderResult {
  const cleanExpr = (expr ?? '').trim();
  if (!cleanExpr) {
    return { ok: true, html: '', error: null };
  }
  try {
    const html = katex.renderToString(cleanExpr, {
      throwOnError: true,
      displayMode,
      strict: 'ignore',
    });
    return { ok: true, html, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid LaTeX syntax';
    const fallbackHtml = `<code class="math-error-fallback font-mono text-xs px-1 border border-[#C95B4C] text-[#C95B4C]">${escapeHtml(cleanExpr)}</code>`;
    return { ok: false, html: fallbackHtml, error: message };
  }
}

/**
 * Checks whether index `pos` inside `text` sits on a Markdown GFM table row (`| ... |`).
 */
function isOnMarkdownTableRow(text: string, pos: number): boolean {
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
  const lineEndIdx = text.indexOf('\n', pos);
  const line = text.slice(lineStart, lineEndIdx === -1 ? text.length : lineEndIdx);
  return /^\s*\|.*\|\s*$/.test(line);
}

/**
 * Single-pass character-by-character scanner for non-code segments.
 * Emits both `markdown` (placeholder-tokenized for `MarkdownMath`) and `processed`
 * (backwards-compatible Markdown string with escaped `\$` currency signs).
 */
function scanNonCodeSegment(
  segment: string,
  mathTokens: MathToken[],
  warnings: string[]
): { markdown: string; processed: string } {
  let mdOut = '';
  let procOut = '';
  let i = 0;

  const pushMathToken = (
    expr: string,
    displayMode: boolean,
    originalOpen: string,
    originalClose: string
  ) => {
    const rendered = renderKatexSafe(expr, displayMode);
    if (!rendered.ok && rendered.error) {
      warnings.push(`Invalid LaTeX syntax: ${expr.trim()}`);
    }
    const idx = mathTokens.length;
    const id = displayMode ? `%%MATH_DISPLAY_${idx}%%` : `%%MATH_INLINE_${idx}%%`;
    mathTokens.push({
      id,
      displayMode,
      expr,
      ok: rendered.ok,
      html: rendered.html,
      error: rendered.error,
    });
    if (displayMode) {
      // Isolate display math on its own paragraph so ReactMarkdown never wraps a block div inside <p>
      const needLeadingBreak = mdOut.length > 0 && !mdOut.endsWith('\n\n');
      mdOut += `${needLeadingBreak ? '\n\n' : ''}${id}\n\n`;
    } else {
      mdOut += id;
    }
    procOut += `${originalOpen}${expr}${originalClose}`;
  };

  const emitCurrencyDollar = (nextCursor: number): number => {
    mdOut += LITERAL_DOLLAR_TOKEN;
    procOut += '\\$';
    // Clean standalone currency + `/\text{mo}` pattern (e.g. `\$1/\text{mo}` -> `$1/mo`)
    const afterDollar = segment.slice(nextCursor);
    const unitMatch = CURRENCY_UNIT_TEXT_RE.exec(afterDollar);
    if (unitMatch) {
      const normalizedUnit = `${unitMatch[1]}${unitMatch[2]}`;
      mdOut += normalizedUnit;
      procOut += normalizedUnit;
      return nextCursor + unitMatch[0].length;
    }
    return nextCursor;
  };

  while (i < segment.length) {
    const ch = segment[i];

    // 1. Backslash escapes & LaTeX `\[...\]` / `\(...\)` delimiters outside math
    if (ch === '\\' && i + 1 < segment.length) {
      const next = segment[i + 1];

      // Escaped dollar `\$` outside math -> literal currency `$` (NEVER opens/closes math)
      if (next === '$') {
        i = emitCurrencyDollar(i + 2);
        continue;
      }

      // LaTeX display math `\[ ... \]`
      if (next === '[') {
        let j = i + 2;
        let closePos = -1;
        while (j < segment.length - 1) {
          if (segment[j] === '\\' && segment[j + 1] === ']') {
            closePos = j;
            break;
          }
          if (segment[j] === '\\') {
            j += 2;
            continue;
          }
          j += 1;
        }
        if (closePos !== -1) {
          const expr = segment.slice(i + 2, closePos);
          pushMathToken(expr, true, '\\[', '\\]');
          i = closePos + 2;
          continue;
        }
      }

      // LaTeX inline math `\( ... \)`
      if (next === '(') {
        let j = i + 2;
        let closePos = -1;
        while (j < segment.length - 1) {
          if (segment[j] === '\\' && segment[j + 1] === ')') {
            closePos = j;
            break;
          }
          if (segment[j] === '\\') {
            j += 2;
            continue;
          }
          j += 1;
        }
        if (closePos !== -1) {
          const expr = segment.slice(i + 2, closePos);
          pushMathToken(expr, false, '\\(', '\\)');
          i = closePos + 2;
          continue;
        }
      }

      // Any other escaped sequence (`\\`, `\%`, `\&`, etc.) — preserve verbatim
      mdOut += ch + next;
      procOut += ch + next;
      i += 2;
      continue;
    }

    if (ch !== '$') {
      mdOut += ch;
      procOut += ch;
      i += 1;
      continue;
    }

    // 2. Display math `$$ ... $$`
    if (segment[i + 1] === '$') {
      let j = i + 2;
      let closePos = -1;
      while (j < segment.length - 1) {
        if (segment[j] === '\\') {
          j += 2;
          continue;
        }
        if (segment[j] === '$' && segment[j + 1] === '$') {
          closePos = j;
          break;
        }
        j += 1;
      }

      if (closePos !== -1) {
        const expr = segment.slice(i + 2, closePos);
        pushMathToken(expr, true, '$$', '$$');
        i = closePos + 2;
        continue;
      }

      // Unclosed display `$$` delimiter
      warnings.push('Unclosed display math delimiter ($$).');
      mdOut += LITERAL_DOLLAR_TOKEN + LITERAL_DOLLAR_TOKEN;
      procOut += '\\$\\$';
      i += 2;
      continue;
    }

    // 3. Strict Pandoc/GFM inline math `$ ... $`
    const tail = segment.slice(i + 1);

    // Reject immediately if preceded by currency prefix (`US$50`, `USD$100`)
    if (CURRENCY_PREFIX_RE.test(procOut)) {
      i = emitCurrencyDollar(i + 1);
      continue;
    }

    // Reject immediately if next char is whitespace or end-of-string (`$ 20`, trailing `$`)
    if (i + 1 >= segment.length || /\s/.test(segment[i + 1])) {
      i = emitCurrencyDollar(i + 1);
      continue;
    }

    // Reject immediately if next char is a digit and matches a standalone currency literal
    if (/\d/.test(segment[i + 1]) && STANDALONE_CURRENCY_LITERAL_RE.test(segment.slice(i))) {
      i = emitCurrencyDollar(i + 1);
      continue;
    }

    // Scan forward strictly within the same paragraph (and same line/table cell) for a valid closing `$`
    const onTableRow = isOnMarkdownTableRow(segment, i);
    let j = i + 1;
    let foundClose = -1;
    let isAdjacentCollision = false;

    while (j < segment.length) {
      const c = segment[j];

      // Abort at paragraph break or newline (inline `$...$` must not span paragraphs/lines)
      if (c === '\n' || c === '\r') {
        break;
      }

      // On Markdown GFM table rows, never cross an unescaped cell pipe `|`
      if (onTableRow && c === '|') {
        break;
      }

      // Preserve escaped chars (`\$`, `\\`, `\{`) inside candidate math mode
      if (c === '\\' && j + 1 < segment.length) {
        j += 2;
        continue;
      }

      if (c === '$') {
        const prevChar = segment[j - 1];
        const nextChar = segment[j + 1];
        const inner = segment.slice(i + 1, j);

        // Detect adjacent inline math `$A$$B$` (`$$` mid-line where next char after `$$` is non-whitespace)
        if (nextChar === '$') {
          const afterDouble = segment[j + 2];
          if (
            afterDouble !== undefined &&
            !/\s/.test(afterDouble) &&
            !/\s/.test(prevChar) &&
            isLikelyInlineMath(inner, ' ')
          ) {
            foundClose = j;
            isAdjacentCollision = true;
            break;
          }
          // Otherwise we hit an unrelated display `$$` -> stop scanning for single `$`
          break;
        }

        // Candidate closing `$` must NOT be preceded by whitespace and NOT followed by a digit
        if (!/\s/.test(prevChar) && !(nextChar !== undefined && /\d/.test(nextChar))) {
          if (isLikelyInlineMath(inner, nextChar)) {
            foundClose = j;
            break;
          }
        }

        // Rejected candidate `$` (e.g. prose or currency between two `$`) — stop at first `$` so we don't bridge wildly
        break;
      }

      j += 1;
    }

    if (foundClose !== -1) {
      const expr = segment.slice(i + 1, foundClose);
      pushMathToken(expr, false, '$', '$');

      if (isAdjacentCollision) {
        // Emit separating space between `$A$` and `$B$` and advance to the second `$` of `$$`
        mdOut += ' ';
        procOut += ' ';
        i = foundClose + 1;
      } else {
        i = foundClose + 1;
      }
      continue;
    }

    // No valid closing `$` found -> treat opening `$` as literal currency/escaped dollar
    // Push an unclosed-delimiter warning ONLY if remaining text looks like unclosed math (not currency)
    if (!CURRENCY_AFTER_DOLLAR_RE.test(tail)) {
      const lineEnd = segment.indexOf('\n', i + 1);
      const restOfLine = segment.slice(i + 1, lineEnd === -1 ? segment.length : lineEnd);
      if (/[\\=^_]/.test(restOfLine) || !/^\d/.test(tail)) {
        warnings.push('Unclosed inline math delimiter ($).');
      }
    }
    i = emitCurrencyDollar(i + 1);
  }

  return { markdown: mdOut, processed: procOut };
}

/**
 * Full 3-phase document tokenizer used by `MarkdownMath`:
 *   Phase 1: Deterministic LaTeX table extraction (`%%LATEX_TABLE_N%%`)
 *   Phase 2: Character-level math & currency scanner (`%%MATH_*%%`, `%%LITERAL_DOLLAR%%`)
 *   Phase 3: Per-expression safe KaTeX compilation (`renderKatexSafe`)
 */
export function tokenizeMathDocument(raw: string | null | undefined): TokenizedMathDocument {
  if (!raw) {
    return { markdown: '', processed: '', mathTokens: [], tables: [], warnings: [] };
  }

  // Phase 1: Extract `\begin{table}` / `\begin{tabular}` blocks before Markdown parsing
  const { textWithPlaceholders, tables } = extractAndConvertLatexTables(raw);

  const mathTokens: MathToken[] = [];
  const warnings: string[] = [];

  // Phase 2 & 3: Scan outside fenced code blocks & inline code spans
  let markdown = '';
  let processed = '';
  let lastIndex = 0;

  CODE_SPAN_OR_FENCE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CODE_SPAN_OR_FENCE_RE.exec(textWithPlaceholders)) !== null) {
    if (match.index > lastIndex) {
      const scanned = scanNonCodeSegment(
        textWithPlaceholders.slice(lastIndex, match.index),
        mathTokens,
        warnings
      );
      markdown += scanned.markdown;
      processed += scanned.processed;
    }
    markdown += match[0];
    processed += match[0];
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < textWithPlaceholders.length) {
    const scanned = scanNonCodeSegment(
      textWithPlaceholders.slice(lastIndex),
      mathTokens,
      warnings
    );
    markdown += scanned.markdown;
    processed += scanned.processed;
  }

  // Also collect syntax warnings from any extracted LaTeX table captions and cells
  for (const tbl of tables) {
    if (tbl.caption) {
      scanNonCodeSegment(tbl.caption, [], warnings);
    }
    for (const h of tbl.headers) {
      scanNonCodeSegment(h, [], warnings);
    }
    for (const row of tbl.rows) {
      for (const cell of row) {
        scanNonCodeSegment(cell, [], warnings);
      }
    }
  }

  return { markdown, processed, mathTokens, tables, warnings };
}

/**
 * Main pre-processing entry point used by editors (`MathWarningBanner`) and unit tests.
 */
export function preprocessMathText(raw: string | null | undefined): MathPreprocessResult {
  const doc = tokenizeMathDocument(raw);
  return {
    processed: doc.processed,
    warnings: doc.warnings,
    tables: doc.tables,
  };
}

/**
 * Converts LaTeX `\(...\)` and `\[...\]` delimiters outside code spans/fences
 * into `$...$` and `$$...$$` for any downstream Markdown-only consumer.
 */
export function normalizeLatexDelimitersForMarkdown(text: string): string {
  if (!text || (!text.includes('\\(') && !text.includes('\\['))) return text;
  const re =
    /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\))/g;
  return text.replace(
    re,
    (full, _group, displayExpr: string | undefined, inlineExpr: string | undefined) => {
      if (full.startsWith('```') || full.startsWith('~~~') || full.startsWith('`')) {
        return full;
      }
      if (displayExpr !== undefined) {
        const inner = displayExpr.trim();
        return inner ? `\n\n$$\n${inner}\n$$\n\n` : '';
      }
      if (inlineExpr !== undefined) {
        const inner = inlineExpr.trim();
        return inner ? `$${inner}$` : '';
      }
      return full;
    }
  );
}
