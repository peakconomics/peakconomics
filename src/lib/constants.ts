/**
 * Shared platform integrity constants (per-question cooldown & daily author quota).
 */

export const ANSWER_COOLDOWN_SECONDS = 15;
export const DAILY_COMMUNITY_AUTHOR_LIMIT = 3;

/** Returns the next UTC midnight (`00:00:00.000Z`) ISO timestamp from `nowMs`. */
export function getNextUtcMidnightIso(nowMs = Date.now()): string {
  const now = new Date(nowMs);
  const nextMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
    0
  );
  return new Date(nextMidnight).toISOString();
}
