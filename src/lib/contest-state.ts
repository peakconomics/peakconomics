import { computeContestDeadlineMs } from '@/lib/contest-engine';
import { resolveQuestionWeight } from '@/lib/contest-scoring';
import { normalizePublicDomain } from '@/lib/domains';
import { normalizeQuestionFormat } from '@/lib/osn-formats';
import { normalizeProblemRow } from '@/lib/problems-api';
import type {
  Contest,
  ContestParticipant,
  ContestScheduleMode,
  EconomicsDomain,
  Problem,
} from '@/lib/types';

export type ContestLobbyState =
  | 'UPCOMING'
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'ENDED_NOT_PARTICIPATED';

export const COMPLETED_ATTEMPT_STATUSES = new Set([
  'submitted',
  'completed',
  'finished',
  'auto_submitted',
  'tab_locked_submit',
]);

export interface ContestStateContestInput {
  starts_at: string;
  ends_at?: string | null;
  duration_minutes: number;
  schedule_mode?: ContestScheduleMode | string | null;
  show_results_after_finish?: boolean | null;
}

export interface ContestStateSessionInput {
  started_at?: string | null;
  submitted_at?: string | null;
  finished_at?: string | null;
  status?: string | null;
}

export interface DeriveContestLobbyStateInput {
  contest: ContestStateContestInput;
  /** Canonical attempt record (alias `session` also supported). */
  attempt?: ContestStateSessionInput | null | undefined;
  session?: ContestStateSessionInput | null | undefined;
  /** True when the user already has a finalized row in KLASEMEN / contest_solves. */
  hasStandingsEntry?: boolean;
  now: Date | number;
}

export interface ContestLobbyResolution {
  state: ContestLobbyState;
  remainingSeconds: number | null;
  expiredInProgress: boolean;
}

export function isAttemptCompleted(
  attempt: ContestStateSessionInput | null | undefined,
  hasStandingsEntry = false
): boolean {
  if (hasStandingsEntry === true) return true;
  if (!attempt) return false;
  if (attempt.submitted_at != null && String(attempt.submitted_at).trim() !== '') return true;
  if (attempt.finished_at != null && String(attempt.finished_at).trim() !== '') return true;
  if (typeof attempt.status === 'string') {
    const norm = attempt.status.trim().toLowerCase();
    if (COMPLETED_ATTEMPT_STATUSES.has(norm)) return true;
  }
  return false;
}

/**
 * Full resolution helper returning canonical state, remaining personal seconds (when IN_PROGRESS),
 * and whether an expired in-progress session needs idempotent server finalization.
 */
export function resolveContestLobbyStatus({
  contest,
  attempt,
  session,
  hasStandingsEntry = false,
  now,
}: DeriveContestLobbyStateInput): ContestLobbyResolution {
  const effectiveAttempt = attempt ?? session ?? null;
  const nowMs = typeof now === 'number' ? now : now.getTime();
  const startsMs = new Date(contest.starts_at).getTime();
  const endsMs = contest.ends_at ? new Date(contest.ends_at).getTime() : NaN;

  // 1. COMPLETED takes absolute priority over every other state
  if (isAttemptCompleted(effectiveAttempt, hasStandingsEntry)) {
    return { state: 'COMPLETED', remainingSeconds: 0, expiredInProgress: false };
  }

  // 2 & 3. Started attempt: IN_PROGRESS if before personal deadline, else COMPLETED (expired)
  const hasStarted = Boolean(
    effectiveAttempt &&
      (effectiveAttempt.started_at ||
        (typeof effectiveAttempt.status === 'string' &&
          effectiveAttempt.status.trim().toLowerCase() === 'in_progress'))
  );
  if (hasStarted) {
    const mode: ContestScheduleMode =
      contest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';
    const personalDeadlineMs = contest.ends_at
      ? computeContestDeadlineMs({
          scheduleMode: mode,
          endsAt: contest.ends_at,
          durationMinutes: contest.duration_minutes,
          startedAt: effectiveAttempt?.started_at ?? null,
        })
      : effectiveAttempt?.started_at
        ? new Date(effectiveAttempt.started_at).getTime() +
          Math.max(1, contest.duration_minutes) * 60_000
        : null;

    const effectiveDeadlineMs = personalDeadlineMs ?? endsMs;
    if (Number.isFinite(effectiveDeadlineMs) && nowMs >= effectiveDeadlineMs) {
      return { state: 'COMPLETED', remainingSeconds: 0, expiredInProgress: true };
    }
    const remainingSeconds = Number.isFinite(effectiveDeadlineMs)
      ? Math.max(0, Math.floor((effectiveDeadlineMs - nowMs) / 1000))
      : null;
    return { state: 'IN_PROGRESS', remainingSeconds, expiredInProgress: false };
  }

  // 4. UPCOMING
  if (Number.isFinite(startsMs) && nowMs < startsMs) {
    return { state: 'UPCOMING', remainingSeconds: null, expiredInProgress: false };
  }

  // 5. ENDED_NOT_PARTICIPATED
  if (contest.ends_at != null && Number.isFinite(endsMs) && nowMs >= endsMs) {
    return { state: 'ENDED_NOT_PARTICIPATED', remainingSeconds: 0, expiredInProgress: false };
  }

  // 6. NOT_STARTED
  return { state: 'NOT_STARTED', remainingSeconds: null, expiredInProgress: false };
}

/**
 * Canonical 5-state Contest Lobby State Machine.
 */
export function deriveContestLobbyState(input: DeriveContestLobbyStateInput): ContestLobbyState {
  return resolveContestLobbyStatus(input).state;
}

export interface ContestReviewAccessDecision {
  allowed: boolean;
  reason: 'not_completed' | 'synchronized_active_lock' | 'hidden_by_host' | null;
  unlocksAt: string | null;
}

/**
 * Evaluates whether full post-contest answer keys & editorials can be returned.
 * `reviewUnlocked === true` iff completed AND:
 *   (mode === 'open_window' && show_results_after_finish !== false)
 *   OR now >= ends_at
 *   OR isHostOrAdmin === true.
 */
export function canViewFullContestReview(input: {
  contest: ContestStateContestInput;
  lobbyState: ContestLobbyState;
  now: Date | number;
  isHostOrAdmin?: boolean;
}): ContestReviewAccessDecision {
  const { contest, lobbyState, now, isHostOrAdmin = false } = input;
  const nowMs = typeof now === 'number' ? now : now.getTime();
  const endsMs = contest.ends_at ? new Date(contest.ends_at).getTime() : NaN;
  const mode: ContestScheduleMode =
    contest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';
  const showBreakdown = contest.show_results_after_finish !== false;

  if (lobbyState !== 'COMPLETED') {
    return { allowed: false, reason: 'not_completed', unlocksAt: null };
  }

  if (isHostOrAdmin) {
    return { allowed: true, reason: null, unlocksAt: null };
  }

  const contestEnded = Number.isFinite(endsMs) && nowMs >= endsMs;
  if (contestEnded) {
    return { allowed: true, reason: null, unlocksAt: null };
  }

  if (mode === 'open_window' && showBreakdown) {
    return { allowed: true, reason: null, unlocksAt: null };
  }

  if (mode === 'synchronized') {
    return {
      allowed: false,
      reason: 'synchronized_active_lock',
      unlocksAt: contest.ends_at ?? null,
    };
  }

  return {
    allowed: false,
    reason: 'hidden_by_host',
    unlocksAt: contest.ends_at ?? null,
  };
}

/**
 * Strictly allowlisted pre-exam schedule row.
 * NEVER carries `title`, `title_id`, `title_en`, `code`, `statement`, `options`,
 * `rows`, `statements`, `premise`, `reason`, `parts`, `answer_key`, `correctKey`,
 * `isTrue`, `rubric`, `editorial_id`, `editorial_en`, or `hint`.
 */
export interface MaskedPreExamQuestion {
  questionNumber: number;
  domain: EconomicsDomain;
  format: string;
  normalizedWeight: number;
}

export interface RawPreExamQuestionInput {
  domain?: string | null;
  format?: string | null;
  question_format?: string | null;
  points?: number | null;
  weight?: number | null;
  // Sensitive fields that MUST be dropped unconditionally
  [key: string]: unknown;
}

/**
 * Server-side anti-spoiler serializer for pre-exam / locked contest lobbies.
 * Constructs brand-new objects containing ONLY the 4 safe metadata fields.
 */
export function stripPreExamProblemMetadata(
  items: readonly RawPreExamQuestionInput[],
  overrideTotalWeight?: number
): MaskedPreExamQuestion[] {
  const weights = items.map((item) =>
    resolveQuestionWeight({
      weight: typeof item.weight === 'number' ? item.weight : undefined,
      points: typeof item.points === 'number' ? item.points : undefined,
    })
  );
  const totalWeight =
    typeof overrideTotalWeight === 'number' && overrideTotalWeight > 0
      ? overrideTotalWeight
      : weights.reduce((acc, w) => acc + w, 0);

  return items.map((item, idx) => {
    const rawFormat =
      item.format === 'ESSAY' ||
      item.format === 'MCQ' ||
      item.format === 'NUMERIC' ||
      item.format === 'JOURNAL'
        ? item.format
        : 'MCQ';
    const qf = normalizeQuestionFormat(item.question_format, rawFormat);
    const normalizedFormat = rawFormat === 'ESSAY' ? 'essay' : qf;
    const normalizedWeight =
      totalWeight > 0 ? Math.round(((weights[idx] / totalWeight) * 100) * 100) / 100 : 0;

    // Return a fresh object with ONLY the 4 allowlisted keys (never spread `item`)
    return {
      questionNumber: idx + 1,
      domain: normalizePublicDomain(typeof item.domain === 'string' ? item.domain : null),
      format: normalizedFormat,
      normalizedWeight,
    };
  });
}

export interface ExamBlueprintSummary {
  totalQuestions: number;
  domains: Array<{ domain: EconomicsDomain; count: number }>;
  formats: Array<{ format: string; count: number }>;
}

/**
 * Aggregates masked pre-exam rows into concise domain & format counts for the
 * Exam Blueprint Summary card.
 */
export function buildExamBlueprint(items: readonly MaskedPreExamQuestion[]): ExamBlueprintSummary {
  const domainCounts = new Map<EconomicsDomain, number>();
  const formatCounts = new Map<string, number>();

  for (const item of items) {
    domainCounts.set(item.domain, (domainCounts.get(item.domain) ?? 0) + 1);
    formatCounts.set(item.format, (formatCounts.get(item.format) ?? 0) + 1);
  }

  const domains = Array.from(domainCounts.entries())
    .map(([domain, count]) => ({ domain, count }))
    .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain));

  const formats = Array.from(formatCounts.entries())
    .map(([format, count]) => ({ format, count }))
    .sort((a, b) => b.count - a.count || a.format.localeCompare(b.format));

  return {
    totalQuestions: items.length,
    domains,
    formats,
  };
}

/**
 * Sanitizes a full DB problem row for active in-exam delivery via `/api/contests/[id]/exam-questions`.
 * Strictly strips all answer keys, editorials, model answers, rubrics, and `isTrue` flags.
 */
export function sanitizeContestExamProblem(raw: Record<string, unknown>): Problem {
  const normalized = normalizeProblemRow({
    ...raw,
    editorials: {},
    diagram_config: null,
  });

  // Strip essay model answers and any accidental secret keys from public_spec / format_payload
  if (normalized.public_spec.format === 'ESSAY') {
    normalized.public_spec = {
      ...normalized.public_spec,
      modelAnswerId: '',
      modelAnswerEn: '',
    };
  }

  if (normalized.format_payload && typeof normalized.format_payload === 'object') {
    const fp = normalized.format_payload as Record<string, unknown>;
    if (Array.isArray(fp.statements)) {
      normalized.format_payload = {
        ...fp,
        statements: fp.statements.map((stmt) => {
          if (!stmt || typeof stmt !== 'object') return stmt;
          const s = stmt as Record<string, unknown>;
          return {
            id: typeof s.id === 'string' ? s.id : '',
            en: typeof s.en === 'string' ? s.en : '',
          };
        }),
      };
    }
  }

  normalized.editorials = {};
  normalized.diagram_config = null;
  normalized.hint_id = null;
  normalized.hint_en = null;

  return normalized;
}

export function deriveSessionFromParticipant(
  participant: ContestParticipant | null | undefined
): ContestStateSessionInput | null {
  if (!participant) return null;
  return {
    started_at: participant.started_at,
    finished_at: participant.finished_at,
    status: participant.finished_at
      ? participant.finish_reason === 'timeout' || participant.finish_reason === 'tab_violation'
        ? 'auto_submitted'
        : 'submitted'
      : participant.started_at
        ? 'in_progress'
        : 'not_started',
  };
}

/**
 * Strips sensitive `problem_code` / `problem_id` details from the lobby `contest` object
 * when the viewer is a non-admin in pre-exam / spoiler-locked state so nothing leaks
 * through `contest.problems` JSONB either.
 */
export function maskContestSlotsForLobby(
  contest: Contest,
  shouldMask: boolean
): Contest {
  if (!shouldMask) return contest;
  return {
    ...contest,
    problems: (contest.problems ?? []).map((slot, idx) => ({
      label: String(idx + 1),
      problem_code: `Q-${idx + 1}`,
      points: slot.points,
    })),
  };
}
