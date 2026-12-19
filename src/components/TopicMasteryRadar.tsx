'use client';

import React, { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import { OSN_PILLARS, OsnPillarId, PillarMastery, pillarLabel } from '@/lib/mastery';

interface TopicMasteryRadarProps {
  mastery: PillarMastery[];
  totalSubmissions: number;
}

// Generous horizontal margins so "Internasional" / "International" never clip at any width
const VIEW_W = 360;
const VIEW_H = 248;
const CX = 180;
const CY = 124;
const MAX_R = 76;
const RINGS = [25, 50, 75, 100];

function axisAngle(axisIndex: number, axisCount: number): number {
  const safeCount = Math.max(3, axisCount);
  // Start at top (-90 deg) and step evenly clockwise for any N >= 3 active axes
  return -Math.PI / 2 + (axisIndex * 2 * Math.PI) / safeCount;
}

function vertexCoords(axisIndex: number, pct: number, axisCount: number): { x: number; y: number } {
  const angle = axisAngle(axisIndex, axisCount);
  const r = (pct / 100) * MAX_R;
  return {
    x: Number((CX + r * Math.cos(angle)).toFixed(2)),
    y: Number((CY + r * Math.sin(angle)).toFixed(2)),
  };
}

function polygonPoints(values: number[], axisCount: number): string {
  return values
    .map((v, i) => {
      const { x, y } = vertexCoords(i, v, axisCount);
      return `${x},${y}`;
    })
    .join(' ');
}

export function TopicMasteryRadar({ mastery, totalSubmissions }: TopicMasteryRadarProps) {
  const { uiLang, theme } = useAuth();
  const [activeId, setActiveId] = useState<OsnPillarId | null>(null);

  const axes = OSN_PILLARS;
  const axisCount = axes.length;

  const byId = new Map(mastery.map((m) => [m.pillar, m]));
  const ordered = axes.map(
    (meta) =>
      byId.get(meta.id) ?? {
        pillar: meta.id,
        score: 0,
        uniqueSolved: 0,
        attempted: 0,
        accuracyPct: 0,
        avgSolvedRating: 0,
      }
  );

  const hasAnyScore = ordered.some((m) => m.score > 0);
  const gridStroke = theme === 'dark' ? '#2D3A26' : '#DDDAD0';
  const goldStroke = theme === 'dark' ? '#DDA84B' : '#B57F20';
  const goldFill = theme === 'dark' ? 'rgba(221, 168, 75, 0.20)' : 'rgba(181, 127, 32, 0.16)';
  const vertexDotFill = theme === 'dark' ? '#F3C978' : '#B57F20';
  const vertexRingStroke = theme === 'dark' ? '#141912' : '#FFFFFF';
  const originDotFill = theme === 'dark' ? '#495A3F' : '#B9B4A6';

  // Use a sleek minimal floor for zero-score axes only when at least one axis is > 0
  const dataPolygon = polygonPoints(
    ordered.map((m) => (m.score > 0 ? Math.max(6, m.score) : 3)),
    axisCount
  );

  return (
    <div className="grid grid-cols-1 items-center gap-5 sm:grid-cols-12">
      {/* Left Column — Compact Burnished Gold Dynamic-Axis SVG Radar */}
      <div className="flex flex-col items-center justify-center sm:col-span-5">
        <div className="w-full max-w-[260px] overflow-hidden">
          <svg
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            className="h-auto w-full select-none"
            role="img"
            aria-label={pick(
              uiLang,
              `Radar Penguasaan ${axisCount} Domain Ekonomi`,
              `${axisCount}-Axis Economics Topic Mastery Radar`
            )}
          >
            {/* Concentric warm-olive reference polygons sized dynamically to axes.length */}
            {RINGS.map((ring) => (
              <polygon
                key={ring}
                points={polygonPoints(Array<number>(axisCount).fill(ring), axisCount)}
                fill="none"
                stroke={gridStroke}
                strokeWidth={ring === 100 ? 1.25 : 0.85}
                strokeDasharray={ring === 100 ? undefined : '2.5 2.5'}
              />
            ))}

            {/* Axis spokes */}
            {axes.map((meta, idx) => {
              const outer = vertexCoords(idx, 100, axisCount);
              const isHighlighted = activeId === meta.id;
              return (
                <line
                  key={meta.id}
                  x1={CX}
                  y1={CY}
                  x2={outer.x}
                  y2={outer.y}
                  stroke={isHighlighted ? goldStroke : gridStroke}
                  strokeWidth={isHighlighted ? 1.4 : 0.9}
                  strokeOpacity={isHighlighted ? 0.85 : 1}
                />
              );
            })}

            {/* Data polygon (Burnished Gold) */}
            {hasAnyScore && (
              <polygon
                points={dataPolygon}
                fill={goldFill}
                stroke={goldStroke}
                strokeWidth={2}
                strokeLinejoin="round"
                className="transition-all duration-200"
              />
            )}

            {/* Single quiet neutral origin dot (prevents clumpy stacked circles at 0) */}
            <circle cx={CX} cy={CY} r={2.2} fill={originDotFill} />

            {/* Active vertex dots ONLY for axes with score > 0 */}
            {ordered.map((m, idx) => {
              const isSelected = activeId === m.pillar;
              const pt = vertexCoords(idx, m.score > 0 ? Math.max(6, m.score) : 100, axisCount);

              if (m.score <= 0) {
                return (
                  <g
                    key={m.pillar}
                    tabIndex={0}
                    role="button"
                    aria-label={`${pillarLabel(m.pillar, uiLang)}: 0/100`}
                    onMouseEnter={() => setActiveId(m.pillar)}
                    onMouseLeave={() => setActiveId((cur) => (cur === m.pillar ? null : cur))}
                    onFocus={() => setActiveId(m.pillar)}
                    onBlur={() => setActiveId((cur) => (cur === m.pillar ? null : cur))}
                    onClick={() => setActiveId((cur) => (cur === m.pillar ? null : m.pillar))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveId((cur) => (cur === m.pillar ? null : m.pillar));
                      }
                    }}
                    className="cursor-pointer focus:outline-none"
                  >
                    <circle cx={pt.x} cy={pt.y} r={10} fill="transparent" />
                    {isSelected && (
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={3}
                        fill="none"
                        stroke={goldStroke}
                        strokeWidth={1.5}
                      />
                    )}
                  </g>
                );
              }

              return (
                <g
                  key={m.pillar}
                  tabIndex={0}
                  role="button"
                  aria-label={`${pillarLabel(m.pillar, uiLang)}: ${m.score}/100, ${m.uniqueSolved} solved, ${m.accuracyPct}% accuracy`}
                  onMouseEnter={() => setActiveId(m.pillar)}
                  onMouseLeave={() => setActiveId((cur) => (cur === m.pillar ? null : cur))}
                  onFocus={() => setActiveId(m.pillar)}
                  onBlur={() => setActiveId((cur) => (cur === m.pillar ? null : cur))}
                  onClick={() => setActiveId((cur) => (cur === m.pillar ? null : m.pillar))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveId((cur) => (cur === m.pillar ? null : m.pillar));
                    }
                  }}
                  className="cursor-pointer focus:outline-none"
                >
                  <circle cx={pt.x} cy={pt.y} r={12} fill="transparent" />
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={isSelected ? 5 : 3.6}
                    fill={vertexDotFill}
                    stroke={vertexRingStroke}
                    strokeWidth={1.5}
                    className="transition-all duration-150"
                  />
                </g>
              );
            })}

            {/* Dynamic axis labels derived cleanly from trig angle so 4 or 5+ axes never clip */}
            {axes.map((meta, idx) => {
              const angle = axisAngle(idx, axisCount);
              const cosVal = Math.cos(angle);
              const sinVal = Math.sin(angle);
              const pos = vertexCoords(idx, 124, axisCount);
              const anchor = Math.abs(cosVal) < 0.15 ? 'middle' : cosVal > 0 ? 'start' : 'end';
              const dx = Math.abs(cosVal) < 0.15 ? 0 : cosVal > 0 ? 4 : -4;
              const dy = sinVal < -0.5 ? -4 : sinVal > 0.5 ? 11 : 4;
              const isSelected = activeId === meta.id;
              return (
                <text
                  key={`axis-${meta.id}`}
                  x={pos.x + dx}
                  y={pos.y + dy}
                  textAnchor={anchor}
                  onMouseEnter={() => setActiveId(meta.id)}
                  onMouseLeave={() => setActiveId((cur) => (cur === meta.id ? null : cur))}
                  onClick={() => setActiveId((cur) => (cur === meta.id ? null : meta.id))}
                  className={`cursor-pointer text-[11px] font-semibold transition-colors ${
                    isSelected ? 'fill-gold' : 'fill-muted hover:fill-fg'
                  }`}
                >
                  {uiLang === 'id' ? meta.shortId : meta.shortEn}
                </text>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Right Column — Explicit Editorial Domain Breakdown */}
      <div className="space-y-2 sm:col-span-7">
        {ordered.map((m) => {
          const isSelected = activeId === m.pillar;
          return (
            <button
              key={m.pillar}
              type="button"
              onMouseEnter={() => setActiveId(m.pillar)}
              onMouseLeave={() => setActiveId((cur) => (cur === m.pillar ? null : cur))}
              onFocus={() => setActiveId(m.pillar)}
              onBlur={() => setActiveId((cur) => (cur === m.pillar ? null : cur))}
              onClick={() => setActiveId((cur) => (cur === m.pillar ? null : m.pillar))}
              className={`block min-h-[44px] w-full rounded-[2px] border px-3 py-2.5 text-left transition-colors ${
                isSelected
                  ? 'border-gold/45 bg-panel-alt'
                  : 'border-transparent bg-panel-alt/35 hover:border-line hover:bg-panel-alt/70'
              }`}
            >
              <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span
                  className={`truncate text-xs font-semibold ${
                    isSelected ? 'text-gold' : 'text-fg'
                  }`}
                >
                  {pillarLabel(m.pillar, uiLang)}
                </span>
                <div className="mono tabular-nums text-[11px] text-muted">
                  {uiLang === 'id' ? (
                    <>
                      <span>{m.uniqueSolved} selesai</span>
                      <span className="mx-1.5 text-subtle">·</span>
                      <span>akurasi {m.accuracyPct}%</span>
                      <span className="mx-1.5 text-subtle">·</span>
                      <span className={m.score > 0 ? 'font-bold text-gold' : 'font-semibold text-subtle'}>
                        Penguasaan {m.score}/100
                      </span>
                    </>
                  ) : (
                    <>
                      <span>{m.uniqueSolved} solved</span>
                      <span className="mx-1.5 text-subtle">·</span>
                      <span>{m.accuracyPct}% accuracy</span>
                      <span className="mx-1.5 text-subtle">·</span>
                      <span className={m.score > 0 ? 'font-bold text-gold' : 'font-semibold text-subtle'}>
                        Mastery {m.score}/100
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Thin Burnished Gold progress bar */}
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-canvas/80">
                <div
                  className="h-full rounded-full bg-gold transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, m.score))}%` }}
                />
              </div>
            </button>
          );
        })}

        {totalSubmissions === 0 && (
          <p className="pt-1 text-[11px] text-subtle">
            {pick(
              uiLang,
              'Belum ada pengumpulan. Selesaikan soal untuk memetakan penguasaan topik Anda.',
              'No submissions yet. Solve problems to map your topic mastery.'
            )}
          </p>
        )}
      </div>
    </div>
  );
}
