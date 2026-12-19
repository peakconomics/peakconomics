'use client';

import React, { useId, useMemo, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { formatSignedElo, PROVISIONAL_ATTEMPT_THRESHOLD } from '@/lib/elo';
import { pick } from '@/lib/i18n/dictionary';
import { getRatingChartEmptyCopy } from '@/lib/rating-chart-copy';
import type { PublicSubmission, RatingHistoryRow } from '@/lib/types';

export interface RatingChartEvent {
  id: string;
  dateIso: string;
  label: string;
  kind: 'problem' | 'contest';
  ratingBefore: number;
  ratingAfter: number;
  delta: number;
}

interface RatingHistoryChartProps {
  submissions: PublicSubmission[];
  contestHistory: RatingHistoryRow[];
  currentCompetitiveRating: number;
  peakCompetitiveRating: number;
  competitiveRatedCount: number;
  currentCasualElo: number;
  casualRatedCount: number;
  isOwnProfile: boolean;
  targetHandle: string;
}

const W = 640;
const H = 220;
const PAD = { left: 14, right: 54, top: 18, bottom: 30 };
const PLOT_W = W - PAD.left - PAD.right;
const PLOT_H = H - PAD.top - PAD.bottom;

function buildTrackEvents(
  track: 'competitive' | 'casual',
  submissions: PublicSubmission[],
  contestHistory: RatingHistoryRow[],
  fallbackCurrentRating: number
): RatingChartEvent[] {
  const rawSubs = submissions
    .filter((s) => s.is_rated && s.rating_track === track)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  // If `rating_after` is missing (pre-migration 007), walk backward from current rating
  const hasExplicitAfter = rawSubs.every((s) => typeof s.rating_after === 'number');
  const computedSubs: RatingChartEvent[] = [];

  if (hasExplicitAfter) {
    for (const s of rawSubs) {
      const after = s.rating_after as number;
      const delta = typeof s.rating_delta === 'number' ? s.rating_delta : 0;
      const before = typeof s.rating_before === 'number' ? s.rating_before : after - delta;
      computedSubs.push({
        id: s.id,
        dateIso: s.created_at,
        label: s.problem_code || 'Problem',
        kind: 'problem',
        ratingBefore: before,
        ratingAfter: after,
        delta,
      });
    }
  } else {
    let cursor = fallbackCurrentRating || 1200;
    const rev: RatingChartEvent[] = [];
    for (let i = rawSubs.length - 1; i >= 0; i -= 1) {
      const s = rawSubs[i];
      const delta = typeof s.rating_delta === 'number' ? s.rating_delta : 0;
      const after = typeof s.rating_after === 'number' ? s.rating_after : cursor;
      const before = typeof s.rating_before === 'number' ? s.rating_before : Math.max(100, after - delta);
      rev.push({
        id: s.id,
        dateIso: s.created_at,
        label: s.problem_code || 'Problem',
        kind: 'problem',
        ratingBefore: before,
        ratingAfter: after,
        delta,
      });
      cursor = before;
    }
    rev.reverse();
    computedSubs.push(...rev);
  }

  const events: RatingChartEvent[] = [...computedSubs];

  if (track === 'competitive') {
    for (const c of contestHistory) {
      // Non-contest entries (e.g., essay rating audit rows where contest_id === null)
      // are already represented via `public_submissions`; skip them here to avoid double-plotting.
      if (!c.contest_id && computedSubs.length > 0) {
        const hasMatchingSub = computedSubs.some(
          (s) =>
            s.ratingBefore === c.old_rating &&
            s.ratingAfter === c.new_rating &&
            Math.abs(new Date(s.dateIso).getTime() - new Date(c.created_at).getTime()) < 120_000
        );
        if (hasMatchingSub) continue;
      }
      events.push({
        id: `contest-${c.id}`,
        dateIso: c.created_at,
        label: c.contest_title || 'Contest',
        kind: c.contest_id ? 'contest' : 'problem',
        ratingBefore: c.old_rating,
        ratingAfter: c.new_rating,
        delta: c.new_rating - c.old_rating,
      });
    }
  }

  events.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  return events;
}

function formatShortDate(iso: string, lang: 'id' | 'en'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-US', {
    day: 'numeric',
    month: 'short',
  });
}

function formatFullDate(iso: string, lang: 'id' | 'en'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function RatingHistoryChart({
  submissions,
  contestHistory,
  currentCompetitiveRating,
  peakCompetitiveRating,
  competitiveRatedCount,
  currentCasualElo,
  casualRatedCount,
  isOwnProfile,
  targetHandle,
}: RatingHistoryChartProps) {
  const { uiLang } = useAuth();
  const gradId = useId();
  const [track, setTrack] = useState<'competitive' | 'casual'>('competitive');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const compEvents = useMemo(
    () => buildTrackEvents('competitive', submissions, contestHistory, currentCompetitiveRating),
    [submissions, contestHistory, currentCompetitiveRating]
  );

  const casualEvents = useMemo(
    () => buildTrackEvents('casual', submissions, [], currentCasualElo),
    [submissions, currentCasualElo]
  );

  const events = track === 'competitive' ? compEvents : casualEvents;
  const ratedCount =
    track === 'competitive'
      ? Math.max(competitiveRatedCount, compEvents.length)
      : Math.max(casualRatedCount, casualEvents.length);
  const isProvisional = ratedCount < PROVISIONAL_ATTEMPT_THRESHOLD;

  const currentRating =
    track === 'competitive'
      ? currentCompetitiveRating || 1200
      : currentCasualElo || 1200;

  const peakRating = useMemo(() => {
    const fromEvents = events.reduce((max, e) => Math.max(max, e.ratingAfter), 0);
    if (track === 'competitive') {
      return Math.max(peakCompetitiveRating || 0, currentRating, fromEvents);
    }
    return Math.max(currentRating, fromEvents);
  }, [events, track, peakCompetitiveRating, currentRating]);

  const change30d = useMemo(() => {
    if (events.length === 0) return null;
    const cutoff = Date.now() - 30 * 86400_000;
    const recent = events.filter((e) => new Date(e.dateIso).getTime() >= cutoff);
    if (recent.length === 0) return 0;
    return recent.reduce((sum, e) => sum + e.delta, 0);
  }, [events]);

  // Chart geometry
  const { yMin, yMax, yTicks, coords } = useMemo(() => {
    if (events.length < 2) {
      return { yMin: 1100, yMax: 1300, yTicks: [1100, 1200, 1300], coords: [] };
    }
    const vals = events.map((e) => e.ratingAfter);
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals);
    const span = Math.max(40, rawMax - rawMin);
    const pad = Math.ceil(span * 0.18);
    const lo = Math.max(100, Math.floor((rawMin - pad) / 20) * 20);
    const hi = Math.ceil((rawMax + pad) / 20) * 20;
    const finalHi = hi <= lo ? lo + 100 : hi;

    const stepCount = 4;
    const ticks = Array.from({ length: stepCount + 1 }, (_, i) =>
      Math.round(lo + ((finalHi - lo) * i) / stepCount)
    );

    const pts = events.map((e, i) => {
      const x =
        events.length === 1
          ? PAD.left + PLOT_W / 2
          : PAD.left + (i / (events.length - 1)) * PLOT_W;
      const y = PAD.top + PLOT_H - ((e.ratingAfter - lo) / (finalHi - lo)) * PLOT_H;
      return { x, y, event: e };
    });

    return { yMin: lo, yMax: finalHi, yTicks: ticks, coords: pts };
  }, [events]);

  const linePath = useMemo(
    () =>
      coords
        .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
        .join(' '),
    [coords]
  );

  const areaPath = useMemo(() => {
    if (coords.length < 2) return '';
    const baseline = PAD.top + PLOT_H;
    return `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baseline} L ${coords[0].x.toFixed(1)} ${baseline} Z`;
  }, [coords, linePath]);

  const handlePointer = (clientX: number, svgEl: SVGSVGElement) => {
    if (coords.length === 0) return;
    const rect = svgEl.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * W;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < coords.length; i += 1) {
      const dist = Math.abs(coords[i].x - relX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setHoverIdx(bestIdx);
  };

  const activePoint = hoverIdx !== null ? coords[hoverIdx] ?? null : null;

  // Pick up to 4 cleanly spaced X-axis date ticks
  const xTickIndices = useMemo(() => {
    const n = coords.length;
    if (n < 2) return [];
    if (n <= 4) return Array.from({ length: n }, (_, i) => i);
    return [0, Math.floor((n - 1) / 3), Math.floor((2 * (n - 1)) / 3), n - 1];
  }, [coords.length]);

  return (
    <div className="space-y-4">
      {/* Sharp 2-Tab Track Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line">
        <div className="flex items-center gap-6" role="tablist" aria-label="Rating history track">
          <button
            type="button"
            role="tab"
            aria-selected={track === 'competitive'}
            onClick={() => {
              setTrack('competitive');
              setHoverIdx(null);
            }}
            className={`border-b-2 pb-2 text-xs font-semibold uppercase tracking-[0.1em] transition-colors ${
              track === 'competitive'
                ? 'border-gold text-fg'
                : 'border-transparent text-muted hover:text-fg'
            }`}
          >
            {pick(uiLang, 'Rating Kompetitif', 'Competitive Rating')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={track === 'casual'}
            onClick={() => {
              setTrack('casual');
              setHoverIdx(null);
            }}
            className={`border-b-2 pb-2 text-xs font-semibold uppercase tracking-[0.1em] transition-colors ${
              track === 'casual'
                ? 'border-gold text-fg'
                : 'border-transparent text-muted hover:text-fg'
            }`}
          >
            Casual Elo
          </button>
        </div>

        <span className="eyebrow pb-2">
          {track === 'competitive'
            ? pick(uiLang, 'Soal Resmi & Kontes', 'Official Problems & Contests')
            : pick(uiLang, 'Soal Komunitas', 'Community Problems')}
        </span>
      </div>

      {/* Top Editorial Market-Ticker KPI Strip */}
      <div className="grid grid-cols-2 divide-x divide-line border-b border-line pb-3.5 sm:grid-cols-4">
        <div className="pr-3">
          <div className="eyebrow">{pick(uiLang, 'Rating Saat Ini', 'Current Rating')}</div>
          <div className="mt-1 font-serif text-2xl font-medium tabular-nums text-gold">
            {ratedCount > 0 ? currentRating : '—'}
          </div>
        </div>
        <div className="px-3">
          <div className="eyebrow">{pick(uiLang, 'Puncak', 'Peak Rating')}</div>
          <div className="mono mt-1.5 text-lg font-medium tabular-nums text-fg">
            {ratedCount > 0 ? peakRating : '—'}
          </div>
        </div>
        <div className="pt-2 pr-3 sm:px-3 sm:pt-0">
          <div className="eyebrow">{pick(uiLang, '30 Hari', '30-Day Change')}</div>
          <div
            className={`mono mt-1.5 text-lg font-medium tabular-nums ${
              change30d === null || change30d === 0
                ? 'text-muted'
                : change30d > 0
                  ? 'text-ac'
                  : 'text-wa'
            }`}
          >
            {change30d === null ? '—' : formatSignedElo(change30d)}
          </div>
        </div>
        <div className="pt-2 pl-3 sm:pt-0">
          <div className="eyebrow">{pick(uiLang, 'Percobaan Berating', 'Rated Attempts')}</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="mono text-lg font-medium tabular-nums text-fg">{ratedCount}</span>
            {isProvisional && (
              <span className="mono text-[10px] uppercase tracking-[0.1em] text-gold">
                {pick(uiLang, 'Provisional', 'Provisional')}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Responsive Financial SVG Chart, Single-Point Marker, or Clean Editorial Empty State */}
      {events.length === 0 ? (() => {
        const copy = getRatingChartEmptyCopy({
          eventCount: 0,
          isOwnProfile,
          targetHandle,
          track,
          uiLang,
        });
        return (
          <div className="flex flex-col items-start justify-center border-l-2 border-line-strong bg-panel/40 px-4 py-6">
            <p className="font-serif text-sm text-fg">{copy.headline}</p>
            {copy.detail && <p className="mt-1 text-xs text-muted">{copy.detail}</p>}
          </div>
        );
      })() : events.length === 1 ? (() => {
        const single = events[0];
        const copy = getRatingChartEmptyCopy({
          eventCount: 1,
          isOwnProfile,
          targetHandle,
          track,
          uiLang,
        });
        const baselineVal = single.ratingBefore || 1200;
        const loRaw = Math.min(baselineVal, single.ratingAfter);
        const hiRaw = Math.max(baselineVal, single.ratingAfter);
        const span = Math.max(40, hiRaw - loRaw);
        const pad = Math.ceil(span * 0.35);
        const sMin = Math.max(100, Math.floor((loRaw - pad) / 20) * 20);
        const sMaxRaw = Math.ceil((hiRaw + pad) / 20) * 20;
        const sMax = sMaxRaw <= sMin ? sMin + 80 : sMaxRaw;
        const sTicks = [sMin, Math.round((sMin + sMax) / 2), sMax];
        const startX = PAD.left + 28;
        const ptX = PAD.left + PLOT_W * 0.44;
        const shortLabel =
          single.label.length > 24 ? `${single.label.slice(0, 23)}…` : single.label;

        return (
          <div className="space-y-2.5">
            <svg
              viewBox={`0 0 ${W} 170`}
              className="h-auto w-full select-none overflow-visible"
              role="img"
              aria-label={copy.headline}
            >
              {sTicks.map((val) => {
                const y = PAD.top + (170 - PAD.top - PAD.bottom) - ((val - sMin) / (sMax - sMin)) * (170 - PAD.top - PAD.bottom);
                return (
                  <g key={val}>
                    <line x1={PAD.left} y1={y} x2={PAD.left + PLOT_W} y2={y} className="stroke-line" strokeWidth="0.9" />
                    <text x={PAD.left + PLOT_W + 8} y={y + 3} textAnchor="start" className="mono fill-subtle text-[10px] tabular-nums">
                      {val}
                    </text>
                  </g>
                );
              })}

              {(() => {
                const innerH = 170 - PAD.top - PAD.bottom;
                const ySmall = (v: number) => PAD.top + innerH - ((v - sMin) / (sMax - sMin)) * innerH;
                const bY = ySmall(baselineVal);
                const pY = ySmall(single.ratingAfter);
                return (
                  <>
                    {/* Starting Baseline Reference */}
                    <line
                      x1={PAD.left}
                      y1={bY}
                      x2={PAD.left + PLOT_W}
                      y2={bY}
                      className="stroke-line-strong"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                    />
                    <text x={PAD.left + 4} y={bY - 6} className="mono fill-subtle text-[10px]">
                      {pick(uiLang, 'Awal', 'Baseline')} {baselineVal}
                    </text>

                    {/* Subtle connector from starting baseline to single logged entry */}
                    <line
                      x1={startX}
                      y1={bY}
                      x2={ptX}
                      y2={pY}
                      stroke="var(--accent-gold)"
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                      opacity="0.7"
                    />
                    <circle cx={startX} cy={bY} r="2.8" className="fill-muted" />

                    {/* Crisp Gold Single Data Point Marker */}
                    <circle
                      cx={ptX}
                      cy={pY}
                      r="5"
                      fill="var(--accent-gold)"
                      stroke="var(--bg-canvas)"
                      strokeWidth="2"
                    />
                    <text
                      x={ptX + 12}
                      y={pY - 4}
                      className="mono fill-fg text-[11px] font-semibold tabular-nums"
                    >
                      {shortLabel} · {single.ratingAfter} ({formatSignedElo(single.delta)})
                    </text>
                    <text x={ptX + 12} y={pY + 11} className="mono fill-subtle text-[10px]">
                      {formatFullDate(single.dateIso, uiLang)}
                    </text>
                  </>
                );
              })()}
            </svg>
            <p className="border-l-2 border-line-strong bg-panel/40 px-3 py-2 text-xs text-muted">
              {copy.headline}
            </p>
          </div>
        );
      })() : (
        <div className="relative">
          {/* Interactive Hover / Tap Tooltip Card */}
          {activePoint && (
            <div
              className="pointer-events-none absolute top-1 z-10 min-w-[170px] rounded-[2px] border border-line-strong bg-panel px-3 py-2 text-xs shadow-sm"
              style={{
                left:
                  activePoint.x > W * 0.58
                    ? undefined
                    : `${Math.min(62, (activePoint.x / W) * 100 + 2)}%`,
                right:
                  activePoint.x > W * 0.58
                    ? `${Math.min(62, ((W - activePoint.x) / W) * 100 + 2)}%`
                    : undefined,
              }}
            >
              <div className="mono text-[10px] uppercase tracking-wider text-subtle">
                {formatFullDate(activePoint.event.dateIso, uiLang)}
              </div>
              <div className="mt-0.5 truncate font-medium text-fg">
                {activePoint.event.label}
              </div>
              <div className="mono tabular-nums mt-1 flex items-center justify-between gap-3">
                <span className="text-muted">
                  {activePoint.event.ratingBefore} →{' '}
                  <strong className="text-fg">{activePoint.event.ratingAfter}</strong>
                </span>
                <span
                  className={`font-semibold ${
                    activePoint.event.delta >= 0 ? 'text-ac' : 'text-wa'
                  }`}
                >
                  {formatSignedElo(activePoint.event.delta)}
                </span>
              </div>
            </div>
          )}

          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-auto w-full select-none overflow-visible"
            role="img"
            aria-label={
              track === 'competitive'
                ? pick(uiLang, 'Grafik riwayat Rating Kompetitif', 'Competitive Rating history chart')
                : pick(uiLang, 'Grafik riwayat Casual Elo', 'Casual Elo history chart')
            }
            onMouseMove={(e) => handlePointer(e.clientX, e.currentTarget)}
            onMouseLeave={() => setHoverIdx(null)}
            onTouchMove={(e) => {
              if (e.touches[0]) handlePointer(e.touches[0].clientX, e.currentTarget);
            }}
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--accent-gold)" stopOpacity="0.16" />
                <stop offset="100%" stopColor="var(--accent-gold)" stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {/* Crisp 1px Horizontal Hairline Gridlines & Right-Aligned Y-Axis Ticks */}
            {yTicks.map((val) => {
              const y = PAD.top + PLOT_H - ((val - yMin) / (yMax - yMin)) * PLOT_H;
              return (
                <g key={val}>
                  <line
                    x1={PAD.left}
                    y1={y}
                    x2={PAD.left + PLOT_W}
                    y2={y}
                    className="stroke-line"
                    strokeWidth="0.9"
                  />
                  <text
                    x={PAD.left + PLOT_W + 8}
                    y={y + 3}
                    textAnchor="start"
                    className="mono fill-subtle text-[10px] tabular-nums"
                  >
                    {val}
                  </text>
                </g>
              );
            })}

            {/* Subtle Vertical Area Fade */}
            {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}

            {/* Crisp 2px Burnished Gold Rating Line */}
            <path
              d={linePath}
              fill="none"
              stroke="var(--accent-gold)"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Subtle Data Nodes (compact, unobtrusive) */}
            {coords.length <= 36 &&
              coords.map((c, idx) => (
                <circle
                  key={c.event.id}
                  cx={c.x}
                  cy={c.y}
                  r={hoverIdx === idx ? 4.2 : 2.2}
                  fill="var(--accent-gold)"
                  stroke="var(--bg-canvas)"
                  strokeWidth={hoverIdx === idx ? 1.8 : 1}
                />
              ))}

            {/* Interactive Snapped Vertical Hairline Crosshair */}
            {activePoint && (
              <g>
                <line
                  x1={activePoint.x}
                  y1={PAD.top}
                  x2={activePoint.x}
                  y2={PAD.top + PLOT_H}
                  className="stroke-line-strong"
                  strokeWidth="1"
                  strokeDasharray="3 2"
                />
                <circle
                  cx={activePoint.x}
                  cy={activePoint.y}
                  r="4.5"
                  fill="var(--accent-gold)"
                  stroke="var(--bg-canvas)"
                  strokeWidth="2"
                />
              </g>
            )}

            {/* Subtle X-Axis Date Labels */}
            {xTickIndices.map((idx) => {
              const c = coords[idx];
              if (!c) return null;
              const anchor =
                idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle';
              return (
                <text
                  key={`x-${idx}`}
                  x={c.x}
                  y={H - 8}
                  textAnchor={anchor}
                  className="mono fill-subtle text-[10px]"
                >
                  {formatShortDate(c.event.dateIso, uiLang)}
                </text>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}
