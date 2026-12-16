import { describe, expect, it } from 'vitest';
import { gradeNumeric } from '@/lib/grading/engine';
import {
  buildMarkdownTable,
  buildPayoffMatrixBlock,
  evaluateCalculatorExpression,
  isPrefixUnit,
  parsePayoffMatrixBlock,
} from '@/lib/markdown-builders';
import {
  defaultDiagramConfig,
  parseEconDiagramConfig,
  solveLorenzGini,
  solvePhillipsCurve,
  solvePpf,
  solveTradeTariff,
} from '@/lib/econ-models';

describe('Numeric Tolerance Grading & Unit Prefix Detection', () => {
  it('accepts values within absolute and percent tolerances and rejects outside tolerance', () => {
    const absKey = {
      format: 'NUMERIC' as const,
      expected: 12.5,
      unit: '%',
      tolerance: 0.05,
      toleranceMode: 'absolute' as const,
    };
    expect(gradeNumeric(absKey, '12.54', 100).verdict).toBe('AC');
    expect(gradeNumeric(absKey, '12.45', 100).verdict).toBe('AC');
    expect(gradeNumeric(absKey, '12.60', 100).verdict).toBe('WA');

    const pctKey = {
      format: 'NUMERIC' as const,
      expected: 50000,
      unit: 'Rp',
      tolerance: 1,
      toleranceMode: 'percent' as const,
    };
    expect(gradeNumeric(pctKey, '50,450', 100).verdict).toBe('AC');
    expect(gradeNumeric(pctKey, '50600', 100).verdict).toBe('WA');
  });

  it('distinguishes prefix currency units from suffix units', () => {
    expect(isPrefixUnit('Rp')).toBe(true);
    expect(isPrefixUnit('$')).toBe(true);
    expect(isPrefixUnit('IDR')).toBe(true);
    expect(isPrefixUnit('%')).toBe(false);
    expect(isPrefixUnit('units')).toBe(false);
  });
});

describe('Visual Table Builder, 2×2 Payoff Matrix & Safe Calculator Evaluator', () => {
  it('builds a clean escaped GFM Markdown table', () => {
    const md = buildMarkdownTable(
      ['Year', 'GDP | Nominal'],
      [
        ['2024', '1,100'],
        ['2025', '1,250'],
      ],
      true
    );
    expect(md).toContain('| Year | GDP \\| Nominal |');
    expect(md).toContain('| --- | --- |');
    expect(md).toContain('| 2025 | 1,250 |');
  });

  it('serializes and round-trips a 2×2 Game Theory Payoff Matrix block cleanly', () => {
    const block = buildPayoffMatrixBlock({
      title: "Prisoner's Dilemma",
      player1: 'Firm A',
      player2: 'Firm B',
      p1Strategies: ['Defect', 'Cooperate'],
      p2Strategies: ['Defect', 'Cooperate'],
      cells: [
        [
          { p1: '2', p2: '2' },
          { p1: '5', p2: '0' },
        ],
        [
          { p1: '0', p2: '5' },
          { p1: '4', p2: '4' },
        ],
      ],
    });
    expect(block).toContain('```payoff-matrix');
    const jsonMatch = block.match(/```payoff-matrix\n([\s\S]+?)\n```/);
    expect(jsonMatch).not.toBeNull();

    const parsed = parsePayoffMatrixBlock(jsonMatch![1]);
    expect(parsed?.title).toBe("Prisoner's Dilemma");
    expect(parsed?.player1).toBe('Firm A');
    expect(parsed?.cells[0][1]).toEqual({ p1: '5', p2: '0' });
    expect(parsePayoffMatrixBlock('not-valid-json')).toBeNull();
  });

  it('evaluates calculator expressions safely without eval() and rejects unsafe inputs', () => {
    expect(evaluateCalculatorExpression('(100 - 20) / 2^2')).toBe(20);
    expect(evaluateCalculatorExpression('500 * 12.5%')).toBe(62.5);
    expect(evaluateCalculatorExpression('2^3^2')).toBe(512);
    expect(evaluateCalculatorExpression('10 / 0')).toBeNull();
    expect(evaluateCalculatorExpression('alert(1)')).toBeNull();
  });
});

describe('4 New OSN Analytical Economics Models (PPF, Trade-Tariff, Phillips, Lorenz-Gini)', () => {
  it('computes PPF frontier points and increasing opportunity cost analytically', () => {
    const cfg = defaultDiagramConfig('ppf');
    if (cfg.model !== 'ppf') throw new Error('expected ppf');
    const resLowX = solvePpf(cfg, 0, 0, 0.25);
    const resHighX = solvePpf(cfg, 0, 0, 0.8);
    expect(resHighX.opportunityCostX).toBeGreaterThan(resLowX.opportunityCostX);
    expect(parseEconDiagramConfig(cfg)?.model).toBe('ppf');
  });

  it('computes Trade & Tariff revenue and dual DWL triangles exactly', () => {
    const cfg = defaultDiagramConfig('trade-tariff');
    if (cfg.model !== 'trade-tariff') throw new Error('expected trade-tariff');
    const free = solveTradeTariff(cfg, 30, 0);
    const withTariff = solveTradeTariff(cfg, 30, 10);

    expect(free.totalDwl).toBe(0);
    expect(free.tariffRevenue).toBe(0);
    expect(withTariff.domesticPrice).toBe(40);
    expect(withTariff.importsTariff).toBeLessThan(free.importsFree);
    expect(withTariff.tariffRevenue).toBeGreaterThan(0);
    expect(withTariff.dwlProduction).toBeGreaterThan(0);
    expect(withTariff.dwlConsumption).toBeGreaterThan(0);
    expect(withTariff.totalDwl).toBeCloseTo(withTariff.dwlProduction + withTariff.dwlConsumption, 6);
  });

  it('computes Phillips Curve inflation from natural unemployment, slope, and supply shocks', () => {
    const cfg = defaultDiagramConfig('phillips-curve');
    if (cfg.model !== 'phillips-curve') throw new Error('expected phillips-curve');
    const atNatural = solvePhillipsCurve(cfg, cfg.un, 0, 0);
    expect(atNatural.activeInflation).toBeCloseTo(cfg.expectedInflation, 6);

    const lowUnemp = solvePhillipsCurve(cfg, cfg.un - 2, 1, 0.5);
    expect(lowUnemp.activeInflation).toBeCloseTo(cfg.expectedInflation + 1 + cfg.slope * 2 + 0.5, 6);
  });

  it('computes exact Lorenz Curve Gini coefficient G = (alpha - 1) / (alpha + 1)', () => {
    const cfg = defaultDiagramConfig('lorenz-gini');
    if (cfg.model !== 'lorenz-gini') throw new Error('expected lorenz-gini');
    const res = solveLorenzGini({ ...cfg, alpha: 3 }, 0);
    expect(res.activeGini).toBeCloseTo(0.5, 6);
    expect(res.bottom20SharePct).toBeCloseTo(0.8, 4);

    const equal = solveLorenzGini({ ...cfg, alpha: 1 }, 0);
    expect(equal.activeGini).toBeCloseTo(0, 6);
  });
});
