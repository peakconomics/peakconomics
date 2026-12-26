/**
 * Plain-text metadata sanitizer, title formatter, and anti-spoiler privacy guard
 * for Open Graph (`og:*`) and Twitter card previews across Peakconomics.
 */

const CURRENCY_SENTINEL = '\uE000';

/**
 * Extracts a brace-delimited group `{...}` starting at `startIdx`, supporting nested braces.
 */
function readBraceGroup(str: string, startIdx: number): { content: string; endIdx: number } | null {
  if (str[startIdx] !== '{') return null;
  let depth = 0;
  for (let i = startIdx; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\' && i + 1 < str.length) {
      i++;
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return { content: str.slice(startIdx + 1, i), endIdx: i + 1 };
      }
    }
  }
  return null;
}

/** Replaces `\frac{a}{b}` (including nested braces like `\frac{Q_i}{Q_{total}}`) with `a/b`. */
function replaceLatexFractions(input: string): string {
  let text = input;
  let guard = 0;
  while (guard < 25) {
    const idx = text.indexOf('\\frac{');
    if (idx === -1) break;
    guard++;
    const num = readBraceGroup(text, idx + 5);
    if (!num) break;
    const den = readBraceGroup(text, num.endIdx);
    if (!den) break;
    text = text.slice(0, idx) + `${num.content}/${den.content}` + text.slice(den.endIdx);
  }
  return text;
}

/** Replaces `\textbf{x}`, `\textit{x}`, `\text{x}`, `\mathrm{x}` with `x`. */
function unwrapLatexTextCommands(input: string): string {
  let text = input;
  const cmds = ['\\textbf', '\\textit', '\\text', '\\mathrm'];
  let changed = true;
  let guard = 0;
  while (changed && guard < 30) {
    changed = false;
    guard++;
    for (const cmd of cmds) {
      const idx = text.indexOf(`${cmd}{`);
      if (idx === -1) continue;
      const grp = readBraceGroup(text, idx + cmd.length);
      if (!grp) continue;
      text = text.slice(0, idx) + grp.content + text.slice(grp.endIdx);
      changed = true;
    }
  }
  return text;
}

/**
 * Strips Markdown tables, LaTeX tables/commands, math delimiters, images, and formatting
 * into clean plain text truncated cleanly on a word boundary at `<= maxLength` characters.
 */
export function stripMarkdownAndLatex(
  raw: string | null | undefined,
  maxLength = 110
): string {
  if (!raw || typeof raw !== 'string') return '';

  let text = raw;

  // 1. Remove LaTeX table/tabular environments completely
  text = text.replace(/\\begin\{table\*?\}[\s\S]*?\\end\{table\*?\}/gi, ' ');
  text = text.replace(/\\begin\{tabular\*?\}[\s\S]*?\\end\{tabular\*?\}/gi, ' ');

  // 2. Remove fenced code blocks
  text = text.replace(/```[\s\S]*?```/g, ' ');

  // 3. Remove Markdown images ![alt](url)
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');

  // 4. Convert Markdown links [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');

  // 5. Remove heading `#` prefixes and blockquote `>` markers at line starts
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  text = text.replace(/^\s{0,3}>\s?/gm, '');

  // 6. Preserve escaped currency `\$` as literal `$` via sentinel before stripping `$`/`$$` math delimiters
  text = text.replace(/\\\$/g, CURRENCY_SENTINEL);

  // 7. Convert `\frac{a}{b}` -> `a/b` and unwrap `\textbf`/`\textit`/`\text`/`\mathrm`
  text = replaceLatexFractions(text);
  text = unwrapLatexTextCommands(text);

  // 8. Strip remaining LaTeX commands (`\alpha`, `\left`, `\times`, etc.)
  text = text.replace(/\\[a-zA-Z]+\*?/g, ' ');

  // 9. Strip `$` / `$$` math delimiters and `{}` braces
  text = text.replace(/\$\$/g, ' ');
  text = text.replace(/\$/g, '');
  text = text.replace(/[{}]/g, '');

  // 10. Strip Markdown bold, italic, and backtick markers
  text = text.replace(/\*\*/g, '');
  text = text.replace(/`/g, '');
  text = text.replace(/\*/g, '');
  text = text.replace(/(^|[\s(])_([^_\n]+)_([\s).,!?;:]|$)/g, '$1$2$3');
  text = text.replace(/(^|\s)_+(?=\s|$)/g, '$1');

  // 11. Restore escaped currency signs
  text = text.replace(new RegExp(CURRENCY_SENTINEL, 'g'), '$');

  // 12. Collapse all whitespace & newlines into single spaces
  text = text.replace(/\s+/g, ' ').trim();

  if (maxLength <= 0) return '';
  if (text.length <= maxLength) return text;
  if (maxLength <= 3) return text.slice(0, maxLength);

  const budget = maxLength - 3;
  const sliced = text.slice(0, budget);
  const lastSpace = sliced.lastIndexOf(' ');
  const boundary = lastSpace >= Math.floor(budget * 0.5) ? sliced.slice(0, lastSpace) : sliced;
  return `${boundary.replace(/[\s,;:-]+$/, '')}...`;
}

/**
 * Builds `${code}: ${title} | Peakconomics` guaranteed to stay `<= maxChars` (default 65).
 */
export function buildProblemMetaTitle(
  code: string,
  title: string,
  maxChars = 65
): string {
  const cleanCode = code.trim();
  const cleanTitle = title.replace(/\s+/g, ' ').trim();
  const suffix = ' | Peakconomics';

  if (!cleanTitle || cleanTitle.toUpperCase() === cleanCode.toUpperCase()) {
    const base = `${cleanCode}${suffix}`;
    return base.length <= maxChars ? base : base.slice(0, maxChars);
  }

  const full = `${cleanCode}: ${cleanTitle}${suffix}`;
  if (full.length <= maxChars) return full;

  const prefix = `${cleanCode}: `;
  const availForTitle = maxChars - prefix.length - suffix.length;
  if (availForTitle <= 4) {
    return `${cleanCode}${suffix}`.slice(0, maxChars);
  }

  const budget = availForTitle - 3;
  const sliced = cleanTitle.slice(0, budget);
  const lastSpace = sliced.lastIndexOf(' ');
  const trimmedTitle = (
    lastSpace >= Math.floor(budget * 0.5) ? sliced.slice(0, lastSpace) : sliced
  ).replace(/[\s,;:-]+$/, '');

  return `${prefix}${trimmedTitle}...${suffix}`;
}

/**
 * Anti-spoiler guard: returns `true` for private contest-only, draft, removed,
 * or unreleased `CNT-` problems so titles/statements never leak into OG metadata.
 */
export function isPrivateOrUnreleasedProblem(row: {
  visibility?: string | null;
  status?: string | null;
  code?: string | null;
  is_contest_only?: boolean | null;
  is_released?: boolean | null;
}): boolean {
  if (!row) return true;
  if (row.visibility === 'contest_only') return true;
  if (row.status !== 'published') return true;
  if (row.is_contest_only === true && row.is_released !== true) return true;
  if (typeof row.code === 'string') {
    const upper = row.code.trim().toUpperCase();
    if (/^(?:PKC|PKO)-CNT-/.test(upper)) return true;
    if (upper.startsWith('CNT-') && row.is_released !== true && row.visibility !== 'public') {
      return true;
    }
  }
  return false;
}

export function formatMetaProblemFormat(
  problemFormat: string | null | undefined,
  questionFormat: string | null | undefined
): string {
  if (problemFormat === 'ESSAY') return 'Essay';
  switch (questionFormat) {
    case 'sebab_akibat':
      return 'Cause & Effect';
    case 'kompleks_1234':
      return 'Multi-Statement';
    case 'kompleks_bs':
      return 'True / False';
    default:
      return 'Multiple Choice';
  }
}

export function buildJournalMetaTitle(title: string, maxChars = 65): string {
  const cleanTitle = title.replace(/\s+/g, ' ').trim();
  const suffix = ' | Peakconomics Journal';
  if (!cleanTitle) return 'Journal Article | Peakconomics';
  const full = `${cleanTitle}${suffix}`;
  if (full.length <= maxChars) return full;

  const avail = maxChars - suffix.length;
  if (avail <= 6) {
    return `${cleanTitle.slice(0, Math.max(1, maxChars - 3)).trimEnd()}...`;
  }
  const budget = avail - 3;
  const sliced = cleanTitle.slice(0, budget);
  const lastSpace = sliced.lastIndexOf(' ');
  const trimmed = (
    lastSpace >= Math.floor(budget * 0.5) ? sliced.slice(0, lastSpace) : sliced
  ).replace(/[\s,;:-]+$/, '');
  return `${trimmed}...${suffix}`;
}

export function formatMetaDomain(domain: string | null | undefined): string {
  switch (domain) {
    case 'microeconomics':
      return 'Microeconomics';
    case 'macroeconomics':
      return 'Macroeconomics';
    case 'international':
      return 'International Economics';
    case 'financial_literacy':
      return 'Monetary & Finance';
    case 'mathematical_economics':
      return 'Mathematical Economics';
    case 'general':
      return 'General Economics';
    default:
      return 'Economics';
  }
}
