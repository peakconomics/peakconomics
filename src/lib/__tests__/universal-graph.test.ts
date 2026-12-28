import { describe, expect, it } from 'vitest';
import { defaultDiagramConfig, type EconModelKind } from '@/lib/econ-models';
import {
  buildExciseTaxGraph,
  findCurveIntersection,
  getGraphSerializedBytes,
  normalizeDiagramConfig,
  round2,
  sampleHyperbolaSegments,
  UNIVERSAL_GRAPH_SOFT_BYTES,
  UniversalGraphV2Schema,
  type GraphAxes,
  type GraphCurve,
} from '@/lib/universal-graph';

describe('universal-graph — buildExciseTaxGraph', () => {
  it('computes exact interior excise tax equilibrium, wedge prices, DWL, and shifted S + t curve', () => {
    const res = buildExciseTaxGraph({
      a0: 100,
      b: 1,
      c0: 10,
      d: 0.8,
      tax: 20,
    });

    expect(res.Q0).toBe(50);
    expect(res.P0).toBe(50);
    expect(round2(res.Qt)).toBe(38.89);
    expect(round2(res.P_buyer)).toBe(61.11);
    expect(round2(res.P_seller)).toBe(41.11);
    expect(round2(res.DWL)).toBe(111.11);

    const shiftedSupply = res.graph.curves.find(
      (c) => c.kind === 'line' && c.mode === 'slope_intercept' && c.label === 'S + t'
    );
    expect(shiftedSupply).toBeDefined();
    if (shiftedSupply && shiftedSupply.kind === 'line' && shiftedSupply.mode === 'slope_intercept') {
      expect(shiftedSupply.intercept).toBe(30);
      expect(shiftedSupply.slope).toBe(0.8);
    }

    expect(res.graph.regions.some((r) => r.label === 'Tax')).toBe(true);
    expect(res.graph.regions.some((r) => r.label === 'DWL')).toBe(true);
    expect(UniversalGraphV2Schema.safeParse(res.graph).success).toBe(true);
    expect(getGraphSerializedBytes(res.graph)).toBeLessThanOrEqual(UNIVERSAL_GRAPH_SOFT_BYTES);
  });

  it('handles prohibitive tax (tax >= a0 - c0) with Qt = 0, zero tax revenue, and non-zero DWL', () => {
    const res = buildExciseTaxGraph({
      a0: 100,
      b: 1,
      c0: 10,
      d: 0.8,
      tax: 100,
    });

    expect(res.Qt).toBe(0);
    expect(res.taxRevenue).toBe(0);
    expect(res.DWL).toBeGreaterThan(0);
    expect(res.DWL).toBeCloseTo(0.5 * 90 * 50, 4);
    expect(res.graph.regions.some((r) => r.label === 'DWL')).toBe(true);
    expect(res.graph.regions.some((r) => r.label === 'Tax')).toBe(false);
  });
});

describe('universal-graph — hyperbola asymptote split & intersections', () => {
  const axes: GraphAxes = {
    xLabel: 'Q',
    yLabel: 'P',
    xMin: 0,
    xMax: 100,
    yMin: 0,
    yMax: 100,
    showNumericTicks: true,
  };

  it('splits hyperbola into separate segments across vertical asymptote x = h', () => {
    const hyp: Extract<GraphCurve, { kind: 'hyperbola' }> = {
      id: 'h1',
      kind: 'hyperbola',
      k: 200,
      h: 50,
      v: 50,
      label: 'H',
      color: 'gold',
      dashed: false,
      labelPosition: 'end',
    };

    const segments = sampleHyperbolaSegments(hyp, axes);
    expect(segments.length).toBeGreaterThanOrEqual(2);
    const leftSeg = segments[0];
    const rightSeg = segments[segments.length - 1];
    expect(leftSeg.every((pt) => pt.x < 50)).toBe(true);
    expect(rightSeg.every((pt) => pt.x > 50)).toBe(true);
  });

  it('finds exact line-line and accurate line-quadratic intersections', () => {
    const demand: GraphCurve = {
      id: 'd',
      kind: 'line',
      mode: 'slope_intercept',
      intercept: 100,
      slope: -1,
      label: 'D',
      color: 'gold',
      dashed: false,
      labelPosition: 'end',
    };
    const supply: GraphCurve = {
      id: 's',
      kind: 'line',
      mode: 'slope_intercept',
      intercept: 10,
      slope: 0.8,
      label: 'S',
      color: 'sage',
      dashed: false,
      labelPosition: 'end',
    };
    const ll = findCurveIntersection(demand, supply, axes);
    expect(ll).not.toBeNull();
    expect(ll!.x).toBeCloseTo(50, 2);
    expect(ll!.y).toBeCloseTo(50, 2);

    const mc: GraphCurve = {
      id: 'mc',
      kind: 'quadratic',
      p0: { x: 0, y: 10 },
      p1: { x: 40, y: 10 },
      p2: { x: 80, y: 90 },
      label: 'MC',
      color: 'red',
      dashed: false,
      labelPosition: 'end',
    };
    const lq = findCurveIntersection(demand, mc, axes);
    expect(lq).not.toBeNull();
    expect(lq!.x + lq!.y).toBeCloseTo(100, 1);
  });
});

describe('universal-graph — legacy v1 8-model normalization & byte budget', () => {
  const ALL_V1_MODELS: EconModelKind[] = [
    'supply-demand',
    'ad-as',
    'is-lm',
    'monopoly',
    'ppf',
    'trade-tariff',
    'phillips-curve',
    'lorenz-gini',
  ];

  it('converts all 8 legacy v1 models cleanly to valid v2 graphs within 3072 bytes', () => {
    for (const model of ALL_V1_MODELS) {
      const v1 = defaultDiagramConfig(model);
      const v2 = normalizeDiagramConfig(v1);
      expect(v2, `expected valid v2 for ${model}`).not.toBeNull();
      expect(v2!.version).toBe(2);
      expect(UniversalGraphV2Schema.safeParse(v2).success).toBe(true);
      expect(getGraphSerializedBytes(v2)).toBeLessThanOrEqual(UNIVERSAL_GRAPH_SOFT_BYTES);
    }
  });

  it('preserves legacy TAX T > 0 on v1 supply-demand configs and renders shifted S + t + DWL', () => {
    const legacyWithTax = {
      model: 'supply-demand',
      a0: 100,
      b: 1,
      c0: 10,
      d: 0.8,
      'TAX T': 20,
    };
    const v2 = normalizeDiagramConfig(legacyWithTax);
    expect(v2).not.toBeNull();
    const stCurve = v2!.curves.find((c) => c.label === 'S + t');
    expect(stCurve).toBeDefined();
    expect(v2!.regions.some((r) => r.label === 'DWL')).toBe(true);
    expect(getGraphSerializedBytes(v2)).toBeLessThanOrEqual(UNIVERSAL_GRAPH_SOFT_BYTES);
  });
});
