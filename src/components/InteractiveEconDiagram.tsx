'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import {
  EconDiagramConfig,
  Point2D,
  solveAdAs,
  solveIsLm,
  solveLorenzGini,
  solveMonopoly,
  solvePhillipsCurve,
  solvePpf,
  solveSupplyDemand,
  solveTradeTariff,
} from '@/lib/econ-models';
import {
  isUniversalGraphV2,
  type AnyDiagramConfig,
} from '@/lib/universal-graph';
import { UniversalEconGraph } from '@/components/diagrams/UniversalEconGraph';

interface InteractiveEconDiagramProps {
  config: AnyDiagramConfig;
  /** When true (e.g., attached as a Problem Statement exam figure), renders a clean static figure without interactive sliders. */
  readOnly?: boolean;
}

const SVG_W = 460;
const SVG_H = 310;
const PAD = { left: 54, right: 26, top: 22, bottom: 42 };
const PLOT_W = SVG_W - PAD.left - PAD.right;
const PLOT_H = SVG_H - PAD.top - PAD.bottom;

function fmt(n: number, decimals = 1): string {
  const fixed = Math.abs(n) < 1e-9 ? 0 : n;
  return fixed.toFixed(decimals);
}

function fmtSigned(n: number, decimals = 1): string {
  if (Math.abs(n) < 0.05) return '0.0';
  return `${n > 0 ? '+' : ''}${n.toFixed(decimals)}`;
}

/** Clip a line y = intercept + slope * x to the visible domain [0, xMax] x [0, yMax]. */
function clipLinearCurve(
  intercept: number,
  slope: number,
  xMax: number,
  yMax: number
): [Point2D, Point2D] | null {
  const pts: Point2D[] = [];
  const addIfInside = (x: number, y: number) => {
    if (x >= -1e-6 && x <= xMax + 1e-6 && y >= -1e-6 && y <= yMax + 1e-6) {
      const cx = Math.min(xMax, Math.max(0, x));
      const cy = Math.min(yMax, Math.max(0, y));
      if (!pts.some((p) => Math.hypot(p.x - cx, p.y - cy) < 1e-3)) {
        pts.push({ x: cx, y: cy });
      }
    }
  };

  addIfInside(0, intercept);
  addIfInside(xMax, intercept + slope * xMax);
  if (Math.abs(slope) > 1e-9) {
    addIfInside(-intercept / slope, 0);
    addIfInside((yMax - intercept) / slope, yMax);
  }
  if (pts.length < 2) return null;
  pts.sort((p1, p2) => p1.x - p2.x);
  return [pts[0], pts[pts.length - 1]];
}

function TouchParameterControl({
  id,
  label,
  displayValue,
  valueClassName = 'text-gold',
  min,
  max,
  step,
  value,
  onChange,
}: {
  id: string;
  label: string;
  displayValue: string;
  valueClassName?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (next: number) => void;
}) {
  const clamp = (v: number) => {
    const rounded = Math.round(v / step) * step;
    const fixed = Number(rounded.toFixed(6));
    return Math.min(max, Math.max(min, fixed));
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="font-medium text-fg">
          {label}
        </label>
        <span className={`mono tabular-nums font-bold ${valueClassName}`}>{displayValue}</span>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onChange(clamp(value - step))}
          disabled={value <= min + 1e-9}
          aria-label={`Decrease ${label}`}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[2px] border border-line bg-panel text-fg transition-colors hover:border-gold hover:text-gold disabled:opacity-40 md:min-h-[32px] md:min-w-[32px]"
        >
          <Minus className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="min-h-[44px] w-full cursor-pointer accent-gold md:min-h-[28px]"
        />
        <button
          type="button"
          onClick={() => onChange(clamp(value + step))}
          disabled={value >= max - 1e-9}
          aria-label={`Increase ${label}`}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[2px] border border-line bg-panel text-fg transition-colors hover:border-gold hover:text-gold disabled:opacity-40 md:min-h-[32px] md:min-w-[32px]"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
}

export function InteractiveEconDiagram({ config, readOnly = false }: InteractiveEconDiagramProps) {
  if (isUniversalGraphV2(config)) {
    return <UniversalEconGraph config={config} readOnly={readOnly} />;
  }
  return <LegacyInteractiveEconDiagram config={config} readOnly={readOnly} />;
}

function readLegacyTax(cfg: EconDiagramConfig): number {
  if (cfg.model !== 'supply-demand') return 0;
  const raw = cfg as unknown as Record<string, unknown>;
  const val = cfg.initialTax ?? raw.tax ?? raw.taxT ?? raw['TAX T'];
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function LegacyInteractiveEconDiagram({
  config,
  readOnly = false,
}: {
  config: EconDiagramConfig;
  readOnly?: boolean;
}) {
  const { uiLang } = useAuth();

  // Model-specific interactive slider states
  const [deltaD, setDeltaD] = useState(
    config.model === 'supply-demand' ? (config.initialDeltaD ?? 0) : 0
  );
  const [deltaS, setDeltaS] = useState(
    config.model === 'supply-demand' ? (config.initialDeltaS ?? 0) : 0
  );
  const [tax, setTax] = useState(() => readLegacyTax(config));
  const [showWelfare, setShowWelfare] = useState(true);

  // Sync legacy v1 tax & shift defaults whenever config prop updates (fixes live preview tax lag)
  useEffect(() => {
    if (config.model === 'supply-demand') {
      setDeltaD(config.initialDeltaD ?? 0);
      setDeltaS(config.initialDeltaS ?? 0);
      setTax(readLegacyTax(config));
    }
  }, [config]);

  const [deltaAD, setDeltaAD] = useState(
    config.model === 'ad-as' ? (config.initialDeltaAD ?? 0) : 0
  );
  const [deltaSRAS, setDeltaSRAS] = useState(
    config.model === 'ad-as' ? (config.initialDeltaSRAS ?? 0) : 0
  );

  const [deltaG, setDeltaG] = useState(
    config.model === 'is-lm' ? (config.initialDeltaG ?? 0) : 0
  );
  const [deltaM, setDeltaM] = useState(
    config.model === 'is-lm' ? (config.initialDeltaM ?? 0) : 0
  );

  const [monoA, setMonoA] = useState(config.model === 'monopoly' ? config.a : 100);
  const [monoMC, setMonoMC] = useState(config.model === 'monopoly' ? config.c : 20);

  // New model 5: PPF
  const [ppfDeltaX, setPpfDeltaX] = useState(
    config.model === 'ppf' ? (config.initialDeltaX ?? 0) : 0
  );
  const [ppfDeltaY, setPpfDeltaY] = useState(
    config.model === 'ppf' ? (config.initialDeltaY ?? 0) : 0
  );
  const [ppfShare, setPpfShare] = useState(0.55);

  // New model 6: International Trade & Tariff
  const [tradeWorldP, setTradeWorldP] = useState(
    config.model === 'trade-tariff' ? config.worldPrice : 30
  );
  const [tradeTariff, setTradeTariff] = useState(
    config.model === 'trade-tariff' ? (config.initialTariff ?? 12) : 12
  );

  // New model 7: Phillips Curve
  const [pcUnemp, setPcUnemp] = useState(
    config.model === 'phillips-curve' ? config.un : 5
  );
  const [pcDeltaExp, setPcDeltaExp] = useState(
    config.model === 'phillips-curve' ? (config.initialDeltaExpected ?? 0) : 0
  );
  const [pcShock, setPcShock] = useState(
    config.model === 'phillips-curve' ? (config.initialShock ?? 0) : 0
  );

  // New model 8: Lorenz Curve & Gini
  const [lorenzRedist, setLorenzRedist] = useState(
    config.model === 'lorenz-gini' ? (config.initialRedistribution ?? 0) : 0
  );

  const resetSliders = () => {
    if (config.model === 'supply-demand') {
      setDeltaD(config.initialDeltaD ?? 0);
      setDeltaS(config.initialDeltaS ?? 0);
      setTax(config.initialTax ?? 0);
    } else if (config.model === 'ad-as') {
      setDeltaAD(config.initialDeltaAD ?? 0);
      setDeltaSRAS(config.initialDeltaSRAS ?? 0);
    } else if (config.model === 'is-lm') {
      setDeltaG(config.initialDeltaG ?? 0);
      setDeltaM(config.initialDeltaM ?? 0);
    } else if (config.model === 'monopoly') {
      setMonoA(config.a);
      setMonoMC(config.c);
    } else if (config.model === 'ppf') {
      setPpfDeltaX(config.initialDeltaX ?? 0);
      setPpfDeltaY(config.initialDeltaY ?? 0);
      setPpfShare(0.55);
    } else if (config.model === 'trade-tariff') {
      setTradeWorldP(config.worldPrice);
      setTradeTariff(config.initialTariff ?? 12);
    } else if (config.model === 'phillips-curve') {
      setPcUnemp(config.un);
      setPcDeltaExp(config.initialDeltaExpected ?? 0);
      setPcShock(config.initialShock ?? 0);
    } else if (config.model === 'lorenz-gini') {
      setLorenzRedist(config.initialRedistribution ?? 0);
    }
  };

  // Exact analytical solvers
  const sdRes = useMemo(
    () => (config.model === 'supply-demand' ? solveSupplyDemand(config, deltaD, deltaS, tax) : null),
    [config, deltaD, deltaS, tax]
  );
  const adAsRes = useMemo(
    () => (config.model === 'ad-as' ? solveAdAs(config, deltaAD, deltaSRAS) : null),
    [config, deltaAD, deltaSRAS]
  );
  const isLmRes = useMemo(
    () => (config.model === 'is-lm' ? solveIsLm(config, deltaG, deltaM) : null),
    [config, deltaG, deltaM]
  );
  const monoRes = useMemo(
    () => (config.model === 'monopoly' ? solveMonopoly(monoA, config.b, monoMC) : null),
    [config, monoA, monoMC]
  );
  const ppfRes = useMemo(
    () => (config.model === 'ppf' ? solvePpf(config, ppfDeltaX, ppfDeltaY, ppfShare) : null),
    [config, ppfDeltaX, ppfDeltaY, ppfShare]
  );
  const tradeRes = useMemo(
    () => (config.model === 'trade-tariff' ? solveTradeTariff(config, tradeWorldP, tradeTariff) : null),
    [config, tradeWorldP, tradeTariff]
  );
  const pcRes = useMemo(
    () => (config.model === 'phillips-curve' ? solvePhillipsCurve(config, pcUnemp, pcDeltaExp, pcShock) : null),
    [config, pcUnemp, pcDeltaExp, pcShock]
  );
  const lorenzRes = useMemo(
    () => (config.model === 'lorenz-gini' ? solveLorenzGini(config, lorenzRedist) : null),
    [config, lorenzRedist]
  );

  // Coordinate bounds per model
  const bounds = useMemo(() => {
    if (config.model === 'supply-demand') {
      const xMax = Math.max(100, Math.ceil((((config.a0 + 40) / config.b) * 1.05) / 10) * 10);
      const yMax = Math.max(100, Math.ceil((config.a0 + 45) / 10) * 10);
      return { xMax, yMax, xLabel: 'Q', yLabel: 'P' };
    }
    if (config.model === 'ad-as') {
      const xMax = Math.max(180, Math.ceil((config.yp * 2) / 20) * 20);
      const yMax = Math.max(200, Math.ceil((config.a0 + 60) / 20) * 20);
      return { xMax, yMax, xLabel: 'Y', yLabel: 'P' };
    }
    if (config.model === 'is-lm') {
      const xMax = Math.max(240, Math.ceil(((config.a0 + 6) / config.b) / 20) * 20);
      const yMax = Math.max(14, Math.ceil((config.a0 + 6) / 2) * 2);
      return { xMax, yMax, xLabel: 'Y', yLabel: 'r (%)' };
    }
    if (config.model === 'monopoly') {
      const xMax = Math.max(100, Math.ceil(((config.a + 40) / config.b) / 10) * 10);
      const yMax = Math.max(100, Math.ceil((config.a + 45) / 10) * 10);
      return { xMax, yMax, xLabel: 'Q', yLabel: 'P' };
    }
    if (config.model === 'ppf') {
      const xMax = Math.max(120, Math.ceil((config.xMax + 40) / 20) * 20);
      const yMax = Math.max(120, Math.ceil((config.yMax + 40) / 20) * 20);
      return { xMax, yMax, xLabel: config.goodXLabel || 'X', yLabel: config.goodYLabel || 'Y' };
    }
    if (config.model === 'trade-tariff') {
      const xMax = Math.max(100, Math.ceil(((config.a0 + 10) / config.b) / 10) * 10);
      const yMax = Math.max(100, Math.ceil((config.a0 + 15) / 10) * 10);
      return { xMax, yMax, xLabel: 'Q', yLabel: 'P' };
    }
    if (config.model === 'phillips-curve') {
      return { xMax: 12, yMax: 12, xLabel: 'u (%)', yLabel: 'π (%)' };
    }
    return { xMax: 100, yMax: 100, xLabel: 'Pop (%)', yLabel: 'Inc (%)' };
  }, [config]);

  const toSvgX = (x: number) =>
    PAD.left + (Math.min(bounds.xMax, Math.max(0, x)) / bounds.xMax) * PLOT_W;
  const toSvgY = (y: number) =>
    PAD.top + PLOT_H - (Math.min(bounds.yMax, Math.max(0, y)) / bounds.yMax) * PLOT_H;
  const polyStr = (pts: Point2D[]) =>
    pts.map((p) => `${toSvgX(p.x).toFixed(1)},${toSvgY(p.y).toFixed(1)}`).join(' ');
  const pathStr = (pts: Point2D[]) =>
    pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toSvgX(p.x).toFixed(1)} ${toSvgY(p.y).toFixed(1)}`)
      .join(' ');

  const defaultTitles: Record<EconDiagramConfig['model'], { id: string; en: string }> = {
    'supply-demand': {
      id: 'Kurva Permintaan, Penawaran & Pajak Spesifik',
      en: 'Supply, Demand & Excise Tax',
    },
    'ad-as': {
      id: 'Keseimbangan AD–SRAS–LRAS',
      en: 'AD–SRAS–LRAS Equilibrium',
    },
    'is-lm': {
      id: 'Kebijakan Fiskal & Moneter (IS–LM)',
      en: 'IS–LM Policy Model',
    },
    monopoly: {
      id: 'Monopoli vs Persaingan Sempurna',
      en: 'Monopoly vs. Competitive Benchmark',
    },
    ppf: {
      id: 'Batas Kemungkinan Produksi (PPF)',
      en: 'Production Possibility Frontier (PPF)',
    },
    'trade-tariff': {
      id: 'Perdagangan Internasional & Tarif Impor',
      en: 'International Trade & Import Tariff',
    },
    'phillips-curve': {
      id: 'Kurva Phillips (SRPC & LRPC)',
      en: 'Phillips Curve (SRPC & LRPC)',
    },
    'lorenz-gini': {
      id: 'Kurva Lorenz & Koefisien Gini',
      en: 'Lorenz Curve & Gini Coefficient',
    },
  };

  const title =
    (uiLang === 'id' ? config.titleId || config.titleEn : config.titleEn || config.titleId) ||
    defaultTitles[config.model][uiLang];
  const caption =
    uiLang === 'id' ? config.captionId || config.captionEn : config.captionEn || config.captionId;

  const ticks = [0.25, 0.5, 0.75, 1];
  const supportsWelfareToggle =
    config.model === 'supply-demand' ||
    config.model === 'monopoly' ||
    config.model === 'trade-tariff';

  return (
    <div className="my-5 w-full max-w-full overflow-hidden rounded-[2px] border border-line bg-panel p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
        <div>
          <div className="eyebrow text-gold">
            {readOnly
              ? pick(uiLang, 'Gambar Soal', 'Exam Figure')
              : pick(uiLang, 'Diagram Ekonomi Interaktif', 'Interactive Economics Diagram')}
          </div>
          <h3 className="mt-0.5 font-serif text-sm font-medium text-fg">{title}</h3>
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={resetSliders}
            className="btn-ghost py-1 text-xs"
            aria-label={pick(uiLang, 'Reset kurva ke awal', 'Reset to initial parameters')}
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{pick(uiLang, 'Reset', 'Reset')}</span>
          </button>
        )}
      </div>

      <div className={readOnly ? 'mx-auto max-w-xl' : 'grid grid-cols-1 gap-4 xl:grid-cols-12'}>
        {/* Responsive SVG Plot */}
        <div className={`w-full max-w-full overflow-hidden ${readOnly ? '' : 'xl:col-span-7'}`}>
          <svg
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            className="h-auto w-full max-w-full rounded-[2px] border border-line bg-canvas select-none"
            role="img"
            aria-label={title}
          >
            {/* Subtle coordinate gridlines & ticks */}
            {ticks.map((f) => {
              const xv = bounds.xMax * f;
              const yv = bounds.yMax * f;
              const sx = toSvgX(xv);
              const sy = toSvgY(yv);
              return (
                <g key={f}>
                  <line
                    x1={sx}
                    y1={PAD.top}
                    x2={sx}
                    y2={PAD.top + PLOT_H}
                    className="stroke-line/65"
                    strokeWidth="0.7"
                  />
                  <line
                    x1={PAD.left}
                    y1={sy}
                    x2={PAD.left + PLOT_W}
                    y2={sy}
                    className="stroke-line/65"
                    strokeWidth="0.7"
                  />
                  <text
                    x={sx}
                    y={PAD.top + PLOT_H + 17}
                    textAnchor="middle"
                    className="mono fill-muted text-[11px]"
                  >
                    {bounds.xMax <= 20 ? fmt(xv, 0) : Math.round(xv)}
                  </text>
                  <text
                    x={PAD.left - 8}
                    y={sy + 4}
                    textAnchor="end"
                    className="mono fill-muted text-[11px]"
                  >
                    {bounds.yMax <= 25 ? fmt(yv, 0) : Math.round(yv)}
                  </text>
                </g>
              );
            })}

            {/* Axes */}
            <line
              x1={PAD.left}
              y1={PAD.top}
              x2={PAD.left}
              y2={PAD.top + PLOT_H}
              className="stroke-muted"
              strokeWidth="1.4"
            />
            <line
              x1={PAD.left}
              y1={PAD.top + PLOT_H}
              x2={PAD.left + PLOT_W}
              y2={PAD.top + PLOT_H}
              className="stroke-muted"
              strokeWidth="1.4"
            />
            <text
              x={PAD.left - 6}
              y={PAD.top - 6}
              textAnchor="end"
              className="mono fill-fg text-[11px] font-semibold"
            >
              {bounds.yLabel}
            </text>
            <text
              x={PAD.left + PLOT_W + 4}
              y={PAD.top + PLOT_H + 4}
              textAnchor="start"
              className="mono fill-fg text-[11px] font-semibold"
            >
              {bounds.xLabel}
            </text>

            {/* ── MODEL 1: SUPPLY & DEMAND + TAX ── */}
            {config.model === 'supply-demand' &&
              sdRes &&
              (() => {
                const baseD = clipLinearCurve(config.a0, -config.b, bounds.xMax, bounds.yMax);
                const baseS = clipLinearCurve(config.c0, config.d, bounds.xMax, bounds.yMax);
                const curD = clipLinearCurve(sdRes.a, -config.b, bounds.xMax, bounds.yMax);
                const curS = clipLinearCurve(sdRes.c, config.d, bounds.xMax, bounds.yMax);
                const taxS =
                  sdRes.tax > 0
                    ? clipLinearCurve(sdRes.c + sdRes.tax, config.d, bounds.xMax, bounds.yMax)
                    : null;
                const isShifted = Math.abs(deltaD) > 0.01 || Math.abs(deltaS) > 0.01 || tax > 0.01;

                return (
                  <g>
                    {showWelfare && sdRes.csPolygon.length >= 3 && (
                      <polygon points={polyStr(sdRes.csPolygon)} className="fill-ac/20" />
                    )}
                    {showWelfare && sdRes.psPolygon.length >= 3 && (
                      <polygon points={polyStr(sdRes.psPolygon)} className="fill-gold/15" />
                    )}
                    {showWelfare && sdRes.taxPolygon.length >= 4 && (
                      <polygon points={polyStr(sdRes.taxPolygon)} className="fill-muted/25" />
                    )}
                    {showWelfare && sdRes.dwlPolygon.length >= 3 && (
                      <polygon points={polyStr(sdRes.dwlPolygon)} className="fill-wa/30" />
                    )}

                    {isShifted && baseD && (
                      <line
                        x1={toSvgX(baseD[0].x)}
                        y1={toSvgY(baseD[0].y)}
                        x2={toSvgX(baseD[1].x)}
                        y2={toSvgY(baseD[1].y)}
                        className="stroke-muted/45"
                        strokeWidth="1.3"
                        strokeDasharray="4 3"
                      />
                    )}
                    {isShifted && baseS && (
                      <line
                        x1={toSvgX(baseS[0].x)}
                        y1={toSvgY(baseS[0].y)}
                        x2={toSvgX(baseS[1].x)}
                        y2={toSvgY(baseS[1].y)}
                        className="stroke-muted/45"
                        strokeWidth="1.3"
                        strokeDasharray="4 3"
                      />
                    )}

                    {curD && (
                      <>
                        <line
                          x1={toSvgX(curD[0].x)}
                          y1={toSvgY(curD[0].y)}
                          x2={toSvgX(curD[1].x)}
                          y2={toSvgY(curD[1].y)}
                          className="stroke-gold"
                          strokeWidth="2.2"
                        />
                        <text
                          x={toSvgX(curD[1].x) - 6}
                          y={toSvgY(curD[1].y) - 6}
                          textAnchor="end"
                          className="mono fill-gold text-[11px] font-bold"
                        >
                          {Math.abs(deltaD) > 0.01 ? "D'" : 'D'}
                        </text>
                      </>
                    )}
                    {curS && (
                      <>
                        <line
                          x1={toSvgX(curS[0].x)}
                          y1={toSvgY(curS[0].y)}
                          x2={toSvgX(curS[1].x)}
                          y2={toSvgY(curS[1].y)}
                          className="stroke-ac"
                          strokeWidth="2.2"
                        />
                        <text
                          x={toSvgX(curS[1].x) - 4}
                          y={toSvgY(curS[1].y) + 12}
                          textAnchor="end"
                          className="mono fill-ac text-[11px] font-bold"
                        >
                          {Math.abs(deltaS) > 0.01 ? "S'" : 'S'}
                        </text>
                      </>
                    )}
                    {taxS && (
                      <>
                        <line
                          x1={toSvgX(taxS[0].x)}
                          y1={toSvgY(taxS[0].y)}
                          x2={toSvgX(taxS[1].x)}
                          y2={toSvgY(taxS[1].y)}
                          className="stroke-wa"
                          strokeWidth="2"
                        />
                        <text
                          x={toSvgX(taxS[1].x) - 4}
                          y={toSvgY(taxS[1].y) - 5}
                          textAnchor="end"
                          className="mono fill-wa text-[11px] font-bold"
                        >
                          S + t
                        </text>
                      </>
                    )}

                    {isShifted && (
                      <circle cx={toSvgX(sdRes.qBase)} cy={toSvgY(sdRes.pBase)} r="3" className="fill-muted/70" />
                    )}

                    {sdRes.qStar > 0 && (
                      <>
                        <line
                          x1={PAD.left}
                          y1={toSvgY(sdRes.pBuyer)}
                          x2={toSvgX(sdRes.qStar)}
                          y2={toSvgY(sdRes.pBuyer)}
                          className="stroke-muted"
                          strokeWidth="1"
                          strokeDasharray="3 2"
                        />
                        <line
                          x1={toSvgX(sdRes.qStar)}
                          y1={toSvgY(sdRes.pBuyer)}
                          x2={toSvgX(sdRes.qStar)}
                          y2={PAD.top + PLOT_H}
                          className="stroke-muted"
                          strokeWidth="1"
                          strokeDasharray="3 2"
                        />
                        {sdRes.tax > 0 && (
                          <>
                            <line
                              x1={PAD.left}
                              y1={toSvgY(sdRes.pSeller)}
                              x2={toSvgX(sdRes.qStar)}
                              y2={toSvgY(sdRes.pSeller)}
                              className="stroke-muted"
                              strokeWidth="1"
                              strokeDasharray="3 2"
                            />
                            <circle
                              cx={toSvgX(sdRes.qStar)}
                              cy={toSvgY(sdRes.pSeller)}
                              r="3.5"
                              className="fill-ac stroke-canvas"
                              strokeWidth="1.2"
                            />
                          </>
                        )}
                        <circle
                          cx={toSvgX(sdRes.qStar)}
                          cy={toSvgY(sdRes.pBuyer)}
                          r="4.2"
                          className="fill-gold stroke-canvas"
                          strokeWidth="1.4"
                        />
                      </>
                    )}
                  </g>
                );
              })()}

            {/* ── MODEL 2: AD-AS ── */}
            {config.model === 'ad-as' &&
              adAsRes &&
              (() => {
                const baseAD = clipLinearCurve(config.a0, -config.b, bounds.xMax, bounds.yMax);
                const baseSRAS = clipLinearCurve(config.c0, config.d, bounds.xMax, bounds.yMax);
                const curAD = clipLinearCurve(adAsRes.a, -config.b, bounds.xMax, bounds.yMax);
                const curSRAS = clipLinearCurve(adAsRes.c, config.d, bounds.xMax, bounds.yMax);
                const isShifted = Math.abs(deltaAD) > 0.01 || Math.abs(deltaSRAS) > 0.01;
                const lrasX = toSvgX(adAsRes.yp);

                return (
                  <g>
                    <line
                      x1={lrasX}
                      y1={PAD.top}
                      x2={lrasX}
                      y2={PAD.top + PLOT_H}
                      className="stroke-gold"
                      strokeWidth="1.8"
                    />
                    <text x={lrasX + 4} y={PAD.top + 12} className="mono fill-gold text-[11px] font-bold">
                      LRAS
                    </text>

                    {isShifted && baseAD && (
                      <line
                        x1={toSvgX(baseAD[0].x)}
                        y1={toSvgY(baseAD[0].y)}
                        x2={toSvgX(baseAD[1].x)}
                        y2={toSvgY(baseAD[1].y)}
                        className="stroke-muted/45"
                        strokeWidth="1.3"
                        strokeDasharray="4 3"
                      />
                    )}
                    {isShifted && baseSRAS && (
                      <line
                        x1={toSvgX(baseSRAS[0].x)}
                        y1={toSvgY(baseSRAS[0].y)}
                        x2={toSvgX(baseSRAS[1].x)}
                        y2={toSvgY(baseSRAS[1].y)}
                        className="stroke-muted/45"
                        strokeWidth="1.3"
                        strokeDasharray="4 3"
                      />
                    )}

                    {curAD && (
                      <>
                        <line
                          x1={toSvgX(curAD[0].x)}
                          y1={toSvgY(curAD[0].y)}
                          x2={toSvgX(curAD[1].x)}
                          y2={toSvgY(curAD[1].y)}
                          className="stroke-fg"
                          strokeWidth="2.2"
                        />
                        <text
                          x={toSvgX(curAD[1].x) - 6}
                          y={toSvgY(curAD[1].y) - 6}
                          textAnchor="end"
                          className="mono fill-fg text-[11px] font-bold"
                        >
                          {Math.abs(deltaAD) > 0.01 ? "AD'" : 'AD'}
                        </text>
                      </>
                    )}
                    {curSRAS && (
                      <>
                        <line
                          x1={toSvgX(curSRAS[0].x)}
                          y1={toSvgY(curSRAS[0].y)}
                          x2={toSvgX(curSRAS[1].x)}
                          y2={toSvgY(curSRAS[1].y)}
                          className="stroke-ac"
                          strokeWidth="2.2"
                        />
                        <text
                          x={toSvgX(curSRAS[1].x) - 4}
                          y={toSvgY(curSRAS[1].y) + 12}
                          textAnchor="end"
                          className="mono fill-ac text-[11px] font-bold"
                        >
                          {Math.abs(deltaSRAS) > 0.01 ? "SRAS'" : 'SRAS'}
                        </text>
                      </>
                    )}

                    {isShifted && (
                      <circle cx={toSvgX(adAsRes.yBase)} cy={toSvgY(adAsRes.pBase)} r="3" className="fill-muted/70" />
                    )}

                    <line
                      x1={PAD.left}
                      y1={toSvgY(adAsRes.pStar)}
                      x2={toSvgX(adAsRes.yStar)}
                      y2={toSvgY(adAsRes.pStar)}
                      className="stroke-muted"
                      strokeWidth="1"
                      strokeDasharray="3 2"
                    />
                    <line
                      x1={toSvgX(adAsRes.yStar)}
                      y1={toSvgY(adAsRes.pStar)}
                      x2={toSvgX(adAsRes.yStar)}
                      y2={PAD.top + PLOT_H}
                      className="stroke-muted"
                      strokeWidth="1"
                      strokeDasharray="3 2"
                    />
                    <circle
                      cx={toSvgX(adAsRes.yStar)}
                      cy={toSvgY(adAsRes.pStar)}
                      r="4.2"
                      className="fill-gold stroke-canvas"
                      strokeWidth="1.4"
                    />
                  </g>
                );
              })()}

            {/* ── MODEL 3: IS-LM ── */}
            {config.model === 'is-lm' &&
              isLmRes &&
              (() => {
                const baseIS = clipLinearCurve(config.a0, -config.b, bounds.xMax, bounds.yMax);
                const baseLM = clipLinearCurve(config.c0, config.d, bounds.xMax, bounds.yMax);
                const curIS = clipLinearCurve(isLmRes.a, -config.b, bounds.xMax, bounds.yMax);
                const curLM = clipLinearCurve(isLmRes.c, config.d, bounds.xMax, bounds.yMax);
                const isShifted = Math.abs(deltaG) > 0.01 || Math.abs(deltaM) > 0.01;

                return (
                  <g>
                    {isShifted && baseIS && (
                      <line
                        x1={toSvgX(baseIS[0].x)}
                        y1={toSvgY(baseIS[0].y)}
                        x2={toSvgX(baseIS[1].x)}
                        y2={toSvgY(baseIS[1].y)}
                        className="stroke-muted/45"
                        strokeWidth="1.3"
                        strokeDasharray="4 3"
                      />
                    )}
                    {isShifted && baseLM && (
                      <line
                        x1={toSvgX(baseLM[0].x)}
                        y1={toSvgY(baseLM[0].y)}
                        x2={toSvgX(baseLM[1].x)}
                        y2={toSvgY(baseLM[1].y)}
                        className="stroke-muted/45"
                        strokeWidth="1.3"
                        strokeDasharray="4 3"
                      />
                    )}

                    {curIS && (
                      <>
                        <line
                          x1={toSvgX(curIS[0].x)}
                          y1={toSvgY(curIS[0].y)}
                          x2={toSvgX(curIS[1].x)}
                          y2={toSvgY(curIS[1].y)}
                          className="stroke-gold"
                          strokeWidth="2.2"
                        />
                        <text
                          x={toSvgX(curIS[1].x) - 6}
                          y={toSvgY(curIS[1].y) - 6}
                          textAnchor="end"
                          className="mono fill-gold text-[11px] font-bold"
                        >
                          {Math.abs(deltaG) > 0.01 ? "IS'" : 'IS'}
                        </text>
                      </>
                    )}
                    {curLM && (
                      <>
                        <line
                          x1={toSvgX(curLM[0].x)}
                          y1={toSvgY(curLM[0].y)}
                          x2={toSvgX(curLM[1].x)}
                          y2={toSvgY(curLM[1].y)}
                          className="stroke-ac"
                          strokeWidth="2.2"
                        />
                        <text
                          x={toSvgX(curLM[1].x) - 4}
                          y={toSvgY(curLM[1].y) + 12}
                          textAnchor="end"
                          className="mono fill-ac text-[11px] font-bold"
                        >
                          {Math.abs(deltaM) > 0.01 ? "LM'" : 'LM'}
                        </text>
                      </>
                    )}

                    {isShifted && (
                      <circle cx={toSvgX(isLmRes.yBase)} cy={toSvgY(isLmRes.rBase)} r="3" className="fill-muted/70" />
                    )}

                    <line
                      x1={PAD.left}
                      y1={toSvgY(isLmRes.rStar)}
                      x2={toSvgX(isLmRes.yStar)}
                      y2={toSvgY(isLmRes.rStar)}
                      className="stroke-muted"
                      strokeWidth="1"
                      strokeDasharray="3 2"
                    />
                    <line
                      x1={toSvgX(isLmRes.yStar)}
                      y1={toSvgY(isLmRes.rStar)}
                      x2={toSvgX(isLmRes.yStar)}
                      y2={PAD.top + PLOT_H}
                      className="stroke-muted"
                      strokeWidth="1"
                      strokeDasharray="3 2"
                    />
                    <circle
                      cx={toSvgX(isLmRes.yStar)}
                      cy={toSvgY(isLmRes.rStar)}
                      r="4.2"
                      className="fill-gold stroke-canvas"
                      strokeWidth="1.4"
                    />
                  </g>
                );
              })()}

            {/* ── MODEL 4: MONOPOLY ── */}
            {config.model === 'monopoly' &&
              monoRes &&
              (() => {
                const demandLine = clipLinearCurve(monoRes.a, -monoRes.b, bounds.xMax, bounds.yMax);
                const mrLine = clipLinearCurve(monoRes.a, -2 * monoRes.b, bounds.xMax, bounds.yMax);
                const mcY = toSvgY(monoRes.mc);

                return (
                  <g>
                    {showWelfare && monoRes.csPolygon.length >= 3 && (
                      <polygon points={polyStr(monoRes.csPolygon)} className="fill-ac/20" />
                    )}
                    {showWelfare && monoRes.profitPolygon.length >= 4 && (
                      <polygon points={polyStr(monoRes.profitPolygon)} className="fill-gold/20" />
                    )}
                    {showWelfare && monoRes.dwlPolygon.length >= 3 && (
                      <polygon points={polyStr(monoRes.dwlPolygon)} className="fill-wa/30" />
                    )}

                    {demandLine && (
                      <>
                        <line
                          x1={toSvgX(demandLine[0].x)}
                          y1={toSvgY(demandLine[0].y)}
                          x2={toSvgX(demandLine[1].x)}
                          y2={toSvgY(demandLine[1].y)}
                          className="stroke-gold"
                          strokeWidth="2.2"
                        />
                        <text
                          x={toSvgX(demandLine[1].x) - 6}
                          y={toSvgY(demandLine[1].y) - 6}
                          textAnchor="end"
                          className="mono fill-gold text-[11px] font-bold"
                        >
                          D (AR)
                        </text>
                      </>
                    )}
                    {mrLine && (
                      <>
                        <line
                          x1={toSvgX(mrLine[0].x)}
                          y1={toSvgY(mrLine[0].y)}
                          x2={toSvgX(mrLine[1].x)}
                          y2={toSvgY(mrLine[1].y)}
                          className="stroke-muted"
                          strokeWidth="1.8"
                          strokeDasharray="4 3"
                        />
                        <text
                          x={toSvgX(mrLine[1].x) + 4}
                          y={toSvgY(mrLine[1].y) - 5}
                          className="mono fill-muted text-[11px] font-bold"
                        >
                          MR
                        </text>
                      </>
                    )}

                    <line
                      x1={PAD.left}
                      y1={mcY}
                      x2={PAD.left + PLOT_W}
                      y2={mcY}
                      className="stroke-wa"
                      strokeWidth="2"
                    />
                    <text
                      x={PAD.left + PLOT_W - 4}
                      y={mcY - 5}
                      textAnchor="end"
                      className="mono fill-wa text-[11px] font-bold"
                    >
                      MC = {fmt(monoRes.mc, 0)}
                    </text>

                    {monoRes.qMonopoly > 0 && (
                      <>
                        <line
                          x1={PAD.left}
                          y1={toSvgY(monoRes.pMonopoly)}
                          x2={toSvgX(monoRes.qMonopoly)}
                          y2={toSvgY(monoRes.pMonopoly)}
                          className="stroke-muted"
                          strokeWidth="1"
                          strokeDasharray="3 2"
                        />
                        <line
                          x1={toSvgX(monoRes.qMonopoly)}
                          y1={toSvgY(monoRes.pMonopoly)}
                          x2={toSvgX(monoRes.qMonopoly)}
                          y2={PAD.top + PLOT_H}
                          className="stroke-muted"
                          strokeWidth="1"
                          strokeDasharray="3 2"
                        />
                        <line
                          x1={toSvgX(monoRes.qCompetitive)}
                          y1={mcY}
                          x2={toSvgX(monoRes.qCompetitive)}
                          y2={PAD.top + PLOT_H}
                          className="stroke-muted/70"
                          strokeWidth="1"
                          strokeDasharray="2 2"
                        />
                        <circle
                          cx={toSvgX(monoRes.qMonopoly)}
                          cy={toSvgY(monoRes.pMonopoly)}
                          r="4.2"
                          className="fill-gold stroke-canvas"
                          strokeWidth="1.4"
                        />
                        <circle
                          cx={toSvgX(monoRes.qMonopoly)}
                          cy={mcY}
                          r="3.5"
                          className="fill-wa stroke-canvas"
                          strokeWidth="1.2"
                        />
                        <circle
                          cx={toSvgX(monoRes.qCompetitive)}
                          cy={mcY}
                          r="3.5"
                          className="fill-ac stroke-canvas"
                          strokeWidth="1.2"
                        />
                      </>
                    )}
                  </g>
                );
              })()}

            {/* ── MODEL 5: PRODUCTION POSSIBILITY FRONTIER (PPF) ── */}
            {config.model === 'ppf' &&
              ppfRes &&
              (() => {
                const isShifted = Math.abs(ppfDeltaX) > 0.01 || Math.abs(ppfDeltaY) > 0.01;
                const fillPts = [
                  { x: 0, y: 0 },
                  ...ppfRes.activeCurve,
                  { x: ppfRes.xMax, y: 0 },
                ];
                return (
                  <g>
                    <polygon points={polyStr(fillPts)} className="fill-ac/10" />
                    {isShifted && (
                      <path
                        d={pathStr(ppfRes.baseCurve)}
                        fill="none"
                        className="stroke-muted/50"
                        strokeWidth="1.4"
                        strokeDasharray="4 3"
                      />
                    )}
                    <path
                      d={pathStr(ppfRes.activeCurve)}
                      fill="none"
                      className="stroke-gold"
                      strokeWidth="2.4"
                    />
                    {/* Efficient point on frontier */}
                    <line
                      x1={PAD.left}
                      y1={toSvgY(ppfRes.pointY)}
                      x2={toSvgX(ppfRes.pointX)}
                      y2={toSvgY(ppfRes.pointY)}
                      className="stroke-muted"
                      strokeWidth="1"
                      strokeDasharray="3 2"
                    />
                    <line
                      x1={toSvgX(ppfRes.pointX)}
                      y1={toSvgY(ppfRes.pointY)}
                      x2={toSvgX(ppfRes.pointX)}
                      y2={PAD.top + PLOT_H}
                      className="stroke-muted"
                      strokeWidth="1"
                      strokeDasharray="3 2"
                    />
                    <circle
                      cx={toSvgX(ppfRes.pointX)}
                      cy={toSvgY(ppfRes.pointY)}
                      r="4.5"
                      className="fill-gold stroke-canvas"
                      strokeWidth="1.5"
                    />
                    <text
                      x={toSvgX(ppfRes.pointX) + 7}
                      y={toSvgY(ppfRes.pointY) - 6}
                      className="mono fill-gold text-[11px] font-bold"
                    >
                      E
                    </text>

                    {/* Inefficient interior point */}
                    <circle
                      cx={toSvgX(ppfRes.inefficientPoint.x)}
                      cy={toSvgY(ppfRes.inefficientPoint.y)}
                      r="3.2"
                      className="fill-muted"
                    />
                    <text
                      x={toSvgX(ppfRes.inefficientPoint.x) + 6}
                      y={toSvgY(ppfRes.inefficientPoint.y) + 3}
                      className="mono fill-muted text-[11px]"
                    >
                      I
                    </text>

                    {/* Unattainable exterior point */}
                    <circle
                      cx={toSvgX(ppfRes.unattainablePoint.x)}
                      cy={toSvgY(ppfRes.unattainablePoint.y)}
                      r="3.2"
                      className="fill-wa"
                    />
                    <text
                      x={toSvgX(ppfRes.unattainablePoint.x) + 6}
                      y={toSvgY(ppfRes.unattainablePoint.y) + 3}
                      className="mono fill-wa text-[11px]"
                    >
                      U
                    </text>
                  </g>
                );
              })()}

            {/* ── MODEL 6: INTERNATIONAL TRADE & TARIFF ── */}
            {config.model === 'trade-tariff' &&
              tradeRes &&
              (() => {
                const domD = clipLinearCurve(config.a0, -config.b, bounds.xMax, bounds.yMax);
                const domS = clipLinearCurve(config.c0, config.d, bounds.xMax, bounds.yMax);
                const pwY = toSvgY(tradeRes.worldPrice);
                const ptY = toSvgY(tradeRes.domesticPrice);

                return (
                  <g>
                    {showWelfare && tradeRes.tariffRevPolygon.length >= 4 && (
                      <polygon points={polyStr(tradeRes.tariffRevPolygon)} className="fill-gold/25" />
                    )}
                    {showWelfare && tradeRes.dwlProdPolygon.length >= 3 && (
                      <polygon points={polyStr(tradeRes.dwlProdPolygon)} className="fill-wa/35" />
                    )}
                    {showWelfare && tradeRes.dwlConsPolygon.length >= 3 && (
                      <polygon points={polyStr(tradeRes.dwlConsPolygon)} className="fill-wa/35" />
                    )}

                    {domD && (
                      <>
                        <line
                          x1={toSvgX(domD[0].x)}
                          y1={toSvgY(domD[0].y)}
                          x2={toSvgX(domD[1].x)}
                          y2={toSvgY(domD[1].y)}
                          className="stroke-fg"
                          strokeWidth="2.1"
                        />
                        <text
                          x={toSvgX(domD[1].x) - 6}
                          y={toSvgY(domD[1].y) - 6}
                          textAnchor="end"
                          className="mono fill-fg text-[11px] font-bold"
                        >
                          D_dom
                        </text>
                      </>
                    )}
                    {domS && (
                      <>
                        <line
                          x1={toSvgX(domS[0].x)}
                          y1={toSvgY(domS[0].y)}
                          x2={toSvgX(domS[1].x)}
                          y2={toSvgY(domS[1].y)}
                          className="stroke-ac"
                          strokeWidth="2.1"
                        />
                        <text
                          x={toSvgX(domS[1].x) - 4}
                          y={toSvgY(domS[1].y) + 12}
                          textAnchor="end"
                          className="mono fill-ac text-[11px] font-bold"
                        >
                          S_dom
                        </text>
                      </>
                    )}

                    {/* World Price Pw */}
                    <line
                      x1={PAD.left}
                      y1={pwY}
                      x2={PAD.left + PLOT_W}
                      y2={pwY}
                      className="stroke-muted"
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                    />
                    <text x={PAD.left + PLOT_W - 4} y={pwY + 11} textAnchor="end" className="mono fill-muted text-[11px]">
                      Pw = {fmt(tradeRes.worldPrice, 0)}
                    </text>

                    {/* Post-tariff domestic price Pt */}
                    {tradeRes.tariff > 0 && (
                      <>
                        <line
                          x1={PAD.left}
                          y1={ptY}
                          x2={PAD.left + PLOT_W}
                          y2={ptY}
                          className="stroke-gold"
                          strokeWidth="2"
                        />
                        <text x={PAD.left + PLOT_W - 4} y={ptY - 5} textAnchor="end" className="mono fill-gold text-[11px] font-bold">
                          Pw + t = {fmt(tradeRes.domesticPrice, 0)}
                        </text>
                      </>
                    )}

                    {/* Vertical drop lines for Qs and Qd */}
                    <line
                      x1={toSvgX(tradeRes.qsTariff)}
                      y1={ptY}
                      x2={toSvgX(tradeRes.qsTariff)}
                      y2={PAD.top + PLOT_H}
                      className="stroke-muted/70"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                    />
                    <line
                      x1={toSvgX(tradeRes.qdTariff)}
                      y1={ptY}
                      x2={toSvgX(tradeRes.qdTariff)}
                      y2={PAD.top + PLOT_H}
                      className="stroke-muted/70"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                    />
                    <circle cx={toSvgX(tradeRes.qsTariff)} cy={ptY} r="3.5" className="fill-ac stroke-canvas" strokeWidth="1.2" />
                    <circle cx={toSvgX(tradeRes.qdTariff)} cy={ptY} r="3.5" className="fill-gold stroke-canvas" strokeWidth="1.2" />
                  </g>
                );
              })()}

            {/* ── MODEL 7: PHILLIPS CURVE (SRPC & LRPC) ── */}
            {config.model === 'phillips-curve' &&
              pcRes &&
              (() => {
                const baseSrpc = clipLinearCurve(pcRes.baseIntercept, -pcRes.slope, bounds.xMax, bounds.yMax);
                const curSrpc = clipLinearCurve(pcRes.activeIntercept, -pcRes.slope, bounds.xMax, bounds.yMax);
                const lrpcX = toSvgX(pcRes.un);
                const isShifted = Math.abs(pcDeltaExp) > 0.01 || Math.abs(pcShock) > 0.01;

                return (
                  <g>
                    <line
                      x1={lrpcX}
                      y1={PAD.top}
                      x2={lrpcX}
                      y2={PAD.top + PLOT_H}
                      className="stroke-gold"
                      strokeWidth="2"
                    />
                    <text x={lrpcX + 4} y={PAD.top + 12} className="mono fill-gold text-[11px] font-bold">
                      LRPC (uₙ={fmt(pcRes.un, 1)}%)
                    </text>

                    {isShifted && baseSrpc && (
                      <line
                        x1={toSvgX(baseSrpc[0].x)}
                        y1={toSvgY(baseSrpc[0].y)}
                        x2={toSvgX(baseSrpc[1].x)}
                        y2={toSvgY(baseSrpc[1].y)}
                        className="stroke-muted/45"
                        strokeWidth="1.3"
                        strokeDasharray="4 3"
                      />
                    )}
                    {curSrpc && (
                      <>
                        <line
                          x1={toSvgX(curSrpc[0].x)}
                          y1={toSvgY(curSrpc[0].y)}
                          x2={toSvgX(curSrpc[1].x)}
                          y2={toSvgY(curSrpc[1].y)}
                          className="stroke-ac"
                          strokeWidth="2.2"
                        />
                        <text
                          x={toSvgX(curSrpc[1].x) - 6}
                          y={toSvgY(curSrpc[1].y) - 6}
                          textAnchor="end"
                          className="mono fill-ac text-[11px] font-bold"
                        >
                          {isShifted ? "SRPC'" : 'SRPC'}
                        </text>
                      </>
                    )}

                    {/* Active point */}
                    <line
                      x1={PAD.left}
                      y1={toSvgY(pcRes.activeInflation)}
                      x2={toSvgX(pcRes.activeUnemployment)}
                      y2={toSvgY(pcRes.activeInflation)}
                      className="stroke-muted"
                      strokeWidth="1"
                      strokeDasharray="3 2"
                    />
                    <line
                      x1={toSvgX(pcRes.activeUnemployment)}
                      y1={toSvgY(pcRes.activeInflation)}
                      x2={toSvgX(pcRes.activeUnemployment)}
                      y2={PAD.top + PLOT_H}
                      className="stroke-muted"
                      strokeWidth="1"
                      strokeDasharray="3 2"
                    />
                    <circle
                      cx={toSvgX(pcRes.activeUnemployment)}
                      cy={toSvgY(pcRes.activeInflation)}
                      r="4.2"
                      className="fill-gold stroke-canvas"
                      strokeWidth="1.4"
                    />
                  </g>
                );
              })()}

            {/* ── MODEL 8: LORENZ CURVE & GINI COEFFICIENT ── */}
            {config.model === 'lorenz-gini' &&
              lorenzRes &&
              (() => {
                const isShifted = Math.abs(lorenzRedist) > 0.01;
                return (
                  <g>
                    {/* Shaded Inequality Area A */}
                    <polygon points={polyStr(lorenzRes.inequalityPolygon)} className="fill-gold/20" />
                    {/* 45-degree Line of Perfect Equality */}
                    <line
                      x1={toSvgX(0)}
                      y1={toSvgY(0)}
                      x2={toSvgX(100)}
                      y2={toSvgY(100)}
                      className="stroke-muted"
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                    />
                    <text
                      x={toSvgX(42)}
                      y={toSvgY(48)}
                      className="mono fill-muted text-[11px]"
                    >
                      45° Equality
                    </text>

                    {isShifted && (
                      <path
                        d={pathStr(lorenzRes.baseCurve)}
                        fill="none"
                        className="stroke-muted/50"
                        strokeWidth="1.3"
                        strokeDasharray="3 3"
                      />
                    )}
                    <path
                      d={pathStr(lorenzRes.activeCurve)}
                      fill="none"
                      className="stroke-gold"
                      strokeWidth="2.4"
                    />
                    <text
                      x={toSvgX(74)}
                      y={toSvgY(Math.pow(0.74, lorenzRes.activeAlpha) * 100) + 14}
                      className="mono fill-gold text-[11px] font-bold"
                    >
                      Lorenz (G={fmt(lorenzRes.activeGini, 2)})
                    </text>
                  </g>
                );
              })()}
          </svg>

          {/* Welfare Shading Toggle & Legend */}
          {supportsWelfareToggle && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
              <div className="flex flex-wrap items-center gap-3">
                {config.model === 'trade-tariff' ? (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-[1px] border border-gold/60 bg-gold/25" />{' '}
                      {pick(uiLang, 'Penerimaan Tarif', 'Tariff Rev')}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-[1px] border border-wa/70 bg-wa/35" /> DWL
                    </span>
                  </>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-[1px] border border-ac/60 bg-ac/25" /> CS
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-[1px] border border-gold/60 bg-gold/25" />{' '}
                      {config.model === 'monopoly' ? pick(uiLang, 'Laba', 'Profit') : 'PS'}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-[1px] border border-wa/70 bg-wa/35" /> DWL
                    </span>
                  </>
                )}
              </div>
              {!readOnly && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-fg">
                  <input
                    type="checkbox"
                    checked={showWelfare}
                    onChange={(e) => setShowWelfare(e.target.checked)}
                  />
                  <span>{pick(uiLang, 'Arsiran', 'Shading')}</span>
                </label>
              )}
            </div>
          )}
        </div>

        {/* Sliders & Live Analytical Readout (Hidden in Read-Only Statement Mode) */}
        {!readOnly && (
          <div className="flex flex-col justify-between space-y-4 xl:col-span-5">
            <div className="space-y-3 rounded-[2px] border border-line bg-canvas p-3.5 text-xs">
              {config.model === 'supply-demand' && (
                <>
                  <TouchParameterControl
                    id="sd-dd"
                    label={pick(uiLang, 'Pergeseran Permintaan (ΔD)', 'Demand Shift (ΔD)')}
                    displayValue={fmtSigned(deltaD, 0)}
                    valueClassName="text-gold"
                    min={-30}
                    max={30}
                    step={2}
                    value={deltaD}
                    onChange={setDeltaD}
                  />
                  <TouchParameterControl
                    id="sd-ds"
                    label={pick(uiLang, 'Pergeseran Penawaran (ΔS)', 'Supply Shift (ΔS)')}
                    displayValue={fmtSigned(deltaS, 0)}
                    valueClassName="text-ac"
                    min={-30}
                    max={30}
                    step={2}
                    value={deltaS}
                    onChange={setDeltaS}
                  />
                  <TouchParameterControl
                    id="sd-tax"
                    label={pick(uiLang, 'Pajak Spesifik per Unit (t)', 'Excise Tax per Unit (t)')}
                    displayValue={fmt(tax, 0)}
                    valueClassName="text-wa"
                    min={0}
                    max={40}
                    step={2}
                    value={tax}
                    onChange={setTax}
                  />
                </>
              )}

              {config.model === 'ad-as' && (
                <>
                  <TouchParameterControl
                    id="adas-ad"
                    label={pick(uiLang, 'Stimulus Fiskal/Moneter (ΔAD)', 'Fiscal/Monetary Shift (ΔAD)')}
                    displayValue={fmtSigned(deltaAD, 0)}
                    valueClassName="text-gold"
                    min={-50}
                    max={50}
                    step={2}
                    value={deltaAD}
                    onChange={setDeltaAD}
                  />
                  <TouchParameterControl
                    id="adas-sras"
                    label={pick(uiLang, 'Guncangan Biaya Penawaran (ΔSRAS)', 'Cost-Push Shock (ΔSRAS)')}
                    displayValue={fmtSigned(deltaSRAS, 0)}
                    valueClassName="text-ac"
                    min={-40}
                    max={40}
                    step={2}
                    value={deltaSRAS}
                    onChange={setDeltaSRAS}
                  />
                </>
              )}

              {config.model === 'is-lm' && (
                <>
                  <TouchParameterControl
                    id="islm-g"
                    label={pick(uiLang, 'Kebijakan Fiskal / Belanja (ΔG)', 'Fiscal Stimulus (ΔG)')}
                    displayValue={fmtSigned(deltaG, 1)}
                    valueClassName="text-gold"
                    min={-4}
                    max={4}
                    step={0.5}
                    value={deltaG}
                    onChange={setDeltaG}
                  />
                  <TouchParameterControl
                    id="islm-m"
                    label={pick(uiLang, 'Ekspansi Uang Riil (ΔM)', 'Real Money Supply (ΔM)')}
                    displayValue={fmtSigned(deltaM, 1)}
                    valueClassName="text-ac"
                    min={-4}
                    max={4}
                    step={0.5}
                    value={deltaM}
                    onChange={setDeltaM}
                  />
                </>
              )}

              {config.model === 'monopoly' && (
                <>
                  <TouchParameterControl
                    id="mono-a"
                    label={pick(uiLang, 'Intersep Permintaan (a)', 'Demand Intercept (a)')}
                    displayValue={fmt(monoA, 0)}
                    valueClassName="text-gold"
                    min={40}
                    max={140}
                    step={2}
                    value={monoA}
                    onChange={setMonoA}
                  />
                  <TouchParameterControl
                    id="mono-mc"
                    label={pick(uiLang, 'Biaya Marjinal Konstan (MC)', 'Constant Marginal Cost (MC)')}
                    displayValue={fmt(monoMC, 0)}
                    valueClassName="text-wa"
                    min={0}
                    max={80}
                    step={2}
                    value={monoMC}
                    onChange={setMonoMC}
                  />
                </>
              )}

              {config.model === 'ppf' && (
                <>
                  <TouchParameterControl
                    id="ppf-dx"
                    label={pick(uiLang, 'Pertumbuhan Kapasitas X (ΔX)', 'Good X Capacity Shift (ΔX)')}
                    displayValue={fmtSigned(ppfDeltaX, 0)}
                    valueClassName="text-gold"
                    min={-30}
                    max={35}
                    step={5}
                    value={ppfDeltaX}
                    onChange={setPpfDeltaX}
                  />
                  <TouchParameterControl
                    id="ppf-dy"
                    label={pick(uiLang, 'Pertumbuhan Kapasitas Y (ΔY)', 'Good Y Capacity Shift (ΔY)')}
                    displayValue={fmtSigned(ppfDeltaY, 0)}
                    valueClassName="text-ac"
                    min={-30}
                    max={35}
                    step={5}
                    value={ppfDeltaY}
                    onChange={setPpfDeltaY}
                  />
                  <TouchParameterControl
                    id="ppf-share"
                    label={pick(uiLang, 'Titik Alokasi (E)', 'Allocation Point (E)')}
                    displayValue={`${Math.round(ppfShare * 100)}% X`}
                    valueClassName="text-fg"
                    min={0.15}
                    max={0.9}
                    step={0.05}
                    value={ppfShare}
                    onChange={setPpfShare}
                  />
                </>
              )}

              {config.model === 'trade-tariff' && (
                <>
                  <TouchParameterControl
                    id="tt-pw"
                    label={pick(uiLang, 'Harga Dunia (Pw)', 'World Price (Pw)')}
                    displayValue={fmt(tradeWorldP, 0)}
                    valueClassName="text-fg"
                    min={12}
                    max={50}
                    step={2}
                    value={tradeWorldP}
                    onChange={setTradeWorldP}
                  />
                  <TouchParameterControl
                    id="tt-t"
                    label={pick(uiLang, 'Tarif Impor per Unit (t)', 'Import Tariff per Unit (t)')}
                    displayValue={fmt(tradeTariff, 0)}
                    valueClassName="text-gold"
                    min={0}
                    max={36}
                    step={2}
                    value={tradeTariff}
                    onChange={setTradeTariff}
                  />
                </>
              )}

              {config.model === 'phillips-curve' && (
                <>
                  <TouchParameterControl
                    id="pc-u"
                    label={pick(uiLang, 'Tingkat Pengangguran (u)', 'Unemployment Rate (u)')}
                    displayValue={`${fmt(pcUnemp, 1)}%`}
                    valueClassName="text-gold"
                    min={1.5}
                    max={10.5}
                    step={0.5}
                    value={pcUnemp}
                    onChange={setPcUnemp}
                  />
                  <TouchParameterControl
                    id="pc-pe"
                    label={pick(uiLang, 'Ekspektasi Inflasi (Δπᵉ)', 'Expected Inflation (Δπᵉ)')}
                    displayValue={`${fmtSigned(pcDeltaExp, 1)}%`}
                    valueClassName="text-ac"
                    min={-2}
                    max={4}
                    step={0.5}
                    value={pcDeltaExp}
                    onChange={setPcDeltaExp}
                  />
                  <TouchParameterControl
                    id="pc-shock"
                    label={pick(uiLang, 'Guncangan Penawaran', 'Supply Shock')}
                    displayValue={`${fmtSigned(pcShock, 1)}%`}
                    valueClassName="text-wa"
                    min={-2}
                    max={3}
                    step={0.5}
                    value={pcShock}
                    onChange={setPcShock}
                  />
                </>
              )}

              {config.model === 'lorenz-gini' && (
                <TouchParameterControl
                  id="lg-r"
                  label={pick(uiLang, 'Kebijakan Redistribusi Progresif', 'Progressive Redistribution')}
                  displayValue={fmtSigned(lorenzRedist, 1)}
                  valueClassName="text-gold"
                  min={-1.4}
                  max={1.4}
                  step={0.1}
                  value={lorenzRedist}
                  onChange={setLorenzRedist}
                />
              )}
            </div>

            {/* Live Analytical Metrics */}
            <div className="rounded-[2px] border border-line bg-canvas p-3.5 text-xs">
              <div className="eyebrow mb-2">
                {pick(uiLang, 'Pembacaan Analitis', 'Analytical Readout')}
              </div>

              {config.model === 'supply-demand' && sdRes && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <div className="flex justify-between"><span className="text-muted">Q*</span><span className="mono tabular-nums font-bold text-fg">{fmt(sdRes.qStar)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">ΔQ</span><span className="mono tabular-nums text-muted">{fmtSigned(sdRes.qStar - sdRes.qBase)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">Pb / Ps</span><span className="mono tabular-nums font-bold text-fg">{fmt(sdRes.pBuyer)} / {fmt(sdRes.pSeller)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">CS / PS</span><span className="mono tabular-nums text-fg">{fmt(sdRes.consumerSurplus, 0)} / {fmt(sdRes.producerSurplus, 0)}</span></div>
                  <div className="col-span-2 mt-1 flex justify-between border-t border-line pt-1.5">
                    <span className="font-semibold text-wa">Deadweight Loss</span>
                    <span className="mono tabular-nums font-bold text-wa">{fmt(sdRes.deadweightLoss, 1)}</span>
                  </div>
                </div>
              )}

              {config.model === 'ad-as' && adAsRes && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <div className="flex justify-between"><span className="text-muted">Y* / Yp</span><span className="mono tabular-nums font-bold text-fg">{fmt(adAsRes.yStar)} / {fmt(adAsRes.yp, 0)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">P*</span><span className="mono tabular-nums font-bold text-fg">{fmt(adAsRes.pStar)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">Output Gap</span><span className="mono tabular-nums font-semibold text-gold">{fmtSigned(adAsRes.outputGap)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">ΔP</span><span className="mono tabular-nums text-muted">{fmtSigned(adAsRes.deltaP)}</span></div>
                </div>
              )}

              {config.model === 'is-lm' && isLmRes && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <div className="flex justify-between"><span className="text-muted">Y*</span><span className="mono tabular-nums font-bold text-fg">{fmt(isLmRes.yStar)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">r*</span><span className="mono tabular-nums font-bold text-gold">{fmt(isLmRes.rStar, 2)}%</span></div>
                  <div className="flex justify-between"><span className="text-muted">ΔY</span><span className="mono tabular-nums text-ac">{fmtSigned(isLmRes.deltaY)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">Δr</span><span className="mono tabular-nums text-muted">{fmtSigned(isLmRes.deltaR, 2)}%</span></div>
                </div>
              )}

              {config.model === 'monopoly' && monoRes && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <div className="flex justify-between"><span className="text-muted">Qm / Qc</span><span className="mono tabular-nums font-bold text-fg">{fmt(monoRes.qMonopoly)} / {fmt(monoRes.qCompetitive)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">Pm</span><span className="mono tabular-nums font-bold text-gold">{fmt(monoRes.pMonopoly)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">{pick(uiLang, 'Laba', 'Profit')}</span><span className="mono tabular-nums font-semibold text-gold">{fmt(monoRes.monopolyProfit, 0)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">DWL</span><span className="mono tabular-nums font-bold text-wa">{fmt(monoRes.deadweightLoss, 1)}</span></div>
                </div>
              )}

              {config.model === 'ppf' && ppfRes && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <div className="flex justify-between"><span className="text-muted">Point E (X, Y)</span><span className="mono tabular-nums font-bold text-fg">({fmt(ppfRes.pointX, 0)}, {fmt(ppfRes.pointY, 0)})</span></div>
                  <div className="flex justify-between"><span className="text-muted">MRT |dY/dX|</span><span className="mono tabular-nums font-bold text-gold">{fmt(ppfRes.opportunityCostX, 2)}</span></div>
                  <div className="col-span-2 text-[11px] text-muted">
                    {pick(uiLang, 'E: Efisien · I: Tidak Efisien · U: Tidak Terjangkau', 'E: Efficient · I: Inefficient · U: Unattainable')}
                  </div>
                </div>
              )}

              {config.model === 'trade-tariff' && tradeRes && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <div className="flex justify-between"><span className="text-muted">P_dom</span><span className="mono tabular-nums font-bold text-gold">{fmt(tradeRes.domesticPrice)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">{pick(uiLang, 'Impor', 'Imports')}</span><span className="mono tabular-nums font-bold text-fg">{fmt(tradeRes.importsTariff)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">{pick(uiLang, 'Tarif Rev', 'Tariff Rev')}</span><span className="mono tabular-nums font-semibold text-gold">{fmt(tradeRes.tariffRevenue, 0)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">Total DWL</span><span className="mono tabular-nums font-bold text-wa">{fmt(tradeRes.totalDwl, 1)}</span></div>
                </div>
              )}

              {config.model === 'phillips-curve' && pcRes && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <div className="flex justify-between"><span className="text-muted">u / uₙ</span><span className="mono tabular-nums font-bold text-fg">{fmt(pcRes.activeUnemployment, 1)}% / {fmt(pcRes.un, 1)}%</span></div>
                  <div className="flex justify-between"><span className="text-muted">Inflation π</span><span className="mono tabular-nums font-bold text-gold">{fmt(pcRes.activeInflation, 2)}%</span></div>
                  <div className="col-span-2 flex justify-between border-t border-line pt-1.5">
                    <span className="text-muted">{pick(uiLang, 'Celah Pengangguran (u − uₙ)', 'Unemployment Gap (u − uₙ)')}</span>
                    <span className="mono tabular-nums font-semibold text-fg">{fmtSigned(pcRes.unemploymentGap, 1)}%</span>
                  </div>
                </div>
              )}

              {config.model === 'lorenz-gini' && lorenzRes && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <div className="flex justify-between"><span className="text-muted">Gini (G)</span><span className="mono tabular-nums font-bold text-gold">{fmt(lorenzRes.activeGini, 3)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">ΔGini</span><span className="mono tabular-nums text-ac">{fmtSigned(lorenzRes.activeGini - lorenzRes.baseGini, 3)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">Bottom 20%</span><span className="mono tabular-nums text-fg">{fmt(lorenzRes.bottom20SharePct, 1)}%</span></div>
                  <div className="flex justify-between"><span className="text-muted">Top 20%</span><span className="mono tabular-nums text-fg">{fmt(lorenzRes.top20SharePct, 1)}%</span></div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {caption && (
        <p className="mt-3 border-t border-line/70 pt-2.5 text-xs leading-relaxed text-muted">
          {caption}
        </p>
      )}
    </div>
  );
}
