/**
 * Currency-safe LaTeX & Markdown pre-processor.
 *
 * Prevents currency dollar signs (e.g. `$250.000`, `$15`, `$5.750.000`, `$12,50`,
 * `$10M`, `$2.5B`, `US$50`, `$ 20`) and multi-word prose spanning two `$` tokens
 * from being misinterpreted by `remark-math` as inline KaTeX equations, while
 * preserving real inline math (`$P = 100 - 2Q$`, `$\varepsilon_d = ...$`) and
 * display math (`$$...$$`, `\[...\]`, `\(...\)`).
 */

const CURRENCY_PREFIX_RE = /(?:US|USD|AU|AUD|CA|CAD|HK|HKD|SG|SGD|NZ|NZD)$/;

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
  // (Still allows `$f(x, y)$` or `$x, y, z$` because single-letter variables are excluded)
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
      // Skip `$$` (display delimiter should not close inline `$`)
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
 * prose `$` signs as `\$` while leaving genuine inline `$...$` equations intact.
 */
function processPlainSegment(segment: string): string {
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

    // Check explicit currency prefix immediately before `$` (e.g. `US$50`, `USD$100`)
    if (CURRENCY_PREFIX_RE.test(out)) {
      out += '\\$';
      i += 1;
      continue;
    }

    // Check `$ 20` (dollar sign followed by space and digits -> always currency)
    if (/^\s+\d/.test(segment.slice(i + 1))) {
      out += '\\$';
      i += 1;
      continue;
    }

    // Look for a same-line closing single `$`
    const closeIdx = findClosingSingleDollar(segment, i);
    if (closeIdx === -1) {
      // Unpaired `$` (e.g. single currency amount `$250.000` in a paragraph) -> escape safely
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
 * Main entry point: safely pre-processes Markdown + LaTeX text before passing
 * to `react-markdown` + `remark-math` + `rehype-katex`.
 */
export function preprocessMathText(raw: string | null | undefined): string {
  if (!raw) return '';
  if (!raw.includes('$')) return raw;

  let result = '';
  let lastIndex = 0;

  PROTECTED_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PROTECTED_TOKEN_RE.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      result += processPlainSegment(raw.slice(lastIndex, match.index));
    }
    // Keep protected code/display-math token completely untouched
    result += match[0];
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < raw.length) {
    result += processPlainSegment(raw.slice(lastIndex));
  }

  return result;
}
