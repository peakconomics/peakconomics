import type { UiLanguage } from '@/lib/types';

export const SAFE_CALC_MAX_LENGTH = 200;
export const SAFE_CALC_MAX_ABS_EXPONENT = 1000;

export type SafeCalcErrorCode =
  | 'EMPTY'
  | 'TOO_LONG'
  | 'SYNTAX'
  | 'DIV_ZERO'
  | 'DOMAIN_SQRT'
  | 'DOMAIN_LOG'
  | 'OVERFLOW';

export type SafeCalcResult =
  | {
      ok: true;
      value: number;
      formatted: string;
    }
  | {
      ok: false;
      errorCode: SafeCalcErrorCode;
      messageId: string;
      messageEn: string;
    };

type Token =
  | { type: 'NUMBER'; value: number }
  | { type: 'IDENT'; name: string }
  | { type: 'OP'; op: '+' | '-' | '*' | '/' | '^' }
  | { type: 'PERCENT' }
  | { type: 'LPAREN' }
  | { type: 'RPAREN' };

class CalcEvalError extends Error {
  code: SafeCalcErrorCode;
  constructor(code: SafeCalcErrorCode) {
    super(code);
    this.code = code;
  }
}

const ERROR_MESSAGES: Record<SafeCalcErrorCode, { id: string; en: string }> = {
  EMPTY: {
    id: 'Masukkan ekspresi matematika.',
    en: 'Enter a mathematical expression.',
  },
  TOO_LONG: {
    id: `Ekspresi terlalu panjang (maksimal ${SAFE_CALC_MAX_LENGTH} karakter).`,
    en: `Expression is too long (maximum ${SAFE_CALC_MAX_LENGTH} characters).`,
  },
  SYNTAX: {
    id: 'Format ekspresi tidak valid.',
    en: 'Invalid expression syntax.',
  },
  DIV_ZERO: {
    id: 'Pembagian dengan nol tidak terdefinisi.',
    en: 'Division by zero is undefined.',
  },
  DOMAIN_SQRT: {
    id: 'Akar kuadrat hanya terdefinisi untuk bilangan >= 0.',
    en: 'Square root requires a non-negative input.',
  },
  DOMAIN_LOG: {
    id: 'Logaritma hanya terdefinisi untuk bilangan > 0.',
    en: 'Logarithm requires a strictly positive input.',
  },
  OVERFLOW: {
    id: 'Hasil melebihi batas numerik kalkulator.',
    en: 'Result exceeds calculator numeric bounds.',
  },
};

export function getSafeCalcErrorMessage(code: SafeCalcErrorCode, lang: UiLanguage): string {
  return lang === 'id' ? ERROR_MESSAGES[code].id : ERROR_MESSAGES[code].en;
}

/**
 * Cleans IEEE-754 floating-point noise (e.g., `0.1 + 0.2 -> 0.3`) and formats
 * the number cleanly for `tabular-nums` display.
 */
export function normalizeCalcNumber(raw: number): number {
  if (!Number.isFinite(raw) || Number.isNaN(raw)) {
    throw new CalcEvalError('OVERFLOW');
  }
  if (raw === 0 || Object.is(raw, -0)) return 0;
  const cleaned = Number(raw.toPrecision(12));
  if (!Number.isFinite(cleaned) || Number.isNaN(cleaned)) {
    throw new CalcEvalError('OVERFLOW');
  }
  return Object.is(cleaned, -0) ? 0 : cleaned;
}

export function formatSafeCalcValue(val: number): string {
  const clean = normalizeCalcNumber(val);
  if (clean === 0) return '0';
  const abs = Math.abs(clean);
  if (abs >= 1e12 || abs < 1e-8) {
    return clean.toExponential(6).replace(/\.?0+e/, 'e');
  }
  // Avoid trailing zeros while keeping up to 10 fractional digits
  const fixed = Number(clean.toFixed(10));
  return String(Object.is(fixed, -0) ? 0 : fixed);
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }

    // Operators (including Unicode math symbols)
    if (ch === '+') {
      tokens.push({ type: 'OP', op: '+' });
      i += 1;
      continue;
    }
    if (ch === '-' || ch === '−' || ch === '–') {
      tokens.push({ type: 'OP', op: '-' });
      i += 1;
      continue;
    }
    if (ch === '*' || ch === '×' || ch === '·') {
      tokens.push({ type: 'OP', op: '*' });
      i += 1;
      continue;
    }
    if (ch === '/' || ch === '÷') {
      tokens.push({ type: 'OP', op: '/' });
      i += 1;
      continue;
    }
    if (ch === '^') {
      tokens.push({ type: 'OP', op: '^' });
      i += 1;
      continue;
    }
    if (ch === '%') {
      tokens.push({ type: 'PERCENT' });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN' });
      i += 1;
      continue;
    }

    // Number literal (supports integer, decimal, and scientific notation like `1.5e-3`)
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      const start = i;
      let hasDigit = false;
      let hasDot = false;

      while (i < len && input[i] >= '0' && input[i] <= '9') {
        hasDigit = true;
        i += 1;
      }
      if (i < len && input[i] === '.') {
        hasDot = true;
        i += 1;
        while (i < len && input[i] >= '0' && input[i] <= '9') {
          hasDigit = true;
          i += 1;
        }
      }
      if (!hasDigit) {
        throw new CalcEvalError('SYNTAX');
      }
      // Reject duplicate decimal point like `1.2.3`
      if (i < len && input[i] === '.' && hasDot) {
        throw new CalcEvalError('SYNTAX');
      }
      // Optional scientific notation exponent (only when followed by digits or +/- digits, NOT `exp`)
      if (i < len && (input[i] === 'e' || input[i] === 'E')) {
        const expStart = i;
        let j = i + 1;
        if (j < len && (input[j] === '+' || input[j] === '-')) j += 1;
        const digitStart = j;
        while (j < len && input[j] >= '0' && input[j] <= '9') j += 1;
        if (j > digitStart) {
          i = j;
        } else {
          i = expStart;
        }
      }

      const num = Number(input.slice(start, i));
      if (!Number.isFinite(num) || Number.isNaN(num)) {
        throw new CalcEvalError('OVERFLOW');
      }
      tokens.push({ type: 'NUMBER', value: num });
      continue;
    }

    // Identifiers: strictly `sqrt`, `ln`, `log`, `exp`, `ans`
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
      const start = i;
      while (
        i < len &&
        ((input[i] >= 'a' && input[i] <= 'z') || (input[i] >= 'A' && input[i] <= 'Z'))
      ) {
        i += 1;
      }
      const ident = input.slice(start, i).toLowerCase();
      if (
        ident !== 'sqrt' &&
        ident !== 'ln' &&
        ident !== 'log' &&
        ident !== 'exp' &&
        ident !== 'ans'
      ) {
        throw new CalcEvalError('SYNTAX');
      }
      tokens.push({ type: 'IDENT', name: ident });
      continue;
    }

    // Any other character is strictly rejected (zero arbitrary code execution)
    throw new CalcEvalError('SYNTAX');
  }

  return tokens;
}

class RecursiveDescentParser {
  private tokens: Token[];
  private pos = 0;
  private lastAns: number;

  constructor(tokens: Token[], lastAns: number) {
    this.tokens = tokens;
    this.lastAns = Number.isFinite(lastAns) ? lastAns : 0;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    const tok = this.tokens[this.pos];
    this.pos += 1;
    return tok;
  }

  parse(): number {
    const val = this.parseAddSub();
    if (this.pos < this.tokens.length) {
      throw new CalcEvalError('SYNTAX');
    }
    return normalizeCalcNumber(val);
  }

  // Grammar: AddSub -> MulDiv ( ('+' | '-') MulDiv )*
  private parseAddSub(): number {
    let left = this.parseMulDiv();
    while (true) {
      const tok = this.peek();
      if (tok?.type === 'OP' && (tok.op === '+' || tok.op === '-')) {
        this.consume();
        const right = this.parseMulDiv();
        left = tok.op === '+' ? left + right : left - right;
        if (!Number.isFinite(left)) throw new CalcEvalError('OVERFLOW');
      } else {
        break;
      }
    }
    return left;
  }

  // Grammar: MulDiv -> Unary ( ('*' | '/') Unary )*
  // Also supports safe implicit multiplication before `(` or allowed function/Ans after number/`)`/`%`
  private parseMulDiv(): number {
    let left = this.parseUnary();
    while (true) {
      const tok = this.peek();
      if (tok?.type === 'OP' && (tok.op === '*' || tok.op === '/')) {
        this.consume();
        const right = this.parseUnary();
        if (tok.op === '/') {
          if (right === 0) throw new CalcEvalError('DIV_ZERO');
          left = left / right;
        } else {
          left = left * right;
        }
        if (!Number.isFinite(left)) throw new CalcEvalError('OVERFLOW');
      } else if (tok?.type === 'LPAREN' || tok?.type === 'IDENT') {
        const right = this.parseUnary();
        left = left * right;
        if (!Number.isFinite(left)) throw new CalcEvalError('OVERFLOW');
      } else {
        break;
      }
    }
    return left;
  }

  // Grammar: Unary -> ('+' | '-') Unary | Power
  private parseUnary(): number {
    const tok = this.peek();
    if (tok?.type === 'OP' && (tok.op === '+' || tok.op === '-')) {
      this.consume();
      const operand = this.parseUnary();
      return tok.op === '-' ? -operand : operand;
    }
    return this.parsePower();
  }

  // Grammar: Power -> Postfix ( '^' Unary )?   (right-associative: 2^3^2 === 512; 2^-3 === 0.125)
  private parsePower(): number {
    const base = this.parsePostfix();
    const tok = this.peek();
    if (tok?.type === 'OP' && tok.op === '^') {
      this.consume();
      const exponent = this.parseUnary();
      if (Math.abs(exponent) > SAFE_CALC_MAX_ABS_EXPONENT) {
        throw new CalcEvalError('OVERFLOW');
      }
      if (base === 0 && exponent < 0) {
        throw new CalcEvalError('DIV_ZERO');
      }
      const res = Math.pow(base, exponent);
      if (!Number.isFinite(res) || Number.isNaN(res)) {
        throw new CalcEvalError('OVERFLOW');
      }
      return res;
    }
    return base;
  }

  // Grammar: Postfix -> Primary ( '%' )*
  private parsePostfix(): number {
    let val = this.parsePrimary();
    while (this.peek()?.type === 'PERCENT') {
      this.consume();
      val = val / 100;
    }
    return val;
  }

  // Grammar: Primary -> NUMBER | 'ans' | FUNC '(' AddSub ')' | '(' AddSub ')'
  private parsePrimary(): number {
    const tok = this.peek();
    if (!tok) {
      throw new CalcEvalError('SYNTAX');
    }

    if (tok.type === 'NUMBER') {
      this.consume();
      return tok.value;
    }

    if (tok.type === 'LPAREN') {
      this.consume();
      const inner = this.parseAddSub();
      const closing = this.peek();
      if (!closing || closing.type !== 'RPAREN') {
        throw new CalcEvalError('SYNTAX');
      }
      this.consume();
      return inner;
    }

    if (tok.type === 'IDENT') {
      this.consume();
      if (tok.name === 'ans') {
        return this.lastAns;
      }

      // Function call: must be followed by `(` expr `)`
      const open = this.peek();
      if (!open || open.type !== 'LPAREN') {
        throw new CalcEvalError('SYNTAX');
      }
      this.consume();
      const arg = this.parseAddSub();
      const close = this.peek();
      if (!close || close.type !== 'RPAREN') {
        throw new CalcEvalError('SYNTAX');
      }
      this.consume();

      if (tok.name === 'sqrt') {
        if (arg < 0) throw new CalcEvalError('DOMAIN_SQRT');
        return Math.sqrt(arg);
      }
      if (tok.name === 'ln') {
        if (arg <= 0) throw new CalcEvalError('DOMAIN_LOG');
        return Math.log(arg);
      }
      if (tok.name === 'log') {
        if (arg <= 0) throw new CalcEvalError('DOMAIN_LOG');
        return Math.log10(arg);
      }
      if (tok.name === 'exp') {
        if (Math.abs(arg) > SAFE_CALC_MAX_ABS_EXPONENT) {
          throw new CalcEvalError('OVERFLOW');
        }
        const res = Math.exp(arg);
        if (!Number.isFinite(res) || Number.isNaN(res)) {
          throw new CalcEvalError('OVERFLOW');
        }
        return res;
      }
    }

    throw new CalcEvalError('SYNTAX');
  }
}

/**
 * Pure, CSP-safe mathematical expression evaluator using a recursive-descent parser
 * with no dynamic code evaluation.
 */
export function evaluateSafeExpression(expression: string, lastAns = 0): SafeCalcResult {
  const trimmed = expression.trim();
  if (!trimmed) {
    return {
      ok: false,
      errorCode: 'EMPTY',
      messageId: ERROR_MESSAGES.EMPTY.id,
      messageEn: ERROR_MESSAGES.EMPTY.en,
    };
  }
  if (trimmed.length > SAFE_CALC_MAX_LENGTH) {
    return {
      ok: false,
      errorCode: 'TOO_LONG',
      messageId: ERROR_MESSAGES.TOO_LONG.id,
      messageEn: ERROR_MESSAGES.TOO_LONG.en,
    };
  }

  try {
    const tokens = tokenize(trimmed);
    if (tokens.length === 0) {
      throw new CalcEvalError('EMPTY');
    }
    const parser = new RecursiveDescentParser(tokens, lastAns);
    const value = parser.parse();
    return {
      ok: true,
      value,
      formatted: formatSafeCalcValue(value),
    };
  } catch (err) {
    const code: SafeCalcErrorCode =
      err instanceof CalcEvalError ? err.code : 'SYNTAX';
    return {
      ok: false,
      errorCode: code,
      messageId: ERROR_MESSAGES[code].id,
      messageEn: ERROR_MESSAGES[code].en,
    };
  }
}
