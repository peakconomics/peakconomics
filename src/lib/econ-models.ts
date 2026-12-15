/**
 * Pure analytical economics models for interactive curve-shifter diagrams.
 * Every curve, intersection, vertex, and welfare area is computed analytically
 * from exact economic equations—never approximated with pixel offsets.
 */

export type EconModelKind = 'supply-demand' | 'ad-as' | 'is-lm' | 'monopoly';

export interface DiagramMeta {
  titleId?: string;
  titleEn?: string;
  captionId?: string;
  captionEn?: string;
}

export interface SupplyDemandConfig extends DiagramMeta {
  model: 'supply-demand';
  /** Base inverse demand intercept: P_d(Q) = (a0 + deltaD) - b*Q */
  a0: number;
  b: number;
  /** Base inverse supply intercept: P_s(Q) = (c0 - deltaS) + d*Q */
  c0: number;
  d: number;
  initialDeltaD?: number;
  initialDeltaS?: number;
  initialTax?: number;
}

export interface AdAsConfig extends DiagramMeta {
  model: 'ad-as';
  /** Potential output (vertical LRAS) */
  yp: number;
  /** Base AD: P = (a0 + deltaAD) - b*Y */
  a0: number;
  b: number;
  /** Base SRAS: P = (c0 + deltaSRAS) + d*Y */
  c0: number;
  d: number;
  initialDeltaAD?: number;
  initialDeltaSRAS?: number;
}

export interface IsLmConfig extends DiagramMeta {
  model: 'is-lm';
  /** Base IS: r = (a0 + deltaG) - b*Y */
  a0: number;
  b: number;
  /** Base LM: r = (c0 - deltaM) + d*Y */
  c0: number;
  d: number;
  initialDeltaG?: number;
  initialDeltaM?: number;
}

export interface MonopolyConfig extends DiagramMeta {
  model: 'monopoly';
  /** Base inverse demand: P(Q) = a - b*Q; MR(Q) = a - 2*b*Q */
  a: number;
  b: number;
  /** Constant marginal cost: MC = c */
  c: number;
}

export type EconDiagramConfig =
  | SupplyDemandConfig
  | AdAsConfig
  | IsLmConfig
  | MonopolyConfig;

export interface Point2D {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// Defaults & Runtime Type Guard
// ---------------------------------------------------------------------------
export function defaultDiagramConfig(model: EconModelKind): EconDiagramConfig {
  switch (model) {
    case 'supply-demand':
      return {
        model: 'supply-demand',
        a0: 100,
        b: 1,
        c0: 10,
        d: 0.8,
        initialDeltaD: 0,
        initialDeltaS: 0,
        initialTax: 0,
      };
    case 'ad-as':
      return {
        model: 'ad-as',
        yp: 100,
        a0: 200,
        b: 1,
        c0: 20,
        d: 0.8,
        initialDeltaAD: 0,
        initialDeltaSRAS: 0,
      };
    case 'is-lm':
      return {
        model: 'is-lm',
        a0: 12,
        b: 0.04,
        c0: 1,
        d: 0.03,
        initialDeltaG: 0,
        initialDeltaM: 0,
      };
    case 'monopoly':
      return {
        model: 'monopoly',
        a: 100,
        b: 1,
        c: 20,
      };
  }
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * Safely validates raw `diagram_config` JSON from Postgres so malformed JSON
 * can never crash an editorial page.
 */
export function parseEconDiagramConfig(raw: unknown): EconDiagramConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const meta: DiagramMeta = {
    titleId: typeof obj.titleId === 'string' ? obj.titleId : undefined,
    titleEn: typeof obj.titleEn === 'string' ? obj.titleEn : undefined,
    captionId: typeof obj.captionId === 'string' ? obj.captionId : undefined,
    captionEn: typeof obj.captionEn === 'string' ? obj.captionEn : undefined,
  };

  if (obj.model === 'supply-demand') {
    const a0 = isFiniteNum(obj.a0) ? obj.a0 : 100;
    const b = isFiniteNum(obj.b) && obj.b > 0 ? obj.b : 1;
    const c0 = isFiniteNum(obj.c0) ? obj.c0 : 10;
    const d = isFiniteNum(obj.d) && obj.d > 0 ? obj.d : 0.8;
    return {
      ...meta,
      model: 'supply-demand',
      a0,
      b,
      c0,
      d,
      initialDeltaD: isFiniteNum(obj.initialDeltaD) ? obj.initialDeltaD : 0,
      initialDeltaS: isFiniteNum(obj.initialDeltaS) ? obj.initialDeltaS : 0,
      initialTax: isFiniteNum(obj.initialTax) && obj.initialTax >= 0 ? obj.initialTax : 0,
    };
  }

  if (obj.model === 'ad-as') {
    const yp = isFiniteNum(obj.yp) && obj.yp > 0 ? obj.yp : 100;
    const a0 = isFiniteNum(obj.a0) ? obj.a0 : 200;
    const b = isFiniteNum(obj.b) && obj.b > 0 ? obj.b : 1;
    const c0 = isFiniteNum(obj.c0) ? obj.c0 : 20;
    const d = isFiniteNum(obj.d) && obj.d > 0 ? obj.d : 0.8;
    return {
      ...meta,
      model: 'ad-as',
      yp,
      a0,
      b,
      c0,
      d,
      initialDeltaAD: isFiniteNum(obj.initialDeltaAD) ? obj.initialDeltaAD : 0,
      initialDeltaSRAS: isFiniteNum(obj.initialDeltaSRAS) ? obj.initialDeltaSRAS : 0,
    };
  }

  if (obj.model === 'is-lm') {
    const a0 = isFiniteNum(obj.a0) ? obj.a0 : 12;
    const b = isFiniteNum(obj.b) && obj.b > 0 ? obj.b : 0.04;
    const c0 = isFiniteNum(obj.c0) ? obj.c0 : 1;
    const d = isFiniteNum(obj.d) && obj.d > 0 ? obj.d : 0.03;
    return {
      ...meta,
      model: 'is-lm',
      a0,
      b,
      c0,
      d,
      initialDeltaG: isFiniteNum(obj.initialDeltaG) ? obj.initialDeltaG : 0,
      initialDeltaM: isFiniteNum(obj.initialDeltaM) ? obj.initialDeltaM : 0,
    };
  }

  if (obj.model === 'monopoly') {
    const a = isFiniteNum(obj.a) && obj.a > 0 ? obj.a : 100;
    const b = isFiniteNum(obj.b) && obj.b > 0 ? obj.b : 1;
    const c = isFiniteNum(obj.c) && obj.c >= 0 ? obj.c : 20;
    return {
      ...meta,
      model: 'monopoly',
      a,
      b,
      c,
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// 1. Supply & Demand + Per-Unit Tax Solver
// ---------------------------------------------------------------------------
export interface SupplyDemandResult {
  // Baseline (initial config with 0 shifts & 0 tax)
  qBase: number;
  pBase: number;
  // Shifted curves before tax
  a: number;
  c: number;
  qNoTax: number;
  pNoTax: number;
  // Active equilibrium (with tax t >= 0)
  tax: number;
  qStar: number;
  pBuyer: number;
  pSeller: number;
  consumerSurplus: number;
  producerSurplus: number;
  taxRevenue: number;
  deadweightLoss: number;
  // Exact data-space polygon vertices for SVG shading
  csPolygon: Point2D[];
  psPolygon: Point2D[];
  taxPolygon: Point2D[];
  dwlPolygon: Point2D[];
}

export function solveSupplyDemand(
  cfg: SupplyDemandConfig,
  deltaD: number,
  deltaS: number,
  taxInput: number
): SupplyDemandResult {
  const tax = Math.max(0, taxInput);
  const denom = cfg.b + cfg.d;

  const qBase = Math.max(0, (cfg.a0 - cfg.c0) / denom);
  const pBase = Math.max(0, cfg.a0 - cfg.b * qBase);

  const a = cfg.a0 + deltaD;
  const c = cfg.c0 - deltaS;

  const qNoTax = Math.max(0, (a - c) / denom);
  const pNoTax = Math.max(0, a - cfg.b * qNoTax);

  const qStar = Math.max(0, (a - c - tax) / denom);
  const pBuyer = qStar > 0 ? Math.max(0, a - cfg.b * qStar) : Math.max(0, a);
  const pSeller = qStar > 0 ? Math.max(0, c + cfg.d * qStar) : Math.max(0, c);
  const effectiveTax = qStar > 0 ? Math.max(0, pBuyer - pSeller) : 0;

  // Consumer Surplus = 0.5 * (a - pBuyer) * qStar
  const consumerSurplus = qStar > 0 ? Math.max(0, 0.5 * (a - pBuyer) * qStar) : 0;

  // Producer Surplus (handles both c >= 0 triangle and c < 0 clamped trapezoid at P >= 0)
  let producerSurplus = 0;
  let psPolygon: Point2D[] = [];
  if (qStar > 0 && pSeller > 0) {
    if (c >= 0) {
      producerSurplus = Math.max(0, 0.5 * (pSeller - c) * qStar);
      psPolygon = [
        { x: 0, y: c },
        { x: qStar, y: pSeller },
        { x: 0, y: pSeller },
      ];
    } else {
      const qZero = Math.min(qStar, -c / cfg.d);
      producerSurplus = Math.max(0, pSeller * qZero + 0.5 * pSeller * (qStar - qZero));
      psPolygon = [
        { x: 0, y: 0 },
        { x: qZero, y: 0 },
        { x: qStar, y: pSeller },
        { x: 0, y: pSeller },
      ];
    }
  }

  const taxRevenue = qStar > 0 ? Math.max(0, effectiveTax * qStar) : 0;

  // Deadweight loss relative to current (shifted) no-tax equilibrium
  let deadweightLoss = 0;
  let dwlPolygon: Point2D[] = [];
  if (tax > 0 && qNoTax > qStar) {
    if (qStar > 0) {
      deadweightLoss = Math.max(0, 0.5 * effectiveTax * (qNoTax - qStar));
      dwlPolygon = [
        { x: qStar, y: pBuyer },
        { x: qNoTax, y: pNoTax },
        { x: qStar, y: pSeller },
      ];
    } else {
      // Tax completely eliminated market trade
      const noTaxCS = 0.5 * Math.max(0, a - pNoTax) * qNoTax;
      const noTaxPS =
        c >= 0
          ? 0.5 * Math.max(0, pNoTax - c) * qNoTax
          : pNoTax * Math.min(qNoTax, -c / cfg.d) + 0.5 * pNoTax * Math.max(0, qNoTax - (-c / cfg.d));
      deadweightLoss = Math.max(0, noTaxCS + noTaxPS);
      dwlPolygon = [
        { x: 0, y: Math.max(0, a) },
        { x: qNoTax, y: pNoTax },
        { x: 0, y: Math.max(0, c) },
      ];
    }
  }

  const csPolygon: Point2D[] =
    qStar > 0 && a > pBuyer
      ? [
          { x: 0, y: a },
          { x: qStar, y: pBuyer },
          { x: 0, y: pBuyer },
        ]
      : [];

  const taxPolygon: Point2D[] =
    qStar > 0 && effectiveTax > 0
      ? [
          { x: 0, y: pBuyer },
          { x: qStar, y: pBuyer },
          { x: qStar, y: pSeller },
          { x: 0, y: pSeller },
        ]
      : [];

  return {
    qBase,
    pBase,
    a,
    c,
    qNoTax,
    pNoTax,
    tax,
    qStar,
    pBuyer,
    pSeller,
    consumerSurplus,
    producerSurplus,
    taxRevenue,
    deadweightLoss,
    csPolygon,
    psPolygon,
    taxPolygon,
    dwlPolygon,
  };
}

// ---------------------------------------------------------------------------
// 2. AD-AS Solver (Aggregate Demand, SRAS, LRAS)
// ---------------------------------------------------------------------------
export type AdAsRegime = 'long_run' | 'inflationary' | 'recessionary';

export interface AdAsResult {
  yBase: number;
  pBase: number;
  a: number;
  c: number;
  yStar: number;
  pStar: number;
  yp: number;
  outputGap: number;
  deltaY: number;
  deltaP: number;
  regime: AdAsRegime;
}

export function solveAdAs(
  cfg: AdAsConfig,
  deltaAD: number,
  deltaSRAS: number
): AdAsResult {
  const denom = cfg.b + cfg.d;
  const yBase = Math.max(0, (cfg.a0 - cfg.c0) / denom);
  const pBase = Math.max(0, cfg.a0 - cfg.b * yBase);

  const a = cfg.a0 + deltaAD;
  const c = cfg.c0 + deltaSRAS;
  const yStar = Math.max(0, (a - c) / denom);
  const pStar = Math.max(0, a - cfg.b * yStar);
  const outputGap = yStar - cfg.yp;

  let regime: AdAsRegime = 'long_run';
  if (outputGap > 1.5) regime = 'inflationary';
  else if (outputGap < -1.5) regime = 'recessionary';

  return {
    yBase,
    pBase,
    a,
    c,
    yStar,
    pStar,
    yp: cfg.yp,
    outputGap,
    deltaY: yStar - yBase,
    deltaP: pStar - pBase,
    regime,
  };
}

// ---------------------------------------------------------------------------
// 3. IS-LM Solver (Goods & Money Market Equilibrium)
// ---------------------------------------------------------------------------
export type IsLmPolicySignal =
  | 'baseline'
  | 'fiscal_crowding_out'
  | 'fiscal_contraction'
  | 'monetary_expansion'
  | 'monetary_tightening'
  | 'accommodative_mix'
  | 'mixed';

export interface IsLmResult {
  yBase: number;
  rBase: number;
  a: number;
  c: number;
  yStar: number;
  rStar: number;
  deltaY: number;
  deltaR: number;
  policySignal: IsLmPolicySignal;
}

export function solveIsLm(
  cfg: IsLmConfig,
  deltaG: number,
  deltaM: number
): IsLmResult {
  const denom = cfg.b + cfg.d;
  const yBase = Math.max(0, (cfg.a0 - cfg.c0) / denom);
  const rBase = Math.max(0, cfg.a0 - cfg.b * yBase);

  const a = cfg.a0 + deltaG;
  const c = cfg.c0 - deltaM;

  let yStar = Math.max(0, (a - c) / denom);
  let rStar = a - cfg.b * yStar;

  // Clamp interest rate at zero lower bound (r >= 0)
  if (rStar < 0) {
    rStar = 0;
    yStar = Math.max(0, a / cfg.b);
  }

  const deltaY = yStar - yBase;
  const deltaR = rStar - rBase;

  let policySignal: IsLmPolicySignal = 'baseline';
  if (Math.abs(deltaG) < 0.05 && Math.abs(deltaM) < 0.05) {
    policySignal = 'baseline';
  } else if (deltaG > 0.05 && deltaM > 0.05) {
    policySignal = 'accommodative_mix';
  } else if (deltaG > 0.05 && deltaM <= 0.05 && deltaR > 0.05) {
    policySignal = 'fiscal_crowding_out';
  } else if (deltaG < -0.05 && Math.abs(deltaM) <= 0.05) {
    policySignal = 'fiscal_contraction';
  } else if (deltaM > 0.05 && Math.abs(deltaG) <= 0.05) {
    policySignal = 'monetary_expansion';
  } else if (deltaM < -0.05 && Math.abs(deltaG) <= 0.05) {
    policySignal = 'monetary_tightening';
  } else {
    policySignal = 'mixed';
  }

  return {
    yBase,
    rBase,
    a,
    c,
    yStar,
    rStar,
    deltaY,
    deltaR,
    policySignal,
  };
}

// ---------------------------------------------------------------------------
// 4. Monopoly vs. Socially Optimal Benchmark Solver
// ---------------------------------------------------------------------------
export interface MonopolyResult {
  a: number;
  b: number;
  mc: number;
  qMonopoly: number;
  pMonopoly: number;
  qCompetitive: number;
  pCompetitive: number;
  monopolyProfit: number;
  consumerSurplus: number;
  deadweightLoss: number;
  profitPolygon: Point2D[];
  csPolygon: Point2D[];
  dwlPolygon: Point2D[];
}

export function solveMonopoly(
  aInput: number,
  bInput: number,
  mcInput: number
): MonopolyResult {
  const a = Math.max(0, aInput);
  const b = Math.max(0.01, bInput);
  const mc = Math.max(0, mcInput);

  if (a <= mc) {
    return {
      a,
      b,
      mc,
      qMonopoly: 0,
      pMonopoly: mc,
      qCompetitive: 0,
      pCompetitive: mc,
      monopolyProfit: 0,
      consumerSurplus: 0,
      deadweightLoss: 0,
      profitPolygon: [],
      csPolygon: [],
      dwlPolygon: [],
    };
  }

  // Exact analytical solution: MR(Q) = a - 2bQ = mc => Q_m = (a - mc) / (2b)
  const qMonopoly = (a - mc) / (2 * b);
  const pMonopoly = (a + mc) / 2;

  // Competitive benchmark: P(Q) = mc => Q_c = (a - mc) / b = 2 * Q_m
  const qCompetitive = (a - mc) / b;
  const pCompetitive = mc;

  const monopolyProfit = (pMonopoly - mc) * qMonopoly;
  const consumerSurplus = 0.5 * (a - pMonopoly) * qMonopoly;
  const deadweightLoss = 0.5 * (pMonopoly - mc) * (qCompetitive - qMonopoly);

  const profitPolygon: Point2D[] = [
    { x: 0, y: pMonopoly },
    { x: qMonopoly, y: pMonopoly },
    { x: qMonopoly, y: mc },
    { x: 0, y: mc },
  ];

  const csPolygon: Point2D[] = [
    { x: 0, y: a },
    { x: qMonopoly, y: pMonopoly },
    { x: 0, y: pMonopoly },
  ];

  const dwlPolygon: Point2D[] = [
    { x: qMonopoly, y: pMonopoly },
    { x: qMonopoly, y: mc },
    { x: qCompetitive, y: mc },
  ];

  return {
    a,
    b,
    mc,
    qMonopoly,
    pMonopoly,
    qCompetitive,
    pCompetitive,
    monopolyProfit,
    consumerSurplus,
    deadweightLoss,
    profitPolygon,
    csPolygon,
    dwlPolygon,
  };
}
