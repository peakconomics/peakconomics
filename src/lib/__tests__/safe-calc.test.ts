import { describe, expect, it } from 'vitest';
import {
  evaluateSafeExpression,
  formatSafeCalcValue,
  SAFE_CALC_MAX_LENGTH,
} from '@/lib/safe-calc';

describe('safe-calc pure math evaluator (zero eval / zero Function)', () => {
  it('evaluates basic arithmetic, operator precedence, and Unicode operators', () => {
    const r1 = evaluateSafeExpression('2 + 3 * 4');
    expect(r1.ok).toBe(true);
    if (r1.ok) expect(r1.value).toBe(14);

    const r2 = evaluateSafeExpression('(2 + 3) × 4 ÷ 2 − 1');
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.value).toBe(9);
  });

  it('cleans IEEE-754 floating-point noise (0.1 + 0.2 === 0.3)', () => {
    const r = evaluateSafeExpression('0.1 + 0.2');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toBe(0.3);
      expect(r.formatted).toBe('0.3');
    }
    expect(formatSafeCalcValue(0.1 + 0.2)).toBe('0.3');
  });

  it('handles right-associative exponentiation and unary negation', () => {
    const r1 = evaluateSafeExpression('2^3^2');
    expect(r1.ok).toBe(true);
    if (r1.ok) expect(r1.value).toBe(512);

    const r2 = evaluateSafeExpression('2^-3');
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.value).toBe(0.125);

    const r3 = evaluateSafeExpression('-(5 + 3) * -2');
    expect(r3.ok).toBe(true);
    if (r3.ok) expect(r3.value).toBe(16);
  });

  it('supports scientific functions (sqrt, ln, log base 10, exp), postfix %, and Ans', () => {
    const rSqrt = evaluateSafeExpression('sqrt(144)');
    expect(rSqrt.ok && rSqrt.value === 12).toBe(true);

    const rLog = evaluateSafeExpression('log(1000)');
    expect(rLog.ok && rLog.value === 3).toBe(true);

    const rLn = evaluateSafeExpression('ln(exp(2))');
    expect(rLn.ok && rLn.value === 2).toBe(true);

    const rPct = evaluateSafeExpression('200 * 15%');
    expect(rPct.ok && rPct.value === 30).toBe(true);

    const rAns = evaluateSafeExpression('Ans * 2 + 5', 30);
    expect(rAns.ok && rAns.value === 65).toBe(true);
  });

  it('rejects divide-by-zero, domain errors, overflows, overly long inputs, and injection attempts', () => {
    const divZero = evaluateSafeExpression('10 / (5 - 5)');
    expect(divZero.ok).toBe(false);
    if (!divZero.ok) expect(divZero.errorCode).toBe('DIV_ZERO');

    const badSqrt = evaluateSafeExpression('sqrt(-4)');
    expect(badSqrt.ok).toBe(false);
    if (!badSqrt.ok) expect(badSqrt.errorCode).toBe('DOMAIN_SQRT');

    const badLn = evaluateSafeExpression('ln(0)');
    expect(badLn.ok).toBe(false);
    if (!badLn.ok) expect(badLn.errorCode).toBe('DOMAIN_LOG');

    const badLog = evaluateSafeExpression('log(-10)');
    expect(badLog.ok).toBe(false);
    if (!badLog.ok) expect(badLog.errorCode).toBe('DOMAIN_LOG');

    const hugeExp = evaluateSafeExpression('2^1001');
    expect(hugeExp.ok).toBe(false);
    if (!hugeExp.ok) expect(hugeExp.errorCode).toBe('OVERFLOW');

    const unmatched = evaluateSafeExpression('(2 + 3');
    expect(unmatched.ok).toBe(false);
    if (!unmatched.ok) expect(unmatched.errorCode).toBe('SYNTAX');

    const tooLong = evaluateSafeExpression('1+'.repeat(SAFE_CALC_MAX_LENGTH) + '1');
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.errorCode).toBe('TOO_LONG');

    const injection1 = evaluateSafeExpression('alert(1)');
    expect(injection1.ok).toBe(false);
    if (!injection1.ok) expect(injection1.errorCode).toBe('SYNTAX');

    const injection2 = evaluateSafeExpression('window.location');
    expect(injection2.ok).toBe(false);
    if (!injection2.ok) expect(injection2.errorCode).toBe('SYNTAX');
  });
});
