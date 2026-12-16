'use client';

import React from 'react';
import { DAILY_MAX_SCORE, DAILY_TIER_META } from '@/lib/daily-matcher';
import { pick } from '@/lib/i18n/dictionary';
import type { DailyRoundResult, UiLanguage } from '@/lib/types';

const INK = '#1F241B';

/**
 * 1. Bespoke Flat-Vector Gold Coin with bold charcoal ink outline,
 *    diagonal specular shine, and optional animated 4-point diamond sparkles.
 */
export function GoldCoinSvg({
  size = 44,
  sparkles = false,
  className = '',
}: {
  size?: number;
  sparkles?: boolean;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {/* Outer Rim Bevel */}
      <circle cx="32" cy="34" r="22" fill="#D88D1E" stroke={INK} strokeWidth="2.6" />
      {/* Coin Face */}
      <circle cx="32" cy="31" r="22" fill="#F4C444" stroke={INK} strokeWidth="2.6" />
      {/* Inner Engraved Ring */}
      <circle cx="32" cy="31" r="16.5" fill="#F4C444" stroke="#D88D1E" strokeWidth="2" />
      {/* Diagonal Specular Sheen */}
      <path
        d="M19 20 L26 15 L45 34 L38 39 Z"
        fill="#FCE38A"
        opacity="0.85"
      />
      <path
        d="M16 26 L19.5 23.5 L35 39 L31.5 41.5 Z"
        fill="#FCE38A"
        opacity="0.6"
      />
      {/* Peak Emblem ("P" / Equilibrium Peak) */}
      <path
        d="M23 37 L30 23 L35 31 L39 26 L43 37 Z"
        fill="#D88D1E"
        stroke={INK}
        strokeWidth="2"
        strokeLinejoin="round"
      />

      {/* Optional 4-Point Diamond Sparkles */}
      {sparkles && (
        <>
          <path
            d="M10 12 L12 6 L14 12 L20 14 L14 16 L12 22 L10 16 L4 14 Z"
            fill="#FCE38A"
            stroke={INK}
            strokeWidth="1.4"
            strokeLinejoin="round"
            className="pkc-sparkle-twinkle"
          />
          <path
            d="M52 10 L53.5 5.5 L55 10 L59.5 11.5 L55 13 L53.5 17.5 L52 13 L47.5 11.5 Z"
            fill="#F4C444"
            stroke={INK}
            strokeWidth="1.3"
            strokeLinejoin="round"
            className="pkc-sparkle-twinkle"
          />
          <path
            d="M53 47 L54.2 43.5 L55.4 47 L59 48.2 L55.4 49.4 L54.2 53 L53 49.4 L49.5 48.2 Z"
            fill="#FCE38A"
            stroke={INK}
            strokeWidth="1.2"
            strokeLinejoin="round"
            className="pkc-sparkle-twinkle"
          />
        </>
      )}
    </svg>
  );
}

/**
 * 2. Tilted Geometric Stack of Green Banknotes bound with a warm beige paper strap.
 *    `layers` (1..5) scales the stack height dynamically as vault score climbs.
 */
export function CashStackSvg({
  layers = 3,
  width = 86,
  className = '',
}: {
  layers?: number;
  width?: number;
  className?: string;
}) {
  const count = Math.max(1, Math.min(5, Math.round(layers)));
  const height = Math.round(width * 0.78);
  const stackIndices = Array.from({ length: count }, (_, i) => i);

  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 110 86"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {stackIndices.map((idx) => {
        const yOff = (count - 1 - idx) * 7.5;
        const isTop = idx === count - 1;
        return (
          <g key={idx} transform={`translate(0, ${yOff})`}>
            {/* Bill edge thickness */}
            <path
              d="M12 31 L70 15 L98 30 L40 46 Z"
              fill="#346B24"
              stroke={INK}
              strokeWidth="2.3"
              strokeLinejoin="round"
              transform="translate(0, 5)"
            />
            {/* Top Bill Face */}
            <path
              d="M12 31 L70 15 L98 30 L40 46 Z"
              fill={isTop ? '#72B649' : '#4E9236'}
              stroke={INK}
              strokeWidth="2.3"
              strokeLinejoin="round"
            />
            {isTop && (
              <>
                {/* Inner engraved border */}
                <path
                  d="M21 31.2 L68.5 18.2 L89 29.4 L41.5 42.4 Z"
                  fill="none"
                  stroke="#346B24"
                  strokeWidth="1.6"
                />
                {/* Center oval watermark */}
                <ellipse
                  cx="55"
                  cy="30.5"
                  rx="8.5"
                  ry="5"
                  transform="rotate(-15 55 30.5)"
                  fill="#4E9236"
                  stroke={INK}
                  strokeWidth="1.6"
                />
              </>
            )}
          </g>
        );
      })}

      {/* Warm Paper Currency Strap */}
      <path
        d={`M43 22.5 L57 18.6 L85 33.6 L71 37.5 Z`}
        fill="#DFC79E"
        stroke={INK}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d={`M71 37.5 L85 33.6 L85 ${33.6 + (count - 1) * 7.5 + 5} L71 ${37.5 + (count - 1) * 7.5 + 5} Z`}
        fill="#C9AD7F"
        stroke={INK}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * 3. Stylized Flat-Vector Neoclassical Central Bank Treasury Building
 *    framed by botanical olive leaves, rising green banknotes, and gleaming gold coins.
 */
export function TreasuryHeroIllustration({
  compact = false,
  className = '',
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 260 156"
      fill="none"
      role="img"
      aria-label="Peak Trillion Treasury Vault illustration"
      className={`select-none ${compact ? 'h-24 w-40' : 'h-36 w-60 sm:h-40 sm:w-64'} ${className}`}
    >
      {/* Subtle Architectural Halo Disc */}
      <circle cx="130" cy="86" r="62" fill="#29371F" opacity="0.55" />
      <circle cx="130" cy="86" r="62" stroke="#36462E" strokeWidth="1.5" strokeDasharray="4 4" />

      {/* Oversized Banknotes Rising Behind Treasury Temple */}
      <g transform="translate(26, 22) rotate(-14)">
        <rect x="0" y="0" width="66" height="36" rx="4" fill="#4E9236" stroke={INK} strokeWidth="2.4" />
        <rect x="6" y="6" width="54" height="24" rx="2" fill="#72B649" stroke="#346B24" strokeWidth="1.4" />
        <rect x="26" y="0" width="14" height="36" fill="#DFC79E" stroke={INK} strokeWidth="2" />
      </g>
      <g transform="translate(174, 14) rotate(16)">
        <rect x="0" y="0" width="66" height="36" rx="4" fill="#4E9236" stroke={INK} strokeWidth="2.4" />
        <rect x="6" y="6" width="54" height="24" rx="2" fill="#72B649" stroke="#346B24" strokeWidth="1.4" />
        <rect x="26" y="0" width="14" height="36" fill="#DFC79E" stroke={INK} strokeWidth="2" />
      </g>

      {/* Stylized Flat Olive Botanical Leaves Framing Base */}
      <path
        d="M52 132 C34 126, 26 108, 34 92 C48 96, 58 112, 56 132 Z"
        fill="#346B24"
        stroke={INK}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M208 132 C226 126, 234 108, 226 92 C212 96, 202 112, 204 132 Z"
        fill="#346B24"
        stroke={INK}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M46 132 C24 132, 14 120, 16 108 C32 108, 44 118, 48 132 Z"
        fill="#4E9236"
        stroke={INK}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M214 132 C236 132, 246 120, 244 108 C228 108, 216 118, 212 132 Z"
        fill="#4E9236"
        stroke={INK}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />

      {/* Neoclassical Central Bank Building */}
      {/* Base Steps */}
      <rect x="52" y="128" width="156" height="9" rx="2" fill="#DDDAD0" stroke={INK} strokeWidth="2.4" />
      <rect x="60" y="120" width="140" height="8" rx="1.5" fill="#EDEBE3" stroke={INK} strokeWidth="2.4" />

      {/* Inner Dark Vault Backing */}
      <rect x="68" y="68" width="124" height="52" fill="#1B2317" stroke={INK} strokeWidth="2.4" />

      {/* Arched Gold Vault Door Centerpiece */}
      <path
        d="M114 120 V92 A16 16 0 0 1 146 92 V120 Z"
        fill="#DDA84B"
        stroke={INK}
        strokeWidth="2.4"
      />
      <circle cx="130" cy="98" r="6" fill="#FCE38A" stroke={INK} strokeWidth="2" />

      {/* 4 Crisp Architectural Columns */}
      {[75, 96, 152, 173].map((x) => (
        <g key={x}>
          <rect x={x} y="72" width="12" height="48" fill="#F3F1EA" stroke={INK} strokeWidth="2.2" />
          <rect x={x - 2} y="69" width="16" height="4" fill="#DDDAD0" stroke={INK} strokeWidth="1.8" />
          <rect x={x - 2} y="117" width="16" height="4" fill="#DDDAD0" stroke={INK} strokeWidth="1.8" />
        </g>
      ))}

      {/* Entablature Beam */}
      <rect x="60" y="60" width="140" height="10" rx="1.5" fill="#EDEBE3" stroke={INK} strokeWidth="2.4" />

      {/* Triangular Classical Pediment Roof */}
      <polygon
        points="54,60 130,22 206,60"
        fill="#F3F1EA"
        stroke={INK}
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <polygon
        points="74,55 130,30 186,55"
        fill="#29371F"
        stroke={INK}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {/* Gold Medallion in Pediment */}
      <circle cx="130" cy="46" r="6.5" fill="#F4C444" stroke={INK} strokeWidth="2" />

      {/* Gleaming Gold Coins Floating Foreground Left & Right */}
      <g transform="translate(26, 62)">
        <circle cx="18" cy="20" r="15" fill="#D88D1E" stroke={INK} strokeWidth="2.3" />
        <circle cx="18" cy="17.5" r="15" fill="#F4C444" stroke={INK} strokeWidth="2.3" />
        <path d="M10 10 L15 7 L26 18 L21 21 Z" fill="#FCE38A" opacity="0.85" />
        <circle cx="18" cy="17.5" r="9.5" fill="none" stroke="#D88D1E" strokeWidth="1.8" />
      </g>
      <g transform="translate(200, 68)">
        <circle cx="16" cy="18" r="13.5" fill="#D88D1E" stroke={INK} strokeWidth="2.3" />
        <circle cx="16" cy="15.8" r="13.5" fill="#F4C444" stroke={INK} strokeWidth="2.3" />
        <path d="M9 9 L13.5 6.5 L23 16 L18.5 18.5 Z" fill="#FCE38A" opacity="0.85" />
        <circle cx="16" cy="15.8" r="8.5" fill="none" stroke="#D88D1E" strokeWidth="1.8" />
      </g>

      {/* 4-Point Diamond Sparkles */}
      <path
        d="M130 6 L132 1 L134 6 L139 8 L134 10 L132 15 L130 10 L125 8 Z"
        fill="#FCE38A"
        stroke={INK}
        strokeWidth="1.3"
        strokeLinejoin="round"
        className="pkc-sparkle-twinkle"
      />
      <path
        d="M226 42 L227.5 38 L229 42 L233 43.5 L229 45 L227.5 49 L226 45 L222 43.5 Z"
        fill="#F4C444"
        stroke={INK}
        strokeWidth="1.2"
        strokeLinejoin="round"
        className="pkc-sparkle-twinkle"
      />
      <path
        d="M28 46 L29.2 42.5 L30.4 46 L34 47.2 L30.4 48.4 L29.2 52 L28 48.4 L24.5 47.2 Z"
        fill="#FCE38A"
        stroke={INK}
        strokeWidth="1.2"
        strokeLinejoin="round"
        className="pkc-sparkle-twinkle"
      />
    </svg>
  );
}

/**
 * 4. Krillion-Style Live Vault Progress Meter stacking bills & coins toward $700M across 7 rounds.
 */
export function VaultProgressMeter({
  score,
  rounds,
  currentRound,
  uiLang,
}: {
  score: number;
  rounds: DailyRoundResult[];
  currentRound: number;
  uiLang: UiLanguage;
}) {
  const pct = Math.min(100, Math.max(0, Math.round((score / DAILY_MAX_SCORE) * 100)));
  const cashLayers = score >= 500 ? 5 : score >= 350 ? 4 : score >= 200 ? 3 : score >= 75 ? 2 : 1;

  return (
    <div className="card p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-subtle">
            {pick(uiLang, 'Valuasi Brankas', 'Treasury Vault')}
          </div>
          <div className="mono tabular-nums mt-0.5 flex items-baseline gap-1.5">
            <span className="text-xl font-bold text-gold">${score}M</span>
            <span className="text-xs text-muted">/ ${DAILY_MAX_SCORE}M</span>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <CashStackSvg layers={cashLayers} width={54} />
          {score >= 100 && <GoldCoinSvg size={28} sparkles={score >= 450} />}
        </div>
      </div>

      {/* Horizontal Vault Fill Meter */}
      <div className="mt-3">
        <div className="h-2.5 w-full overflow-hidden rounded-full border border-line bg-canvas">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#4E9236] via-[#DDA84B] to-[#F4C444] transition-all duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="mono tabular-nums mt-1 flex justify-between text-[10px] text-subtle">
          <span>$0</span>
          <span>$350M</span>
          <span className="text-gold">$700M</span>
        </div>
      </div>

      {/* 7-Round Slot Strip */}
      <div className="mt-3 grid grid-cols-7 gap-1.5">
        {Array.from({ length: 7 }, (_, i) => {
          const r = rounds[i];
          const isCurrent = !r && i === currentRound;
          const tier = r ? DAILY_TIER_META[r.tier] : null;
          return (
            <div
              key={i}
              title={
                r
                  ? `R${i + 1}: ${r.matchedCanonical ?? 'Miss'} (+${r.points})`
                  : `R${i + 1}`
              }
              className={`flex flex-col items-center justify-center rounded border py-1.5 text-center transition-colors ${
                r
                  ? r.tier === 100
                    ? 'border-[#F4C444]/70 bg-[#F4C444]/15 text-[#F4C444]'
                    : r.tier >= 60
                      ? 'border-[#4E9236]/60 bg-[#4E9236]/15 text-[#72B649]'
                      : r.tier === 15
                        ? 'border-gold/50 bg-gold/10 text-gold'
                        : r.tier > 0
                          ? 'border-line-strong bg-panel-alt text-fg'
                          : 'border-wa/35 bg-wa/10 text-wa'
                  : isCurrent
                    ? 'border-gold bg-gold/10 text-gold'
                    : 'border-line bg-canvas/60 text-subtle'
              }`}
            >
              <span className="text-xs leading-none">{tier ? tier.emoji : i + 1}</span>
              <span className="mono tabular-nums mt-1 text-[10px] font-bold leading-none">
                {r ? `+${r.points}` : isCurrent ? '●' : '·'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
