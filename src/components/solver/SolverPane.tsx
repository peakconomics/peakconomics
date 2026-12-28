'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Clock, Maximize2, Minimize2, Scale, ShieldCheck, Volume2, VolumeX } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { ANSWER_COOLDOWN_SECONDS } from '@/lib/constants';
import {
  getRemainingCooldownSeconds,
  startQuestionCooldown,
} from '@/lib/answer-cooldown';
import {
  ARCHIVE_SUBMIT_HOLD_MS,
  computeRemainingHoldMs,
  prefersReducedMotion,
} from '@/lib/editorial-motion';
import { formatSignedElo } from '@/lib/elo';
import { evaluateSubmission, GradingResult } from '@/lib/grading/engine';
import { pick, resolveProblemContent, t } from '@/lib/i18n/dictionary';
import { patchCachedProblemAfterSubmit, type MarathonOutcome } from '@/lib/marathon-next';
import {
  getKompleks1234Options,
  getSebabAkibatOptions,
  normalizeQuestionFormat,
  questionFormatLabel,
} from '@/lib/osn-formats';
import { formatAntiCheatError } from '@/lib/problems-api';
import {
  isSoundMuted,
  playCorrectChime,
  playWrongThud,
  setSoundMuted,
  subscribeSoundPref,
} from '@/lib/sound-fx';
import type { EconDiagramConfig } from '@/lib/econ-models';
import type { EssayGradingOutcome, EssayReviewPayload } from '@/lib/essay-types';
import {
  AnswerKey,
  Problem,
  ProblemStakesInfo,
  RatingTrack,
  SubmissionPayload,
  SubmissionRow,
  UiLanguage,
  UnlockedEditorialPayload,
} from '@/lib/types';
import { GoogleButton } from '@/components/ui/Primitives';
import { SubmissionStatusBadge, VerdictPill } from '@/components/ui/StatusBadge';
import { AnimatedRatingDelta } from './AnimatedRatingDelta';
import { McqSolver } from './McqSolver';
import { KompleksBsSolver } from './KompleksBsSolver';
import { NumericSolver } from './NumericSolver';
import { JournalSolver } from './JournalSolver';
import { EssaySolver } from './EssaySolver';

export interface SubmissionRatingUpdate {
  attempt_number: number;
  is_rated: boolean;
  rating_track: RatingTrack;
  rating_before: number | null;
  rating_after: number | null;
  rating_delta: number;
  unrated_reason: string | null;
}

export interface SubmissionVerdictMeta {
  status: MarathonOutcome;
  yourAnswer: string | null;
  correctKey: string | null;
  isTrueFalse: boolean;
  correctCount: number | null;
  totalCount: number | null;
  problemRatingAfter?: number | null;
  solvedCountAfter?: number | null;
  userCasualRatingAfter?: number | null;
  usedFastRpc?: boolean;
}

interface SolverPaneProps {
  problem: Problem;
  statementLang: UiLanguage;
  onChangeStatementLang?: (lang: UiLanguage) => void;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
  /** When true, parent renders the top-level VerdictBanner above the editorial container. */
  hideInlineVerdict?: boolean;
  contestId?: string;
  roomCode?: string;
  stakes?: ProblemStakesInfo | null;
  unlockedModelAnswer?: { id?: string | null; en?: string | null } | null;
  unlockedEditorial?: UnlockedEditorialPayload | null;
  /** Optional: when reviewing a draft in Setter Review, pass the secret answerKey to test-solve locally without creating a DB submission. */
  localPreviewKey?: AnswerKey;
  latestEssaySubmission?: SubmissionRow | null;
  /** Lifted solver draft props so toggling full-screen NEVER resets answer state. */
  selectedOptionIds?: string[];
  onChangeSelectedOptionIds?: (ids: string[]) => void;
  bsAnswers?: Record<number, 'T' | 'F'>;
  onChangeBsAnswers?: (next: Record<number, 'T' | 'F'>) => void;
  essayAnswers?: Record<string, string>;
  onChangeEssayAnswers?: (next: Record<string, string>) => void;
  legacyEssayText?: string;
  onChangeLegacyEssayText?: (next: string) => void;
  requestPeerReview?: boolean;
  onChangeRequestPeerReview?: (next: boolean) => void;
  /** Called strictly after a confirmed successful server submission so caller clears localStorage draft. */
  onDraftSubmittedSuccess?: () => void;
  onSubmitted?: (
    result: GradingResult,
    submission: SubmissionRow | null,
    ratingUpdate?: SubmissionRatingUpdate | null,
    editorial?: UnlockedEditorialPayload | null,
    meta?: SubmissionVerdictMeta
  ) => void;
  onEssayFinalized?: (outcome: EssayGradingOutcome | null) => void;
}

function unratedReasonLabel(reason: string | null | undefined, uiLang: UiLanguage): string {
  switch (reason) {
    case 'author_self_attempt':
      return pick(uiLang, 'Pratinjau Penulis • Tidak Berating', 'Author Preview • Unrated');
    case 'repeat_attempt':
      return pick(uiLang, 'Latihan ulang tanpa rating', 'Unrated retry');
    case 'author_daily_cap':
      return pick(uiLang, 'Latihan Tidak Berating', 'Unrated Practice');
    case 'essay_rubric_pending':
      return pick(uiLang, 'Rubrik & Peer Review • Tidak Berating', 'Rubric & Peer Review • Unrated');
    case 'unpublished_problem':
      return pick(uiLang, 'Draf Belum Terbit • Tidak Berating', 'Unpublished Draft • Unrated');
    case 'arena_match':
      return pick(uiLang, 'Dinilai di Akhir Pertandingan Arena', 'Rated via Arena Match Result');
    case 'contest_submission':
      return pick(uiLang, 'Dinilai Saat Finalisasi Kontes', 'Rated on Contest Finalization');
    default:
      return pick(uiLang, 'Latihan Tidak Berating', 'Unrated Practice');
  }
}

const GUEST_GRADED_IDS_KEY = 'peak_guest_graded_ids';
const SUPPORTED_GUEST_FORMATS = new Set(['standard', 'sebab_akibat', 'kompleks_1234', 'kompleks_bs']);

function readGuestGradedIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(GUEST_GRADED_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function recordGuestGradedId(problemId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = readGuestGradedIds();
    if (!existing.includes(problemId)) {
      window.sessionStorage.setItem(GUEST_GRADED_IDS_KEY, JSON.stringify([...existing, problemId]));
    }
  } catch {
    // ignore storage errors
  }
}

export function SolverPane({
  problem,
  statementLang,
  onChangeStatementLang,
  isFullScreen = false,
  onToggleFullScreen,
  hideInlineVerdict = false,
  contestId,
  roomCode,
  stakes,
  unlockedModelAnswer,
  unlockedEditorial,
  localPreviewKey,
  latestEssaySubmission,
  selectedOptionIds,
  onChangeSelectedOptionIds,
  bsAnswers,
  onChangeBsAnswers,
  essayAnswers,
  onChangeEssayAnswers,
  legacyEssayText,
  onChangeLegacyEssayText,
  requestPeerReview = true,
  onChangeRequestPeerReview,
  onDraftSubmittedSuccess,
  onSubmitted,
  onEssayFinalized,
}: SolverPaneProps) {
  const { supabase, user, profile, status, uiLang, refreshProfile, patchProfileLocal } = useAuth();
  const submitLockRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownNote, setCooldownNote] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(0);
  const [cooldownTickKey, setCooldownTickKey] = useState<number>(0);
  const [lastResult, setLastResult] = useState<GradingResult | null>(null);
  const [lastRating, setLastRating] = useState<SubmissionRatingUpdate | null>(null);
  const [lastSub, setLastSub] = useState<SubmissionRow | null>(null);
  const [justSubmittedSubId, setJustSubmittedSubId] = useState<string | null>(null);
  const [lastEssayOutcome, setLastEssayOutcome] = useState<EssayGradingOutcome | null>(null);
  const [lastEditorial, setLastEditorial] = useState<UnlockedEditorialPayload | null>(null);
  const [lastSubmittedMcqIds, setLastSubmittedMcqIds] = useState<string[]>([]);
  const [muted, setMuted] = useState(false);
  const [resultNonce, setResultNonce] = useState(0);
  const [guestGradedHere, setGuestGradedHere] = useState(false);
  const [guestGatePrompt, setGuestGatePrompt] = useState(false);

  // Reset verdict overlay cleanly when switching problems
  useEffect(() => {
    setLastResult(null);
    setLastRating(null);
    setLastSub(null);
    setJustSubmittedSubId(null);
    setLastEssayOutcome(null);
    setLastEditorial(null);
    setLastSubmittedMcqIds([]);
    setError(null);
    setCooldownNote(null);
    setGuestGradedHere(false);
    setGuestGatePrompt(false);
  }, [problem.id]);

  // Per-question 15-second cooldown hydration & 250ms countdown (Practice mode ONLY; never contests)
  const cooldownEnabled = !contestId && !localPreviewKey;
  useEffect(() => {
    if (!cooldownEnabled) {
      setCooldownSeconds(0);
      return;
    }
    const refreshRemaining = () => {
      const rem = getRemainingCooldownSeconds(user?.id ?? null, problem.id);
      setCooldownSeconds(rem);
      if (rem <= 0) {
        setCooldownNote(null);
      }
      return rem;
    };

    const initial = refreshRemaining();
    if (initial <= 0) return;

    const timer = window.setInterval(() => {
      const rem = refreshRemaining();
      if (rem <= 0) {
        window.clearInterval(timer);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [cooldownEnabled, user?.id, problem.id, cooldownTickKey]);

  const triggerLocalCooldown = (seconds: number = ANSWER_COOLDOWN_SECONDS) => {
    if (!cooldownEnabled) return;
    startQuestionCooldown(user?.id ?? null, problem.id, seconds);
    setCooldownSeconds(Math.max(1, Math.ceil(seconds)));
    setCooldownTickKey((k) => k + 1);
  };

  useEffect(() => {
    setMuted(isSoundMuted());
    return subscribeSoundPref(setMuted);
  }, []);

  const triggerAudioFeedback = (result: GradingResult) => {
    if (result.validationError) return;
    if (result.verdict === 'AC') {
      playCorrectChime();
    } else if (result.verdict === 'WA') {
      playWrongThud();
    }
  };

  const toggleSound = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
  };

  const resolved = resolveProblemContent(problem, statementLang);
  const effectiveQuestionFormat = normalizeQuestionFormat(problem.question_format, problem.format);

  const isGuestMode = !localPreviewKey && status !== 'authed';
  const canGuestTryout =
    isGuestMode &&
    !contestId &&
    !roomCode &&
    problem.status === 'published' &&
    (problem.visibility ?? 'public') === 'public' &&
    problem.format === 'MCQ' &&
    SUPPORTED_GUEST_FORMATS.has(effectiveQuestionFormat);
  const canGuestDraftEssay =
    isGuestMode &&
    !contestId &&
    !roomCode &&
    problem.status === 'published' &&
    (problem.visibility ?? 'public') === 'public' &&
    problem.format === 'ESSAY';

  const handlePayload = async (payload: SubmissionPayload) => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setError(null);
    setCooldownNote(null);
    setGuestGatePrompt(false);

    const submitStart = Date.now();
    const waitEditorialHold = async () => {
      const holdMs = computeRemainingHoldMs(
        Date.now() - submitStart,
        ARCHIVE_SUBMIT_HOLD_MS,
        prefersReducedMotion()
      );
      if (holdMs > 0) {
        await new Promise((r) => window.setTimeout(r, holdMs));
      }
    };

    try {
    if (localPreviewKey) {
      setSubmitting(true);
      try {
        const result = evaluateSubmission(localPreviewKey, problem.points, payload);
        await waitEditorialHold();
        setLastResult(result);
        setLastRating(null);
        if (payload.format === 'MCQ') {
          setLastSubmittedMcqIds(payload.selectedOptionIds);
        }
        setResultNonce((n) => n + 1);
        triggerAudioFeedback(result);
        const isTf = effectiveQuestionFormat === 'kompleks_bs';
        const outcomeStatus: MarathonOutcome =
          result.status === 'partial'
            ? 'partial'
            : result.verdict === 'AC'
              ? 'correct'
              : result.verdict === 'PR'
                ? 'submitted'
                : 'incorrect';
        onSubmitted?.(result, null, null, null, {
          status: outcomeStatus,
          yourAnswer: payload.format === 'MCQ' ? (payload.bsSequence ?? payload.selectedOptionIds.join(', ')) : null,
          correctKey: isTf
            ? (result.bsExpectedSequence ?? null)
            : (result.correctOptionIds?.join(', ') ?? null),
          isTrueFalse: isTf,
          correctCount: result.correctCount ?? null,
          totalCount: result.totalCount ?? null,
        });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Guest 1-problem tryout via read-only `/api/problems/[id]/guest-grade`
    if (canGuestTryout) {
      const priorGuestIds = readGuestGradedIds();
      if (priorGuestIds.length > 0 && !priorGuestIds.includes(problem.id)) {
        setGuestGatePrompt(true);
        return;
      }

      if (payload.format !== 'MCQ') return;
      const answerStr =
        effectiveQuestionFormat === 'kompleks_bs'
          ? (payload.bsSequence ?? payload.selectedOptionIds[0] ?? '')
          : (payload.selectedOptionIds[0] ?? '');

      if (!answerStr.trim()) return;

      setSubmitting(true);
      try {
        const res = await fetch(`/api/problems/${encodeURIComponent(problem.id)}/guest-grade`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ answer: answerStr }),
        });

        if (!res.ok) {
          setError(
            pick(
              uiLang,
              'Gagal memeriksa jawaban. Coba lagi.',
              'Unable to check answer. Try again.'
            )
          );
          return;
        }

        const json = (await res.json()) as {
          is_correct?: boolean;
          correct_option?: string;
          editorial_id?: string;
          editorial_en?: string;
          editorial_diagram_config?: EconDiagramConfig | null;
          correct_count?: number | null;
          total_count?: number | null;
          score_ratio?: number | null;
          statement_results?: boolean[] | null;
          status?: 'solved' | 'partial' | 'incorrect' | null;
        };

        const isCorrect = Boolean(json.is_correct);
        const correctOpt = String(json.correct_option ?? '').trim().toUpperCase();
        const tfCorrect = typeof json.correct_count === 'number' ? json.correct_count : undefined;
        const tfTotal = typeof json.total_count === 'number' ? json.total_count : undefined;
        const tfRatio = typeof json.score_ratio === 'number' ? json.score_ratio : undefined;
        const tfPct =
          typeof tfCorrect === 'number' && typeof tfTotal === 'number' && tfTotal > 0
            ? Math.round((tfCorrect / tfTotal) * 100)
            : null;
        const guestResult: GradingResult = {
          verdict: isCorrect ? 'AC' : 'WA',
          score:
            typeof tfRatio === 'number'
              ? Math.round(problem.points * tfRatio)
              : isCorrect
                ? problem.points
                : 0,
          maxScore: problem.points,
          diagnostic:
            effectiveQuestionFormat === 'kompleks_bs'
              ? tfPct !== null && typeof tfCorrect === 'number' && typeof tfTotal === 'number'
                ? pick(
                    uiLang,
                    `${tfCorrect} / ${tfTotal} pernyataan benar (${tfPct}%).`,
                    `${tfCorrect} / ${tfTotal} statements correct (${tfPct}%).`
                  )
                : isCorrect
                  ? pick(
                      uiLang,
                      'Semua pernyataan Benar/Salah sesuai kunci resmi.',
                      'All True/False statements matched the official key.'
                    )
                  : pick(
                      uiLang,
                      'Satu atau lebih pilihan Benar/Salah belum sesuai kunci resmi.',
                      'One or more True/False selections did not match the official key.'
                    )
              : isCorrect
                ? pick(uiLang, 'Pilihan benar.', 'Correct option selected.')
                : pick(
                    uiLang,
                    'Pilihan belum sesuai dengan kunci jawaban resmi.',
                    'Selected option does not match the official answer key.'
                  ),
          correctOptionIds:
            effectiveQuestionFormat !== 'kompleks_bs' && correctOpt ? [correctOpt] : undefined,
          bsExpectedSequence:
            effectiveQuestionFormat === 'kompleks_bs' && correctOpt ? correctOpt : undefined,
          bsRowMatches: Array.isArray(json.statement_results) ? json.statement_results : undefined,
          correctCount: tfCorrect,
          totalCount: tfTotal,
          scoreRatio: tfRatio,
          statementResults: Array.isArray(json.statement_results)
            ? json.statement_results
            : undefined,
          status: json.status ?? undefined,
        };

        const guestEditorial: UnlockedEditorialPayload = {
          locked: false,
          unlocked: true,
          has_attempted: true,
          is_author_or_admin_preview: false,
          access_reason: 'attempted',
          editorial_id: json.editorial_id ?? '',
          editorial_en: json.editorial_en ?? '',
          editorials: {
            id: json.editorial_id ?? '',
            en: json.editorial_en ?? '',
          },
          diagram_config: json.editorial_diagram_config ?? null,
          model_answer_id: null,
          model_answer_en: null,
        };

        await waitEditorialHold();

        recordGuestGradedId(problem.id);
        setGuestGradedHere(true);
        setLastResult(guestResult);
        setLastRating(null);
        setLastSubmittedMcqIds(payload.selectedOptionIds);
        setResultNonce((n) => n + 1);
        triggerAudioFeedback(guestResult);
        onDraftSubmittedSuccess?.();
        const isTfGuest = effectiveQuestionFormat === 'kompleks_bs';
        const guestStatus: MarathonOutcome =
          guestResult.status === 'partial'
            ? 'partial'
            : guestResult.verdict === 'AC'
              ? 'correct'
              : 'incorrect';
        onSubmitted?.(guestResult, null, null, guestEditorial, {
          status: guestStatus,
          yourAnswer: answerStr.trim().toUpperCase(),
          correctKey: correctOpt || null,
          isTrueFalse: isTfGuest,
          correctCount: tfCorrect ?? null,
          totalCount: tfTotal ?? null,
        });
      } catch {
        setError(
          pick(
            uiLang,
            'Gagal memeriksa jawaban. Coba lagi.',
            'Unable to check answer. Try again.'
          )
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Fast Single-Hop Atomic Practice Objective RPC (`submit_practice_answer`)
    if (
      payload.format === 'MCQ' &&
      !contestId &&
      !roomCode &&
      status === 'authed' &&
      supabase
    ) {
      setSubmitting(true);
      try {
        const isTf = effectiveQuestionFormat === 'kompleks_bs';
        const rpcAnswer = isTf
          ? { bsSequence: payload.bsSequence ?? payload.selectedOptionIds[0] ?? '' }
          : { selectedOptionIds: payload.selectedOptionIds };

        const { data: rpcRaw, error: rpcErr } = await supabase.rpc('submit_practice_answer', {
          p_problem_id: problem.id,
          p_answer: rpcAnswer,
        });

        const missingRpc = Boolean(
          rpcErr && /submit_practice_answer|Could not find the function|schema cache/i.test(rpcErr.message)
        );

        if (!missingRpc) {
          if (rpcErr) {
            const m = rpcErr.message.match(/(?:ANSWER_COOLDOWN|submission_cooldown):(\d+)/);
            if (m) {
              const waitSec = Number(m[1]) || ANSWER_COOLDOWN_SECONDS;
              triggerLocalCooldown(waitSec);
              setCooldownNote(
                uiLang === 'id'
                  ? `Tunggu ${waitSec} detik sebelum mencoba lagi`
                  : `Wait ${waitSec}s before submitting again`
              );
              return;
            }
            setError(formatAntiCheatError(rpcErr.message, uiLang));
            return;
          }

          const obj = (rpcRaw ?? {}) as {
            error?: string;
            retry_after_seconds?: number;
            submission_id?: string;
            submission?: SubmissionRow | null;
            attempt_number?: number;
            status?: 'correct' | 'partial' | 'incorrect';
            db_status?: 'solved' | 'partial' | 'incorrect';
            verdict?: 'AC' | 'WA' | 'PR';
            score?: number;
            max_score?: number;
            score_ratio?: number;
            correct_count?: number;
            total_count?: number;
            statement_results?: boolean[] | null;
            diagnostic?: string;
            is_rated?: boolean;
            rating_track?: RatingTrack;
            unrated_reason?: string | null;
            elo_before?: number | null;
            elo_after?: number | null;
            elo_delta?: number;
            user_casual_rating_after?: number | null;
            user_competitive_rating_after?: number | null;
            problem_rating_after?: number | null;
            solved_count_after?: number | null;
            answer_key?: { correctOptionIds?: string[]; bsSequence?: string } | null;
            editorial_id?: string;
            editorial_en?: string;
            editorial_diagram_config?: unknown;
          };

          if (obj.error === 'ANSWER_COOLDOWN') {
            const waitSec = Math.max(1, Number(obj.retry_after_seconds) || ANSWER_COOLDOWN_SECONDS);
            triggerLocalCooldown(waitSec);
            setCooldownNote(
              uiLang === 'id'
                ? `Tunggu ${waitSec} detik sebelum mencoba lagi`
                : `Wait ${waitSec}s before submitting again`
            );
            return;
          }

          const verdict: 'AC' | 'WA' = obj.verdict === 'AC' || obj.status === 'correct' ? 'AC' : 'WA';
          const outcomeStatus: MarathonOutcome =
            obj.status === 'correct'
              ? 'correct'
              : obj.status === 'partial'
                ? 'partial'
                : 'incorrect';
          const expectedIds = Array.isArray(obj.answer_key?.correctOptionIds)
            ? obj.answer_key!.correctOptionIds
            : undefined;
          const expectedSeq = obj.answer_key?.bsSequence ?? undefined;

          const fastResult: GradingResult = {
            verdict,
            score: typeof obj.score === 'number' ? obj.score : verdict === 'AC' ? problem.points : 0,
            maxScore: typeof obj.max_score === 'number' ? obj.max_score : problem.points,
            diagnostic: obj.diagnostic ?? (verdict === 'AC' ? 'Correct option selected.' : 'Incorrect.'),
            correctOptionIds: !isTf ? expectedIds : undefined,
            bsExpectedSequence: isTf ? expectedSeq : undefined,
            bsRowMatches: Array.isArray(obj.statement_results) ? obj.statement_results : undefined,
            correctCount: isTf && typeof obj.correct_count === 'number' ? obj.correct_count : undefined,
            totalCount: isTf && typeof obj.total_count === 'number' ? obj.total_count : undefined,
            scoreRatio: typeof obj.score_ratio === 'number' ? obj.score_ratio : undefined,
            statementResults: Array.isArray(obj.statement_results) ? obj.statement_results : undefined,
            status: obj.db_status ?? (verdict === 'AC' ? 'solved' : 'incorrect'),
          };

          const ratingUpdate: SubmissionRatingUpdate = {
            attempt_number: obj.attempt_number ?? 1,
            is_rated: Boolean(obj.is_rated),
            rating_track: obj.rating_track ?? 'unrated',
            rating_before: obj.elo_before ?? null,
            rating_after: obj.elo_after ?? null,
            rating_delta: obj.elo_delta ?? 0,
            unrated_reason: obj.unrated_reason ?? null,
          };

          const unlockedEd: UnlockedEditorialPayload = {
            locked: false,
            unlocked: true,
            has_attempted: true,
            is_author_or_admin_preview: false,
            access_reason: 'attempted',
            editorial_id: obj.editorial_id ?? '',
            editorial_en: obj.editorial_en ?? '',
            editorials: { id: obj.editorial_id ?? '', en: obj.editorial_en ?? '' },
            diagram_config: (obj.editorial_diagram_config ?? null) as UnlockedEditorialPayload['diagram_config'],
            model_answer_id: null,
            model_answer_en: null,
          };

          triggerLocalCooldown(ANSWER_COOLDOWN_SECONDS);
          setLastResult(fastResult);
          setLastRating(ratingUpdate);
          setLastSubmittedMcqIds(payload.selectedOptionIds);
          setResultNonce((n) => n + 1);
          triggerAudioFeedback(fastResult);
          if (obj.submission) {
            setLastSub(obj.submission);
          }
          setLastEditorial(unlockedEd);

          // In-memory profile & catalog cache updates (zero extra DB requests!)
          if (ratingUpdate.is_rated) {
            if (ratingUpdate.rating_track === 'competitive' && typeof obj.user_competitive_rating_after === 'number') {
              patchProfileLocal({
                rating: obj.user_competitive_rating_after,
                max_rating: Math.max(profile?.max_rating ?? 1200, obj.user_competitive_rating_after),
                competitive_rated_count: (profile?.competitive_rated_count ?? 0) + 1,
              });
            } else if (ratingUpdate.rating_track === 'casual' && typeof obj.user_casual_rating_after === 'number') {
              patchProfileLocal({
                casual_elo: obj.user_casual_rating_after,
                casual_rated_count: (profile?.casual_rated_count ?? 0) + 1,
              });
            }
          }

          patchCachedProblemAfterSubmit({
            problemId: problem.id,
            problemRatingAfter: obj.problem_rating_after,
            solvedCountAfter: obj.solved_count_after,
          });
          invalidateCachePrefix('profile:');
          onDraftSubmittedSuccess?.();

          const yourAnsStr = isTf
            ? (payload.bsSequence ?? payload.selectedOptionIds[0] ?? '').toUpperCase()
            : payload.selectedOptionIds.join(', ').toUpperCase();
          const keyStr = isTf
            ? (expectedSeq ?? null)
            : expectedIds?.length
              ? expectedIds.join(', ')
              : null;

          onSubmitted?.(fastResult, obj.submission ?? null, ratingUpdate, unlockedEd, {
            status: outcomeStatus,
            yourAnswer: yourAnsStr || null,
            correctKey: keyStr,
            isTrueFalse: isTf,
            correctCount: typeof obj.correct_count === 'number' ? obj.correct_count : null,
            totalCount: typeof obj.total_count === 'number' ? obj.total_count : null,
            problemRatingAfter: obj.problem_rating_after ?? null,
            solvedCountAfter: obj.solved_count_after ?? null,
            userCasualRatingAfter: obj.user_casual_rating_after ?? null,
            usedFastRpc: true,
          });
          return;
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : t(uiLang, 'error_generic'));
        return;
      } finally {
        setSubmitting(false);
      }
    }

    // Authenticated Practice Essay submission via `/api/problems/[id]/submit` (enforces 15s cooldown cleanly)
    if (payload.format === 'ESSAY' && !contestId && !roomCode) {
      setSubmitting(true);
      try {
        const res = await fetch(`/api/problems/${encodeURIComponent(problem.id)}/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            essayAnswers: payload.responses,
            requestPeerReview,
          }),
        });

        const obj = (await res.json().catch(() => ({}))) as {
          error?: string;
          errorCode?: string;
          retryAfterSeconds?: number;
          message_en?: string;
          message_id?: string;
          submission_id?: string;
          submission?: SubmissionRow;
          attempt_number?: number;
          peer_review_status?: string;
          editorial?: UnlockedEditorialPayload | null;
        };

        if (res.status === 429 || obj.error === 'ANSWER_COOLDOWN' || obj.errorCode === 'ANSWER_COOLDOWN') {
          const waitSec = obj.retryAfterSeconds ?? ANSWER_COOLDOWN_SECONDS;
          triggerLocalCooldown(waitSec);
          setCooldownNote(
            (uiLang === 'id' ? obj.message_id : obj.message_en) ||
              formatAntiCheatError(`ANSWER_COOLDOWN:${waitSec}`, uiLang)
          );
          return;
        }

        if (res.ok && (obj.submission_id || obj.submission)) {
          const savedSub: SubmissionRow | null = obj.submission ?? null;
          const subId = obj.submission_id ?? savedSub?.id ?? null;

          const pendingResult: GradingResult = {
            verdict: 'PR',
            score: 0,
            maxScore: savedSub?.max_score ?? problem.points ?? 100,
            diagnostic: pick(
              uiLang,
              'Esai tersimpan. Menyiapkan ulasan rubrik...',
              'Essay saved. Preparing rubric review...'
            ),
          };

          triggerLocalCooldown(ANSWER_COOLDOWN_SECONDS);
          setLastResult(null);
          setLastRating(null);
          setLastEssayOutcome({
            submission_id: subId ?? '',
            status: 'pending_review',
            verdict: 'PR',
            score: 0,
            max_score: savedSub?.max_score ?? problem.points ?? 100,
            score_pct: 0,
            is_correct: false,
            attempt_number: obj.attempt_number ?? 1,
            rating_applied: false,
            rating_delta: 0,
            new_rating: null,
            solved_incremented: false,
          });
          if (savedSub) {
            setLastSub(savedSub);
          }
          if (subId) {
            setJustSubmittedSubId(subId);
          }
          if (obj.editorial?.unlocked) {
            setLastEditorial(obj.editorial);
          }
          onDraftSubmittedSuccess?.();
          onSubmitted?.(pendingResult, savedSub, null, obj.editorial ?? null, {
            status: 'submitted',
            yourAnswer: null,
            correctKey: null,
            isTrueFalse: false,
            correctCount: null,
            totalCount: null,
            usedFastRpc: true,
          });
          return;
        }

        const errText = obj.error || '';
        const rpcMissing = /submit_essay_attempt|function.*does not exist|schema cache/i.test(errText);
        if (!rpcMissing) {
          setError(formatAntiCheatError(errText || t(uiLang, 'error_generic'), uiLang));
          return;
        }
        // If `submit_essay_attempt` is not migrated yet (pre-016), fall through to `/api/submissions/grade`
      } catch (e) {
        setError(e instanceof Error ? e.message : t(uiLang, 'error_generic'));
        return;
      } finally {
        setSubmitting(false);
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/submissions/grade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problemId: problem.id,
          payload,
          contestId: contestId || null,
          roomCode: roomCode || null,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        errorCode?: string;
        retryAfterSeconds?: number;
        message_en?: string;
        message_id?: string;
        result?: GradingResult;
        submission?: SubmissionRow | null;
        ratingUpdate?: SubmissionRatingUpdate | null;
        editorial?: UnlockedEditorialPayload | null;
      };

      if (
        res.status === 429 ||
        json.error === 'ANSWER_COOLDOWN' ||
        json.errorCode === 'ANSWER_COOLDOWN' ||
        json.errorCode === 'submission_cooldown'
      ) {
        const waitSec = json.retryAfterSeconds ?? ANSWER_COOLDOWN_SECONDS;
        triggerLocalCooldown(waitSec);
        const msg =
          (uiLang === 'id' ? json.message_id : json.message_en) ||
          formatAntiCheatError(json.error || `ANSWER_COOLDOWN:${waitSec}`, uiLang);
        setCooldownNote(msg);
        return;
      }

      if (!res.ok || json.error || !json.result) {
        setError(formatAntiCheatError(json.error || t(uiLang, 'error_generic'), uiLang));
        return;
      }

      await waitEditorialHold();

      if (!json.result.validationError && !contestId) {
        triggerLocalCooldown(ANSWER_COOLDOWN_SECONDS);
      }
      setLastResult(json.result);
      setLastRating(json.ratingUpdate ?? null);
      if (payload.format === 'MCQ') {
        setLastSubmittedMcqIds(payload.selectedOptionIds);
      }
      setResultNonce((n) => n + 1);
      triggerAudioFeedback(json.result);
      if (json.submission) {
        setLastSub(json.submission);
        if (payload.format === 'ESSAY') {
          setJustSubmittedSubId(json.submission.id);
        }
      }
      if (json.editorial?.unlocked) {
        setLastEditorial(json.editorial);
      }
      if (json.ratingUpdate?.is_rated) {
        void refreshProfile();
      }
      invalidateCachePrefix('profile:');
      onDraftSubmittedSuccess?.();
      const isTfLegacy = effectiveQuestionFormat === 'kompleks_bs';
      const legacyStatus: MarathonOutcome =
        json.result.status === 'partial'
          ? 'partial'
          : json.result.verdict === 'AC'
            ? 'correct'
            : json.result.verdict === 'PR'
              ? 'submitted'
              : 'incorrect';
      onSubmitted?.(json.result, json.submission ?? null, json.ratingUpdate ?? null, json.editorial ?? null, {
        status: legacyStatus,
        yourAnswer:
          payload.format === 'MCQ'
            ? (payload.bsSequence ?? payload.selectedOptionIds.join(', ')).toUpperCase()
            : null,
        correctKey: isTfLegacy
          ? (json.result.bsExpectedSequence ?? null)
          : (json.result.correctOptionIds?.join(', ') ?? null),
        isTrueFalse: isTfLegacy,
        correctCount: json.result.correctCount ?? null,
        totalCount: json.result.totalCount ?? null,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : t(uiLang, 'error_generic'));
    } finally {
      setSubmitting(false);
    }
    } finally {
      submitLockRef.current = false;
    }
  };

  if (!localPreviewKey && status !== 'authed' && !canGuestTryout && !canGuestDraftEssay) {
    return (
      <div className="empty">
        <p>{pick(uiLang, 'Masuk dengan Google untuk mengirimkan jawaban.', 'Log in with Google to submit solutions.')}</p>
        <GoogleButton next={`/problems/${problem.code}`} />
      </div>
    );
  }

  const showStakesBanner = !localPreviewKey && !contestId && !roomCode && status === 'authed' && Boolean(stakes);

  // Merge unlocked model answer for EssaySolver self-audit after submission
  const essaySpec =
    problem.public_spec?.format === 'ESSAY'
      ? {
          ...problem.public_spec,
          modelAnswerId: unlockedModelAnswer?.id ?? problem.public_spec.modelAnswerId ?? '',
          modelAnswerEn: unlockedModelAnswer?.en ?? problem.public_spec.modelAnswerEn ?? '',
        }
      : null;

  const safeMcqSpec =
    problem.public_spec?.format === 'MCQ'
      ? {
          ...problem.public_spec,
          options:
            problem.public_spec.options.length > 0
              ? problem.public_spec.options
              : effectiveQuestionFormat === 'sebab_akibat'
                ? getSebabAkibatOptions().map((o) => ({
                    id: o.id,
                    labelId: o.labelId,
                    labelEn: o.labelEn,
                  }))
                : effectiveQuestionFormat === 'kompleks_1234'
                  ? getKompleks1234Options().map((o) => ({
                      id: o.id,
                      labelId: o.labelId,
                      labelEn: o.labelEn,
                    }))
                  : [],
        }
      : null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 border-b border-line pb-2 text-xs text-muted">
        <span className="mono font-semibold text-fg">
          {questionFormatLabel(problem.question_format, problem.format, uiLang)}
        </span>
        <div className="flex items-center gap-2.5">
          {problem.format === 'ESSAY' && (
            <span>
              {pick(uiLang, 'Rubrik Resmi & Ulasan Rekan', 'Official Rubric & Peer Review')}
            </span>
          )}
          <button
            type="button"
            onClick={toggleSound}
            title={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
            aria-label={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-line bg-panel-alt/60 text-muted transition-colors hover:border-gold/60 hover:text-fg"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" strokeWidth={1.5} /> : <Volume2 className="h-3.5 w-3.5" strokeWidth={1.5} />}
          </button>
          {onToggleFullScreen && (
            <button
              type="button"
              onClick={onToggleFullScreen}
              title={
                isFullScreen
                  ? pick(uiLang, 'Keluar Layar Penuh (Esc)', 'Exit Full Screen (Esc)')
                  : pick(uiLang, 'Perluas / Layar Penuh', 'Expand / Full Screen')
              }
              aria-label={isFullScreen ? 'Exit full screen' : 'Expand full screen'}
              className={`inline-flex h-6 items-center gap-1 rounded-[2px] border px-1.5 text-[11px] font-medium transition-colors ${
                isFullScreen
                  ? 'border-gold bg-gold/10 text-gold'
                  : 'border-line bg-panel-alt/60 text-muted hover:border-gold/60 hover:text-fg'
              }`}
            >
              {isFullScreen ? (
                <Minimize2 className="h-3 w-3" strokeWidth={1.5} />
              ) : (
                <Maximize2 className="h-3 w-3" strokeWidth={1.5} />
              )}
              <span className="hidden sm:inline">
                {isFullScreen ? pick(uiLang, 'Tutup', 'Exit') : pick(uiLang, 'Perluas', 'Expand')}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Clean Flat Pre-Submit Stakes Line (Zero Pill Clutter) */}
      {showStakesBanner && stakes && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-l-2 px-3 py-2 text-xs ${
            stakes.is_rated && stakes.rating_track === 'competitive'
              ? 'border-gold bg-gold/5 text-gold'
              : stakes.is_rated && stakes.rating_track === 'casual'
                ? 'border-line-strong bg-panel text-fg'
                : 'border-line bg-transparent text-muted'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            {stakes.is_rated && stakes.rating_track === 'competitive' ? (
              <>
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-gold" strokeWidth={1.5} />
                <span>
                  {pick(uiLang, 'Berating Kompetitif', 'Competitive Rated')} ·{' '}
                  {pick(uiLang, `Percobaan ${stakes.attempt_number}`, `Attempt ${stakes.attempt_number}`)}
                </span>
              </>
            ) : stakes.is_rated && stakes.rating_track === 'casual' ? (
              <>
                <Scale className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={1.5} />
                <span>
                  Casual Elo ·{' '}
                  {pick(uiLang, `Percobaan ${stakes.attempt_number}`, `Attempt ${stakes.attempt_number}`)}
                </span>
              </>
            ) : (
              <span>{unratedReasonLabel(stakes.unrated_reason, uiLang)}</span>
            )}
          </span>

          {stakes.is_rated && (
            <span className="mono tabular-nums inline-flex items-center gap-1.5 text-[11px] font-medium">
              {stakes.is_provisional && (
                <span className="text-[10px] uppercase tracking-wider text-subtle">
                  {pick(uiLang, 'Provisional', 'Provisional')} ·
                </span>
              )}
              <span className="text-ac">{formatSignedElo(stakes.win_delta)}</span>
              <span className="text-subtle">/</span>
              <span className="text-wa">{formatSignedElo(stakes.loss_delta)}</span>
            </span>
          )}
        </div>
      )}

      {/* Calm Inline 5-Second Submission Cooldown Notice */}
      {cooldownNote && (
        <div className="flex items-center gap-2 rounded-md border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-gold">
          <Clock className="h-3.5 w-3.5 shrink-0" />
          <span>{cooldownNote}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-[2px] border border-wa/40 bg-wa/10 px-3 py-2 text-xs text-wa"
        >
          {error}
        </div>
      )}

      {/* Guest 2nd-Problem Sign-In Gate Bar (Never clears page or selected option) */}
      {guestGatePrompt && status !== 'authed' && (
        <div
          role="status"
          className="flex flex-col gap-2.5 rounded-[2px] border border-line border-l-2 border-l-gold bg-panel px-3.5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="font-medium text-fg">
            {pick(
              uiLang,
              'Masuk dengan Google untuk melanjutkan.',
              'Sign in with Google to continue.'
            )}
          </p>
          <GoogleButton next={`/problems/${problem.code}`} />
        </div>
      )}

      {!hideInlineVerdict && lastResult && (() => {
        const hasTfAccuracy =
          !lastResult.validationError &&
          typeof lastResult.correctCount === 'number' &&
          typeof lastResult.totalCount === 'number' &&
          lastResult.totalCount > 0;
        const tfPct = hasTfAccuracy
          ? Math.round((lastResult.correctCount! / lastResult.totalCount!) * 100)
          : null;
        const isTfPartial = hasTfAccuracy && lastResult.status === 'partial';
        const isTfSolved = hasTfAccuracy && lastResult.status === 'solved';
        const bannerTone = lastResult.validationError
          ? 'border-line border-l-pr bg-pr/5'
          : isTfSolved || (!hasTfAccuracy && lastResult.verdict === 'AC')
            ? 'border-line border-l-[#5F9E6B] bg-[#5F9E6B]/10'
            : isTfPartial
              ? 'border-line border-l-gold bg-gold/10'
              : lastResult.verdict === 'PR'
                ? 'border-line border-l-pr bg-pr/5'
                : 'border-line border-l-[#C95B4C] bg-[#C95B4C]/10';

        return (
          <div
            key={`verdict-${resultNonce}`}
            className={`pkc-editorial-settle rounded-[2px] border border-l-2 px-3.5 py-3 text-xs ${bannerTone}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              {hasTfAccuracy ? (
                <SubmissionStatusBadge
                  verdict={lastResult.verdict}
                  status={lastResult.status}
                  uiLang={uiLang}
                />
              ) : (
                <VerdictPill verdict={lastResult.verdict} />
              )}
              {!lastResult.validationError && (
                <span className="mono tabular-nums font-semibold text-fg">
                  {hasTfAccuracy
                    ? `${lastResult.correctCount} / ${lastResult.totalCount} (${tfPct}%)`
                    : `${lastResult.score} / ${lastResult.maxScore}`}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-fg">
              {lastResult.validationError
                ? lastResult.validationError
                : hasTfAccuracy
                  ? uiLang === 'id'
                    ? `${lastResult.correctCount} / ${lastResult.totalCount} pernyataan benar (${tfPct}%)`
                    : `${lastResult.correctCount} / ${lastResult.totalCount} statements correct (${tfPct}%)`
                  : lastResult.diagnostic}
            </p>

            {/* Animated Tabular-Nums Rating Transition (Previous -> New) */}
            {lastRating && !lastResult.validationError && (
              lastRating.is_rated &&
              lastRating.rating_before !== null &&
              lastRating.rating_after !== null ? (
                <AnimatedRatingDelta
                  key={`rating-${resultNonce}`}
                  trackLabel={
                    lastRating.rating_track === 'competitive'
                      ? pick(uiLang, 'Rating Kompetitif', 'Competitive Rating')
                      : 'Casual Elo'
                  }
                  ratingBefore={lastRating.rating_before}
                  ratingAfter={lastRating.rating_after}
                  ratingDelta={lastRating.rating_delta}
                />
              ) : (
                <div className="mt-2 border-t border-line/60 pt-2 text-[11px] text-muted">
                  {unratedReasonLabel(lastRating.unrated_reason, uiLang)}
                </div>
              )
            )}
          </div>
        );
      })()}

      {/* Post-Tryout Inline Google Sign-In Prompt Directly Beneath Verdict Banner */}
      {guestGradedHere && status !== 'authed' && lastResult && !lastResult.validationError && (
        <div className="flex flex-col gap-2.5 rounded-[2px] border border-line border-l-2 border-l-gold bg-panel px-3.5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
          <p className="leading-relaxed text-fg">
            {pick(
              uiLang,
              'Masuk untuk menyimpan rating, mencatat kesalahan, dan lanjut mengerjakan soal.',
              'Sign in to save your rating, track mistakes, and continue solving.'
            )}
          </p>
          <div className="shrink-0">
            <GoogleButton next={`/problems/${problem.code}`} />
          </div>
        </div>
      )}

      {problem.public_spec?.format === 'MCQ' && effectiveQuestionFormat === 'kompleks_bs' && (
        <KompleksBsSolver
          formatPayload={problem.format_payload}
          statementLang={resolved.langUsed}
          uiLang={uiLang}
          submitting={submitting}
          cooldownSeconds={cooldownSeconds}
          bsAnswers={bsAnswers}
          onChangeBsAnswers={onChangeBsAnswers}
          gradedExpectedSequence={lastResult && !lastResult.validationError ? (lastResult.bsExpectedSequence ?? null) : null}
          gradedStatementResults={lastResult && !lastResult.validationError ? (lastResult.statementResults ?? lastResult.bsRowMatches ?? null) : null}
          gradedNonce={resultNonce}
          onSubmit={(bsSequence) =>
            void handlePayload({ format: 'MCQ', selectedOptionIds: [bsSequence], bsSequence })
          }
        />
      )}

      {safeMcqSpec && effectiveQuestionFormat !== 'kompleks_bs' && (
        <McqSolver
          spec={safeMcqSpec}
          questionFormat={effectiveQuestionFormat}
          statementLang={resolved.langUsed}
          onChangeStatementLang={onChangeStatementLang}
          uiLang={uiLang}
          submitting={submitting}
          cooldownSeconds={cooldownSeconds}
          selectedOptionIds={selectedOptionIds}
          onChangeSelectedOptionIds={onChangeSelectedOptionIds}
          gradedOutcome={
            lastResult && !lastResult.validationError && lastSubmittedMcqIds.length > 0
              ? {
                  verdict: lastResult.verdict,
                  submittedIds: lastSubmittedMcqIds,
                  correctOptionIds: lastResult.correctOptionIds,
                  nonce: resultNonce,
                }
              : null
          }
          onSubmit={(selectedOptionIds) => void handlePayload({ format: 'MCQ', selectedOptionIds })}
        />
      )}

      {problem.public_spec?.format === 'NUMERIC' && (
        <NumericSolver
          spec={problem.public_spec}
          statementLang={resolved.langUsed}
          onChangeStatementLang={onChangeStatementLang}
          uiLang={uiLang}
          submitting={submitting}
          cooldownSeconds={cooldownSeconds}
          onSubmit={(rawValue) => void handlePayload({ format: 'NUMERIC', rawValue })}
        />
      )}

      {problem.public_spec?.format === 'JOURNAL' && (
        <JournalSolver
          uiLang={uiLang}
          submitting={submitting}
          cooldownSeconds={cooldownSeconds}
          onSubmit={(lines) => void handlePayload({ format: 'JOURNAL', lines })}
        />
      )}

      {essaySpec && (
        <EssaySolver
          problemId={problem.id}
          problemCode={problem.code}
          spec={essaySpec}
          essayParts={problem.essay_parts ?? null}
          essayPartKeys={(lastEditorial ?? unlockedEditorial)?.essay_part_keys ?? null}
          editorialText={(() => {
            const ed = lastEditorial ?? unlockedEditorial;
            if (!ed?.unlocked) return null;
            return statementLang === 'id'
              ? ed.editorial_id || ed.editorial_en || null
              : ed.editorial_en || ed.editorial_id || null;
          })()}
          contestId={contestId ?? null}
          statement={resolved.statement}
          statementLang={resolved.langUsed}
          onChangeStatementLang={onChangeStatementLang}
          uiLang={uiLang}
          submitting={submitting}
          cooldownSeconds={cooldownSeconds}
          isGuest={canGuestDraftEssay}
          controlledEssayAnswers={essayAnswers}
          onChangeEssayAnswers={onChangeEssayAnswers}
          controlledLegacyEssayText={legacyEssayText}
          onChangeLegacyEssayText={onChangeLegacyEssayText}
          requestPeerReview={requestPeerReview}
          onChangeRequestPeerReview={onChangeRequestPeerReview}
          latestSubmission={lastSub ?? latestEssaySubmission}
          justSubmittedSubId={justSubmittedSubId}
          gradingOutcome={lastEssayOutcome}
          onEssayReviewFinalized={(_rev: EssayReviewPayload, outcome?: EssayGradingOutcome | null) => {
            if (outcome) {
              setLastEssayOutcome(outcome);
              if (outcome.rating_applied) {
                void refreshProfile();
              }
            }
            onEssayFinalized?.(outcome ?? null);
          }}
          onSubmit={(responses, reqPeer) => {
            onChangeRequestPeerReview?.(reqPeer);
            void handlePayload({ format: 'ESSAY', responses });
          }}
        />
      )}
    </div>
  );
}
