import { describe, expect, it } from 'vitest';
import {
  ARCHIVE_SUBMIT_HOLD_MS,
  computeRarityRevealPlan,
  computeRemainingHoldMs,
  DAILY_SUBMIT_HOLD_MS,
  getRarityMarkerPercent,
  interpolateEditorialNumber,
  RARITY_SCALE_TIERS,
} from '@/lib/editorial-motion';

describe('Editorial motion & rarity scale helpers', () => {
  it('centers the 1px rarity marker evenly across all 7 tier slots', () => {
    const positions = RARITY_SCALE_TIERS.map((tier) => getRarityMarkerPercent(tier));
    expect(positions[0]).toBeCloseTo((0.5 / 7) * 100, 4);
    expect(positions[positions.length - 1]).toBeCloseTo((6.5 / 7) * 100, 4);
    for (let i = 1; i < positions.length; i += 1) {
      expect(positions[i]).toBeGreaterThan(positions[i - 1]);
    }
  });

  it('plans a small step-back nudge on tier 15 (Too Clever) and direct monotonic glide for other tiers', () => {
    const plan15 = computeRarityRevealPlan(15, false);
    expect(plan15.overshootTier).toBe(30);
    expect(plan15.finalTier).toBe(15);
    expect(plan15.overshootPct).not.toBeNull();
    expect(plan15.overshootPct!).toBeGreaterThan(plan15.finalPct);
    expect(plan15.nudgeDurationMs).toBeGreaterThan(0);
    expect(plan15.totalDurationMs).toBe(
      plan15.glideDurationMs + plan15.nudgePauseMs + plan15.nudgeDurationMs
    );

    const plan100 = computeRarityRevealPlan(100, false);
    expect(plan100.overshootTier).toBeNull();
    expect(plan100.finalTier).toBe(100);
    expect(plan100.nudgeDurationMs).toBe(0);
    expect(plan100.totalDurationMs).toBe(plan100.glideDurationMs);

    const plan0 = computeRarityRevealPlan(0, false);
    expect(plan0.totalDurationMs).toBe(0);
    expect(plan0.startPct).toBe(plan0.finalPct);
  });

  it('honors prefers-reduced-motion by eliminating glide and hold durations', () => {
    const plan15Reduced = computeRarityRevealPlan(15, true);
    expect(plan15Reduced.totalDurationMs).toBe(0);
    expect(plan15Reduced.overshootTier).toBeNull();
    expect(plan15Reduced.startPct).toBe(plan15Reduced.finalPct);

    expect(computeRemainingHoldMs(50, DAILY_SUBMIT_HOLD_MS, true)).toBe(0);
    expect(computeRemainingHoldMs(50, ARCHIVE_SUBMIT_HOLD_MS, true)).toBe(0);
  });

  it('computes brisk remaining hold time (<=150ms) without stacking on slow requests', () => {
    expect(DAILY_SUBMIT_HOLD_MS).toBeGreaterThanOrEqual(120);
    expect(DAILY_SUBMIT_HOLD_MS).toBeLessThanOrEqual(180);
    expect(ARCHIVE_SUBMIT_HOLD_MS).toBeLessThanOrEqual(150);

    expect(computeRemainingHoldMs(40, DAILY_SUBMIT_HOLD_MS, false)).toBe(DAILY_SUBMIT_HOLD_MS - 40);
    expect(computeRemainingHoldMs(220, DAILY_SUBMIT_HOLD_MS, false)).toBe(0);
    expect(computeRemainingHoldMs(50, ARCHIVE_SUBMIT_HOLD_MS, false)).toBe(
      ARCHIVE_SUBMIT_HOLD_MS - 50
    );
    expect(computeRemainingHoldMs(200, ARCHIVE_SUBMIT_HOLD_MS, false)).toBe(0);
  });

  it('interpolates rating and score numerals monotonically with zero overshoot', () => {
    expect(interpolateEditorialNumber(1200, 1214, 0)).toBe(1200);
    expect(interpolateEditorialNumber(1200, 1214, 1)).toBe(1214);
    expect(interpolateEditorialNumber(1200, 1214, -0.5)).toBe(1200);
    expect(interpolateEditorialNumber(1200, 1214, 1.5)).toBe(1214);

    let prevUp = 1200;
    for (let step = 1; step <= 20; step += 1) {
      const val = interpolateEditorialNumber(1200, 1214, step / 20);
      expect(val).toBeGreaterThanOrEqual(prevUp);
      expect(val).toBeLessThanOrEqual(1214);
      prevUp = val;
    }

    let prevDown = 1200;
    for (let step = 1; step <= 20; step += 1) {
      const val = interpolateEditorialNumber(1200, 1188, step / 20);
      expect(val).toBeLessThanOrEqual(prevDown);
      expect(val).toBeGreaterThanOrEqual(1188);
      prevDown = val;
    }
  });
});
