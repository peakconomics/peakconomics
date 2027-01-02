import { formatNormalizedScore } from '@/lib/contest-scoring';
import type { UiLanguage } from '@/lib/types';

export type QuestionTimingsMap = Record<string, number>;

export function getContestTimingsStorageKey(userId: string, contestId: string): string {
  return `peakconomics:contest-timings:${userId}:${contestId}`;
}

/**
 * Formats seconds into compact editorial duration strings:
 * - `< 60s`: `45s` (`45d` or `45s` — uses clean `s` / `m` / `h` tokens: `45s`, `1m 42s`, `1h 05m 12s`)
 */
export function formatDurationCompact(
  seconds: number | null | undefined,
  locale: UiLanguage = 'en'
): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '-';
  }
  const total = Math.max(0, Math.round(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (locale === 'id') {
    if (hrs > 0) {
      return `${hrs}j ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}d`;
    }
    if (mins > 0) {
      return `${mins}m ${String(secs).padStart(2, '0')}d`;
    }
    return `${secs}d`;
  }

  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  if (mins > 0) {
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${secs}s`;
}

/**
 * Formats an ISO timestamp with explicit timezone label (e.g., `WITA` / `WIB` / local short TZ)
 * for anti-spoiler unlock notices and early-release warnings.
 */
export function formatDateTimeWithZone(
  iso: string | null | undefined,
  locale: UiLanguage
): string {
  if (!iso) return '-';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso);
  try {
    return new Intl.DateTimeFormat(locale === 'id' ? 'id-ID' : 'en-US', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(dt);
  } catch {
    return dt.toISOString();
  }
}

/**
 * Server-side sanitizer for client-supplied `questionTimings`:
 * - Accepts only plain object entries whose key is in `validQuestionIds`.
 * - Coerces values to non-negative integers clamped to `contestDurationSeconds * 2`.
 * - Drops malformed entries without failing submission.
 * - Returns `null` if no valid positive timing entries exist.
 */
export function sanitizeQuestionTimings(
  raw: unknown,
  validQuestionIds: ReadonlySet<string>,
  contestDurationMinutes: number
): QuestionTimingsMap | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const maxSeconds = Math.max(60, Math.round((Number(contestDurationMinutes) || 60) * 60 * 2));
  const out: QuestionTimingsMap = {};
  let count = 0;

  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey || !validQuestionIds.has(cleanKey)) continue;
    const num = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(num) || num < 0) continue;
    const clamped = Math.min(maxSeconds, Math.max(0, Math.floor(num)));
    if (clamped > 0) {
      out[cleanKey] = clamped;
      count += 1;
    }
  }

  return count > 0 ? out : null;
}

export interface SlowestQuestionEntry {
  questionNumber: number;
  problemId: string;
  seconds: number;
}

/**
 * Computes top 3 slowest questions purely client-side for the Pacing Insight bar.
 * Returns `null` when `timings` is null/empty or fewer than `minQuestionsWithTiming` (5)
 * questions recorded `seconds > 0`.
 */
export function computeSlowestQuestions(
  orderedQuestions: ReadonlyArray<{ questionNumber: number; problemId: string }>,
  timings: QuestionTimingsMap | null | undefined,
  minQuestionsWithTiming = 5
): SlowestQuestionEntry[] | null {
  if (!timings || typeof timings !== 'object') return null;

  const populated: SlowestQuestionEntry[] = [];
  for (const q of orderedQuestions) {
    const rawSec = timings[q.problemId];
    if (typeof rawSec === 'number' && Number.isFinite(rawSec) && rawSec > 0) {
      populated.push({
        questionNumber: q.questionNumber,
        problemId: q.problemId,
        seconds: Math.round(rawSec),
      });
    }
  }

  if (populated.length < minQuestionsWithTiming) return null;

  return populated
    .sort((a, b) => b.seconds - a.seconds || a.questionNumber - b.questionNumber)
    .slice(0, 3);
}

export interface ShareSummaryInput {
  contestTitle: string;
  slug: string;
  normalizedScore: number;
  correctCount: number;
  wrongCount: number;
  partialCount?: number;
  unansweredCount: number;
  durationSeconds: number | null | undefined;
  rated: boolean;
  eloStatus?: string | null;
  eloDelta?: number | null;
  locale: UiLanguage;
}

/**
 * Generates spoiler-free plain-text shareable summary for `Salin Ringkasan` / `Copy Summary`.
 * Zero question titles, zero answer keys, zero em dashes, plain `https://peakconomics.my.id` URL.
 */
export function formatShareSummary(input: ShareSummaryInput): string {
  const scoreStr = formatNormalizedScore(input.normalizedScore);
  const durationStr = formatDurationCompact(input.durationSeconds, input.locale);
  const partialCount = Math.max(0, Math.round(input.partialCount ?? 0));
  const showElo =
    input.rated &&
    input.eloStatus === 'finalized' &&
    typeof input.eloDelta === 'number' &&
    Number.isFinite(input.eloDelta);
  const signedElo =
    showElo && input.eloDelta !== null && input.eloDelta !== undefined
      ? input.eloDelta > 0
        ? `+${input.eloDelta}`
        : String(input.eloDelta)
      : '';
  const url = `https://peakconomics.my.id/contests/${encodeURIComponent(input.slug)}`;

  if (input.locale === 'id') {
    const breakdownParts = [
      `Benar ${input.correctCount}`,
      `Salah ${input.wrongCount}`,
      ...(partialCount > 0 ? [`Sebagian ${partialCount}`] : []),
      `Kosong ${input.unansweredCount}`,
    ];
    const line1 = `Peakconomics - ${input.contestTitle}`;
    const line2 = `Skor: ${scoreStr} / 100 (${breakdownParts.join(' | ')})`;
    const line3 = showElo
      ? `Waktu: ${durationStr} | Elo Kompetitif: ${signedElo}`
      : `Waktu: ${durationStr}`;
    return `${line1}\n${line2}\n${line3}\n${url}`;
  }

  const breakdownParts = [
    `Correct ${input.correctCount}`,
    `Wrong ${input.wrongCount}`,
    ...(partialCount > 0 ? [`Partial ${partialCount}`] : []),
    `Blank ${input.unansweredCount}`,
  ];
  const line1 = `Peakconomics - ${input.contestTitle}`;
  const line2 = `Score: ${scoreStr} / 100 (${breakdownParts.join(' | ')})`;
  const line3 = showElo
    ? `Time: ${durationStr} | Competitive Elo: ${signedElo}`
    : `Time: ${durationStr}`;
  return `${line1}\n${line2}\n${line3}\n${url}`;
}

/**
 * Deterministic cyclic search starting at `(currentIndex + 1) % total` and wrapping
 * back through `0` (Q1). Returns the first index where `predicate(idx)` is true,
 * or `null` if `total <= 0` or no item matches.
 */
export function findNextMatchingIndex(
  total: number,
  currentIndex: number,
  predicate: (idx: number) => boolean
): number | null {
  if (!Number.isFinite(total) || total <= 0) return null;
  const safeTotal = Math.floor(total);
  const start =
    Number.isFinite(currentIndex) && currentIndex >= 0
      ? Math.floor(currentIndex) % safeTotal
      : -1;

  for (let offset = 1; offset <= safeTotal; offset += 1) {
    const candidate = (start + offset) % safeTotal;
    if (predicate(candidate)) return candidate;
  }
  return null;
}
