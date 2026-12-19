/**
 * Currency-safe, collision-safe, and malformed-safe LaTeX & Markdown pre-processor
 * plus whitespace-guaranteed formula insertion helper (`insertMathSnippet`).
 *
 * Processing sequence in `preprocessMathText`:
 *   1. Adjacent inline math separation (`$A$$B$` -> `$A$ $B$`) while preserving genuine `$$...$$` blocks.
 *   2. Unclosed display `$$` delimiter guard (escapes final unpaired `$$` and emits a warning).
 *   3. Currency protection (`$50`, `$100`, `$250.000`, `$12,50`, `$10M`, `US$50`, `$ 20`) + prose guard.
 *   4. Unclosed single `$` delimiter guard (escapes final unpaired math `$` and emits a warning).
 *   5. Per-expression KaTeX syntax validation via `katex.renderToString(..., { throwOnError: true })`
 *      so malformed LaTeX surfaces a clean warning for editors and renders a single inline fallback
 *      `<code class="math-error-fallback ...">` with zero duplicated output.
 */

import katex from 'katex';

const CURRENCY_PREFIX_RE = /(?:US|USD|AU|AUD|CA|CAD|HK|HKD|SG|SGD|NZ|NZD)$/;
const CURRENCY_AFTER_DOLLAR_RE = /^\d[\d.,]*(?:\s?[KMBTkmb])?(?:$|[\s,.;:!?)\]\-–—])/;

export interface MathPreprocessResult {
  processed: string;
  warnings: string[];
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
 * Strip LaTeX commands and `\text{...}`-style text blocks so prose heuristics
 * only inspect raw un-commanded words.
 */
function stripLatexCommands(inner: string): string {
  return inner
    .replace(/\\(?:text|textrm|textbf|textit|mathrm|mathbf|mathit|mathsf|mathtt|operatorname|mbox)\s*\{[^{}]*\}/g, ' ')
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

  // Reject leading/trailing whitespace (standard Pandoc/TeX inline-math boundary rule;
  // also cleanly catches `"harga $15 dan $Q = 2P$"` where candidate inner is `"15 dan "`)
  if (/^\s/.test(inner) || /\s$/.test(inner)) return false;

  // If the closing `$` is immediately followed by a digit (e.g. `"$10-$20"` or `"$250.000 ... $15"`),
  // that closing `$` is actually an opening currency sign!
  if (charAfterClose && /^\d/.test(charAfterClose)) return false;

  const hasLatexCommand = /\\[a-zA-Z]+/.test(inner);
  const hasMathOperator = /[=<>+\-*/^_|~∑∫√±×÷≤≥≠≈∈∉⊂⊃∪∩]/.test(inner);

  // Overly long single-dollar span without explicit LaTeX commands is almost certainly prose
  if (inner.length > 140 && !hasLatexCommand) return false;

  const plain = stripLatexCommands(inner);

  // Sentence-style punctuation followed by a multi-letter word inside `$...$` indicates prose
  if (/[.!?;]\s+[A-Za-z]/.test(plain)) return false;
  if (/,\s+[A-Za-z]{2,}/.test(plain)) return false;

  // Currency number followed by space and a plain alphabetic word (e.g. `15 per`, `250.000 dengan`)
  if (/^\d[\d.,]*(?:\s?[KMBTkmb])?\s+[A-Za-z]{2,}/.test(plain)) return false;

  // 3 or more consecutive alphabetic words (>=2 chars each) outside LaTeX commands -> prose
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
 * Separates accidental mid-line adjacent inline math `$A$$B$` into `$A$ $B$`
 * (repeatedly for chains like `$A$$B$$C$`) while preserving genuine `$$...$$`
 * display math blocks and code blocks/spans untouched.
 */
function separateAdjacentInlineMathOnLine(line: string): string {
  if (!line.includes('$$')) return line;

  let current = line;
  // Loop until fixed point (handles `$A$$B$$C$` chains cleanly)
  for (let pass = 0; pass < 12; pass += 1) {
    let out = '';
    let i = 0;
    let changed = false;
    let inDisplay = false;

    while (i < current.length) {
      const ch = current[i];

      if (ch === '\\' && i + 1 < current.length) {
        out += current[i] + current[i + 1];
        i += 2;
        continue;
      }

      // Genuine `$$` encountered outside an open inline `$` toggles display mode
      if (ch === '$' && current[i + 1] === '$') {
        inDisplay = !inDisplay;
        out += '$$';
        i += 2;
        continue;
      }

      if (ch === '$' && !inDisplay) {
        // Scan forward on this line to see if we hit a mid-line `$$` before a single `$`
        let j = i + 1;
        let hitCollision = -1;
        let hitSingleClose = -1;

        while (j < current.length) {
          if (current[j] === '\\') {
            j += 2;
            continue;
          }
          if (current[j] === '$') {
            if (current[j + 1] === '$') {
              hitCollision = j;
              break;
            }
            hitSingleClose = j;
            break;
          }
          j += 1;
        }

        if (hitCollision !== -1) {
          const leftInner = current.slice(i + 1, hitCollision);
          // Check right side after `$$`: must contain non-empty inline math closed by a `$`
          let k = hitCollision + 2;
          let rightClose = -1;
          while (k < current.length) {
            if (current[k] === '\\') {
              k += 2;
              continue;
            }
            if (current[k] === '$') {
              rightClose = k;
              break;
            }
            k += 1;
          }

          const rightInner = rightClose !== -1 ? current.slice(hitCollision + 2, rightClose) : '';
          if (
            leftInner.length > 0 &&
            rightInner.length > 0 &&
            isLikelyInlineMath(leftInner, ' ') &&
            isLikelyInlineMath(rightInner, current[rightClose + 1] === '$' ? ' ' : current[rightClose + 1])
          ) {
            // Split the colliding `$$` into `$ $`
            out += `$${leftInner}$ `;
            i = hitCollision + 1; // point to the second `$` of `$$` as the opener of the next expression
            changed = true;
            continue;
          }
        }

        if (hitSingleClose !== -1) {
          const inner = current.slice(i + 1, hitSingleClose);
          if (isLikelyInlineMath(inner, current[hitSingleClose + 1])) {
            out += current.slice(i, hitSingleClose + 1);
            i = hitSingleClose + 1;
            continue;
          }
        }
      }

      out += ch;
      i += 1;
    }

    current = out;
    if (!changed) break;
  }

  return current;
}

const CODE_ONLY_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;

function separateAdjacentInlineOutsideCode(raw: string): string {
  if (!raw.includes('$$')) return raw;

  let result = '';
  let lastIndex = 0;
  CODE_ONLY_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = CODE_ONLY_RE.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      result += raw
        .slice(lastIndex, match.index)
        .split('\n')
        .map(separateAdjacentInlineMathOnLine)
        .join('\n');
    }
    result += match[0];
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < raw.length) {
    result += raw
      .slice(lastIndex)
      .split('\n')
      .map(separateAdjacentInlineMathOnLine)
      .join('\n');
  }

  return result;
}

/**
 * Counts unescaped `$$` tokens outside code spans/fences; if odd, escapes the
 * final unpaired `$$` as `\$\$` and pushes a diagnostic warning.
 */
function guardUnclosedDisplayDelimiters(raw: string, warnings: string[]): string {
  if (!raw.includes('$$')) return raw;

  const positions: number[] = [];
  let i = 0;

  // Collect all code ranges to skip
  const codeRanges: Array<[number, number]> = [];
  CODE_ONLY_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CODE_ONLY_RE.exec(raw)) !== null) {
    codeRanges.push([m.index, m.index + m[0].length]);
  }

  const inCodeRange = (idx: number): number => {
    for (const [s, e] of codeRanges) {
      if (idx >= s && idx < e) return e;
    }
    return -1;
  };

  while (i < raw.length) {
    const skipTo = inCodeRange(i);
    if (skipTo !== -1) {
      i = skipTo;
      continue;
    }
    if (raw[i] === '\\' && i + 1 < raw.length) {
      i += 2;
      continue;
    }
    if (raw[i] === '$' && raw[i + 1] === '$') {
      positions.push(i);
      i += 2;
      continue;
    }
    i += 1;
  }

  if (positions.length % 2 === 1) {
    const lastPos = positions[positions.length - 1];
    warnings.push('Unclosed display math delimiter ($$).');
    return `${raw.slice(0, lastPos)}\\$\\$${raw.slice(lastPos + 2)}`;
  }

  return raw;
}

/**
 * Find the matching unescaped single `$` closing delimiter on the same line,
 * skipping `\$` escapes and `$$` display math delimiters.
 */
function findClosingSingleDollar(segment: string, openIdx: number): number {
  let i = openIdx + 1;
  while (i < segment.length) {
    const ch = segment[i];
    if (ch === '\n' || ch === '\r') return -1;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '$') {
      if (segment[i + 1] === '$') {
        return -1;
      }
      return i;
    }
    i += 1;
  }
  return -1;
}

/**
 * Processes a plain Markdown text segment (already stripped of fenced code,
 * inline code, `$$...$$`, `\[...\]`, and `\(...\)`) and escapes currency or
 * prose `$` signs as `\$` while leaving genuine inline `$...$` equations intact
 * and emitting a warning when an unclosed inline math `$` is encountered.
 */
function processPlainSegment(segment: string, warnings: string[]): string {
  if (!segment.includes('$')) return segment;

  let out = '';
  let i = 0;

  while (i < segment.length) {
    const ch = segment[i];

    // Preserve already-escaped characters (including `\$`) verbatim
    if (ch === '\\' && i + 1 < segment.length) {
      out += segment[i] + segment[i + 1];
      i += 2;
      continue;
    }

    if (ch !== '$') {
      out += ch;
      i += 1;
      continue;
    }

    // Explicit currency prefix immediately before `$` (e.g. `US$50`, `USD$100`)
    if (CURRENCY_PREFIX_RE.test(out)) {
      out += '\\$';
      i += 1;
      continue;
    }

    const tail = segment.slice(i + 1);

    // `$ 20` (dollar sign followed by space and digits -> always currency)
    if (/^\s+\d/.test(tail)) {
      out += '\\$';
      i += 1;
      continue;
    }

    // Look for a same-line closing single `$`
    const closeIdx = findClosingSingleDollar(segment, i);
    if (closeIdx === -1) {
      // Unpaired `$`: currency amount -> escape silently; otherwise unclosed inline math -> escape + warn
      if (!CURRENCY_AFTER_DOLLAR_RE.test(tail)) {
        warnings.push('Unclosed inline math delimiter ($).');
      }
      out += '\\$';
      i += 1;
      continue;
    }

    const inner = segment.slice(i + 1, closeIdx);
    const charAfterClose = segment[closeIdx + 1];

    if (isLikelyInlineMath(inner, charAfterClose)) {
      // Genuine inline LaTeX math: keep verbatim and jump past closing `$`
      out += segment.slice(i, closeIdx + 1);
      i = closeIdx + 1;
      continue;
    }

    // Not valid inline math -> escape opening `$` as literal currency and keep scanning
    out += '\\$';
    i += 1;
  }

  return out;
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
 * Protected block pattern:
 * 1. Fenced code blocks (```...``` or ~~~...~~~)
 * 2. Inline code spans (`...`)
 * 3. Display math `$$...$$`
 * 4. LaTeX display brackets `\[...\]`
 * 5. LaTeX inline parens `\(...\)`
 */
const PROTECTED_TOKEN_RE =
  /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/g;

/**
 * Scans processed Markdown for math expressions (`$$...$$`, `$...$`, `\[...\]`, `\(...\)`)
 * outside code blocks/spans and validates each with KaTeX so editors surface syntax warnings.
 */
function collectKatexSyntaxWarnings(processed: string, warnings: string[]): void {
  const tokenRe =
    /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|(?<!\\)\$(?!\$)([^\n$]+?)(?<!\\)\$(?!\$))/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(processed)) !== null) {
    const full = match[0];
    if (full.startsWith('```') || full.startsWith('~~~') || full.startsWith('`')) {
      continue;
    }
    let expr = '';
    let displayMode = false;
    if (match[2] !== undefined) {
      expr = match[2];
      displayMode = true;
    } else if (match[3] !== undefined) {
      expr = match[3];
      displayMode = true;
    } else if (match[4] !== undefined) {
      expr = match[4];
      displayMode = false;
    } else if (match[5] !== undefined) {
      expr = match[5];
      displayMode = false;
    }
    if (!expr.trim()) continue;
    const res = renderKatexSafe(expr, displayMode);
    if (!res.ok && res.error) {
      warnings.push(`Invalid LaTeX syntax: ${expr.trim()}`);
    }
  }
}

/**
 * Main entry point: safely pre-processes Markdown + LaTeX text and returns both
 * the sanitized `processed` text and any syntax `warnings` for editor diagnostics.
 */
export function preprocessMathText(raw: string | null | undefined): MathPreprocessResult {
  if (!raw) return { processed: '', warnings: [] };
  if (!raw.includes('$') && !raw.includes('\\(') && !raw.includes('\\[')) {
    return { processed: raw, warnings: [] };
  }

  const warnings: string[] = [];

  // 1. Separate accidental mid-line adjacent inline formulas `$A$$B$` -> `$A$ $B$`
  const step1 = separateAdjacentInlineOutsideCode(raw);

  // 2. Guard unclosed `$$` display delimiters across the document
  const step2 = guardUnclosedDisplayDelimiters(step1, warnings);

  // 3. Protect code blocks/spans & paired display/paren math; escape currency & unclosed inline `$`
  let processed = '';
  let lastIndex = 0;

  PROTECTED_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PROTECTED_TOKEN_RE.exec(step2)) !== null) {
    if (match.index > lastIndex) {
      processed += processPlainSegment(step2.slice(lastIndex, match.index), warnings);
    }
    processed += match[0];
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < step2.length) {
    processed += processPlainSegment(step2.slice(lastIndex), warnings);
  }

  // 4. Validate each math expression via KaTeX so malformed formulas produce editor warnings
  collectKatexSyntaxWarnings(processed, warnings);

  return { processed, warnings };
}
