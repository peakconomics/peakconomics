/**
 * Deterministic pre-Markdown LaTeX table parser (`\begin{table}` / `\begin{tabular}`).
 *
 * Runs BEFORE Markdown parsing so CommonMark never collapses `\\` row breaks into `\`
 * or corrupts unescaped `&` / escaped `\&` cells.
 */

export interface ParsedLatexTable {
  index: number;
  caption: string | null;
  headers: string[];
  rows: string[][];
}

export interface LatexTableExtractResult {
  textWithPlaceholders: string;
  tables: ParsedLatexTable[];
}

const CODE_FENCE_OR_INLINE_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;
const ESCAPED_AMP_SENTINEL = '\uE001LATEX_AMP\uE001';

/**
 * Reads a balanced `{...}` group starting at `openBraceIdx` (where `str[openBraceIdx] === '{'`).
 * Returns `{ content, endIdx }` where `endIdx` is the index immediately after the matching `}`,
 * or `null` if unbalanced.
 */
function readBalancedBraces(
  str: string,
  openBraceIdx: number
): { content: string; endIdx: number } | null {
  if (str[openBraceIdx] !== '{') return null;
  let depth = 0;
  let i = openBraceIdx;
  while (i < str.length) {
    if (str[i] === '\\' && i + 1 < str.length) {
      i += 2;
      continue;
    }
    if (str[i] === '{') {
      depth += 1;
    } else if (str[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return {
          content: str.slice(openBraceIdx + 1, i),
          endIdx: i + 1,
        };
      }
    }
    i += 1;
  }
  return null;
}

/**
 * Finds and extracts the first `\cmd{...}` occurrence (with balanced nested braces),
 * returning both the extracted inner text and the string with that command removed.
 */
function extractLatexCommandArg(
  input: string,
  commandName: string
): { value: string | null; rest: string } {
  const token = `\\${commandName}`;
  let idx = 0;
  while (idx < input.length) {
    const found = input.indexOf(token, idx);
    if (found === -1) break;
    const afterCmd = found + token.length;
    // Ensure command boundary (next char is not a letter)
    if (afterCmd < input.length && /[A-Za-z]/.test(input[afterCmd])) {
      idx = afterCmd;
      continue;
    }
    let braceStart = afterCmd;
    while (braceStart < input.length && /\s/.test(input[braceStart])) braceStart += 1;
    if (input[braceStart] === '{') {
      const group = readBalancedBraces(input, braceStart);
      if (group) {
        return {
          value: group.content.trim(),
          rest: input.slice(0, found) + input.slice(group.endIdx),
        };
      }
    }
    idx = afterCmd;
  }
  return { value: null, rest: input };
}

/**
 * Strips all occurrences of `\cmd{...}` (with balanced braces), such as `\label{...}` or `\cline{...}`.
 */
function stripLatexCommandWithArg(input: string, commandName: string): string {
  let current = input;
  for (let guard = 0; guard < 64; guard += 1) {
    const { value, rest } = extractLatexCommandArg(current, commandName);
    if (value === null) break;
    current = rest;
  }
  return current;
}

/**
 * Replaces `\textbf{...}`, `\textit{...}`, and `\emph{...}` outside `$...$` math spans
 * with Markdown `**...**` and `*...*` while preserving math intact.
 */
function convertInlineFormattingOutsideMath(cell: string): string {
  let out = '';
  let i = 0;
  let inMath = false;

  while (i < cell.length) {
    // Track inline `$...$` (skipping `\$`)
    if (cell[i] === '\\' && cell[i + 1] === '$') {
      out += '\\$';
      i += 2;
      continue;
    }
    if (cell[i] === '$') {
      inMath = !inMath;
      out += '$';
      i += 1;
      continue;
    }

    if (!inMath && cell[i] === '\\') {
      const formats: Array<{ cmd: string; wrap: string }> = [
        { cmd: '\\textbf', wrap: '**' },
        { cmd: '\\textit', wrap: '*' },
        { cmd: '\\emph', wrap: '*' },
      ];
      let matched = false;
      for (const fmt of formats) {
        if (
          cell.startsWith(fmt.cmd, i) &&
          !(i + fmt.cmd.length < cell.length && /[A-Za-z]/.test(cell[i + fmt.cmd.length]))
        ) {
          let bracePos = i + fmt.cmd.length;
          while (bracePos < cell.length && /\s/.test(cell[bracePos])) bracePos += 1;
          if (cell[bracePos] === '{') {
            const group = readBalancedBraces(cell, bracePos);
            if (group) {
              const innerConverted = convertInlineFormattingOutsideMath(group.content);
              out += `${fmt.wrap}${innerConverted}${fmt.wrap}`;
              i = group.endIdx;
              matched = true;
              break;
            }
          }
        }
      }
      if (matched) continue;
    }

    out += cell[i];
    i += 1;
  }

  return out;
}

/**
 * Strips horizontal rule commands (`\hline`, `\toprule`, `\midrule`, `\bottomrule`, `\cline{...}`)
 * from a row fragment.
 */
function stripRuleCommands(row: string): string {
  let cleaned = stripLatexCommandWithArg(row, 'cline');
  cleaned = cleaned.replace(/\\(?:hline|toprule|midrule|bottomrule)(?![A-Za-z])/g, '');
  return cleaned.trim();
}

/**
 * Splits a `\begin{tabular}{...} ... \end{tabular}` inner body into raw row strings
 * along with metadata indicating whether the row was followed by a rule (`\hline`/`\midrule`).
 */
function splitTabularRows(body: string): Array<{ raw: string; followedByRule: boolean }> {
  const rows: Array<{ raw: string; followedByRule: boolean }> = [];
  let current = '';
  let i = 0;

  const pushRow = (chunk: string, followedByRule: boolean) => {
    const trimmed = chunk.trim();
    if (!trimmed) return;
    rows.push({ raw: trimmed, followedByRule });
  };

  while (i < body.length) {
    // Match `\\` (standard LaTeX row break, optional `[spacing]`)
    if (body[i] === '\\' && body[i + 1] === '\\') {
      let nextIdx = i + 2;
      // Optional row spacing e.g. `\\[4pt]`
      const wsStart = nextIdx;
      while (nextIdx < body.length && (body[nextIdx] === ' ' || body[nextIdx] === '\t')) {
        nextIdx += 1;
      }
      if (body[nextIdx] === '[') {
        const closeBracket = body.indexOf(']', nextIdx + 1);
        if (closeBracket !== -1) {
          nextIdx = closeBracket + 1;
        } else {
          nextIdx = wsStart;
        }
      } else {
        nextIdx = wsStart;
      }

      const lookAhead = body.slice(nextIdx, nextIdx + 64);
      const followedByRule = /^\s*\\(?:hline|midrule|bottomrule|cline\b)/.test(lookAhead);
      pushRow(current, followedByRule);
      current = '';
      i = nextIdx;
      continue;
    }

    // Tolerate a single trailing `\` ONLY when immediately followed by `\s*\hline` or newline before next row
    if (body[i] === '\\' && body[i + 1] !== '\\') {
      const afterSlash = body.slice(i + 1);
      const isSingleBreakBeforeRule = /^[ \t]+\\(?:hline|midrule|bottomrule)\b/.test(afterSlash);
      const isSingleBreakBeforeNewline = /^[ \t]*\r?\n/.test(afterSlash);
      if (isSingleBreakBeforeRule || isSingleBreakBeforeNewline) {
        const followedByRule =
          isSingleBreakBeforeRule ||
          /^[ \t]*\r?\n[ \t]*\\(?:hline|midrule|bottomrule|cline\b)/.test(afterSlash);
        pushRow(current, followedByRule);
        current = '';
        i += 1;
        continue;
      }
    }

    current += body[i];
    i += 1;
  }

  pushRow(current, false);
  return rows;
}

/**
 * Splits a single tabular row into cells on unescaped `&` (protecting `\&` -> literal `&`).
 */
function splitRowCells(rowText: string): string[] {
  const protectedRow = rowText.replace(/\\&/g, ESCAPED_AMP_SENTINEL);
  const cells: string[] = [];
  let buf = '';

  for (let i = 0; i < protectedRow.length; i += 1) {
    if (protectedRow[i] === '&') {
      cells.push(buf);
      buf = '';
      continue;
    }
    buf += protectedRow[i];
  }
  cells.push(buf);

  return cells.map((c) => {
    const restored = c.replace(new RegExp(ESCAPED_AMP_SENTINEL, 'g'), '&').trim();
    return convertInlineFormattingOutsideMath(restored).trim();
  });
}

function parseTabularBlock(
  tabularBlock: string,
  caption: string | null,
  index: number
): ParsedLatexTable | null {
  const beginTag = '\\begin{tabular}';
  const beginIdx = tabularBlock.indexOf(beginTag);
  const endIdx = tabularBlock.lastIndexOf('\\end{tabular}');
  if (beginIdx === -1 || endIdx === -1 || endIdx <= beginIdx) return null;

  let cursor = beginIdx + beginTag.length;
  // Optional vertical alignment bracket e.g. `[t]`
  while (cursor < endIdx && /\s/.test(tabularBlock[cursor])) cursor += 1;
  if (tabularBlock[cursor] === '[') {
    const closeBracket = tabularBlock.indexOf(']', cursor + 1);
    if (closeBracket !== -1 && closeBracket < endIdx) {
      cursor = closeBracket + 1;
    }
  }
  while (cursor < endIdx && /\s/.test(tabularBlock[cursor])) cursor += 1;

  // Consume balanced `{colSpec}` (supports nested braces like `{p{3.4cm}p{5.2cm}p{5.0cm}}`)
  if (tabularBlock[cursor] === '{') {
    const colSpec = readBalancedBraces(tabularBlock, cursor);
    if (colSpec && colSpec.endIdx <= endIdx) {
      cursor = colSpec.endIdx;
    }
  }

  const innerBody = tabularBlock.slice(cursor, endIdx);
  const rawRows = splitTabularRows(innerBody);

  const parsedRows: Array<{ cells: string[]; hasBold: boolean; followedByRule: boolean }> = [];
  for (const r of rawRows) {
    const hadBold = /\\textbf\s*\{/.test(r.raw);
    const cleaned = stripRuleCommands(r.raw);
    if (!cleaned) continue;
    const cells = splitRowCells(cleaned);
    if (cells.length === 0 || cells.every((c) => c === '')) continue;
    parsedRows.push({
      cells,
      hasBold: hadBold,
      followedByRule: r.followedByRule,
    });
  }

  if (parsedRows.length === 0) return null;

  const first = parsedRows[0];
  const treatFirstAsHeader = first.hasBold || first.followedByRule;

  const headers = treatFirstAsHeader ? first.cells : [];
  const dataRows = (treatFirstAsHeader ? parsedRows.slice(1) : parsedRows).map((r) => r.cells);

  const cleanCaption = caption ? convertInlineFormattingOutsideMath(caption).trim() : null;

  return {
    index,
    caption: cleanCaption && cleanCaption.length > 0 ? cleanCaption : null,
    headers,
    rows: dataRows,
  };
}

function processNonCodeChunk(
  chunk: string,
  tables: ParsedLatexTable[]
): string {
  if (!chunk.includes('\\begin{table}') && !chunk.includes('\\begin{tabular}')) {
    return chunk;
  }

  let out = '';
  let i = 0;

  while (i < chunk.length) {
    const tableIdx = chunk.indexOf('\\begin{table}', i);
    const tabularIdx = chunk.indexOf('\\begin{tabular}', i);

    if (tableIdx === -1 && tabularIdx === -1) {
      out += chunk.slice(i);
      break;
    }

    const useTableEnv =
      tableIdx !== -1 && (tabularIdx === -1 || tableIdx <= tabularIdx);

    if (useTableEnv) {
      out += chunk.slice(i, tableIdx);
      const endTag = '\\end{table}';
      const endPos = chunk.indexOf(endTag, tableIdx);
      if (endPos === -1) {
        out += chunk.slice(tableIdx);
        break;
      }

      const fullBlock = chunk.slice(tableIdx, endPos + endTag.length);
      let working = fullBlock;
      const captionExtract = extractLatexCommandArg(working, 'caption');
      working = captionExtract.rest;
      working = stripLatexCommandWithArg(working, 'label');
      working = working.replace(/\\centering(?![A-Za-z])/g, '');

      const parsed = parseTabularBlock(working, captionExtract.value, tables.length);
      if (parsed) {
        const idx = tables.length;
        tables.push(parsed);
        out += `\n\n%%LATEX_TABLE_${idx}%%\n\n`;
      } else {
        out += fullBlock;
      }
      i = endPos + endTag.length;
    } else {
      out += chunk.slice(i, tabularIdx);
      const endTag = '\\end{tabular}';
      const endPos = chunk.indexOf(endTag, tabularIdx);
      if (endPos === -1) {
        out += chunk.slice(tabularIdx);
        break;
      }

      const fullBlock = chunk.slice(tabularIdx, endPos + endTag.length);
      const parsed = parseTabularBlock(fullBlock, null, tables.length);
      if (parsed) {
        const idx = tables.length;
        tables.push(parsed);
        out += `\n\n%%LATEX_TABLE_${idx}%%\n\n`;
      } else {
        out += fullBlock;
      }
      i = endPos + endTag.length;
    }
  }

  return out;
}

/**
 * Extracts `\begin{table}...\end{table}` and standalone `\begin{tabular}...\end{tabular}`
 * blocks outside code spans/fences, converting them into structured `ParsedLatexTable` objects
 * and replacing each block with `\n\n%%LATEX_TABLE_${index}%%\n\n`.
 */
export function extractAndConvertLatexTables(raw: string): LatexTableExtractResult {
  if (!raw || (!raw.includes('\\begin{table}') && !raw.includes('\\begin{tabular}'))) {
    return { textWithPlaceholders: raw ?? '', tables: [] };
  }

  const tables: ParsedLatexTable[] = [];
  let result = '';
  let lastIndex = 0;

  CODE_FENCE_OR_INLINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CODE_FENCE_OR_INLINE_RE.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      result += processNonCodeChunk(raw.slice(lastIndex, match.index), tables);
    }
    result += match[0];
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < raw.length) {
    result += processNonCodeChunk(raw.slice(lastIndex), tables);
  }

  return { textWithPlaceholders: result, tables };
}
