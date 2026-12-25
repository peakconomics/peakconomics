'use client';

import React from 'react';

/**
 * Refined Editorial Line-Art Engravings inspired by The Economist & The New Yorker.
 * Built with `currentColor` + `--accent-gold` + muted olive shading so every illustration
 * renders crisply in both Dark Mode ("Midnight Broadsheet") and Light Mode ("FT Paper").
 */

/** 1. Fine-line engraved Treasury Coin emblem. */
export function GoldCoinSvg({
  size = 36,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 text-fg ${className}`}
    >
      <circle
        cx="24"
        cy="24"
        r="19"
        stroke="var(--accent-gold)"
        strokeWidth="1.4"
        fill="rgb(var(--gold) / 0.08)"
      />
      <circle
        cx="24"
        cy="24"
        r="15"
        stroke="var(--accent-gold)"
        strokeWidth="0.9"
        strokeDasharray="2 2.5"
      />
      {/* Architectural Peak / Equilibrium Line */}
      <path
        d="M14.5 29.5 L21.5 18.5 L25.8 25 L29.5 20.5 L33.5 29.5"
        stroke="var(--accent-gold)"
        strokeWidth="1.5"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <line
        x1="14"
        y1="30.5"
        x2="34"
        y2="30.5"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1"
      />
    </svg>
  );
}

/** 2. Minimalist isometric engraved banknote stack. */
export function CashStackSvg({
  layers = 3,
  width = 64,
  className = '',
}: {
  layers?: number;
  width?: number;
  className?: string;
}) {
  const count = Math.max(1, Math.min(4, Math.round(layers)));
  const height = Math.round(width * 0.72);
  const stackIndices = Array.from({ length: count }, (_, i) => i);

  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 96 68"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 text-fg ${className}`}
    >
      {stackIndices.map((idx) => {
        const yOff = (count - 1 - idx) * 6;
        const isTop = idx === count - 1;
        return (
          <g key={idx} transform={`translate(0, ${yOff})`}>
            <path
              d="M12 24 L56 11 L84 23 L40 36 Z"
              fill={isTop ? 'rgb(var(--olive) / 0.35)' : 'rgb(var(--panel) / 0.8)'}
              stroke="currentColor"
              strokeOpacity={isTop ? 0.85 : 0.45}
              strokeWidth="1.35"
              strokeLinejoin="miter"
            />
            {isTop && (
              <>
                <path
                  d="M21 24.2 L54.5 14.4 L74.5 22.8 L41 32.6 Z"
                  stroke="var(--accent-gold)"
                  strokeWidth="0.9"
                />
                <circle
                  cx="48"
                  cy="23.5"
                  r="4"
                  stroke="var(--accent-gold)"
                  strokeWidth="1.1"
                />
              </>
            )}
          </g>
        );
      })}
      {/* Engraved currency band */}
      <path
        d={`M39 16.4 L49 13.5 L77 25.5 L67 28.4 Z`}
        fill="rgb(var(--gold) / 0.2)"
        stroke="var(--accent-gold)"
        strokeWidth="1.15"
      />
    </svg>
  );
}

/**
 * 3. Architectural Editorial Spot Illustration:
 *    Fine-line neoclassical Central Bank pediment & fluted columns in warm alabaster/ink
 *    and Burnished Gold with restrained geometric banknote & coin engraving lines.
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
      viewBox="0 0 240 132"
      fill="none"
      role="img"
      aria-label="Peak Trillion Treasury architectural engraving"
      className={`select-none ${compact ? 'h-20 w-36' : 'h-28 w-52 sm:h-32 sm:w-60'} ${className}`}
      style={{ color: 'var(--svg-bank-stroke)' }}
    >
      {/* Subtle architectural compass arc & horizontal ledger baseline */}
      <path
        d="M46 114 A76 76 0 0 1 194 114"
        stroke="var(--svg-bank-stroke)"
        strokeOpacity="0.28"
        strokeWidth="1"
        strokeDasharray="3 4"
      />
      <line
        x1="18"
        y1="115"
        x2="222"
        y2="115"
        stroke="var(--svg-bank-stroke)"
        strokeOpacity="0.45"
        strokeWidth="1"
      />

      {/* Engraved geometric banknote outlines behind temple */}
      <g transform="translate(26, 46) rotate(-10)">
        <rect
          x="0"
          y="0"
          width="48"
          height="26"
          fill="var(--surface-recessed)"
          stroke="var(--svg-bank-stroke)"
          strokeOpacity="0.7"
          strokeWidth="1.2"
        />
        <rect
          x="4"
          y="4"
          width="40"
          height="18"
          stroke="var(--svg-bank-accent)"
          strokeOpacity="0.75"
          strokeWidth="0.9"
        />
        <line
          x1="24"
          y1="0"
          x2="24"
          y2="26"
          stroke="var(--svg-bank-accent)"
          strokeOpacity="0.8"
          strokeWidth="1"
        />
      </g>

      <g transform="translate(170, 38) rotate(11)">
        <rect
          x="0"
          y="0"
          width="48"
          height="26"
          fill="var(--surface-recessed)"
          stroke="var(--svg-bank-stroke)"
          strokeOpacity="0.7"
          strokeWidth="1.2"
        />
        <rect
          x="4"
          y="4"
          width="40"
          height="18"
          stroke="var(--svg-bank-accent)"
          strokeOpacity="0.75"
          strokeWidth="0.9"
        />
        <line
          x1="24"
          y1="0"
          x2="24"
          y2="26"
          stroke="var(--svg-bank-accent)"
          strokeOpacity="0.8"
          strokeWidth="1"
        />
      </g>

      {/* Neoclassical Central Bank Structure */}
      {/* Stepped Plinth */}
      <rect
        x="52"
        y="108"
        width="136"
        height="7"
        fill="var(--surface-recessed)"
        stroke="var(--svg-bank-stroke)"
        strokeOpacity="0.9"
        strokeWidth="1.35"
      />
      <rect
        x="60"
        y="102"
        width="120"
        height="6"
        fill="var(--surface-card)"
        stroke="var(--svg-bank-stroke)"
        strokeOpacity="0.9"
        strokeWidth="1.35"
      />

      {/* Shaded Portico Backdrop */}
      <rect
        x="66"
        y="56"
        width="108"
        height="46"
        fill="var(--surface-recessed)"
        stroke="var(--svg-bank-stroke)"
        strokeOpacity="0.75"
        strokeWidth="1.2"
      />

      {/* Arched Gold Treasury Vault Portal */}
      <path
        d="M107 102 V80 A13 13 0 0 1 133 80 V102 Z"
        fill="var(--surface-card)"
        stroke="var(--svg-bank-accent)"
        strokeWidth="1.5"
      />
      <circle
        cx="120"
        cy="84"
        r="4.5"
        stroke="var(--svg-bank-accent)"
        strokeWidth="1.25"
      />
      <line
        x1="120"
        y1="88.5"
        x2="120"
        y2="102"
        stroke="var(--svg-bank-accent)"
        strokeOpacity="0.75"
        strokeWidth="1"
      />

      {/* 4 Fluted Architectural Columns */}
      {[72, 91, 139, 158].map((x) => (
        <g key={x}>
          <rect
            x={x}
            y="59"
            width="10"
            height="43"
            fill="var(--surface-card)"
            stroke="var(--svg-bank-stroke)"
            strokeOpacity="0.95"
            strokeWidth="1.3"
          />
          <line
            x1={x + 3.5}
            y1="62"
            x2={x + 3.5}
            y2="99"
            stroke="var(--svg-bank-stroke)"
            strokeOpacity="0.35"
            strokeWidth="0.75"
          />
          <line
            x1={x + 6.5}
            y1="62"
            x2={x + 6.5}
            y2="99"
            stroke="var(--svg-bank-stroke)"
            strokeOpacity="0.35"
            strokeWidth="0.75"
          />
          <line
            x1={x - 2}
            y1="59"
            x2={x + 12}
            y2="59"
            stroke="var(--svg-bank-stroke)"
            strokeOpacity="0.95"
            strokeWidth="1.3"
          />
          <line
            x1={x - 2}
            y1="101.5"
            x2={x + 12}
            y2="101.5"
            stroke="var(--svg-bank-stroke)"
            strokeOpacity="0.95"
            strokeWidth="1.3"
          />
        </g>
      ))}

      {/* Entablature Cornice */}
      <rect
        x="58"
        y="49"
        width="124"
        height="7"
        fill="var(--surface-recessed)"
        stroke="var(--svg-bank-stroke)"
        strokeOpacity="0.95"
        strokeWidth="1.35"
      />

      {/* Classical Triangular Pediment Roof */}
      <polygon
        points="50,49 120,16 190,49"
        fill="var(--surface-card)"
        stroke="var(--svg-bank-stroke)"
        strokeOpacity="0.95"
        strokeWidth="1.5"
        strokeLinejoin="miter"
      />
      <polygon
        points="68,45 120,22 172,45"
        fill="var(--surface-recessed)"
        stroke="var(--svg-bank-stroke)"
        strokeOpacity="0.6"
        strokeWidth="1"
        strokeLinejoin="miter"
      />

      {/* Brass Medallion in Pediment */}
      <circle
        cx="120"
        cy="36.5"
        r="5.5"
        fill="var(--surface-card)"
        stroke="var(--svg-bank-accent)"
        strokeWidth="1.4"
      />
      <circle cx="120" cy="36.5" r="1.6" fill="var(--svg-bank-accent)" />

      {/* Minimal Engraved Coin Accents Left & Right */}
      <g transform="translate(30, 82)">
        <circle
          cx="12"
          cy="12"
          r="11"
          fill="var(--surface-card)"
          stroke="var(--svg-bank-accent)"
          strokeWidth="1.35"
        />
        <circle
          cx="12"
          cy="12"
          r="7.5"
          stroke="var(--svg-bank-accent)"
          strokeOpacity="0.6"
          strokeWidth="0.85"
          strokeDasharray="1.8 2"
        />
        <path
          d="M8.5 14.5 L11.5 9.5 L14.5 14.5"
          stroke="var(--svg-bank-accent)"
          strokeWidth="1.2"
        />
      </g>

      <g transform="translate(186, 86)">
        <circle
          cx="10"
          cy="10"
          r="9"
          fill="var(--surface-card)"
          stroke="var(--svg-bank-accent)"
          strokeWidth="1.3"
        />
        <circle
          cx="10"
          cy="10"
          r="5.8"
          stroke="var(--svg-bank-accent)"
          strokeOpacity="0.6"
          strokeWidth="0.8"
        />
      </g>
    </svg>
  );
}
