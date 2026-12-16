'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { formatSignedElo } from '@/lib/elo';
import { interpolateEditorialNumber, prefersReducedMotion } from '@/lib/editorial-motion';

interface AnimatedRatingDeltaProps {
  trackLabel: string;
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
}

const RATING_ANIM_MS = 520;

/**
 * Cleanly animates a rated user's score from `ratingBefore` to `ratingAfter`
 * in tabular monospace numerals (cubic ease-out, zero bounce, reduced-motion aware).
 */
export function AnimatedRatingDelta({
  trackLabel,
  ratingBefore,
  ratingAfter,
  ratingDelta,
}: AnimatedRatingDeltaProps) {
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const shouldAnimate = !reduced && ratingBefore !== ratingAfter;

  const [displayRating, setDisplayRating] = useState<number>(
    shouldAnimate ? ratingBefore : ratingAfter
  );
  const [settled, setSettled] = useState<boolean>(!shouldAnimate);

  useEffect(() => {
    if (!shouldAnimate) {
      setDisplayRating(ratingAfter);
      setSettled(true);
      return;
    }

    let cancelled = false;
    let rafId = 0;
    const start = performance.now();

    setDisplayRating(ratingBefore);
    setSettled(false);

    const step = (now: number) => {
      if (cancelled) return;
      const progress = Math.min(1, (now - start) / RATING_ANIM_MS);
      setDisplayRating(interpolateEditorialNumber(ratingBefore, ratingAfter, progress));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        setDisplayRating(ratingAfter);
        setSettled(true);
      }
    };

    rafId = window.requestAnimationFrame(step);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [ratingBefore, ratingAfter, shouldAnimate]);

  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2 text-[11px]">
      <span className="font-medium text-muted">{trackLabel}</span>
      <span className="mono tabular-nums inline-flex items-baseline gap-1 font-semibold">
        <span className="text-muted">{ratingBefore}</span>
        <span className="text-subtle">→</span>
        <span className="text-fg">{displayRating}</span>
        <span
          className={`transition-opacity duration-200 ${
            settled ? 'opacity-100' : 'opacity-40'
          } ${ratingDelta >= 0 ? 'text-ac' : 'text-wa'}`}
        >
          ({formatSignedElo(ratingDelta)})
        </span>
      </span>
    </div>
  );
}
