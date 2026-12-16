/**
 * Pure authoring builders, OSN formula templates, 2×2 Game Theory Payoff Matrix
 * serializer/parser, and safe recursive-descent arithmetic evaluator (zero `eval()`).
 */

export interface PayoffPair {
  p1: string;
  p2: string;
}

export interface PayoffMatrixData {
  title?: string;
  player1: string;
  player2: string;
  p1Strategies: [string, string];
  p2Strategies: [string, string];
  /** [row][col]: cells[0][0] = (S1, T1), cells[0][1] = (S1, T2), cells[1][0] = (S2, T1), cells[1][1] = (S2, T2) */
  cells: [[PayoffPair, PayoffPair], [PayoffPair, PayoffPair]];
}

export interface FormulaTemplate {
  id: string;
  labelId: string;
  labelEn: string;
  preview: string;
  snippet: string;
}

export const QUICK_MATH_SYMBOLS = [
  'Δ',
  'ε',
  'π',
  '∑',
  '√',
  '±',
  '×',
  '÷',
  '≤',
  '≥',
  '≠',
  '→',
  '↑',
  '↓',
  '∞',
] as const;

export const QUICK_SUB_SUP = [
  { label: 'X₁', snippet: 'X₁' },
  { label: 'X₂', snippet: 'X₂' },
  { label: 'P*', snippet: 'P*' },
  { label: 'Q*', snippet: 'Q*' },
  { label: 'Q²', snippet: 'Q²' },
  { label: 'Q³', snippet: 'Q³' },
  { label: 'Yₙ', snippet: 'Yₙ' },
  { label: 'πᵉ', snippet: 'πᵉ' },
] as const;

export const OSN_FORMULA_TEMPLATES: FormulaTemplate[] = [
  {
    id: 'elasticity',
    labelId: 'Elastisitas Harga (Ed)',
    labelEn: 'Price Elasticity (Ed)',
    preview: 'Ed = (%ΔQ) / (%ΔP)',
    snippet: '$E_d = \\frac{\\%\\Delta Q}{\\%\\Delta P} = \\frac{dQ}{dP} \\cdot \\frac{P}{Q}$',
  },
  {
    id: 'gdp',
    labelId: 'Identitas PDB',
    labelEn: 'GDP Identity',
    preview: 'Y = C + I + G + (X - M)',
    snippet: '$Y = C + I + G + (X - M)$',
  },
  {
    id: 'profit_max',
    labelId: 'Maksimalisasi Laba',
    labelEn: 'Profit Maximization',
    preview: 'MR = MC',
    snippet: '$MR = MC$',
  },
  {
    id: 'lerner',
    labelId: 'Indeks Lerner',
    labelEn: 'Lerner Index',
    preview: 'L = (P - MC) / P',
    snippet: '$L = \\frac{P - MC}{P} = -\\frac{1}{E_d}$',
  },
  {
    id: 'quantity_theory',
    labelId: 'Teori Kuantitas Uang',
    labelEn: 'Quantity Theory of Money',
    preview: 'MV = PY',
    snippet: '$M \\cdot V = P \\cdot Y$',
  },
  {
    id: 'money_multiplier',
    labelId: 'Pengganda Uang',
    labelEn: 'Money Multiplier',
    preview: 'm = (1 + c) / (r + c)',
    snippet: '$m = \\frac{1 + c}{r + c}$',
  },
  {
    id: 'cobb_douglas',
    labelId: 'Fungsi Cobb–Douglas',
    labelEn: 'Cobb–Douglas Production',
    preview: 'Q = A K^α L^β',
    snippet: '$Q = A K^{\\alpha} L^{\\beta}$',
  },
  {
    id: 'present_value',
    labelId: 'Nilai Kini (PV)',
    labelEn: 'Present Value (PV)',
    preview: 'PV = FV / (1 + r)^t',
    snippet: '$PV = \\frac{FV}{(1 + r)^t}$',
  },
];

function escapeCell(raw: string): string {
  return raw.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

/** Builds a clean GFM Markdown table from structured cells. */
export function buildMarkdownTable(
  headers: string[],
  rows: string[][],
  includeHeader = true
): string {
  const colCount = Math.max(
    headers.length,
    ...rows.map((r) => r.length),
    1
  );
  const padRow = (cells: string[]) =>
    Array.from({ length: colCount }, (_, i) => escapeCell(cells[i] ?? ''));

  const headerCells = includeHeader
    ? padRow(headers).map((c, i) => c || `Col ${i + 1}`)
    : Array.from({ length: colCount }, () => ' ');
  const sep = Array.from({ length: colCount }, () => '---');
  const bodyLines = rows.map((r) => `| ${padRow(r).join(' | ')} |`);

  return [
    `| ${headerCells.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...bodyLines,
  ].join('\n');
}

/** Builds a crisp inline fraction snippet using KaTeX-compatible syntax. */
export function buildFractionSnippet(numerator: string, denominator: string): string {
  const num = numerator.trim() || 'a';
  const den = denominator.trim() || 'b';
  return `$\\frac{${num}}{${den}}$`;
}

/** Builds an editorial Case Study / Excerpt blockquote. */
export function buildCaseStudyCallout(title: string, body: string): string {
  const cleanTitle = title.trim() || 'Case Study';
  const lines = (body.trim() || 'Write excerpt text here.').split(/\r?\n/);
  return [`> **${cleanTitle}**`, ...lines.map((l) => `> ${l}`)].join('\n');
}

/** Serializes a 2×2 Game Theory Payoff Matrix into a fenced `payoff-matrix` Markdown block. */
export function buildPayoffMatrixBlock(data: PayoffMatrixData): string {
  const payload: PayoffMatrixData = {
    ...(data.title?.trim() ? { title: data.title.trim() } : {}),
    player1: data.player1.trim() || 'Player 1',
    player2: data.player2.trim() || 'Player 2',
    p1Strategies: [
      data.p1Strategies[0].trim() || 'Strategy A',
      data.p1Strategies[1].trim() || 'Strategy B',
    ],
    p2Strategies: [
      data.p2Strategies[0].trim() || 'Strategy X',
      data.p2Strategies[1].trim() || 'Strategy Y',
    ],
    cells: [
      [
        { p1: data.cells[0][0].p1.trim() || '0', p2: data.cells[0][0].p2.trim() || '0' },
        { p1: data.cells[0][1].p1.trim() || '0', p2: data.cells[0][1].p2.trim() || '0' },
      ],
      [
        { p1: data.cells[1][0].p1.trim() || '0', p2: data.cells[1][0].p2.trim() || '0' },
        { p1: data.cells[1][1].p1.trim() || '0', p2: data.cells[1][1].p2.trim() || '0' },
      ],
    ],
  };

  return `\n\`\`\`payoff-matrix\n${JSON.stringify(payload)}\n\`\`\`\n`;
}

/** Safely parses a `payoff-matrix` fenced block payload; returns `null` if malformed. */
export function parsePayoffMatrixBlock(raw: string): PayoffMatrixData | null {
  try {
    const parsed = JSON.parse(raw.trim()) as Partial<PayoffMatrixData>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (!Array.isArray(parsed.p1Strategies) || parsed.p1Strategies.length !== 2) return null;
    if (!Array.isArray(parsed.p2Strategies) || parsed.p2Strategies.length !== 2) return null;
    if (!Array.isArray(parsed.cells) || parsed.cells.length !== 2) return null;
    if (!Array.isArray(parsed.cells[0]) || parsed.cells[0].length !== 2) return null;
    if (!Array.isArray(parsed.cells[1]) || parsed.cells[1].length !== 2) return null;

    const cleanPair = (pair: unknown): PayoffPair => {
      if (!pair || typeof pair !== 'object') return { p1: '0', p2: '0' };
      const p = pair as { p1?: unknown; p2?: unknown };
      return {
        p1: typeof p.p1 === 'string' || typeof p.p1 === 'number' ? String(p.p1) : '0',
        p2: typeof p.p2 === 'string' || typeof p.p2 === 'number' ? String(p.p2) : '0',
      };
    };

    return {
      title: typeof parsed.title === 'string' ? parsed.title : undefined,
      player1: typeof parsed.player1 === 'string' && parsed.player1.trim() ? parsed.player1 : 'Player 1',
      player2: typeof parsed.player2 === 'string' && parsed.player2.trim() ? parsed.player2 : 'Player 2',
      p1Strategies: [String(parsed.p1Strategies[0]), String(parsed.p1Strategies[1])],
      p2Strategies: [String(parsed.p2Strategies[0]), String(parsed.p2Strategies[1])],
      cells: [
        [cleanPair(parsed.cells[0][0]), cleanPair(parsed.cells[0][1])],
        [cleanPair(parsed.cells[1][0]), cleanPair(parsed.cells[1][1])],
      ],
    };
  } catch {
    return null;
  }
}

/**
 * Safe recursive-descent arithmetic evaluator for the Olympiad Solver Desk Calculator.
 * Supports `+`, `-`, `*`, `/`, `^` (right-associative power), `%` (postfix percent -> `/100`),
 * unary `+/-`, and parentheses `(...)`. Never uses `eval()` or `Function()`.
 */
export function evaluateCalculatorExpression(expr: string): number | null {
  const normalized = expr
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/,/g, '')
    .trim();

  if (!normalized || normalized.length > 120) return null;
  if (!/^[0-9.+\-*/^%()\s]+$/.test(normalized)) return null;

  type Token =
    | { type: 'num'; value: number }
    | { type: 'op'; value: '+' | '-' | '*' | '/' | '^' | '%' }
    | { type: 'lparen' }
    | { type: 'rparen' };

  const tokens: Token[] = [];
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let start = i;
      let dots = 0;
      while (i < normalized.length && /[0-9.]/.test(normalized[i])) {
        if (normalized[i] === '.') dots += 1;
        i += 1;
      }
      if (dots > 1) return null;
      const num = Number(normalized.slice(start, i));
      if (!Number.isFinite(num)) return null;
      tokens.push({ type: 'num', value: num });
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^' || ch === '%') {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    return null;
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseAddSub(): number | null {
    let left = parseMulDiv();
    if (left === null) return null;
    while (peek()?.type === 'op' && (peek() as { value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { type: 'op'; value: '+' | '-' }).value;
      const right = parseMulDiv();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseMulDiv(): number | null {
    let left = parsePower();
    if (left === null) return null;
    while (peek()?.type === 'op' && (peek() as { value: string }).value.match(/^[*/]$/)) {
      const op = (consume() as { type: 'op'; value: '*' | '/' }).value;
      const right = parsePower();
      if (right === null) return null;
      if (op === '/') {
        if (Math.abs(right) < 1e-15) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parsePower(): number | null {
    const base = parseUnary();
    if (base === null) return null;
    if (peek()?.type === 'op' && (peek() as { value: string }).value === '^') {
      consume();
      const exp = parsePower(); // right-associative
      if (exp === null) return null;
      const val = Math.pow(base, exp);
      return Number.isFinite(val) ? val : null;
    }
    return base;
  }

  function parseUnary(): number | null {
    if (peek()?.type === 'op' && ((peek() as { value: string }).value === '+' || (peek() as { value: string }).value === '-')) {
      const op = (consume() as { type: 'op'; value: '+' | '-' }).value;
      const operand = parseUnary();
      if (operand === null) return null;
      return op === '-' ? -operand : operand;
    }
    return parsePostfix();
  }

  function parsePostfix(): number | null {
    let val = parsePrimary();
    if (val === null) return null;
    while (peek()?.type === 'op' && (peek() as { value: string }).value === '%') {
      consume();
      val = val / 100;
    }
    return val;
  }

  function parsePrimary(): number | null {
    const tok = peek();
    if (!tok) return null;
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    if (tok.type === 'lparen') {
      consume();
      const inner = parseAddSub();
      if (inner === null) return null;
      if (peek()?.type !== 'rparen') return null;
      consume();
      return inner;
    }
    return null;
  }

  const result = parseAddSub();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return Math.round(result * 1e10) / 1e10;
}

/** Determines whether a numeric unit should render as a prefix (e.g. Rp, $, IDR) or suffix (%, units). */
export function isPrefixUnit(unit: string | null | undefined): boolean {
  if (!unit) return false;
  const trimmed = unit.trim();
  return /^(Rp\.?|IDR|USD|\$|€|£|¥)$/i.test(trimmed);
}
