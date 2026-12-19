/**
 * Pure Contest Engine & Solver Verdict Utilities (100% unit-testable, zero DOM/Supabase coupling).
 */

export type ContestScheduleMode = 'synchronized' | 'open_window';
export type ContestFinishReason = 'manual' | 'timeout' | 'tab_violation';
export type ContestProctorEventType =
  | 'tab_switch'
  | 'window_blur'
  | 'fullscreen_exit'
  | 'copy_attempt';

export type ChoiceVerdictState =
  | 'idle'
  | 'selected'
  | 'correct_selected'
  | 'wrong_selected'
  | 'correct_missed';

/**
 * Computes the authoritative server-anchored deadline in epoch milliseconds:
 * - `synchronized`: everyone ends simultaneously at `endsAt`.
 * - `open_window`: personal timer `startedAt + durationMinutes`, capped by window closing `endsAt`.
 * Returns `null` if timestamps are invalid (`NaN`).
 */
export function computeContestDeadlineMs(params: {
  scheduleMode: ContestScheduleMode;
  endsAt: string;
  durationMinutes: number;
  startedAt?: string | null;
}): number | null {
  const endsMs = new Date(params.endsAt).getTime();
  if (!Number.isFinite(endsMs)) return null;

  if (params.scheduleMode === 'open_window' && params.startedAt) {
    const startMs = new Date(params.startedAt).getTime();
    if (Number.isFinite(startMs)) {
      const safeDuration = Math.max(5, Math.min(600, Math.round(params.durationMinutes || 60)));
      const personalEnd = startMs + safeDuration * 60_000;
      return Math.min(personalEnd, endsMs);
    }
  }

  return endsMs;
}

/**
 * Computes remaining milliseconds using server-anchored clock offset (`serverNow - clientNow`),
 * preventing local clock drift or `NaN` states.
 */
export function computeRemainingMs(
  deadlineMs: number | null,
  clientNowMs: number,
  serverOffsetMs = 0
): number {
  if (deadlineMs === null || !Number.isFinite(deadlineMs)) return 0;
  const effectiveNow = clientNowMs + (Number.isFinite(serverOffsetMs) ? serverOffsetMs : 0);
  return Math.max(0, deadlineMs - effectiveNow);
}

/**
 * Formats remaining exam milliseconds strictly as tabular `HH:MM:SS` (never `NaN`).
 */
export function formatExamClock(remainingMs: number): string {
  const safe = Number.isFinite(remainingMs) ? Math.max(0, Math.floor(remainingMs / 1000)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** True when under 5 minutes remain on an active exam clock (switches clock to editorial vermilion). */
export function isUrgentExamTime(remainingMs: number): boolean {
  return Number.isFinite(remainingMs) && remainingMs > 0 && remainingMs <= 5 * 60_000;
}

/**
 * Evaluates a tab-lock proctoring event with debouncing and strike limit enforcement.
 */
export function evaluateViolationStrike(params: {
  currentViolations: number;
  maxViolations: number;
  eventType: ContestProctorEventType;
  lastStrikeAtMs: number | null;
  nowMs: number;
  debounceMs?: number;
}): {
  debounced: boolean;
  nextViolations: number;
  autoSubmit: boolean;
} {
  const debounceMs = params.debounceMs ?? 1500;
  const safeMax = Math.max(1, Math.min(10, Math.round(params.maxViolations || 3)));
  const safeCurrent = Math.max(0, Math.round(params.currentViolations || 0));

  // Copy attempts are logged for audit but do not consume a tab-leave strike
  if (params.eventType === 'copy_attempt') {
    return {
      debounced: false,
      nextViolations: safeCurrent,
      autoSubmit: safeCurrent >= safeMax,
    };
  }

  if (params.lastStrikeAtMs !== null && params.nowMs - params.lastStrikeAtMs < debounceMs) {
    return {
      debounced: true,
      nextViolations: safeCurrent,
      autoSubmit: safeCurrent >= safeMax,
    };
  }

  const nextViolations = safeCurrent + 1;
  return {
    debounced: false,
    nextViolations,
    autoSubmit: nextViolations >= safeMax,
  };
}

export const CONTEST_BLUR_GRACE_SECONDS = 5;

export interface BlurGraceController {
  handleWindowBlur: (visibilityState: 'visible' | 'hidden') => void;
  handleWindowFocus: () => void;
  handleVisibilityChange: (visibilityState: 'visible' | 'hidden') => void;
  getRemainingSeconds: () => number | null;
  dispose: () => void;
}

/**
 * Pure controller enforcing false-positive-resistant contest focus monitoring:
 * - `visibilityState === 'hidden'` fires `'tab_switch'` immediately and cancels any pending blur timer.
 * - `window.blur` while `visibilityState === 'visible'` starts a 5-second countdown (`5 -> 4 -> 3 -> 2 -> 1 -> 0`).
 * - Returning focus (`window.focus`) before 0 cancels cleanly with zero violation strike.
 * - Reaching 0 while still unfocused fires `'window_blur'` exactly once.
 */
export function createBlurGraceController(params: {
  graceSeconds?: number;
  onTick: (remainingSeconds: number | null) => void;
  onViolation: (eventType: 'window_blur' | 'tab_switch') => void;
  setIntervalFn?: (cb: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (id: ReturnType<typeof setInterval>) => void;
}): BlurGraceController {
  const graceSeconds = Math.max(1, Math.round(params.graceSeconds ?? CONTEST_BLUR_GRACE_SECONDS));
  const schedule = params.setIntervalFn ?? ((cb, ms) => setInterval(cb, ms));
  const cancel = params.clearIntervalFn ?? ((id) => clearInterval(id));

  let timerId: ReturnType<typeof setInterval> | null = null;
  let remaining: number | null = null;

  const stopTimer = (notifyNull = true) => {
    if (timerId !== null) {
      cancel(timerId);
      timerId = null;
    }
    if (remaining !== null) {
      remaining = null;
      if (notifyNull) params.onTick(null);
    }
  };

  return {
    handleWindowBlur(visibilityState) {
      if (visibilityState === 'hidden') return;
      if (timerId !== null) return;
      remaining = graceSeconds;
      params.onTick(remaining);

      timerId = schedule(() => {
        if (remaining === null) {
          stopTimer(true);
          return;
        }
        remaining -= 1;
        if (remaining <= 0) {
          stopTimer(true);
          params.onViolation('window_blur');
        } else {
          params.onTick(remaining);
        }
      }, 1000);
    },

    handleWindowFocus() {
      stopTimer(true);
    },

    handleVisibilityChange(visibilityState) {
      if (visibilityState === 'hidden') {
        stopTimer(true);
        params.onViolation('tab_switch');
      }
    },

    getRemainingSeconds() {
      return remaining;
    },

    dispose() {
      stopTimer(false);
    },
  };
}

/**
 * Resolves the exact visual verdict state for an MCQ option bar:
 * - Pre-submission (`graded` is null): `'selected'` (Burnished Gold) or `'idle'`.
 * - Post-submission:
 *   - User picked it and it is correct -> `'correct_selected'` (Editorial Green `#5F9E6B`).
 *   - User picked it and it is wrong   -> `'wrong_selected'` (Editorial Red `#C95B4C`).
 *   - User did NOT pick it, but it is the actual correct answer -> `'correct_missed'` (Editorial Green `#5F9E6B`).
 *   - Otherwise -> `'idle'`.
 * Guarantees ZERO submitted choice bars stay yellow/gold after grading.
 */
export function getChoiceVerdictState(params: {
  optionId: string;
  selectedIds: string[];
  graded?: {
    verdict: 'AC' | 'WA' | 'PR';
    submittedIds: string[];
    correctOptionIds?: string[];
  } | null;
}): ChoiceVerdictState {
  const normId = params.optionId.toUpperCase();
  const isSelectedNow = params.selectedIds.some((id) => id.toUpperCase() === normId);

  if (!params.graded) {
    return isSelectedNow ? 'selected' : 'idle';
  }

  const wasSubmitted = params.graded.submittedIds.some((id) => id.toUpperCase() === normId);
  const correctList = (params.graded.correctOptionIds ?? []).map((id) => id.toUpperCase());
  const isActualCorrect = correctList.includes(normId);

  if (wasSubmitted) {
    if (params.graded.verdict === 'AC' || isActualCorrect) {
      return 'correct_selected';
    }
    return 'wrong_selected';
  }

  if (isActualCorrect && params.graded.verdict === 'WA') {
    return 'correct_missed';
  }

  return 'idle';
}

/**
 * Maps a `ChoiceVerdictState` to crisp Tailwind classes adhering to the broadsheet palette:
 * - Pre-submit selected -> Burnished Gold (`border-gold bg-gold/10`)
 * - Correct -> Editorial Green (`border-ac bg-ac/15`)
 * - Wrong -> Editorial Red (`border-wa bg-wa/15`)
 */
export function getChoiceVerdictClasses(state: ChoiceVerdictState): {
  container: string;
  badge: string;
} {
  switch (state) {
    case 'correct_selected':
    case 'correct_missed':
      return {
        container: 'border-ac border-l-[3px] bg-ac/15',
        badge: 'border-ac bg-ac text-[#111410] font-semibold',
      };
    case 'wrong_selected':
      return {
        container: 'border-wa border-l-[3px] bg-wa/15',
        badge: 'border-wa bg-wa text-[#F0EDE4] font-semibold',
      };
    case 'selected':
      return {
        container: 'border-gold border-l-2 bg-gold/10',
        badge: 'border-gold bg-gold text-[#141A10] font-semibold',
      };
    default:
      return {
        container: 'border-line bg-transparent hover:border-line-strong hover:bg-panel',
        badge: 'border-line-strong text-muted',
      };
  }
}
