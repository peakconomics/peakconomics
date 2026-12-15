'use client';

import React, { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import {
  EconDiagramConfig,
  Point2D,
  solveAdAs,
  solveIsLm,
  solveMonopoly,
  solveSupplyDemand,
} from '@/lib/econ-models';

interface InteractiveEconDiagramProps {
  config: EconDiagramConfig;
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

export function InteractiveEconDiagram({ config }: InteractiveEconDiagramProps) {
  const { uiLang } = useAuth();

  // Model-specific interactive slider states
  const [deltaD, setDeltaD] = useState(
    config.model === 'supply-demand' ? (config.initialDeltaD ?? 0) : 0
  );
  const [deltaS, setDeltaS] = useState(
    config.model === 'supply-demand' ? (config.initialDeltaS ?? 0) : 0
  );
  const [tax, setTax] = useState(
    config.model === 'supply-demand' ? (config.initialTax ?? 0) : 0
  );
  const [showWelfare, setShowWelfare] = useState(true);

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
    }
  };

  // Compute exact analytical results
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

  // Coordinate bounds per model (fixed generously so curves visibly shift instead of rescaling axes!)
  const bounds = useMemo(() => {
    if (config.model === 'supply-demand') {
      const xMax = Math.max(100, Math.ceil(((config.a0 + 40) / config.b) * 1.05 / 10) * 10);
      const yMax = Math.max(100, Math.ceil((config.a0 + 45) / 10) * 10);
      return { xMax, yMax, xLabel: 'Q', yLabel: 'P' };
    }
    if (config.model === 'ad-as') {
      const xMax = Math.max(180, Math.ceil(config.yp * 2 / 20) * 20);
      const yMax = Math.max(200, Math.ceil((config.a0 + 60) / 20) * 20);
      return { xMax, yMax, xLabel: 'Y', yLabel: 'P' };
    }
    if (config.model === 'is-lm') {
      const xMax = Math.max(240, Math.ceil(((config.a0 + 6) / config.b) / 20) * 20);
      const yMax = Math.max(14, Math.ceil((config.a0 + 6) / 2) * 2);
      return { xMax, yMax, xLabel: 'Y', yLabel: 'r (%)' };
    }
    const xMax = Math.max(100, Math.ceil(((config.a + 40) / config.b) / 10) * 10);
    const yMax = Math.max(100, Math.ceil((config.a + 45) / 10) * 10);
    return { xMax, yMax, xLabel: 'Q', yLabel: 'P' };
  }, [config]);

  const toSvgX = (x: number) => PAD.left + (Math.min(bounds.xMax, Math.max(0, x)) / bounds.xMax) * PLOT_W;
  const toSvgY = (y: number) => PAD.top + PLOT_H - (Math.min(bounds.yMax, Math.max(0, y)) / bounds.yMax) * PLOT_H;
  const polyStr = (pts: Point2D[]) => pts.map((p) => `${toSvgX(p.x).toFixed(1)},${toSvgY(p.y).toFixed(1)}`).join(' ');

  const defaultTitles: Record<EconDiagramConfig['model'], { id: string; en: string }> = {
    'supply-demand': {
      id: 'Simulasi Kurva Permintaan, Penawaran & Pajak Spesifik',
      en: 'Interactive Supply, Demand & Excise Tax Simulator',
    },
    'ad-as': {
      id: 'Simulasi Keseimbangan AD–SRAS–LRAS',
      en: 'Interactive AD–SRAS–LRAS Equilibrium Simulator',
    },
    'is-lm': {
      id: 'Simulasi Kebijakan Fiskal & Moneter (IS–LM)',
      en: 'Interactive IS–LM Policy Simulator',
    },
    monopoly: {
      id: 'Simulasi Penetapan Harga Monopoli vs Persaingan Sempurna',
      en: 'Interactive Monopoly Pricing vs. Competitive Benchmark',
    },
  };

  const title =
    (uiLang === 'id' ? config.titleId || config.titleEn : config.titleEn || config.titleId) ||
    defaultTitles[config.model][uiLang];
  const caption = uiLang === 'id' ? config.captionId || config.captionEn : config.captionEn || config.captionId;

  const ticks = [0.25, 0.5, 0.75, 1];

  return (
    <div className="my-5 rounded-md border border-line bg-panel-alt/40 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-link">
            {pick(uiLang, 'Diagram Ekonomi Interaktif', 'Interactive Economics Diagram')}
          </div>
          <h3 className="font-serif text-sm font-bold text-fg">{title}</h3>
        </div>
        <button
          type="button"
          onClick={resetSliders}
          className="btn-ghost py-1 text-xs"
          aria-label={pick(uiLang, 'Reset kurva ke awal', 'Reset to initial parameters')}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>{pick(uiLang, 'Reset', 'Reset')}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Responsive SVG Plot */}
        <div className="xl:col-span-7">
          <svg
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            className="h-auto w-full rounded-md border border-line bg-panel select-none"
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
                  <line x1={sx} y1={PAD.top} x2={sx} y2={PAD.top + PLOT_H} className="stroke-line/60" strokeWidth="0.7" />
                  <line x1={PAD.left} y1={sy} x2={PAD.left + PLOT_W} y2={sy} className="stroke-line/60" strokeWidth="0.7" />
                  <text x={sx} y={PAD.top + PLOT_H + 15} textAnchor="middle" className="mono fill-muted text-[9px]">
                    {Math.round(xv)}
                  </text>
                  <text x={PAD.left - 8} y={sy + 3} textAnchor="end" className="mono fill-muted text-[9px]">
                    {bounds.yMax <= 25 ? fmt(yv, 0) : Math.round(yv)}
                  </text>
                </g>
              );
            })}

            {/* Axes */}
            <line x1={PAD.left} y1={PAD.top} x2={PAD.left} y2={PAD.top + PLOT_H} className="stroke-muted" strokeWidth="1.5" />
            <line x1={PAD.left} y1={PAD.top + PLOT_H} x2={PAD.left + PLOT_W} y2={PAD.top + PLOT_H} className="stroke-muted" strokeWidth="1.5" />
            <text x={PAD.left - 6} y={PAD.top - 6} textAnchor="end" className="mono fill-fg text-[11px] font-bold">
              {bounds.yLabel}
            </text>
            <text x={PAD.left + PLOT_W + 4} y={PAD.top + PLOT_H + 4} textAnchor="start" className="mono fill-fg text-[11px] font-bold">
              {bounds.xLabel}
            </text>

            {/* ── MODEL 1: SUPPLY & DEMAND + TAX ── */}
            {config.model === 'supply-demand' && sdRes && (() => {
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
                  {/* Shaded welfare areas */}
                  {showWelfare && sdRes.csPolygon.length >= 3 && (
                    <polygon points={polyStr(sdRes.csPolygon)} className="fill-ac/20" />
                  )}
                  {showWelfare && sdRes.psPolygon.length >= 3 && (
                    <polygon points={polyStr(sdRes.psPolygon)} className="fill-link/20" />
                  )}
                  {showWelfare && sdRes.taxPolygon.length >= 4 && (
                    <polygon points={polyStr(sdRes.taxPolygon)} className="fill-[#60A5FA]/20" />
                  )}
                  {showWelfare && sdRes.dwlPolygon.length >= 3 && (
                    <polygon points={polyStr(sdRes.dwlPolygon)} className="fill-pr/35" />
                  )}

                  {/* Ghost baseline curves when shifted */}
                  {isShifted && baseD && (
                    <line
                      x1={toSvgX(baseD[0].x)} y1={toSvgY(baseD[0].y)}
                      x2={toSvgX(baseD[1].x)} y2={toSvgY(baseD[1].y)}
                      className="stroke-muted/45" strokeWidth="1.4" strokeDasharray="4 3"
                    />
                  )}
                  {isShifted && baseS && (
                    <line
                      x1={toSvgX(baseS[0].x)} y1={toSvgY(baseS[0].y)}
                      x2={toSvgX(baseS[1].x)} y2={toSvgY(baseS[1].y)}
                      className="stroke-muted/45" strokeWidth="1.4" strokeDasharray="4 3"
                    />
                  )}

                  {/* Active Demand & Supply curves */}
                  {curD && (
                    <>
                      <line
                        x1={toSvgX(curD[0].x)} y1={toSvgY(curD[0].y)}
                        x2={toSvgX(curD[1].x)} y2={toSvgY(curD[1].y)}
                        className="stroke-link" strokeWidth="2.2"
                      />
                      <text x={toSvgX(curD[1].x) - 6} y={toSvgY(curD[1].y) - 6} textAnchor="end" className="mono fill-link text-[10px] font-bold">
                        {Math.abs(deltaD) > 0.01 ? "D'" : 'D'}
                      </text>
                    </>
                  )}
                  {curS && (
                    <>
                      <line
                        x1={toSvgX(curS[0].x)} y1={toSvgY(curS[0].y)}
                        x2={toSvgX(curS[1].x)} y2={toSvgY(curS[1].y)}
                        className="stroke-ac" strokeWidth="2.2"
                      />
                      <text x={toSvgX(curS[1].x) - 4} y={toSvgY(curS[1].y) + 12} textAnchor="end" className="mono fill-ac text-[10px] font-bold">
                        {Math.abs(deltaS) > 0.01 ? "S'" : 'S'}
                      </text>
                    </>
                  )}
                  {taxS && (
                    <>
                      <line
                        x1={toSvgX(taxS[0].x)} y1={toSvgY(taxS[0].y)}
                        x2={toSvgX(taxS[1].x)} y2={toSvgY(taxS[1].y)}
                        className="stroke-wa" strokeWidth="2"
                      />
                      <text x={toSvgX(taxS[1].x) - 4} y={toSvgY(taxS[1].y) - 5} textAnchor="end" className="mono fill-wa text-[10px] font-bold">
                        S + t
                      </text>
                    </>
                  )}

                  {/* Baseline dot */}
                  {isShifted && (
                    <circle cx={toSvgX(sdRes.qBase)} cy={toSvgY(sdRes.pBase)} r="3" className="fill-muted/70" />
                  )}

                  {/* Projections & Active Equilibrium */}
                  {sdRes.qStar > 0 && (
                    <>
                      <line x1={PAD.left} y1={toSvgY(sdRes.pBuyer)} x2={toSvgX(sdRes.qStar)} y2={toSvgY(sdRes.pBuyer)} className="stroke-muted" strokeWidth="1" strokeDasharray="3 2" />
                      <line x1={toSvgX(sdRes.qStar)} y1={toSvgY(sdRes.pBuyer)} x2={toSvgX(sdRes.qStar)} y2={PAD.top + PLOT_H} className="stroke-muted" strokeWidth="1" strokeDasharray="3 2" />
                      {sdRes.tax > 0 && (
                        <>
                          <line x1={PAD.left} y1={toSvgY(sdRes.pSeller)} x2={toSvgX(sdRes.qStar)} y2={toSvgY(sdRes.pSeller)} className="stroke-muted" strokeWidth="1" strokeDasharray="3 2" />
                          <circle cx={toSvgX(sdRes.qStar)} cy={toSvgY(sdRes.pSeller)} r="3.5" className="fill-ac stroke-panel" strokeWidth="1.2" />
                        </>
                      )}
                      <circle cx={toSvgX(sdRes.qStar)} cy={toSvgY(sdRes.pBuyer)} r="4.2" className="fill-pr stroke-panel" strokeWidth="1.4" />
                    </>
                  )}
                </g>
              );
            })()}

            {/* ── MODEL 2: AD-AS ── */}
            {config.model === 'ad-as' && adAsRes && (() => {
              const baseAD = clipLinearCurve(config.a0, -config.b, bounds.xMax, bounds.yMax);
              const baseSRAS = clipLinearCurve(config.c0, config.d, bounds.xMax, bounds.yMax);
              const curAD = clipLinearCurve(adAsRes.a, -config.b, bounds.xMax, bounds.yMax);
              const curSRAS = clipLinearCurve(adAsRes.c, config.d, bounds.xMax, bounds.yMax);
              const isShifted = Math.abs(deltaAD) > 0.01 || Math.abs(deltaSRAS) > 0.01;
              const lrasX = toSvgX(adAsRes.yp);

              return (
                <g>
                  {/* Vertical LRAS */}
                  <line x1={lrasX} y1={PAD.top} x2={lrasX} y2={PAD.top + PLOT_H} className="stroke-pr" strokeWidth="2" />
                  <text x={lrasX + 4} y={PAD.top + 12} className="mono fill-pr text-[10px] font-bold">
                    LRAS (Yp)
                  </text>

                  {/* Ghost baseline */}
                  {isShifted && baseAD && (
                    <line x1={toSvgX(baseAD[0].x)} y1={toSvgY(baseAD[0].y)} x2={toSvgX(baseAD[1].x)} y2={toSvgY(baseAD[1].y)} className="stroke-muted/45" strokeWidth="1.4" strokeDasharray="4 3" />
                  )}
                  {isShifted && baseSRAS && (
                    <line x1={toSvgX(baseSRAS[0].x)} y1={toSvgY(baseSRAS[0].y)} x2={toSvgX(baseSRAS[1].x)} y2={toSvgY(baseSRAS[1].y)} className="stroke-muted/45" strokeWidth="1.4" strokeDasharray="4 3" />
                  )}

                  {/* Active AD & SRAS */}
                  {curAD && (
                    <>
                      <line x1={toSvgX(curAD[0].x)} y1={toSvgY(curAD[0].y)} x2={toSvgX(curAD[1].x)} y2={toSvgY(curAD[1].y)} className="stroke-link" strokeWidth="2.2" />
                      <text x={toSvgX(curAD[1].x) - 6} y={toSvgY(curAD[1].y) - 6} textAnchor="end" className="mono fill-link text-[10px] font-bold">
                        {Math.abs(deltaAD) > 0.01 ? "AD'" : 'AD'}
                      </text>
                    </>
                  )}
                  {curSRAS && (
                    <>
                      <line x1={toSvgX(curSRAS[0].x)} y1={toSvgY(curSRAS[0].y)} x2={toSvgX(curSRAS[1].x)} y2={toSvgY(curSRAS[1].y)} className="stroke-ac" strokeWidth="2.2" />
                      <text x={toSvgX(curSRAS[1].x) - 4} y={toSvgY(curSRAS[1].y) + 12} textAnchor="end" className="mono fill-ac text-[10px] font-bold">
                        {Math.abs(deltaSRAS) > 0.01 ? "SRAS'" : 'SRAS'}
                      </text>
                    </>
                  )}

                  {isShifted && (
                    <circle cx={toSvgX(adAsRes.yBase)} cy={toSvgY(adAsRes.pBase)} r="3" className="fill-muted/70" />
                  )}

                  {/* Equilibrium Projections */}
                  <line x1={PAD.left} y1={toSvgY(adAsRes.pStar)} x2={toSvgX(adAsRes.yStar)} y2={toSvgY(adAsRes.pStar)} className="stroke-muted" strokeWidth="1" strokeDasharray="3 2" />
                  <line x1={toSvgX(adAsRes.yStar)} y1={toSvgY(adAsRes.pStar)} x2={toSvgX(adAsRes.yStar)} y2={PAD.top + PLOT_H} className="stroke-muted" strokeWidth="1" strokeDasharray="3 2" />
                  <circle cx={toSvgX(adAsRes.yStar)} cy={toSvgY(adAsRes.pStar)} r="4.2" className="fill-fg stroke-panel" strokeWidth="1.4" />
                </g>
              );
            })()}

            {/* ── MODEL 3: IS-LM ── */}
            {config.model === 'is-lm' && isLmRes && (() => {
              const baseIS = clipLinearCurve(config.a0, -config.b, bounds.xMax, bounds.yMax);
              const baseLM = clipLinearCurve(config.c0, config.d, bounds.xMax, bounds.yMax);
              const curIS = clipLinearCurve(isLmRes.a, -config.b, bounds.xMax, bounds.yMax);
              const curLM = clipLinearCurve(isLmRes.c, config.d, bounds.xMax, bounds.yMax);
              const isShifted = Math.abs(deltaG) > 0.01 || Math.abs(deltaM) > 0.01;

              return (
                <g>
                  {isShifted && baseIS && (
                    <line x1={toSvgX(baseIS[0].x)} y1={toSvgY(baseIS[0].y)} x2={toSvgX(baseIS[1].x)} y2={toSvgY(baseIS[1].y)} className="stroke-muted/45" strokeWidth="1.4" strokeDasharray="4 3" />
                  )}
                  {isShifted && baseLM && (
                    <line x1={toSvgX(baseLM[0].x)} y1={toSvgY(baseLM[0].y)} x2={toSvgX(baseLM[1].x)} y2={toSvgY(baseLM[1].y)} className="stroke-muted/45" strokeWidth="1.4" strokeDasharray="4 3" />
                  )}

                  {curIS && (
                    <>
                      <line x1={toSvgX(curIS[0].x)} y1={toSvgY(curIS[0].y)} x2={toSvgX(curIS[1].x)} y2={toSvgY(curIS[1].y)} className="stroke-link" strokeWidth="2.2" />
                      <text x={toSvgX(curIS[1].x) - 6} y={toSvgY(curIS[1].y) - 6} textAnchor="end" className="mono fill-link text-[10px] font-bold">
                        {Math.abs(deltaG) > 0.01 ? "IS'" : 'IS'}
                      </text>
                    </>
                  )}
                  {curLM && (
                    <>
                      <line x1={toSvgX(curLM[0].x)} y1={toSvgY(curLM[0].y)} x2={toSvgX(curLM[1].x)} y2={toSvgY(curLM[1].y)} className="stroke-ac" strokeWidth="2.2" />
                      <text x={toSvgX(curLM[1].x) - 4} y={toSvgY(curLM[1].y) + 12} textAnchor="end" className="mono fill-ac text-[10px] font-bold">
                        {Math.abs(deltaM) > 0.01 ? "LM'" : 'LM'}
                      </text>
                    </>
                  )}

                  {isShifted && (
                    <circle cx={toSvgX(isLmRes.yBase)} cy={toSvgY(isLmRes.rBase)} r="3" className="fill-muted/70" />
                  )}

                  <line x1={PAD.left} y1={toSvgY(isLmRes.rStar)} x2={toSvgX(isLmRes.yStar)} y2={toSvgY(isLmRes.rStar)} className="stroke-muted" strokeWidth="1" strokeDasharray="3 2" />
                  <line x1={toSvgX(isLmRes.yStar)} y1={toSvgY(isLmRes.rStar)} x2={toSvgX(isLmRes.yStar)} y2={PAD.top + PLOT_H} className="stroke-muted" strokeWidth="1" strokeDasharray="3 2" />
                  <circle cx={toSvgX(isLmRes.yStar)} cy={toSvgY(isLmRes.rStar)} r="4.2" className="fill-pr stroke-panel" strokeWidth="1.4" />
                </g>
              );
            })()}

            {/* ── MODEL 4: MONOPOLY ── */}
            {config.model === 'monopoly' && monoRes && (() => {
              const demandLine = clipLinearCurve(monoRes.a, -monoRes.b, bounds.xMax, bounds.yMax);
              const mrLine = clipLinearCurve(monoRes.a, -2 * monoRes.b, bounds.xMax, bounds.yMax);
              const mcY = toSvgY(monoRes.mc);

              return (
                <g>
                  {/* Shaded polygons */}
                  {showWelfare && monoRes.csPolygon.length >= 3 && (
                    <polygon points={polyStr(monoRes.csPolygon)} className="fill-ac/20" />
                  )}
                  {showWelfare && monoRes.profitPolygon.length >= 4 && (
                    <polygon points={polyStr(monoRes.profitPolygon)} className="fill-link/20" />
                  )}
                  {showWelfare && monoRes.dwlPolygon.length >= 3 && (
                    <polygon points={polyStr(monoRes.dwlPolygon)} className="fill-pr/35" />
                  )}

                  {/* Demand & MR */}
                  {demandLine && (
                    <>
                      <line x1={toSvgX(demandLine[0].x)} y1={toSvgY(demandLine[0].y)} x2={toSvgX(demandLine[1].x)} y2={toSvgY(demandLine[1].y)} className="stroke-link" strokeWidth="2.2" />
                      <text x={toSvgX(demandLine[1].x) - 6} y={toSvgY(demandLine[1].y) - 6} textAnchor="end" className="mono fill-link text-[10px] font-bold">
                        D (AR)
                      </text>
                    </>
                  )}
                  {mrLine && (
                    <>
                      <line x1={toSvgX(mrLine[0].x)} y1={toSvgY(mrLine[0].y)} x2={toSvgX(mrLine[1].x)} y2={toSvgY(mrLine[1].y)} className="stroke-muted" strokeWidth="1.8" strokeDasharray="4 3" />
                      <text x={toSvgX(mrLine[1].x) + 4} y={toSvgY(mrLine[1].y) - 5} className="mono fill-muted text-[10px] font-bold">
                        MR
                      </text>
                    </>
                  )}

                  {/* Constant MC */}
                  <line x1={PAD.left} y1={mcY} x2={PAD.left + PLOT_W} y2={mcY} className="stroke-wa" strokeWidth="2" />
                  <text x={PAD.left + PLOT_W - 4} y={mcY - 5} textAnchor="end" className="mono fill-wa text-[10px] font-bold">
                    MC = {fmt(monoRes.mc, 0)}
                  </text>

                  {/* Projections & Key Vertices */}
                  {monoRes.qMonopoly > 0 && (
                    <>
                      <line x1={PAD.left} y1={toSvgY(monoRes.pMonopoly)} x2={toSvgX(monoRes.qMonopoly)} y2={toSvgY(monoRes.pMonopoly)} className="stroke-muted" strokeWidth="1" strokeDasharray="3 2" />
                      <line x1={toSvgX(monoRes.qMonopoly)} y1={toSvgY(monoRes.pMonopoly)} x2={toSvgX(monoRes.qMonopoly)} y2={PAD.top + PLOT_H} className="stroke-muted" strokeWidth="1" strokeDasharray="3 2" />
                      <line x1={toSvgX(monoRes.qCompetitive)} y1={mcY} x2={toSvgX(monoRes.qCompetitive)} y2={PAD.top + PLOT_H} className="stroke-muted/70" strokeWidth="1" strokeDasharray="2 2" />

                      <circle cx={toSvgX(monoRes.qMonopoly)} cy={toSvgY(monoRes.pMonopoly)} r="4.2" className="fill-link stroke-panel" strokeWidth="1.4" />
                      <circle cx={toSvgX(monoRes.qMonopoly)} cy={mcY} r="3.5" className="fill-wa stroke-panel" strokeWidth="1.2" />
                      <circle cx={toSvgX(monoRes.qCompetitive)} cy={mcY} r="3.5" className="fill-ac stroke-panel" strokeWidth="1.2" />
                    </>
                  )}
                </g>
              );
            })()}
          </svg>

          {/* Welfare Shading Toggle & Legend for Supply-Demand & Monopoly */}
          {(config.model === 'supply-demand' || config.model === 'monopoly') && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-ac/30 border border-ac/60" /> CS
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-link/30 border border-link/60" />{' '}
                  {config.model === 'monopoly' ? pick(uiLang, 'Laba', 'Profit') : 'PS'}
                </span>
                {config.model === 'supply-demand' && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#60A5FA]/30 border border-[#60A5FA]/60" />{' '}
                    {pick(uiLang, 'Pajak', 'Tax Rev')}
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-pr/45 border border-pr/70" /> DWL
                </span>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-fg">
                <input
                  type="checkbox"
                  checked={showWelfare}
                  onChange={(e) => setShowWelfare(e.target.checked)}
                />
                <span>{pick(uiLang, 'Arsiran Surplus', 'Shading')}</span>
              </label>
            </div>
          )}
        </div>

        {/* Sliders & Live Analytical Readout */}
        <div className="flex flex-col justify-between space-y-4 xl:col-span-5">
          {/* Sliders */}
          <div className="space-y-3 rounded-md border border-line bg-panel p-3.5 text-xs">
            {config.model === 'supply-demand' && (
              <>
                <div>
                  <div className="mb-1 flex justify-between">
                    <label htmlFor="sd-dd" className="font-medium text-fg">
                      {pick(uiLang, 'Pergeseran Permintaan (ΔD)', 'Demand Shift (ΔD)')}
                    </label>
                    <span className="mono tabular-nums font-bold text-link">{fmtSigned(deltaD, 0)}</span>
                  </div>
                  <input
                    id="sd-dd"
                    type="range"
                    min={-30}
                    max={30}
                    step={2}
                    value={deltaD}
                    onChange={(e) => setDeltaD(Number(e.target.value))}
                    className="w-full accent-accent"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between">
                    <label htmlFor="sd-ds" className="font-medium text-fg">
                      {pick(uiLang, 'Pergeseran Penawaran (ΔS)', 'Supply Shift (ΔS)')}
                    </label>
                    <span className="mono tabular-nums font-bold text-ac">{fmtSigned(deltaS, 0)}</span>
                  </div>
                  <input
                    id="sd-ds"
                    type="range"
                    min={-30}
                    max={30}
                    step={2}
                    value={deltaS}
                    onChange={(e) => setDeltaS(Number(e.target.value))}
                    className="w-full accent-accent"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between">
                    <label htmlFor="sd-tax" className="font-medium text-fg">
                      {pick(uiLang, 'Pajak Spesifik per Unit (t)', 'Excise Tax per Unit (t)')}
                    </label>
                    <span className="mono tabular-nums font-bold text-wa">{fmt(tax, 0)}</span>
                  </div>
                  <input
                    id="sd-tax"
                    type="range"
                    min={0}
                    max={40}
                    step={2}
                    value={tax}
                    onChange={(e) => setTax(Number(e.target.value))}
                    className="w-full accent-accent"
                  />
                </div>
              </>
            )}

            {config.model === 'ad-as' && (
              <>
                <div>
                  <div className="mb-1 flex justify-between">
                    <label htmlFor="adas-ad" className="font-medium text-fg">
                      {pick(uiLang, 'Stimulus Fiskal/Moneter (ΔAD)', 'Fiscal/Monetary Shift (ΔAD)')}
                    </label>
                    <span className="mono tabular-nums font-bold text-link">{fmtSigned(deltaAD, 0)}</span>
                  </div>
                  <input
                    id="adas-ad"
                    type="range"
                    min={-50}
                    max={50}
                    step={2}
                    value={deltaAD}
                    onChange={(e) => setDeltaAD(Number(e.target.value))}
                    className="w-full accent-accent"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between">
                    <label htmlFor="adas-sras" className="font-medium text-fg">
                      {pick(uiLang, 'Guncangan Biaya Penawaran (ΔSRAS)', 'Cost-Push Shock (ΔSRAS)')}
                    </label>
                    <span className="mono tabular-nums font-bold text-ac">{fmtSigned(deltaSRAS, 0)}</span>
                  </div>
                  <input
                    id="adas-sras"
                    type="range"
                    min={-40}
                    max={40}
                    step={2}
                    value={deltaSRAS}
                    onChange={(e) => setDeltaSRAS(Number(e.target.value))}
                    className="w-full accent-accent"
                  />
                </div>
              </>
            )}

            {config.model === 'is-lm' && (
              <>
                <div>
                  <div className="mb-1 flex justify-between">
                    <label htmlFor="islm-g" className="font-medium text-fg">
                      {pick(uiLang, 'Kebijakan Fiskal / Belanja (ΔG)', 'Fiscal Stimulus (ΔG)')}
                    </label>
                    <span className="mono tabular-nums font-bold text-link">{fmtSigned(deltaG, 1)}</span>
                  </div>
                  <input
                    id="islm-g"
                    type="range"
                    min={-4}
                    max={4}
                    step={0.5}
                    value={deltaG}
                    onChange={(e) => setDeltaG(Number(e.target.value))}
                    className="w-full accent-accent"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between">
                    <label htmlFor="islm-m" className="font-medium text-fg">
                      {pick(uiLang, 'Ekspansi Uang Riil (ΔM)', 'Real Money Supply (ΔM)')}
                    </label>
                    <span className="mono tabular-nums font-bold text-ac">{fmtSigned(deltaM, 1)}</span>
                  </div>
                  <input
                    id="islm-m"
                    type="range"
                    min={-4}
                    max={4}
                    step={0.5}
                    value={deltaM}
                    onChange={(e) => setDeltaM(Number(e.target.value))}
                    className="w-full accent-accent"
                  />
                </div>
              </>
            )}

            {config.model === 'monopoly' && (
              <>
                <div>
                  <div className="mb-1 flex justify-between">
                    <label htmlFor="mono-a" className="font-medium text-fg">
                      {pick(uiLang, 'Intersep Permintaan (a)', 'Demand Intercept (a)')}
                    </label>
                    <span className="mono tabular-nums font-bold text-link">{fmt(monoA, 0)}</span>
                  </div>
                  <input
                    id="mono-a"
                    type="range"
                    min={40}
                    max={140}
                    step={2}
                    value={monoA}
                    onChange={(e) => setMonoA(Number(e.target.value))}
                    className="w-full accent-accent"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between">
                    <label htmlFor="mono-mc" className="font-medium text-fg">
                      {pick(uiLang, 'Biaya Marjinal Konstan (MC)', 'Constant Marginal Cost (MC)')}
                    </label>
                    <span className="mono tabular-nums font-bold text-wa">{fmt(monoMC, 0)}</span>
                  </div>
                  <input
                    id="mono-mc"
                    type="range"
                    min={0}
                    max={80}
                    step={2}
                    value={monoMC}
                    onChange={(e) => setMonoMC(Number(e.target.value))}
                    className="w-full accent-accent"
                  />
                </div>
              </>
            )}
          </div>

          {/* Live Analytical Metrics Table */}
          <div className="rounded-md border border-line bg-panel p-3.5 text-xs">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
              {pick(uiLang, 'Pembacaan Analitis Langsung', 'Live Analytical Readout')}
            </div>

            {config.model === 'supply-demand' && sdRes && (
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                <div className="flex justify-between">
                  <span className="text-muted">Q*</span>
                  <span className="mono tabular-nums font-bold text-fg">{fmt(sdRes.qStar)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">ΔQ</span>
                  <span className="mono tabular-nums text-muted">{fmtSigned(sdRes.qStar - sdRes.qBase)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Pb / Ps</span>
                  <span className="mono tabular-nums font-bold text-fg">
                    {fmt(sdRes.pBuyer)} / {fmt(sdRes.pSeller)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">CS</span>
                  <span className="mono tabular-nums font-semibold text-ac">{fmt(sdRes.consumerSurplus, 0)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">PS</span>
                  <span className="mono tabular-nums font-semibold text-link">{fmt(sdRes.producerSurplus, 0)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">{pick(uiLang, 'Pajak', 'Tax Rev')}</span>
                  <span className="mono tabular-nums font-semibold text-fg">{fmt(sdRes.taxRevenue, 0)}</span>
                </div>
                <div className="col-span-2 mt-1 flex justify-between border-t border-line pt-1.5">
                  <span className="font-semibold text-pr">Deadweight Loss (DWL)</span>
                  <span className="mono tabular-nums font-bold text-pr">{fmt(sdRes.deadweightLoss, 1)}</span>
                </div>
              </div>
            )}

            {config.model === 'ad-as' && adAsRes && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-muted">Y* / Yp</span>
                    <span className="mono tabular-nums font-bold text-fg">
                      {fmt(adAsRes.yStar)} / {fmt(adAsRes.yp, 0)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">P*</span>
                    <span className="mono tabular-nums font-bold text-fg">{fmt(adAsRes.pStar)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Output Gap</span>
                    <span className="mono tabular-nums font-semibold text-link">
                      {fmtSigned(adAsRes.outputGap)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">ΔP</span>
                    <span className="mono tabular-nums text-muted">{fmtSigned(adAsRes.deltaP)}</span>
                  </div>
                </div>
                <div className="border-t border-line pt-2">
                  <span
                    className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${
                      adAsRes.regime === 'long_run'
                        ? 'bg-ac/15 text-ac'
                        : adAsRes.regime === 'inflationary'
                          ? 'bg-wa/15 text-wa'
                          : 'bg-pr/15 text-pr'
                    }`}
                  >
                    {adAsRes.regime === 'long_run'
                      ? pick(uiLang, 'Keseimbangan Jangka Panjang', 'Long-Run Equilibrium')
                      : adAsRes.regime === 'inflationary'
                        ? pick(uiLang, 'Celah Inflasi (Inflationary Gap)', 'Inflationary Gap')
                        : pick(uiLang, 'Celah Resesi (Recessionary Gap)', 'Recessionary Gap')}
                  </span>
                </div>
              </div>
            )}

            {config.model === 'is-lm' && isLmRes && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-muted">Y*</span>
                    <span className="mono tabular-nums font-bold text-fg">{fmt(isLmRes.yStar)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">ΔY</span>
                    <span className="mono tabular-nums font-semibold text-ac">{fmtSigned(isLmRes.deltaY)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">r* (%)</span>
                    <span className="mono tabular-nums font-bold text-fg">{fmt(isLmRes.rStar, 2)}%</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Δr</span>
                    <span className="mono tabular-nums font-semibold text-pr">{fmtSigned(isLmRes.deltaR, 2)}%</span>
                  </div>
                </div>
                <div className="border-t border-line pt-2 text-[11px] text-muted">
                  {isLmRes.policySignal === 'fiscal_crowding_out'
                    ? pick(uiLang, 'Ekspansi fiskal menaikkan Y* dan r* — terjadi crowding-out parsial pada investasi swasta.', 'Fiscal expansion raises Y* and r* — partial crowding-out of private investment.')
                    : isLmRes.policySignal === 'monetary_expansion'
                      ? pick(uiLang, 'Ekspansi moneter menggeser LM ke kanan, menurunkan r* dan mendorong investasi (Y* naik).', 'Monetary expansion shifts LM right, lowering r* and stimulating investment (Y* rises).')
                      : isLmRes.policySignal === 'accommodative_mix'
                        ? pick(uiLang, 'Bauran fiskal + moneter ekspansif mendorong Y* kuat sambil menahan lonjakan r*.', 'Coordinated fiscal + monetary expansion boosts Y* while tempering interest rate pressure.')
                        : isLmRes.policySignal === 'fiscal_contraction'
                          ? pick(uiLang, 'Kontraksi fiskal menggeser IS ke kiri: Y* dan r* turun.', 'Fiscal contraction shifts IS left: both Y* and r* decline.')
                          : isLmRes.policySignal === 'monetary_tightening'
                            ? pick(uiLang, 'Pengetatan moneter menggeser LM ke kiri: r* naik dan Y* melambat.', 'Monetary tightening shifts LM left: r* rises and Y* contracts.')
                            : pick(uiLang, 'Geser ΔG atau ΔM untuk mengamati mekanisme transmisi IS–LM.', 'Adjust ΔG or ΔM to inspect IS–LM transmission mechanics.')}
                </div>
              </div>
            )}

            {config.model === 'monopoly' && monoRes && (
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                <div className="flex justify-between">
                  <span className="text-muted">Qm / Qc</span>
                  <span className="mono tabular-nums font-bold text-fg">
                    {fmt(monoRes.qMonopoly)} / {fmt(monoRes.qCompetitive)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Pm / Pc</span>
                  <span className="mono tabular-nums font-bold text-fg">
                    {fmt(monoRes.pMonopoly)} / {fmt(monoRes.pCompetitive)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">{pick(uiLang, 'Laba (π)', 'Profit (π)')}</span>
                  <span className="mono tabular-nums font-semibold text-link">{fmt(monoRes.monopolyProfit, 0)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">CS</span>
                  <span className="mono tabular-nums font-semibold text-ac">{fmt(monoRes.consumerSurplus, 0)}</span>
                </div>
                <div className="col-span-2 mt-1 flex justify-between border-t border-line pt-1.5">
                  <span className="font-semibold text-pr">Deadweight Loss (DWL)</span>
                  <span className="mono tabular-nums font-bold text-pr">{fmt(monoRes.deadweightLoss, 1)}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {caption && <p className="mt-2.5 text-xs text-muted">{caption}</p>}
    </div>
  );
}
