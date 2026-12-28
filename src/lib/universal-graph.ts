import { z } from 'zod';
import {
  parseEconDiagramConfig,
  solveAdAs,
  solveIsLm,
  solveLorenzGini,
  solveMonopoly,
  solvePhillipsCurve,
  solvePpf,
  solveTradeTariff,
  type EconDiagramConfig,
} from '@/lib/econ-models';

/**
 * Universal Economics Graph Maker (`v2`) — JSON-driven SVG primitives (`<= 3 KB` target).
 * Pure data + analytical/numeric geometry engine with full read-only compatibility
 * for all 8 legacy `v1` diagram models.
 */

export const UNIVERSAL_GRAPH_SOFT_BYTES = 3072;
export const UNIVERSAL_GRAPH_HARD_BYTES = 4096;

export const GraphColorSchema = z.enum(['sage', 'gold', 'red', 'slate', 'neutral']);
export type GraphColorToken = z.infer<typeof GraphColorSchema>;

export const RegionColorSchema = z.enum(['sage', 'gold', 'red', 'slate']);
export type GraphRegionColorToken = z.infer<typeof RegionColorSchema>;

export const LabelPositionSchema = z.enum(['end', 'start', 'mid']);
export type GraphLabelPosition = z.infer<typeof LabelPositionSchema>;

export const GraphPoint2DSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});
export type GraphPoint2D = z.infer<typeof GraphPoint2DSchema>;

const LocalizedOptionalSchema = z
  .object({
    id: z.string().max(180).optional(),
    en: z.string().max(180).optional(),
  })
  .optional();

export const GraphAxesSchema = z
  .object({
    xLabel: z.string().trim().min(1).max(40),
    yLabel: z.string().trim().min(1).max(40),
    xMin: z.number().finite(),
    xMax: z.number().finite(),
    yMin: z.number().finite(),
    yMax: z.number().finite(),
    showNumericTicks: z.boolean(),
  })
  .refine((a) => a.xMax > a.xMin, { message: 'xMax must be greater than xMin' })
  .refine((a) => a.yMax > a.yMin, { message: 'yMax must be greater than yMin' });
export type GraphAxes = z.infer<typeof GraphAxesSchema>;

const SharedCurveFields = {
  id: z.string().min(1).max(40),
  label: z.string().max(40),
  color: GraphColorSchema,
  dashed: z.boolean(),
  labelPosition: LabelPositionSchema,
};

export const SlopeInterceptLineCurveSchema = z.object({
  ...SharedCurveFields,
  kind: z.literal('line'),
  mode: z.literal('slope_intercept'),
  intercept: z.number().finite(),
  slope: z.number().finite(),
});

export const EndpointsLineCurveSchema = z.object({
  ...SharedCurveFields,
  kind: z.literal('line'),
  mode: z.literal('endpoints'),
  x1: z.number().finite(),
  y1: z.number().finite(),
  x2: z.number().finite(),
  y2: z.number().finite(),
});

export const QuadraticCurveSchema = z.object({
  ...SharedCurveFields,
  kind: z.literal('quadratic'),
  p0: GraphPoint2DSchema,
  p1: GraphPoint2DSchema,
  p2: GraphPoint2DSchema,
});

export const HyperbolaCurveSchema = z.object({
  ...SharedCurveFields,
  kind: z.literal('hyperbola'),
  k: z.number().finite(),
  h: z.number().finite(),
  v: z.number().finite(),
});

export const GraphCurveSchema = z.union([
  SlopeInterceptLineCurveSchema,
  EndpointsLineCurveSchema,
  QuadraticCurveSchema,
  HyperbolaCurveSchema,
]);
export type GraphCurve = z.infer<typeof GraphCurveSchema>;

export const GraphPointSchema = z.object({
  id: z.string().min(1).max(40),
  x: z.number().finite(),
  y: z.number().finite(),
  label: z.string().max(32),
  dropLineX: z.boolean(),
  dropLineY: z.boolean(),
  xTickLabel: z.string().max(24).optional(),
  yTickLabel: z.string().max(24).optional(),
  color: GraphColorSchema,
});
export type GraphPoint = z.infer<typeof GraphPointSchema>;

export const GraphRegionSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().max(36),
  vertices: z.array(GraphPoint2DSchema).min(3).max(16),
  color: RegionColorSchema,
  opacity: z.number().finite().min(0.08).max(0.45).optional(),
});
export type GraphRegion = z.infer<typeof GraphRegionSchema>;

export const GraphAnnotationSchema = z.object({
  id: z.string().min(1).max(40),
  kind: z.enum(['text', 'arrow']),
  text: z.string().max(80).optional(),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  from: GraphPoint2DSchema.optional(),
  to: GraphPoint2DSchema.optional(),
  label: z.string().max(40).optional(),
  color: GraphColorSchema,
});
export type GraphAnnotation = z.infer<typeof GraphAnnotationSchema>;

export const UniversalGraphV2Schema = z
  .object({
    version: z.literal(2),
    title: LocalizedOptionalSchema,
    caption: LocalizedOptionalSchema,
    axes: GraphAxesSchema,
    curves: z.array(GraphCurveSchema).max(12),
    points: z.array(GraphPointSchema).max(12),
    regions: z.array(GraphRegionSchema).max(8),
    annotations: z.array(GraphAnnotationSchema).max(8),
  })
  .superRefine((val, ctx) => {
    const bytes = getGraphSerializedBytes(val);
    if (bytes > UNIVERSAL_GRAPH_HARD_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Graph JSON exceeds ${UNIVERSAL_GRAPH_HARD_BYTES} byte limit (${bytes} bytes).`,
      });
    }
  });

export type UniversalGraphV2 = z.infer<typeof UniversalGraphV2Schema>;

export type AnyDiagramConfig = UniversalGraphV2 | EconDiagramConfig;

export function getGraphSerializedBytes(graph: unknown): number {
  try {
    const json = JSON.stringify(graph);
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(json).length;
    }
    return json.length;
  } catch {
    return 0;
  }
}

export function isUniversalGraphV2(raw: unknown): raw is UniversalGraphV2 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  return (raw as { version?: unknown }).version === 2;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round3(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

// ---------------------------------------------------------------------------
// Curve Evaluation, Sampling & Intersection Solvers
// ---------------------------------------------------------------------------

/** Clips a line segment (or infinite line) to the axes rectangle `[xMin, xMax] x [yMin, yMax]`. */
export function clipLineToAxes(
  curve: Extract<GraphCurve, { kind: 'line' }>,
  axes: GraphAxes
): [GraphPoint2D, GraphPoint2D] | null {
  const { xMin, xMax, yMin, yMax } = axes;

  if (curve.mode === 'endpoints') {
    const dx = curve.x2 - curve.x1;
    const dy = curve.y2 - curve.y1;
    if (Math.hypot(dx, dy) < 1e-9) return null;

    // Liang-Barsky segment clipping strictly inside [xMin, xMax] x [yMin, yMax]
    let t0 = 0;
    let t1 = 1;
    const p = [-dx, dx, -dy, dy];
    const q = [curve.x1 - xMin, xMax - curve.x1, curve.y1 - yMin, yMax - curve.y1];

    for (let i = 0; i < 4; i += 1) {
      if (Math.abs(p[i]) < 1e-12) {
        if (q[i] < 0) return null;
      } else {
        const r = q[i] / p[i];
        if (p[i] < 0) {
          if (r > t1) return null;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return null;
          if (r < t1) t1 = r;
        }
      }
    }

    return [
      { x: curve.x1 + t0 * dx, y: curve.y1 + t0 * dy },
      { x: curve.x1 + t1 * dx, y: curve.y1 + t1 * dy },
    ];
  }

  // Slope-intercept: y = intercept + slope * x
  const pts: GraphPoint2D[] = [];
  const pushInside = (x: number, y: number) => {
    if (x >= xMin - 1e-6 && x <= xMax + 1e-6 && y >= yMin - 1e-6 && y <= yMax + 1e-6) {
      const cx = Math.min(xMax, Math.max(xMin, x));
      const cy = Math.min(yMax, Math.max(yMin, y));
      if (!pts.some((pt) => Math.hypot(pt.x - cx, pt.y - cy) < 1e-4)) {
        pts.push({ x: cx, y: cy });
      }
    }
  };

  pushInside(xMin, curve.intercept + curve.slope * xMin);
  pushInside(xMax, curve.intercept + curve.slope * xMax);
  if (Math.abs(curve.slope) > 1e-9) {
    pushInside((yMin - curve.intercept) / curve.slope, yMin);
    pushInside((yMax - curve.intercept) / curve.slope, yMax);
  }

  if (pts.length < 2) return null;
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  return [pts[0], pts[pts.length - 1]];
}

/** Evaluates a quadratic Bezier curve at parameter `t in [0, 1]`. */
export function evalQuadraticBezier(
  curve: Extract<GraphCurve, { kind: 'quadratic' }>,
  t: number
): GraphPoint2D {
  const u = 1 - t;
  return {
    x: u * u * curve.p0.x + 2 * u * t * curve.p1.x + t * t * curve.p2.x,
    y: u * u * curve.p0.y + 2 * u * t * curve.p1.y + t * t * curve.p2.y,
  };
}

/**
 * Samples a hyperbola `y = k / (x - h) + v` with an explicit asymptote split across `x = h`.
 * Returns 0, 1, or 2 disjoint polylines strictly inside `[xMin, xMax] x [yMin, yMax]` so
 * SVG never draws an erroneous vertical stroke bridging the asymptote.
 */
export function sampleHyperbolaSegments(
  curve: Extract<GraphCurve, { kind: 'hyperbola' }>,
  axes: GraphAxes,
  samplesPerSide = 48
): GraphPoint2D[][] {
  const { xMin, xMax, yMin, yMax } = axes;
  const spanX = xMax - xMin;
  const eps = Math.max(spanX * 0.004, 1e-4);
  const yPad = (yMax - yMin) * 0.02;

  const sampleInterval = (lo: number, hi: number): GraphPoint2D[][] => {
    if (hi <= lo + 1e-9) return [];
    const segments: GraphPoint2D[][] = [];
    let current: GraphPoint2D[] = [];
    const steps = Math.max(12, samplesPerSide);

    for (let i = 0; i <= steps; i += 1) {
      const frac = i / steps;
      const x = lo + (hi - lo) * frac;
      const denom = x - curve.h;
      if (Math.abs(denom) < eps * 0.5) {
        if (current.length >= 2) segments.push(current);
        current = [];
        continue;
      }
      const y = curve.k / denom + curve.v;
      if (!Number.isFinite(y) || y < yMin - yPad || y > yMax + yPad) {
        if (current.length >= 2) segments.push(current);
        current = [];
        continue;
      }
      const clampedY = Math.min(yMax, Math.max(yMin, y));
      current.push({ x, y: clampedY });
    }
    if (current.length >= 2) segments.push(current);
    return segments;
  };

  const out: GraphPoint2D[][] = [];
  if (curve.h > xMin + eps && curve.h < xMax - eps) {
    out.push(...sampleInterval(xMin, curve.h - eps));
    out.push(...sampleInterval(curve.h + eps, xMax));
  } else if (curve.h <= xMin + eps) {
    out.push(...sampleInterval(Math.max(xMin, curve.h + eps), xMax));
  } else {
    out.push(...sampleInterval(xMin, Math.min(xMax, curve.h - eps)));
  }
  return out;
}

/** Evaluates `y(x)` for any non-vertical curve at a given `x` (returns `null` outside domain or on asymptote). */
export function evaluateCurveY(curve: GraphCurve, x: number): number | null {
  if (curve.kind === 'line') {
    if (curve.mode === 'slope_intercept') {
      return curve.intercept + curve.slope * x;
    }
    const dx = curve.x2 - curve.x1;
    if (Math.abs(dx) < 1e-9) return null;
    const minX = Math.min(curve.x1, curve.x2) - 1e-6;
    const maxX = Math.max(curve.x1, curve.x2) + 1e-6;
    if (x < minX || x > maxX) return null;
    const t = (x - curve.x1) / dx;
    return curve.y1 + t * (curve.y2 - curve.y1);
  }

  if (curve.kind === 'hyperbola') {
    const denom = x - curve.h;
    if (Math.abs(denom) < 1e-6) return null;
    const y = curve.k / denom + curve.v;
    return Number.isFinite(y) ? y : null;
  }

  // Quadratic Bezier: solve x(t) = (p0.x - 2p1.x + p2.x)t^2 + 2(p1.x - p0.x)t + (p0.x - x) = 0 for t in [0,1]
  const a = curve.p0.x - 2 * curve.p1.x + curve.p2.x;
  const b = 2 * (curve.p1.x - curve.p0.x);
  const c = curve.p0.x - x;
  const roots: number[] = [];

  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) {
      roots.push(-c / b);
    }
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= -1e-9) {
      const sq = Math.sqrt(Math.max(0, disc));
      roots.push((-b + sq) / (2 * a), (-b - sq) / (2 * a));
    }
  }

  const validT = roots.find((r) => r >= -1e-5 && r <= 1 + 1e-5);
  if (validT === undefined) return null;
  const t = Math.min(1, Math.max(0, validT));
  return evalQuadraticBezier(curve, t).y;
}

function isVerticalLine(
  curve: GraphCurve
): { isVertical: true; x: number; yMin: number; yMax: number } | { isVertical: false } {
  if (curve.kind === 'line' && curve.mode === 'endpoints' && Math.abs(curve.x2 - curve.x1) < 1e-9) {
    return {
      isVertical: true,
      x: curve.x1,
      yMin: Math.min(curve.y1, curve.y2),
      yMax: Math.max(curve.y1, curve.y2),
    };
  }
  return { isVertical: false };
}

function lineToSlopeIntercept(
  curve: Extract<GraphCurve, { kind: 'line' }>
): { slope: number; intercept: number } | null {
  if (curve.mode === 'slope_intercept') {
    return { slope: curve.slope, intercept: curve.intercept };
  }
  const dx = curve.x2 - curve.x1;
  if (Math.abs(dx) < 1e-9) return null;
  const slope = (curve.y2 - curve.y1) / dx;
  const intercept = curve.y1 - slope * curve.x1;
  return { slope, intercept };
}

function pointWithinAxes(pt: GraphPoint2D, axes: GraphAxes): boolean {
  const epsX = (axes.xMax - axes.xMin) * 1e-4;
  const epsY = (axes.yMax - axes.yMin) * 1e-4;
  return (
    Number.isFinite(pt.x) &&
    Number.isFinite(pt.y) &&
    pt.x >= axes.xMin - epsX &&
    pt.x <= axes.xMax + epsX &&
    pt.y >= axes.yMin - epsY &&
    pt.y <= axes.yMax + epsY
  );
}

/**
 * Finds the primary intersection point between two curves within `axes`:
 * - Analytic exact solution for line-line (including vertical endpoints)
 * - Numeric sampling + bisection refinement for quadratic / hyperbola curves
 */
export function findCurveIntersection(
  curveA: GraphCurve,
  curveB: GraphCurve,
  axes: GraphAxes
): GraphPoint2D | null {
  const vertA = isVerticalLine(curveA);
  const vertB = isVerticalLine(curveB);

  if (vertA.isVertical && vertB.isVertical) {
    return null;
  }

  if (vertA.isVertical) {
    const y = evaluateCurveY(curveB, vertA.x);
    if (y === null || y < vertA.yMin - 1e-4 || y > vertA.yMax + 1e-4) return null;
    const pt = { x: round3(vertA.x), y: round3(y) };
    return pointWithinAxes(pt, axes) ? pt : null;
  }

  if (vertB.isVertical) {
    const y = evaluateCurveY(curveA, vertB.x);
    if (y === null || y < vertB.yMin - 1e-4 || y > vertB.yMax + 1e-4) return null;
    const pt = { x: round3(vertB.x), y: round3(y) };
    return pointWithinAxes(pt, axes) ? pt : null;
  }

  // Exact analytic line-line intersection
  if (curveA.kind === 'line' && curveB.kind === 'line') {
    const la = lineToSlopeIntercept(curveA);
    const lb = lineToSlopeIntercept(curveB);
    if (!la || !lb) return null;
    const denom = la.slope - lb.slope;
    if (Math.abs(denom) < 1e-9) return null; // parallel
    const x = (lb.intercept - la.intercept) / denom;
    const y = la.intercept + la.slope * x;

    // If either line is endpoints mode, confirm intersection lies on segment range
    if (curveA.mode === 'endpoints') {
      const minX = Math.min(curveA.x1, curveA.x2) - 1e-4;
      const maxX = Math.max(curveA.x1, curveA.x2) + 1e-4;
      if (x < minX || x > maxX) return null;
    }
    if (curveB.mode === 'endpoints') {
      const minX = Math.min(curveB.x1, curveB.x2) - 1e-4;
      const maxX = Math.max(curveB.x1, curveB.x2) + 1e-4;
      if (x < minX || x > maxX) return null;
    }

    const pt = { x: round3(x), y: round3(y) };
    return pointWithinAxes(pt, axes) ? pt : null;
  }

  // Numeric bracket sampling + bisection refinement on [axes.xMin, axes.xMax]
  const steps = 240;
  const span = axes.xMax - axes.xMin;
  const asymptotes: number[] = [];
  if (curveA.kind === 'hyperbola') asymptotes.push(curveA.h);
  if (curveB.kind === 'hyperbola') asymptotes.push(curveB.h);

  const crossesAsymptote = (x1: number, x2: number) =>
    asymptotes.some((h) => h >= Math.min(x1, x2) - 1e-6 && h <= Math.max(x1, x2) + 1e-6);

  const diffAt = (x: number): number | null => {
    const ya = evaluateCurveY(curveA, x);
    const yb = evaluateCurveY(curveB, x);
    if (ya === null || yb === null) return null;
    return ya - yb;
  };

  let prevX = axes.xMin;
  let prevD = diffAt(prevX);

  for (let i = 1; i <= steps; i += 1) {
    const currX = axes.xMin + (span * i) / steps;
    const currD = diffAt(currX);

    if (prevD !== null && currD !== null && !crossesAsymptote(prevX, currX)) {
      if (Math.abs(currD) < 1e-6) {
        const y = evaluateCurveY(curveA, currX);
        if (y !== null) {
          const pt = { x: round3(currX), y: round3(y) };
          if (pointWithinAxes(pt, axes)) return pt;
        }
      } else if (prevD * currD < 0) {
        // Bisect root to high accuracy
        let lo = prevX;
        let hi = currX;
        let dLo = prevD;
        for (let iter = 0; iter < 40; iter += 1) {
          const mid = 0.5 * (lo + hi);
          const dMid = diffAt(mid);
          if (dMid === null) break;
          if (Math.abs(dMid) < 1e-7) {
            lo = mid;
            hi = mid;
            break;
          }
          if (dLo * dMid <= 0) {
            hi = mid;
          } else {
            lo = mid;
            dLo = dMid;
          }
        }
        const xStar = 0.5 * (lo + hi);
        const yStar = evaluateCurveY(curveA, xStar);
        if (yStar !== null) {
          const pt = { x: round3(xStar), y: round3(yStar) };
          if (pointWithinAxes(pt, axes)) return pt;
        }
      }
    }

    prevX = currX;
    prevD = currD;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Exact Excise Tax Builder (Fixes Legacy Tax Rendering Permanently)
// ---------------------------------------------------------------------------

export interface ExciseTaxInput {
  a0: number;
  b: number;
  c0: number;
  d: number;
  tax: number;
  showNumericTicks?: boolean;
  title?: { id?: string; en?: string };
  caption?: { id?: string; en?: string };
}

export interface ExciseTaxBuildResult {
  graph: UniversalGraphV2;
  Q0: number;
  P0: number;
  Qt: number;
  P_buyer: number;
  P_seller: number;
  CS: number;
  PS: number;
  taxRevenue: number;
  DWL: number;
}

export function buildExciseTaxGraph(input: ExciseTaxInput): ExciseTaxBuildResult {
  const a0 = Number.isFinite(input.a0) ? input.a0 : 100;
  const b = Number.isFinite(input.b) && input.b > 0 ? input.b : 1;
  const c0 = Number.isFinite(input.c0) ? input.c0 : 10;
  const d = Number.isFinite(input.d) && input.d > 0 ? input.d : 0.8;
  const tax = Math.max(0, Number.isFinite(input.tax) ? input.tax : 0);
  const showNumericTicks = input.showNumericTicks !== false;

  const denom = b + d;
  const Q0 = Math.max(0, (a0 - c0) / denom);
  const P0 = Math.max(0, a0 - b * Q0);

  const xMax = Math.max(
    60,
    Math.ceil((Math.max(a0 / b, Q0 * 1.45) * 1.08) / 10) * 10
  );
  const yMax = Math.max(
    60,
    Math.ceil((Math.max(a0, c0 + tax + d * Q0 * 0.5) * 1.15) / 10) * 10
  );

  const axes: GraphAxes = {
    xLabel: 'Q',
    yLabel: 'P',
    xMin: 0,
    xMax,
    yMin: 0,
    yMax,
    showNumericTicks,
  };

  const curves: GraphCurve[] = [
    {
      id: 'c_d',
      kind: 'line',
      mode: 'slope_intercept',
      intercept: a0,
      slope: -b,
      label: 'D',
      color: 'gold',
      dashed: false,
      labelPosition: 'end',
    },
    {
      id: 'c_s',
      kind: 'line',
      mode: 'slope_intercept',
      intercept: c0,
      slope: d,
      label: 'S',
      color: 'sage',
      dashed: false,
      labelPosition: 'end',
    },
  ];

  const points: GraphPoint[] = [];
  const regions: GraphRegion[] = [];
  const annotations: GraphAnnotation[] = [];

  if (tax <= 0) {
    const CS = Q0 > 0 ? Math.max(0, 0.5 * (a0 - P0) * Q0) : 0;
    const PS = Q0 > 0 ? Math.max(0, 0.5 * (P0 - Math.max(0, c0)) * Q0) : 0;

    if (Q0 > 0) {
      points.push({
        id: 'p_e0',
        x: round2(Q0),
        y: round2(P0),
        label: 'E0',
        dropLineX: true,
        dropLineY: true,
        xTickLabel: showNumericTicks ? String(round2(Q0)) : 'Q0',
        yTickLabel: showNumericTicks ? String(round2(P0)) : 'P0',
        color: 'gold',
      });
      if (a0 > P0) {
        regions.push({
          id: 'r_cs',
          label: 'CS',
          vertices: [
            { x: 0, y: a0 },
            { x: 0, y: round2(P0) },
            { x: round2(Q0), y: round2(P0) },
          ],
          color: 'sage',
          opacity: 0.18,
        });
      }
      if (P0 > Math.max(0, c0)) {
        regions.push({
          id: 'r_ps',
          label: 'PS',
          vertices: [
            { x: 0, y: round2(P0) },
            { x: 0, y: Math.max(0, c0) },
            { x: round2(Q0), y: round2(P0) },
          ],
          color: 'slate',
          opacity: 0.18,
        });
      }
    }

    return {
      graph: {
        version: 2,
        ...(input.title ? { title: input.title } : {}),
        ...(input.caption ? { caption: input.caption } : {}),
        axes,
        curves,
        points,
        regions,
        annotations,
      },
      Q0,
      P0,
      Qt: Q0,
      P_buyer: P0,
      P_seller: P0,
      CS,
      PS,
      taxRevenue: 0,
      DWL: 0,
    };
  }

  // Shifted supply curve S + t
  curves.push({
    id: 'c_st',
    kind: 'line',
    mode: 'slope_intercept',
    intercept: c0 + tax,
    slope: d,
    label: 'S + t',
    color: 'red',
    dashed: false,
    labelPosition: 'end',
  });

  if (tax >= a0 - c0) {
    // Prohibitive tax: trade collapses to Qt = 0, Tax Revenue = 0, DWL = entire pre-tax total surplus triangle
    const DWL = Q0 > 0 ? Math.max(0, 0.5 * (a0 - c0) * Q0) : 0;
    if (Q0 > 0) {
      points.push({
        id: 'p_e0',
        x: round2(Q0),
        y: round2(P0),
        label: 'E0',
        dropLineX: true,
        dropLineY: true,
        xTickLabel: showNumericTicks ? String(round2(Q0)) : 'Q0',
        yTickLabel: showNumericTicks ? String(round2(P0)) : 'P0',
        color: 'neutral',
      });
      regions.push({
        id: 'r_dwl',
        label: 'DWL',
        vertices: [
          { x: 0, y: a0 },
          { x: round2(Q0), y: round2(P0) },
          { x: 0, y: Math.max(0, c0) },
        ],
        color: 'red',
        opacity: 0.24,
      });
    }

    return {
      graph: {
        version: 2,
        ...(input.title ? { title: input.title } : {}),
        ...(input.caption ? { caption: input.caption } : {}),
        axes,
        curves,
        points,
        regions,
        annotations,
      },
      Q0,
      P0,
      Qt: 0,
      P_buyer: a0,
      P_seller: c0,
      CS: 0,
      PS: 0,
      taxRevenue: 0,
      DWL,
    };
  }

  // Standard interior tax wedge: 0 < tax < a0 - c0
  const Qt = (a0 - c0 - tax) / denom;
  const P_buyer = a0 - b * Qt;
  const P_seller = c0 + d * Qt;
  const CS = Math.max(0, 0.5 * (a0 - P_buyer) * Qt);
  const PS = Math.max(0, 0.5 * (P_seller - Math.max(0, c0)) * Qt);
  const taxRevenue = Math.max(0, tax * Qt);
  const DWL = Math.max(0, 0.5 * tax * (Q0 - Qt));

  const q0r = round2(Q0);
  const p0r = round2(P0);
  const qtr = round2(Qt);
  const pbr = round2(P_buyer);
  const psr = round2(P_seller);

  regions.push(
    {
      id: 'r_cs',
      label: 'CS',
      vertices: [
        { x: 0, y: a0 },
        { x: 0, y: pbr },
        { x: qtr, y: pbr },
      ],
      color: 'sage',
      opacity: 0.18,
    },
    {
      id: 'r_ps',
      label: 'PS',
      vertices: [
        { x: 0, y: psr },
        { x: 0, y: Math.max(0, c0) },
        { x: qtr, y: psr },
      ],
      color: 'slate',
      opacity: 0.18,
    },
    {
      id: 'r_tax',
      label: 'Tax',
      vertices: [
        { x: 0, y: pbr },
        { x: qtr, y: pbr },
        { x: qtr, y: psr },
        { x: 0, y: psr },
      ],
      color: 'gold',
      opacity: 0.2,
    },
    {
      id: 'r_dwl',
      label: 'DWL',
      vertices: [
        { x: qtr, y: pbr },
        { x: q0r, y: p0r },
        { x: qtr, y: psr },
      ],
      color: 'red',
      opacity: 0.26,
    }
  );

  points.push(
    {
      id: 'p_e0',
      x: q0r,
      y: p0r,
      label: 'E0',
      dropLineX: true,
      dropLineY: false,
      xTickLabel: showNumericTicks ? String(q0r) : 'Q0',
      color: 'neutral',
    },
    {
      id: 'p_pb',
      x: qtr,
      y: pbr,
      label: 'Pb',
      dropLineX: true,
      dropLineY: true,
      xTickLabel: showNumericTicks ? String(qtr) : 'Qt',
      yTickLabel: showNumericTicks ? String(pbr) : 'Pb',
      color: 'gold',
    },
    {
      id: 'p_ps',
      x: qtr,
      y: psr,
      label: 'Ps',
      dropLineX: false,
      dropLineY: true,
      yTickLabel: showNumericTicks ? String(psr) : 'Ps',
      color: 'sage',
    }
  );

  return {
    graph: {
      version: 2,
      ...(input.title ? { title: input.title } : {}),
      ...(input.caption ? { caption: input.caption } : {}),
      axes,
      curves,
      points,
      regions,
      annotations,
    },
    Q0,
    P0,
    Qt,
    P_buyer,
    P_seller,
    CS,
    PS,
    taxRevenue,
    DWL,
  };
}

// ---------------------------------------------------------------------------
// 9 Quick-Start Editable Presets
// ---------------------------------------------------------------------------

export type UniversalGraphPresetId =
  | 'blank'
  | 'excise_tax'
  | 'monopoly'
  | 'cost_curves'
  | 'ad_as'
  | 'is_lm'
  | 'ppf'
  | 'price_control'
  | 'indifference_budget';

export function createGraphPreset(preset: UniversalGraphPresetId): UniversalGraphV2 {
  switch (preset) {
    case 'blank':
      return {
        version: 2,
        axes: {
          xLabel: 'Q',
          yLabel: 'P',
          xMin: 0,
          xMax: 100,
          yMin: 0,
          yMax: 100,
          showNumericTicks: true,
        },
        curves: [],
        points: [],
        regions: [],
        annotations: [],
      };

    case 'excise_tax':
      return buildExciseTaxGraph({
        a0: 100,
        b: 1,
        c0: 10,
        d: 0.8,
        tax: 20,
        showNumericTicks: true,
      }).graph;

    case 'monopoly':
      return {
        version: 2,
        axes: {
          xLabel: 'Q',
          yLabel: 'P, Cost',
          xMin: 0,
          xMax: 100,
          yMin: 0,
          yMax: 110,
          showNumericTicks: true,
        },
        curves: [
          {
            id: 'c_d',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: 100,
            slope: -1,
            label: 'D',
            color: 'gold',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_mr',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: 100,
            slope: -2,
            label: 'MR',
            color: 'slate',
            dashed: true,
            labelPosition: 'end',
          },
          {
            id: 'c_mc',
            kind: 'quadratic',
            p0: { x: 8, y: 24 },
            p1: { x: 32, y: 12 },
            p2: { x: 78, y: 86 },
            label: 'MC',
            color: 'red',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_atc',
            kind: 'quadratic',
            p0: { x: 10, y: 74 },
            p1: { x: 42, y: 22 },
            p2: { x: 82, y: 68 },
            label: 'ATC',
            color: 'sage',
            dashed: false,
            labelPosition: 'end',
          },
        ],
        points: [
          {
            id: 'p_qm',
            x: 34,
            y: 66,
            label: 'Pm',
            dropLineX: true,
            dropLineY: true,
            xTickLabel: 'Qm',
            yTickLabel: 'Pm',
            color: 'gold',
          },
        ],
        regions: [
          {
            id: 'r_profit',
            label: 'Profit',
            vertices: [
              { x: 0, y: 66 },
              { x: 34, y: 66 },
              { x: 34, y: 42 },
              { x: 0, y: 42 },
            ],
            color: 'sage',
            opacity: 0.18,
          },
        ],
        annotations: [],
      };

    case 'cost_curves':
      return {
        version: 2,
        axes: {
          xLabel: 'Q',
          yLabel: 'Cost',
          xMin: 0,
          xMax: 100,
          yMin: 0,
          yMax: 100,
          showNumericTicks: false,
        },
        curves: [
          {
            id: 'c_mc',
            kind: 'quadratic',
            p0: { x: 10, y: 34 },
            p1: { x: 30, y: 10 },
            p2: { x: 75, y: 92 },
            label: 'MC',
            color: 'red',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_atc',
            kind: 'quadratic',
            p0: { x: 12, y: 84 },
            p1: { x: 52, y: 24 },
            p2: { x: 90, y: 76 },
            label: 'ATC',
            color: 'gold',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_avc',
            kind: 'quadratic',
            p0: { x: 12, y: 54 },
            p1: { x: 46, y: 18 },
            p2: { x: 88, y: 62 },
            label: 'AVC',
            color: 'sage',
            dashed: false,
            labelPosition: 'end',
          },
        ],
        points: [],
        regions: [],
        annotations: [],
      };

    case 'ad_as':
      return {
        version: 2,
        axes: {
          xLabel: 'Y',
          yLabel: 'P',
          xMin: 0,
          xMax: 200,
          yMin: 0,
          yMax: 200,
          showNumericTicks: false,
        },
        curves: [
          {
            id: 'c_lras',
            kind: 'line',
            mode: 'endpoints',
            x1: 100,
            y1: 0,
            x2: 100,
            y2: 190,
            label: 'LRAS',
            color: 'gold',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_ad',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: 190,
            slope: -0.9,
            label: 'AD',
            color: 'neutral',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_sras',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: 20,
            slope: 0.8,
            label: 'SRAS',
            color: 'sage',
            dashed: false,
            labelPosition: 'end',
          },
        ],
        points: [
          {
            id: 'p_e',
            x: 100,
            y: 100,
            label: 'E',
            dropLineX: true,
            dropLineY: true,
            xTickLabel: 'Yp',
            yTickLabel: 'P0',
            color: 'gold',
          },
        ],
        regions: [],
        annotations: [],
      };

    case 'is_lm':
      return {
        version: 2,
        axes: {
          xLabel: 'Y',
          yLabel: 'r (%)',
          xMin: 0,
          xMax: 240,
          yMin: 0,
          yMax: 14,
          showNumericTicks: true,
        },
        curves: [
          {
            id: 'c_is',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: 12,
            slope: -0.04,
            label: 'IS',
            color: 'gold',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_lm',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: 1,
            slope: 0.03,
            label: 'LM',
            color: 'sage',
            dashed: false,
            labelPosition: 'end',
          },
        ],
        points: [
          {
            id: 'p_e',
            x: 157.14,
            y: 5.71,
            label: 'E0',
            dropLineX: true,
            dropLineY: true,
            xTickLabel: 'Y0',
            yTickLabel: 'r0',
            color: 'gold',
          },
        ],
        regions: [],
        annotations: [],
      };

    case 'ppf':
      return {
        version: 2,
        axes: {
          xLabel: 'Good X',
          yLabel: 'Good Y',
          xMin: 0,
          xMax: 120,
          yMin: 0,
          yMax: 120,
          showNumericTicks: true,
        },
        curves: [
          {
            id: 'c_ppf',
            kind: 'quadratic',
            p0: { x: 0, y: 100 },
            p1: { x: 92, y: 92 },
            p2: { x: 100, y: 0 },
            label: 'PPF',
            color: 'gold',
            dashed: false,
            labelPosition: 'mid',
          },
        ],
        points: [
          {
            id: 'p_a',
            x: 71,
            y: 71,
            label: 'A',
            dropLineX: true,
            dropLineY: true,
            color: 'sage',
          },
        ],
        regions: [],
        annotations: [],
      };

    case 'price_control':
      return {
        version: 2,
        axes: {
          xLabel: 'Q',
          yLabel: 'P',
          xMin: 0,
          xMax: 110,
          yMin: 0,
          yMax: 110,
          showNumericTicks: true,
        },
        curves: [
          {
            id: 'c_d',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: 100,
            slope: -1,
            label: 'D',
            color: 'gold',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_s',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: 10,
            slope: 0.8,
            label: 'S',
            color: 'sage',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_pc',
            kind: 'line',
            mode: 'endpoints',
            x1: 0,
            y1: 34,
            x2: 100,
            y2: 34,
            label: 'P_max',
            color: 'red',
            dashed: true,
            labelPosition: 'end',
          },
        ],
        points: [
          {
            id: 'p_qs',
            x: 30,
            y: 34,
            label: 'Qs',
            dropLineX: true,
            dropLineY: false,
            xTickLabel: 'Qs',
            color: 'sage',
          },
          {
            id: 'p_qd',
            x: 66,
            y: 34,
            label: 'Qd',
            dropLineX: true,
            dropLineY: false,
            xTickLabel: 'Qd',
            color: 'gold',
          },
        ],
        regions: [
          {
            id: 'r_dwl',
            label: 'DWL',
            vertices: [
              { x: 30, y: 70 },
              { x: 50, y: 50 },
              { x: 30, y: 34 },
            ],
            color: 'red',
            opacity: 0.24,
          },
        ],
        annotations: [
          {
            id: 'a_shortage',
            kind: 'arrow',
            from: { x: 30, y: 24 },
            to: { x: 66, y: 24 },
            label: 'Shortage',
            color: 'red',
          },
        ],
      };

    case 'indifference_budget':
      return {
        version: 2,
        axes: {
          xLabel: 'Good X',
          yLabel: 'Good Y',
          xMin: 0,
          xMax: 100,
          yMin: 0,
          yMax: 100,
          showNumericTicks: false,
        },
        curves: [
          {
            id: 'c_bl',
            kind: 'line',
            mode: 'endpoints',
            x1: 0,
            y1: 80,
            x2: 80,
            y2: 0,
            label: 'BL',
            color: 'neutral',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_ic',
            kind: 'hyperbola',
            k: 1600,
            h: 0,
            v: 0,
            label: 'IC1',
            color: 'gold',
            dashed: false,
            labelPosition: 'end',
          },
        ],
        points: [
          {
            id: 'p_opt',
            x: 40,
            y: 40,
            label: 'E*',
            dropLineX: true,
            dropLineY: true,
            xTickLabel: 'X*',
            yTickLabel: 'Y*',
            color: 'gold',
          },
        ],
        regions: [],
        annotations: [],
      };
  }
}

// ---------------------------------------------------------------------------
// Legacy `v1` (8-Model) -> `v2` Read-Only Normalizer
// ---------------------------------------------------------------------------

function readLegacyTaxAmount(rawObj: Record<string, unknown>): number {
  const candidates = [
    rawObj.initialTax,
    rawObj.tax,
    rawObj.taxT,
    rawObj['TAX T'],
    rawObj.exciseTax,
  ];
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val;
    }
    if (typeof val === 'string' && val.trim() !== '') {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return 0;
}

function buildMeta(cfg: EconDiagramConfig): Pick<UniversalGraphV2, 'title' | 'caption'> {
  const title =
    cfg.titleId || cfg.titleEn
      ? {
          ...(cfg.titleId ? { id: cfg.titleId } : {}),
          ...(cfg.titleEn ? { en: cfg.titleEn } : {}),
        }
      : undefined;
  const caption =
    cfg.captionId || cfg.captionEn
      ? {
          ...(cfg.captionId ? { id: cfg.captionId } : {}),
          ...(cfg.captionEn ? { en: cfg.captionEn } : {}),
        }
      : undefined;
  return {
    ...(title ? { title } : {}),
    ...(caption ? { caption } : {}),
  };
}

/**
 * Normalizes any raw `diagram_config` JSON from Postgres:
 * - Passes valid `v2` configs directly.
 * - Converts all 8 legacy `v1` diagram models into `v2` primitives on read without
 *   mutating the database (including reading `initialTax` / `tax` / `TAX T` on legacy
 *   `Supply & Demand + Excise Tax` configs).
 */
export function normalizeDiagramConfig(raw: unknown): UniversalGraphV2 | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  if (isUniversalGraphV2(raw)) {
    const parsed = UniversalGraphV2Schema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }

  const rawObj = raw as Record<string, unknown>;
  const legacy = parseEconDiagramConfig(raw);
  if (!legacy) return null;

  const meta = buildMeta(legacy);

  switch (legacy.model) {
    case 'supply-demand': {
      const deltaD = legacy.initialDeltaD ?? 0;
      const deltaS = legacy.initialDeltaS ?? 0;
      const tax = Math.max(legacy.initialTax ?? 0, readLegacyTaxAmount(rawObj));
      const aEff = legacy.a0 + deltaD;
      const cEff = legacy.c0 - deltaS;
      const built = buildExciseTaxGraph({
        a0: aEff,
        b: legacy.b,
        c0: cEff,
        d: legacy.d,
        tax,
        showNumericTicks: true,
        ...meta,
      });
      return built.graph;
    }

    case 'ad-as': {
      const res = solveAdAs(legacy, legacy.initialDeltaAD ?? 0, legacy.initialDeltaSRAS ?? 0);
      const xMax = Math.max(180, Math.ceil((legacy.yp * 2) / 20) * 20);
      const yMax = Math.max(200, Math.ceil((Math.max(legacy.a0, res.a) + 40) / 20) * 20);
      return {
        version: 2,
        ...meta,
        axes: { xLabel: 'Y', yLabel: 'P', xMin: 0, xMax, yMin: 0, yMax, showNumericTicks: true },
        curves: [
          {
            id: 'c_lras',
            kind: 'line',
            mode: 'endpoints',
            x1: legacy.yp,
            y1: 0,
            x2: legacy.yp,
            y2: yMax,
            label: 'LRAS',
            color: 'gold',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_ad',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: res.a,
            slope: -legacy.b,
            label: Math.abs(legacy.initialDeltaAD ?? 0) > 0.01 ? "AD'" : 'AD',
            color: 'neutral',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_sras',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: res.c,
            slope: legacy.d,
            label: Math.abs(legacy.initialDeltaSRAS ?? 0) > 0.01 ? "SRAS'" : 'SRAS',
            color: 'sage',
            dashed: false,
            labelPosition: 'end',
          },
        ],
        points: [
          {
            id: 'p_e',
            x: round2(res.yStar),
            y: round2(res.pStar),
            label: 'E',
            dropLineX: true,
            dropLineY: true,
            xTickLabel: String(round2(res.yStar)),
            yTickLabel: String(round2(res.pStar)),
            color: 'gold',
          },
        ],
        regions: [],
        annotations: [],
      };
    }

    case 'is-lm': {
      const res = solveIsLm(legacy, legacy.initialDeltaG ?? 0, legacy.initialDeltaM ?? 0);
      const xMax = Math.max(240, Math.ceil(((legacy.a0 + 6) / legacy.b) / 20) * 20);
      const yMax = Math.max(14, Math.ceil((legacy.a0 + 6) / 2) * 2);
      return {
        version: 2,
        ...meta,
        axes: { xLabel: 'Y', yLabel: 'r (%)', xMin: 0, xMax, yMin: 0, yMax, showNumericTicks: true },
        curves: [
          {
            id: 'c_is',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: res.a,
            slope: -legacy.b,
            label: Math.abs(legacy.initialDeltaG ?? 0) > 0.01 ? "IS'" : 'IS',
            color: 'gold',
            dashed: false,
            labelPosition: 'end',
          },
          {
            id: 'c_lm',
            kind: 'line',
            mode: 'slope_intercept',
            intercept: res.c,
            slope: legacy.d,
            label: Math.abs(legacy.initialDeltaM ?? 0) > 0.01 ? "LM'" : 'LM',
            color: 'sage',
            dashed: false,
            labelPosition: 'end',
          },
        ],
        points: [
          {
            id: 'p_e',
            x: round2(res.yStar),
            y: round2(res.rStar),
            label: 'E',
            dropLineX: true,
            dropLineY: true,
            xTickLabel: String(round2(res.yStar)),
            yTickLabel: String(round2(res.rStar)),
            color: 'gold',
          },
        ],
        regions: [],
        annotations: [],
      };
    }

    case 'monopoly': {
      const res = solveMonopoly(legacy.a, legacy.b, legacy.c);
      const xMax = Math.max(100, Math.ceil(((legacy.a + 20) / legacy.b) / 10) * 10);
      const yMax = Math.max(100, Math.ceil((legacy.a + 20) / 10) * 10);
      const regions: GraphRegion[] = [];
      if (res.csPolygon.length >= 3) {
        regions.push({ id: 'r_cs', label: 'CS', vertices: res.csPolygon.map((p) => ({ x: round2(p.x), y: round2(p.y) })), color: 'sage', opacity: 0.18 });
      }
      if (res.profitPolygon.length >= 4) {
        regions.push({ id: 'r_pi', label: 'Profit', vertices: res.profitPolygon.map((p) => ({ x: round2(p.x), y: round2(p.y) })), color: 'gold', opacity: 0.2 });
      }
      if (res.dwlPolygon.length >= 3) {
        regions.push({ id: 'r_dwl', label: 'DWL', vertices: res.dwlPolygon.map((p) => ({ x: round2(p.x), y: round2(p.y) })), color: 'red', opacity: 0.26 });
      }
      return {
        version: 2,
        ...meta,
        axes: { xLabel: 'Q', yLabel: 'P', xMin: 0, xMax, yMin: 0, yMax, showNumericTicks: true },
        curves: [
          { id: 'c_d', kind: 'line', mode: 'slope_intercept', intercept: legacy.a, slope: -legacy.b, label: 'D', color: 'gold', dashed: false, labelPosition: 'end' },
          { id: 'c_mr', kind: 'line', mode: 'slope_intercept', intercept: legacy.a, slope: -2 * legacy.b, label: 'MR', color: 'slate', dashed: true, labelPosition: 'end' },
          { id: 'c_mc', kind: 'line', mode: 'endpoints', x1: 0, y1: legacy.c, x2: xMax, y2: legacy.c, label: 'MC', color: 'sage', dashed: false, labelPosition: 'end' },
        ],
        points:
          res.qMonopoly > 0
            ? [
                {
                  id: 'p_m',
                  x: round2(res.qMonopoly),
                  y: round2(res.pMonopoly),
                  label: 'M',
                  dropLineX: true,
                  dropLineY: true,
                  xTickLabel: String(round2(res.qMonopoly)),
                  yTickLabel: String(round2(res.pMonopoly)),
                  color: 'gold',
                },
              ]
            : [],
        regions,
        annotations: [],
      };
    }

    case 'ppf': {
      const res = solvePpf(legacy, legacy.initialDeltaX ?? 0, legacy.initialDeltaY ?? 0);
      const xMax = Math.max(120, Math.ceil((res.xMax + 20) / 20) * 20);
      const yMax = Math.max(120, Math.ceil((res.yMax + 20) / 20) * 20);
      const midPt = res.activeCurve[Math.floor(res.activeCurve.length / 2)] ?? { x: res.xMax * 0.7, y: res.yMax * 0.7 };
      // Control point fitting quadratic Bezier through midpoint at t = 0.5: p1 = 2*mid - 0.5*(p0 + p2)
      const ctrl = {
        x: round2(2 * midPt.x - 0.5 * res.xMax),
        y: round2(2 * midPt.y - 0.5 * res.yMax),
      };
      return {
        version: 2,
        ...meta,
        axes: {
          xLabel: legacy.goodXLabel || 'X',
          yLabel: legacy.goodYLabel || 'Y',
          xMin: 0,
          xMax,
          yMin: 0,
          yMax,
          showNumericTicks: true,
        },
        curves: [
          {
            id: 'c_ppf',
            kind: 'quadratic',
            p0: { x: 0, y: round2(res.yMax) },
            p1: ctrl,
            p2: { x: round2(res.xMax), y: 0 },
            label: 'PPF',
            color: 'gold',
            dashed: false,
            labelPosition: 'mid',
          },
        ],
        points: [
          {
            id: 'p_pt',
            x: round2(res.pointX),
            y: round2(res.pointY),
            label: 'A',
            dropLineX: true,
            dropLineY: true,
            color: 'sage',
          },
        ],
        regions: [],
        annotations: [],
      };
    }

    case 'trade-tariff': {
      const tariff = legacy.initialTariff ?? 12;
      const res = solveTradeTariff(legacy, legacy.worldPrice, tariff);
      const xMax = Math.max(100, Math.ceil(((legacy.a0 + 10) / legacy.b) / 10) * 10);
      const yMax = Math.max(100, Math.ceil((legacy.a0 + 15) / 10) * 10);
      const curves: GraphCurve[] = [
        { id: 'c_d', kind: 'line', mode: 'slope_intercept', intercept: legacy.a0, slope: -legacy.b, label: 'D', color: 'gold', dashed: false, labelPosition: 'end' },
        { id: 'c_s', kind: 'line', mode: 'slope_intercept', intercept: legacy.c0, slope: legacy.d, label: 'S', color: 'sage', dashed: false, labelPosition: 'end' },
        { id: 'c_pw', kind: 'line', mode: 'endpoints', x1: 0, y1: legacy.worldPrice, x2: xMax, y2: legacy.worldPrice, label: 'Pw', color: 'slate', dashed: true, labelPosition: 'end' },
      ];
      if (tariff > 0) {
        curves.push({
          id: 'c_pt',
          kind: 'line',
          mode: 'endpoints',
          x1: 0,
          y1: round2(res.domesticPrice),
          x2: xMax,
          y2: round2(res.domesticPrice),
          label: 'Pw + t',
          color: 'red',
          dashed: false,
          labelPosition: 'end',
        });
      }
      const regions: GraphRegion[] = [];
      if (res.tariffRevPolygon.length >= 4) {
        regions.push({ id: 'r_trev', label: 'Tariff', vertices: res.tariffRevPolygon.map((p) => ({ x: round2(p.x), y: round2(p.y) })), color: 'gold', opacity: 0.22 });
      }
      if (res.dwlProdPolygon.length >= 3) {
        regions.push({ id: 'r_dwl1', label: 'DWL', vertices: res.dwlProdPolygon.map((p) => ({ x: round2(p.x), y: round2(p.y) })), color: 'red', opacity: 0.26 });
      }
      if (res.dwlConsPolygon.length >= 3) {
        regions.push({ id: 'r_dwl2', label: 'DWL', vertices: res.dwlConsPolygon.map((p) => ({ x: round2(p.x), y: round2(p.y) })), color: 'red', opacity: 0.26 });
      }
      return {
        version: 2,
        ...meta,
        axes: { xLabel: 'Q', yLabel: 'P', xMin: 0, xMax, yMin: 0, yMax, showNumericTicks: true },
        curves,
        points: [],
        regions,
        annotations: [],
      };
    }

    case 'phillips-curve': {
      const res = solvePhillipsCurve(
        legacy,
        legacy.un,
        legacy.initialDeltaExpected ?? 0,
        legacy.initialShock ?? 0
      );
      const intercept = res.activeIntercept;
      return {
        version: 2,
        ...meta,
        axes: { xLabel: 'u (%)', yLabel: 'π (%)', xMin: 0, xMax: 12, yMin: 0, yMax: 12, showNumericTicks: true },
        curves: [
          { id: 'c_lrpc', kind: 'line', mode: 'endpoints', x1: legacy.un, y1: 0, x2: legacy.un, y2: 12, label: 'LRPC', color: 'gold', dashed: false, labelPosition: 'end' },
          { id: 'c_srpc', kind: 'line', mode: 'slope_intercept', intercept: round2(intercept), slope: -legacy.slope, label: 'SRPC', color: 'sage', dashed: false, labelPosition: 'end' },
        ],
        points: [
          {
            id: 'p_pc',
            x: round2(legacy.un),
            y: round2(res.activeInflation),
            label: 'E',
            dropLineX: true,
            dropLineY: true,
            color: 'gold',
          },
        ],
        regions: [],
        annotations: [],
      };
    }

    case 'lorenz-gini': {
      const res = solveLorenzGini(legacy, legacy.initialRedistribution ?? 0);
      const mid = res.activeCurve[Math.floor(res.activeCurve.length / 2)] ?? { x: 50, y: 20 };
      const ctrl = {
        x: round2(2 * mid.x - 50),
        y: round2(2 * mid.y - 50),
      };
      return {
        version: 2,
        ...meta,
        axes: { xLabel: 'Pop (%)', yLabel: 'Inc (%)', xMin: 0, xMax: 100, yMin: 0, yMax: 100, showNumericTicks: true },
        curves: [
          { id: 'c_eq', kind: 'line', mode: 'endpoints', x1: 0, y1: 0, x2: 100, y2: 100, label: 'Equality', color: 'neutral', dashed: true, labelPosition: 'end' },
          { id: 'c_lor', kind: 'quadratic', p0: { x: 0, y: 0 }, p1: ctrl, p2: { x: 100, y: 100 }, label: 'Lorenz', color: 'gold', dashed: false, labelPosition: 'mid' },
        ],
        points: [],
        regions: [],
        annotations: [
          {
            id: 'a_gini',
            kind: 'text',
            x: 24,
            y: 78,
            text: `Gini = ${res.activeGini.toFixed(2)}`,
            color: 'gold',
          },
        ],
      };
    }
  }
}
