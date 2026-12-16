'use client';

import React from 'react';
import Link from 'next/link';
import { getRatingTier } from '@/lib/rating';
import { useAuth } from '@/contexts/AuthContext';

interface HandleBadgeProps {
  handle?: string | null;
  rating?: number;
  showRating?: boolean;
  showTier?: boolean;
  link?: boolean;
}

/** Rating-colored monospace handle (links to the public profile). */
export function HandleBadge({ handle, rating = 0, showRating = false, showTier = false, link = true }: HandleBadgeProps) {
  const { theme } = useAuth();
  if (!handle) return <span className="mono text-xs text-muted">—</span>;

  const rated = rating > 0;
  const tier = getRatingTier(rating);
  const color = rated ? (theme === 'dark' ? tier.darkHex : tier.lightHex) : undefined;
  const bg = theme === 'dark' ? tier.badgeBgDark : tier.badgeBgLight;

  const inner = (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="mono text-xs font-bold" style={{ color }}>
        {handle}
      </span>
      {showRating && rated && <span className="mono text-[11px] text-muted">({rating})</span>}
      {showTier && rated && (
        <span
          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${tier.hasGrandmasterRing ? 'ring-1 ring-gold' : ''}`}
          style={{ backgroundColor: bg, color }}
        >
          {tier.shortLabel}
        </span>
      )}
    </span>
  );

  if (!link) return inner;
  return (
    <Link href={`/u/${handle}`} className="hover:underline">
      {inner}
    </Link>
  );
}
