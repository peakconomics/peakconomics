import { describe, expect, it } from 'vitest';
import {
  defaultDiagramConfig,
  parseEconDiagramConfig,
  solveAdAs,
  solveIsLm,
  solveMonopoly,
  solveSupplyDemand,
  type AdAsConfig,
  type IsLmConfig,
  type SupplyDemandConfig,
} from '@/lib/econ-models';

describe('econ-models — Supply & Demand + Per-Unit Tax', () => {
  const cfg: SupplyDemandConfig = {
    model: 'supply-demand',
    a0: 100,
    b: 1,
    c0: 10,
    d: 0.8,
  };

  it('computes exact zero-tax equilibrium with zero DWL and zero tax revenue', () => {
    const res = solveSupplyDemand(cfg, 0, 0, 0);
    // (100 - 10) / (1 + 0.8) = 90 / 1.8 = 50
    expect(res.qBase).toBeCloseTo(50, 6);
    expect(res.pBase).toBeCloseTo(50, 6);
    expect(res.qStar).toBeCloseTo(50, 6);
    expect(res.pBuyer).toBeCloseTo(50, 6);
    expect(res.pSeller).toBeCloseTo(50, 6);
    expect(res.deadweightLoss).toBe(0);
    expect(res.taxRevenue).toBe(0);
    // CS = 0.5 * (100 - 50) * 50 = 1250; PS = 0.5 * (50 - 10) * 50 = 1000
    expect(res.consumerSurplus).toBeCloseTo(1250, 6);
    expect(res.producerSurplus).toBeCloseTo(1000, 6);
    expect(res.dwlPolygon).toHaveLength(0);
  });

  it('computes exact positive-tax wedge, tax revenue, DWL, and total welfare identity', () => {
    const t = 18;
    const noTax = solveSupplyDemand(cfg, 0, 0, 0);
    const res = solveSupplyDemand(cfg, 0, 0, t);
    // Q* = (100 - 10 - 18) / 1.8 = 72 / 1.8 = 40
    expect(res.qStar).toBeCloseTo(40, 6);
    // P_b = 100 - 40 = 60, P_s = 10 + 0.8*40 = 42, wedge = 18
    expect(res.pBuyer).toBeCloseTo(60, 6);
    expect(res.pSeller).toBeCloseTo(42, 6);
    expect(res.pBuyer - res.pSeller).toBeCloseTo(t, 6);
    // Tax revenue = 18 * 40 = 720
    expect(res.taxRevenue).toBeCloseTo(720, 6);
    // DWL = 0.5 * 18 * (50 - 40) = 90
    expect(res.deadweightLoss).toBeCloseTo(90, 6);
    expect(res.deadweightLoss).toBeGreaterThan(0);
    expect(res.dwlPolygon).toHaveLength(3);

    // Total surplus conservation: CS + PS + Tax + DWL === baseline CS + PS
    const totalBefore = noTax.consumerSurplus + noTax.producerSurplus;
    const totalAfter =
      res.consumerSurplus + res.producerSurplus + res.taxRevenue + res.deadweightLoss;
    expect(totalAfter).toBeCloseTo(totalBefore, 6);
  });

  it('clamps non-negatively when an extreme tax shuts down market trade', () => {
    const res = solveSupplyDemand(cfg, 0, 0, 200);
    expect(res.qStar).toBe(0);
    expect(res.consumerSurplus).toBe(0);
    expect(res.producerSurplus).toBe(0);
    expect(res.taxRevenue).toBe(0);
    // Full baseline total surplus (1250 + 1000 = 2250) becomes DWL
    expect(res.deadweightLoss).toBeCloseTo(2250, 6);
  });

  it('handles demand and supply shifts accurately', () => {
    const res = solveSupplyDemand(cfg, 18, 0, 0);
    // a = 118, c = 10 => Q* = 108 / 1.8 = 60, P* = 118 - 60 = 58
    expect(res.qStar).toBeCloseTo(60, 6);
    expect(res.pBuyer).toBeCloseTo(58, 6);
    expect(res.qBase).toBeCloseTo(50, 6);
  });
});

describe('econ-models — AD-AS', () => {
  const cfg: AdAsConfig = {
    model: 'ad-as',
    yp: 100,
    a0: 200,
    b: 1,
    c0: 20,
    d: 0.8,
  };

  it('identifies long-run equilibrium when Y* equals Yp', () => {
    const res = solveAdAs(cfg, 0, 0);
    // (200 - 20) / 1.8 = 100 = Yp, P* = 100
    expect(res.yStar).toBeCloseTo(100, 6);
    expect(res.pStar).toBeCloseTo(100, 6);
    expect(res.outputGap).toBeCloseTo(0, 6);
    expect(res.regime).toBe('long_run');
  });

  it('identifies inflationary gap on positive AD shock', () => {
    const res = solveAdAs(cfg, 36, 0);
    // Y* = 216 / 1.8 = 120, P* = 236 - 120 = 116
    expect(res.yStar).toBeCloseTo(120, 6);
    expect(res.pStar).toBeCloseTo(116, 6);
    expect(res.outputGap).toBeCloseTo(20, 6);
    expect(res.regime).toBe('inflationary');
  });

  it('identifies recessionary gap on cost-push SRAS shock and clamps output non-negatively', () => {
    const stagflation = solveAdAs(cfg, 0, 36);
    // Y* = 144 / 1.8 = 80, P* = 200 - 80 = 120
    expect(stagflation.yStar).toBeCloseTo(80, 6);
    expect(stagflation.pStar).toBeCloseTo(120, 6);
    expect(stagflation.regime).toBe('recessionary');

    const extreme = solveAdAs(cfg, -250, 100);
    expect(extreme.yStar).toBeGreaterThanOrEqual(0);
    expect(extreme.pStar).toBeGreaterThanOrEqual(0);
  });
});

describe('econ-models — IS-LM', () => {
  const cfg: IsLmConfig = {
    model: 'is-lm',
    a0: 12,
    b: 0.04,
    c0: 1,
    d: 0.03,
  };

  it('solves baseline equilibrium and fiscal crowding-out on IS right shift', () => {
    const base = solveIsLm(cfg, 0, 0);
    // Y = (12 - 1) / 0.07 = 11 / 0.07 ≈ 157.142857, r = 12 - 0.04 * Y ≈ 5.714286
    expect(base.yStar).toBeCloseTo(11 / 0.07, 6);
    expect(base.rStar).toBeCloseTo(12 - 0.04 * (11 / 0.07), 6);
    expect(base.policySignal).toBe('baseline');

    const fiscal = solveIsLm(cfg, 2.8, 0);
    expect(fiscal.yStar).toBeGreaterThan(base.yStar);
    expect(fiscal.rStar).toBeGreaterThan(base.rStar);
    expect(fiscal.policySignal).toBe('fiscal_crowding_out');
  });

  it('solves monetary expansion (higher Y*, lower r*) and clamps at zero lower bound', () => {
    const base = solveIsLm(cfg, 0, 0);
    const mon = solveIsLm(cfg, 0, 2);
    expect(mon.yStar).toBeGreaterThan(base.yStar);
    expect(mon.rStar).toBeLessThan(base.rStar);
    expect(mon.policySignal).toBe('monetary_expansion');

    const zlb = solveIsLm(cfg, 0, 50);
    expect(zlb.rStar).toBe(0);
    expect(zlb.yStar).toBeCloseTo(cfg.a0 / cfg.b, 6);
  });
});

describe('econ-models — Monopoly vs. Competitive Benchmark', () => {
  it('satisfies exact MR = MC identities: Q_m = 0.5 * Q_c and P_m = (a + c)/2', () => {
    const res = solveMonopoly(100, 1, 20);
    // Q_c = (100 - 20) / 1 = 80; Q_m = 40; P_m = (100 + 20) / 2 = 60
    expect(res.qCompetitive).toBeCloseTo(80, 6);
    expect(res.qMonopoly).toBeCloseTo(40, 6);
    expect(res.qMonopoly).toBeCloseTo(0.5 * res.qCompetitive, 6);
    expect(res.pMonopoly).toBeCloseTo(60, 6);
    expect(res.pCompetitive).toBe(20);

    // Profit = (60 - 20) * 40 = 1600
    expect(res.monopolyProfit).toBeCloseTo(1600, 6);
    // CS = 0.5 * (100 - 60) * 40 = 800
    expect(res.consumerSurplus).toBeCloseTo(800, 6);
    // DWL = 0.5 * (60 - 20) * (80 - 40) = 800
    expect(res.deadweightLoss).toBeCloseTo(800, 6);
    // Total welfare identity: CS + Profit + DWL = Competitive CS = 0.5 * 80 * 80 = 3200
    expect(res.consumerSurplus + res.monopolyProfit + res.deadweightLoss).toBeCloseTo(3200, 6);
    expect(res.dwlPolygon).toEqual([
      { x: 40, y: 60 },
      { x: 40, y: 20 },
      { x: 80, y: 20 },
    ]);
  });

  it('clamps to zero output when MC >= demand intercept a', () => {
    const res = solveMonopoly(40, 1, 50);
    expect(res.qMonopoly).toBe(0);
    expect(res.qCompetitive).toBe(0);
    expect(res.monopolyProfit).toBe(0);
    expect(res.consumerSurplus).toBe(0);
    expect(res.deadweightLoss).toBe(0);
    expect(res.dwlPolygon).toHaveLength(0);
  });
});

describe('econ-models — parseEconDiagramConfig runtime guard', () => {
  it('validates all four default model configs and rejects malformed payloads', () => {
    for (const kind of ['supply-demand', 'ad-as', 'is-lm', 'monopoly'] as const) {
      const parsed = parseEconDiagramConfig(defaultDiagramConfig(kind));
      expect(parsed).not.toBeNull();
      expect(parsed?.model).toBe(kind);
    }

    expect(parseEconDiagramConfig(null)).toBeNull();
    expect(parseEconDiagramConfig(undefined)).toBeNull();
    expect(parseEconDiagramConfig('supply-demand')).toBeNull();
    expect(parseEconDiagramConfig([])).toBeNull();
    expect(parseEconDiagramConfig({ model: 'unknown-model' })).toBeNull();
  });
});
