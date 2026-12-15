'use client';

import React, { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import { OSN_PILLARS, OsnPillarId, PillarMastery, pillarLabel } from '@/lib/mastery';

interface TopicMasteryRadarProps {
  mastery: PillarMastery[];
  totalSubmissions: number;
}

const CX = 160;
const CY = 136;
const MAX_R = 92;
const RINGS = [20, 40, 60, 80, 100];

function vertexCoords(axisIndex: number, pct: number): { x: number; y: number } {
  // Start at top (-90 deg) and move clockwise around 5 axes
  const angle = -Math.PI / 2 + (axisIndex * 2 * Math.PI) / 5;
  const r = (pct / 100) * MAX_R;
  return {
    x: Number((CX + r * Math.cos(angle)).toFixed(2)),
    y: Number((CY + r * Math.sin(angle)).toFixed(2)),
  };
}

function polygonPoints(values: number[]): string {
  return values
    .map((v, i) => {
      const { x, y } = vertexCoords(i, v);
      return `${x},${y}`;
    })
    .join(' ');
}

export function TopicMasteryRadar({ mastery, totalSubmissions }: TopicMasteryRadarProps) {
  const { uiLang } = useAuth();
  const [activeId, setActiveId] = useState<OsnPillarId | null>(null);

  const byId = new Map(mastery.map((m) => [m.pillar, m]));
  const ordered = OSN_PILLARS.map(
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

  const activeMetric = activeId ? ordered.find((m) => m.pillar === activeId) ?? null : null;
  const dataPolygon = polygonPoints(ordered.map((m) => Math.max(4, m.score)));

  return (
    <div className="space-y-3">
      <div className="relative mx-auto w-full max-w-[340px]">
        <svg
          viewBox="0 0 320 272"
          className="h-auto w-full select-none"
          role="img"
          aria-label={pick(uiLang, 'Radar Penguasaan 5 Domain OSN', '5-Axis OSN Domain Mastery Radar')}
        >
          {/* Concentric pentagonal rings */}
          {RINGS.map((ring) => (
            <polygon
              key={ring}
              points={polygonPoints([ring, ring, ring, ring, ring])}
              fill="none"
              className="stroke-line"
              strokeWidth={ring === 100 ? 1.2 : 0.8}
              strokeDasharray={ring === 100 ? undefined : '2 2'}
            />
          ))}

          {/* Ring scale labels along top vertical axis */}
          {[40, 80, 100].map((ring) => {
            const pt = vertexCoords(0, ring);
            return (
              <text
                key={`lbl-${ring}`}
                x={pt.x + 4}
                y={pt.y + 3}
                className="mono fill-muted text-[8px]"
              >
                {ring}
              </text>
            );
          })}

          {/* Axis spokes */}
          {OSN_PILLARS.map((meta, idx) => {
            const outer = vertexCoords(idx, 100);
            return (
              <line
                key={meta.id}
                x1={CX}
                y1={CY}
                x2={outer.x}
                y2={outer.y}
                className="stroke-line"
                strokeWidth="0.9"
              />
            );
          })}

          {/* Data polygon */}
          {totalSubmissions > 0 && (
            <polygon
              points={dataPolygon}
              className="fill-link/20 stroke-link transition-all duration-300"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          )}

          {/* Interactive vertices */}
          {ordered.map((m, idx) => {
            const pt = vertexCoords(idx, totalSubmissions > 0 ? Math.max(4, m.score) : 0);
            const isSelected = activeId === m.pillar;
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
                  r={isSelected ? 5.5 : 4}
                  className={isSelected ? 'fill-ac stroke-panel' : 'fill-link stroke-panel'}
                  strokeWidth="1.5"
                />
              </g>
            );
          })}

          {/* Axis labels */}
          {OSN_PILLARS.map((meta, idx) => {
            const pos = vertexCoords(idx, 121);
            const anchor = idx === 0 ? 'middle' : idx === 1 || idx === 2 ? 'start' : 'end';
            const dy = idx === 0 ? -4 : idx === 2 || idx === 3 ? 6 : 2;
            const m = ordered[idx];
            const isSelected = activeId === meta.id;
            return (
              <g
                key={`axis-${meta.id}`}
                onMouseEnter={() => setActiveId(meta.id)}
                onClick={() => setActiveId((cur) => (cur === meta.id ? null : meta.id))}
                className="cursor-pointer"
              >
                <text
                  x={pos.x}
                  y={pos.y + dy}
                  textAnchor={anchor}
                  className={`text-[10px] font-semibold ${isSelected ? 'fill-link' : 'fill-fg'}`}
                >
                  {uiLang === 'id' ? meta.shortId : meta.shortEn}
                </text>
                <text
                  x={pos.x}
                  y={pos.y + dy + 11}
                  textAnchor={anchor}
                  className="mono fill-muted text-[9px]"
                >
                  {m.score}/100
                </text>
              </g>
            );
          })}
        </svg>

        {/* Empty-state overlay if 0 submissions */}
        {totalSubmissions === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="rounded-md border border-line bg-panel/90 px-3 py-2 text-center text-xs text-muted">
              {pick(
                uiLang,
                'Belum ada pengumpulan — selesaikan soal untuk memetakan profil penguasaan.',
                'No submissions yet — solve problems to populate your mastery profile.'
              )}
            </div>
          </div>
        )}
      </div>

      {/* Focused Detail Readout Bar (hover/tap/keyboard accessible) */}
      <div className="rounded-md border border-line bg-panel-alt/50 px-3 py-2 text-xs">
        {activeMetric ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-fg">
              {pillarLabel(activeMetric.pillar, uiLang)}
            </span>
            <div className="mono tabular-nums flex flex-wrap items-center gap-3 text-[11px] text-muted">
              <span>
                {pick(uiLang, 'Penguasaan', 'Mastery')}:{' '}
                <strong className="text-link">{activeMetric.score}/100</strong>
              </span>
              <span>
                {pick(uiLang, 'Selesai', 'Solved')}:{' '}
                <strong className="text-fg">{activeMetric.uniqueSolved}</strong>
              </span>
              <span>
                {pick(uiLang, 'Akurasi', 'Accuracy')}:{' '}
                <strong className="text-fg">{activeMetric.accuracyPct}%</strong>
              </span>
              {activeMetric.avgSolvedRating > 0 && (
                <span>
                  Avg R: <strong className="text-fg">{activeMetric.avgSolvedRating}</strong>
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-5 gap-1 text-center">
            {ordered.map((m, idx) => (
              <button
                key={m.pillar}
                type="button"
                onClick={() => setActiveId(m.pillar)}
                className="rounded px-1 py-0.5 transition-colors hover:bg-panel"
              >
                <div className="truncate text-[10px] text-muted">
                  {uiLang === 'id' ? OSN_PILLARS[idx].shortId : OSN_PILLARS[idx].shortEn}
                </div>
                <div className="mono tabular-nums text-xs font-bold text-fg">{m.score}</div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
