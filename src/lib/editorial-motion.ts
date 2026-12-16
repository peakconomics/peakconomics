import type { DailyTierPoints } from '@/lib/types';

export const RARITY_SCALE_TIERS: readonly DailyTierPoints[] = [
  0, 10, 15, 30, 60, 85, 100,
] as const;

export const DAILY_SUBMIT_HOLD_MS = 500;
export const ARCHIVE_SUBMIT_HOLD_MS = 450;

/**
 * Checks whether the user prefers reduced motion. Safe during SSR.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Returns the horizontal center percentage (0..100) for a tier's slot on the
 * 7-column editorial rarity scale so a crisp 1px hairline marker lands dead-center.
 */
export function getRarityMarkerPercent(tier: DailyTierPoints): number {
  const idx = RARITY_SCALE_TIERS.indexOf(tier);
  const safeIdx = idx >= 0 ? idx : 0;
  return ((safeIdx + 0.5) / RARITY_SCALE_TIERS.length) * 100;
}

export interface RarityRevealPlan {
  startPct: number;
  overshootTier: DailyTierPoints | null;
  overshootPct: number | null;
  finalTier: DailyTierPoints;
  finalPct: number;
  glideDurationMs: number;
  nudgePauseMs: number;
  nudgeDurationMs: number;
  totalDurationMs: number;
}

/**
 * Computes a restrained, deterministic motion plan for the 1px Burnished Gold
 * rarity marker. Tier 15 ("Too Clever") glides subtly one slot past to 30,
 * pauses briefly, then makes a calm step-back nudge onto 15.
 */
export function computeRarityRevealPlan(
  targetTier: DailyTierPoints,
  reducedMotion: boolean
): RarityRevealPlan {
  const startPct = getRarityMarkerPercent(0);
  const finalPct = getRarityMarkerPercent(targetTier);

  if (reducedMotion || targetTier === 0) {
    return {
      startPct: finalPct,
      overshootTier: null,
      overshootPct: null,
      finalTier: targetTier,
      finalPct,
      glideDurationMs: 0,
      nudgePauseMs: 0,
      nudgeDurationMs: 0,
      totalDurationMs: 0,
    };
  }

  if (targetTier === 15) {
    const overshootTier: DailyTierPoints = 30;
    const glideDurationMs = 340;
    const nudgePauseMs = 110;
    const nudgeDurationMs = 240;
    return {
      startPct,
      overshootTier,
      overshootPct: getRarityMarkerPercent(overshootTier),
      finalTier: 15,
      finalPct,
      glideDurationMs,
      nudgePauseMs,
      nudgeDurationMs,
      totalDurationMs: glideDurationMs + nudgePauseMs + nudgeDurationMs,
    };
  }

  const glideDurationMs = 460;
  return {
    startPct,
    overshootTier: null,
    overshootPct: null,
    finalTier: targetTier,
    finalPct,
    glideDurationMs,
    nudgePauseMs: 0,
    nudgeDurationMs: 0,
    totalDurationMs: glideDurationMs,
  };
}

/**
 * Pure monotonic cubic ease-out interpolation (zero elastic bounce/overshoot)
 * for tabular-nums rating and score displays.
 */
export function interpolateEditorialNumber(
  from: number,
  to: number,
  progress: number
): number {
  const t = Math.max(0, Math.min(1, progress));
  const eased = 1 - Math.pow(1 - t, 3);
  return Math.round(from + (to - from) * eased);
}

/**
 * Computes remaining hold time so a submission pause stays calm and uniform
 * without unnecessarily stacking on top of slow network latency.
 */
export function computeRemainingHoldMs(
  elapsedMs: number,
  targetHoldMs: number,
  reducedMotion: boolean
): number {
  if (reducedMotion || targetHoldMs <= 0) return 0;
  return Math.max(0, Math.round(targetHoldMs - Math.max(0, elapsedMs)));
}
