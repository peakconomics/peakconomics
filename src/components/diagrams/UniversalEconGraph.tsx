'use client';

import React, { useId, useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import {
  clipLineToAxes,
  evalQuadraticBezier,
  normalizeDiagramConfig,
  sampleHyperbolaSegments,
  type GraphColorToken,
  type GraphPoint2D,
  type GraphRegionColorToken,
  type UniversalGraphV2,
} from '@/lib/universal-graph';
import type { UiLanguage } from '@/lib/types';

interface UniversalEconGraphProps {
  config: UniversalGraphV2 | unknown;
  uiLang?: UiLanguage;
  readOnly?: boolean;
  className?: string;
}

const SVG_W = 560;
const SVG_H = 360;
const PAD = { left: 56, right: 34, top: 28, bottom: 48 };
const PLOT_W = SVG_W - PAD.left - PAD.right;
const PLOT_H = SVG_H - PAD.top - PAD.bottom;

const COLOR_STROKE_CLASS: Record<GraphColorToken, string> = {
  sage: 'stroke-[var(--accent-emerald)]',
  gold: 'stroke-[var(--accent-primary)]',
  red: 'stroke-[var(--accent-crimson)]',
  slate: 'stroke-[#5D7B8A] dark:stroke-[#7FA3B5]',
  neutral: 'stroke-[var(--text-primary)]',
};

const COLOR_FILL_TEXT_CLASS: Record<GraphColorToken, string> = {
  sage: 'fill-[var(--accent-emerald)]',
  gold: 'fill-[var(--accent-primary)]',
  red: 'fill-[var(--accent-crimson)]',
  slate: 'fill-[#4A6674] dark:fill-[#8FB4C7]',
  neutral: 'fill-[var(--text-primary)]',
};

const COLOR_POINT_FILL_CLASS: Record<GraphColorToken, string> = {
  sage: 'fill-[var(--accent-emerald)]',
  gold: 'fill-[var(--accent-primary)]',
  red: 'fill-[var(--accent-crimson)]',
  slate: 'fill-[#5D7B8A] dark:fill-[#7FA3B5]',
  neutral: 'fill-[var(--text-primary)]',
};

const REGION_FILL_CLASS: Record<GraphRegionColorToken, string> = {
  sage: 'fill-[var(--accent-emerald)]',
  gold: 'fill-[var(--accent-primary)]',
  red: 'fill-[var(--accent-crimson)]',
  slate: 'fill-[#5D7B8A] dark:fill-[#7FA3B5]',
};

function formatTickValue(v: number, span: number): string {
  if (Math.abs(v) < 1e-9) return '0';
  if (span <= 20) return Number(v.toFixed(1)).toString();
  return String(Math.round(v));
}

function polygonCentroid(pts: GraphPoint2D[]): GraphPoint2D {
  if (pts.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / pts.length, y: sy / pts.length };
}

export function UniversalEconGraph({
  config,
  uiLang: propLang,
  readOnly = true,
  className = '',
}: UniversalEconGraphProps) {
  const { uiLang: ctxLang } = useAuth();
  const uiLang = propLang ?? ctxLang;
  const clipId = useId();
  const arrowMarkerId = useId();

  const graph = useMemo(() => normalizeDiagramConfig(config), [config]);
  if (!graph) return null;

  const { axes, curves, points, regions, annotations } = graph;
  const spanX = axes.xMax - axes.xMin;
  const spanY = axes.yMax - axes.yMin;

  const toSvgX = (x: number) => PAD.left + ((x - axes.xMin) / spanX) * PLOT_W;
  const toSvgY = (y: number) => PAD.top + PLOT_H - ((y - axes.yMin) / spanY) * PLOT_H;

  const titleText =
    uiLang === 'id'
      ? graph.title?.id || graph.title?.en || ''
      : graph.title?.en || graph.title?.id || '';
  const captionText =
    uiLang === 'id'
      ? graph.caption?.id || graph.caption?.en || ''
      : graph.caption?.en || graph.caption?.id || '';

  const tickFractions = [0.25, 0.5, 0.75, 1];

  const pickLabelCoord = (
    pts: GraphPoint2D[],
    pos: 'start' | 'mid' | 'end'
  ): { x: number; y: number; anchor: 'start' | 'middle' | 'end' } | null => {
    if (pts.length === 0) return null;
    const target =
      pos === 'start'
        ? pts[0]
        : pos === 'mid'
          ? pts[Math.floor(pts.length / 2)]
          : pts[pts.length - 1];
    const sx = Math.min(PAD.left + PLOT_W - 6, Math.max(PAD.left + 8, toSvgX(target.x)));
    const sy = Math.min(PAD.top + PLOT_H - 8, Math.max(PAD.top + 14, toSvgY(target.y)));
    const anchor =
      sx > PAD.left + PLOT_W - 50 ? 'end' : sx < PAD.left + 44 ? 'start' : 'middle';
    return { x: sx, y: sy - 6, anchor };
  };

  return (
    <figure
      className={`my-4 w-full max-w-[600px] overflow-hidden rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3.5 sm:p-4 ${className}`}
    >
      {titleText && (
        <div className="mb-2.5 border-b border-[var(--border-hairline)] pb-2">
          <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--accent-primary)]">
            {readOnly
              ? pick(uiLang, 'Diagram Ekonomi', 'Economics Figure')
              : pick(uiLang, 'Pratinjau Diagram', 'Graph Preview')}
          </div>
          <figcaption className="mt-0.5 font-serif text-sm font-medium text-[var(--text-primary)]">
            {titleText}
          </figcaption>
        </div>
      )}

      <svg
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        className="h-auto w-full max-w-[600px] select-none rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-canvas)]"
        role="img"
        aria-label={titleText || `${axes.yLabel} vs ${axes.xLabel}`}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={PAD.left} y={PAD.top} width={PLOT_W} height={PLOT_H} />
          </clipPath>
          <marker
            id={arrowMarkerId}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" className="fill-current" />
          </marker>
        </defs>

        {/* Layer 1: Subtle gridlines when showNumericTicks is enabled */}
        {axes.showNumericTicks &&
          tickFractions.map((f) => {
            const xv = axes.xMin + spanX * f;
            const yv = axes.yMin + spanY * f;
            const sx = toSvgX(xv);
            const sy = toSvgY(yv);
            return (
              <g key={f}>
                <line
                  x1={sx}
                  y1={PAD.top}
                  x2={sx}
                  y2={PAD.top + PLOT_H}
                  className="stroke-[var(--border-hairline)]"
                  strokeWidth="0.75"
                  opacity="0.7"
                />
                <line
                  x1={PAD.left}
                  y1={sy}
                  x2={PAD.left + PLOT_W}
                  y2={sy}
                  className="stroke-[var(--border-hairline)]"
                  strokeWidth="0.75"
                  opacity="0.7"
                />
                <text
                  x={sx}
                  y={PAD.top + PLOT_H + 18}
                  textAnchor="middle"
                  className="mono fill-[var(--text-muted)] text-[10px]"
                >
                  {formatTickValue(xv, spanX)}
                </text>
                <text
                  x={PAD.left - 8}
                  y={sy + 3.5}
                  textAnchor="end"
                  className="mono fill-[var(--text-muted)] text-[10px]"
                >
                  {formatTickValue(yv, spanY)}
                </text>
              </g>
            );
          })}

        {/* Layer 2: Shaded regions + centered labels (clipped to plot box) */}
        <g clipPath={`url(#${clipId})`}>
          {regions.map((reg) => {
            const poly = reg.vertices
              .map((v) => `${toSvgX(v.x).toFixed(1)},${toSvgY(v.y).toFixed(1)}`)
              .join(' ');
            const center = polygonCentroid(reg.vertices);
            const opacity = typeof reg.opacity === 'number' ? reg.opacity : 0.18;
            return (
              <g key={reg.id}>
                <polygon
                  points={poly}
                  className={REGION_FILL_CLASS[reg.color]}
                  fillOpacity={opacity}
                />
                {reg.label.trim() && (
                  <text
                    x={toSvgX(center.x)}
                    y={toSvgY(center.y) + 3.5}
                    textAnchor="middle"
                    className={`mono text-[10px] font-semibold ${COLOR_FILL_TEXT_CLASS[reg.color]}`}
                    style={{
                      paintOrder: 'stroke',
                      stroke: 'var(--surface-canvas)',
                      strokeWidth: '3px',
                      strokeLinejoin: 'round',
                    }}
                  >
                    {reg.label}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* Layer 3: Curves (clipped to plot box) + haloed curve labels */}
        <g clipPath={`url(#${clipId})`}>
          {curves.map((curve) => {
            const strokeClass = COLOR_STROKE_CLASS[curve.color];
            const dash = curve.dashed ? '5 4' : undefined;

            if (curve.kind === 'line') {
              const clipped = clipLineToAxes(curve, axes);
              if (!clipped) return null;
              return (
                <line
                  key={curve.id}
                  x1={toSvgX(clipped[0].x)}
                  y1={toSvgY(clipped[0].y)}
                  x2={toSvgX(clipped[1].x)}
                  y2={toSvgY(clipped[1].y)}
                  className={strokeClass}
                  strokeWidth="2.1"
                  strokeDasharray={dash}
                  strokeLinecap="round"
                />
              );
            }

            if (curve.kind === 'quadratic') {
              const d = `M ${toSvgX(curve.p0.x).toFixed(1)} ${toSvgY(curve.p0.y).toFixed(1)} Q ${toSvgX(curve.p1.x).toFixed(1)} ${toSvgY(curve.p1.y).toFixed(1)} ${toSvgX(curve.p2.x).toFixed(1)} ${toSvgY(curve.p2.y).toFixed(1)}`;
              return (
                <path
                  key={curve.id}
                  d={d}
                  fill="none"
                  className={strokeClass}
                  strokeWidth="2.1"
                  strokeDasharray={dash}
                  strokeLinecap="round"
                />
              );
            }

            // Hyperbola with asymptote-split disjoint segments
            const segs = sampleHyperbolaSegments(curve, axes);
            return (
              <g key={curve.id}>
                {segs.map((seg, sIdx) => {
                  const d = seg
                    .map(
                      (pt, pIdx) =>
                        `${pIdx === 0 ? 'M' : 'L'} ${toSvgX(pt.x).toFixed(1)} ${toSvgY(pt.y).toFixed(1)}`
                    )
                    .join(' ');
                  return (
                    <path
                      key={sIdx}
                      d={d}
                      fill="none"
                      className={strokeClass}
                      strokeWidth="2.1"
                      strokeDasharray={dash}
                      strokeLinecap="round"
                    />
                  );
                })}
              </g>
            );
          })}
        </g>

        {/* Haloed Curve Labels (outside clipPath so edge labels stay crisp) */}
        {curves.map((curve) => {
          if (!curve.label.trim()) return null;
          let pts: GraphPoint2D[] = [];
          if (curve.kind === 'line') {
            const c = clipLineToAxes(curve, axes);
            if (c) pts = [c[0], { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2 }, c[1]];
          } else if (curve.kind === 'quadratic') {
            pts = [
              evalQuadraticBezier(curve, 0.08),
              evalQuadraticBezier(curve, 0.5),
              evalQuadraticBezier(curve, 0.92),
            ];
          } else {
            const segs = sampleHyperbolaSegments(curve, axes);
            if (segs.length > 0) {
              const best = segs[segs.length - 1];
              pts = [best[0], best[Math.floor(best.length / 2)], best[best.length - 1]];
            }
          }
          const pos = pickLabelCoord(pts, curve.labelPosition);
          if (!pos) return null;
          return (
            <text
              key={`lbl-${curve.id}`}
              x={pos.x}
              y={pos.y}
              textAnchor={pos.anchor}
              className={`mono text-[11px] font-bold ${COLOR_FILL_TEXT_CLASS[curve.color]}`}
              style={{
                paintOrder: 'stroke',
                stroke: 'var(--surface-canvas)',
                strokeWidth: '3.5px',
                strokeLinejoin: 'round',
              }}
            >
              {curve.label}
            </text>
          );
        })}

        {/* Layer 4: Dashed drop lines */}
        <g clipPath={`url(#${clipId})`}>
          {points.map((pt) => {
            const sx = toSvgX(pt.x);
            const sy = toSvgY(pt.y);
            return (
              <g key={`drop-${pt.id}`}>
                {pt.dropLineX && (
                  <line
                    x1={sx}
                    y1={sy}
                    x2={sx}
                    y2={PAD.top + PLOT_H}
                    className="stroke-[var(--text-muted)]"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                    opacity="0.75"
                  />
                )}
                {pt.dropLineY && (
                  <line
                    x1={PAD.left}
                    y1={sy}
                    x2={sx}
                    y2={sy}
                    className="stroke-[var(--text-muted)]"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                    opacity="0.75"
                  />
                )}
              </g>
            );
          })}
        </g>

        {/* Layer 5: Points & Custom Tick Labels */}
        {points.map((pt) => {
          const sx = toSvgX(pt.x);
          const sy = toSvgY(pt.y);
          const insideX = sx >= PAD.left - 1 && sx <= PAD.left + PLOT_W + 1;
          const insideY = sy >= PAD.top - 1 && sy <= PAD.top + PLOT_H + 1;
          return (
            <g key={pt.id}>
              {insideX && insideY && (
                <>
                  <circle
                    cx={sx}
                    cy={sy}
                    r="4"
                    className={`${COLOR_POINT_FILL_CLASS[pt.color]} stroke-[var(--surface-canvas)]`}
                    strokeWidth="1.5"
                  />
                  {pt.label.trim() && (
                    <text
                      x={sx + 7}
                      y={sy - 6}
                      className={`mono text-[11px] font-semibold ${COLOR_FILL_TEXT_CLASS[pt.color]}`}
                      style={{
                        paintOrder: 'stroke',
                        stroke: 'var(--surface-canvas)',
                        strokeWidth: '3px',
                        strokeLinejoin: 'round',
                      }}
                    >
                      {pt.label}
                    </text>
                  )}
                </>
              )}
              {pt.dropLineX && pt.xTickLabel && insideX && (
                <text
                  x={sx}
                  y={PAD.top + PLOT_H + (axes.showNumericTicks ? 32 : 18)}
                  textAnchor="middle"
                  className={`mono text-[10px] font-semibold ${COLOR_FILL_TEXT_CLASS[pt.color]}`}
                >
                  {pt.xTickLabel}
                </text>
              )}
              {pt.dropLineY && pt.yTickLabel && insideY && (
                <text
                  x={PAD.left - 8}
                  y={sy + 3.5}
                  textAnchor="end"
                  className={`mono text-[10px] font-semibold ${COLOR_FILL_TEXT_CLASS[pt.color]}`}
                  style={{
                    paintOrder: 'stroke',
                    stroke: 'var(--surface-canvas)',
                    strokeWidth: '3px',
                  }}
                >
                  {pt.yTickLabel}
                </text>
              )}
            </g>
          );
        })}

        {/* Layer 6: Annotations (text & arrows) */}
        {annotations.map((ann) => {
          if (ann.kind === 'text' && typeof ann.x === 'number' && typeof ann.y === 'number' && ann.text) {
            return (
              <text
                key={ann.id}
                x={toSvgX(ann.x)}
                y={toSvgY(ann.y)}
                className={`mono text-[11px] font-medium ${COLOR_FILL_TEXT_CLASS[ann.color]}`}
                style={{
                  paintOrder: 'stroke',
                  stroke: 'var(--surface-canvas)',
                  strokeWidth: '3px',
                }}
              >
                {ann.text}
              </text>
            );
          }
          if (ann.kind === 'arrow' && ann.from && ann.to) {
            const x1 = toSvgX(ann.from.x);
            const y1 = toSvgY(ann.from.y);
            const x2 = toSvgX(ann.to.x);
            const y2 = toSvgY(ann.to.y);
            return (
              <g key={ann.id} className={COLOR_FILL_TEXT_CLASS[ann.color]}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  className={COLOR_STROKE_CLASS[ann.color]}
                  strokeWidth="1.5"
                  markerEnd={`url(#${arrowMarkerId})`}
                />
                {ann.label && (
                  <text
                    x={(x1 + x2) / 2}
                    y={(y1 + y2) / 2 - 6}
                    textAnchor="middle"
                    className={`mono text-[10px] font-semibold ${COLOR_FILL_TEXT_CLASS[ann.color]}`}
                    style={{
                      paintOrder: 'stroke',
                      stroke: 'var(--surface-canvas)',
                      strokeWidth: '3px',
                    }}
                  >
                    {ann.label}
                  </text>
                )}
              </g>
            );
          }
          return null;
        })}

        {/* Layer 7: Axes + Arrowheads + Axis Labels */}
        <g className="text-[var(--text-muted)]">
          <line
            x1={PAD.left}
            y1={PAD.top + PLOT_H}
            x2={PAD.left}
            y2={PAD.top - 4}
            className="stroke-[var(--text-muted)]"
            strokeWidth="1.5"
            markerEnd={`url(#${arrowMarkerId})`}
          />
          <line
            x1={PAD.left}
            y1={PAD.top + PLOT_H}
            x2={PAD.left + PLOT_W + 4}
            y2={PAD.top + PLOT_H}
            className="stroke-[var(--text-muted)]"
            strokeWidth="1.5"
            markerEnd={`url(#${arrowMarkerId})`}
          />
        </g>

        <text
          x={PAD.left}
          y={PAD.top - 11}
          textAnchor="middle"
          className="mono fill-[var(--text-primary)] text-[11px] font-semibold"
        >
          {axes.yLabel}
        </text>
        <text
          x={PAD.left + PLOT_W + 12}
          y={PAD.top + PLOT_H + 4}
          textAnchor="start"
          className="mono fill-[var(--text-primary)] text-[11px] font-semibold"
        >
          {axes.xLabel}
        </text>
      </svg>

      {captionText && (
        <p className="mt-2.5 text-xs leading-relaxed text-[var(--text-muted)]">{captionText}</p>
      )}
    </figure>
  );
}
