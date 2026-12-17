'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Clock, Maximize2, Minimize2, Scale, ShieldCheck, Volume2, VolumeX } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  ARCHIVE_SUBMIT_HOLD_MS,
  computeRemainingHoldMs,
  prefersReducedMotion,
} from '@/lib/editorial-motion';
import { formatSignedElo } from '@/lib/elo';
import { evaluateSubmission, GradingResult } from '@/lib/grading/engine';
import { pick, resolveProblemContent, t } from '@/lib/i18n/dictionary';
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
import { VerdictPill } from '@/components/ui/StatusBadge';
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

interface SolverPaneProps {
  problem: Problem;
  statementLang: UiLanguage;
  onChangeStatementLang?: (lang: UiLanguage) => void;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
  contestId?: string;
  roomCode?: string;
  stakes?: ProblemStakesInfo | null;
  unlockedModelAnswer?: { id?: string | null; en?: string | null } | null;
  /** Optional: when reviewing a draft in Setter Review, pass the secret answerKey to test-solve locally without creating a DB submission. */
  localPreviewKey?: AnswerKey;
  latestEssaySubmission?: SubmissionRow | null;
  onSubmitted?: (
    result: GradingResult,
    submission: SubmissionRow | null,
    ratingUpdate?: SubmissionRatingUpdate | null,
    editorial?: UnlockedEditorialPayload | null
  ) => void;
}

function unratedReasonLabel(reason: string | null | undefined, uiLang: UiLanguage): string {
  switch (reason) {
    case 'author_self_attempt':
      return pick(uiLang, 'Pratinjau Penulis • Tidak Berating', 'Author Preview • Unrated');
    case 'repeat_attempt':
      return pick(
        uiLang,
        'Mode Latihan • Tidak Berating (Percobaan 1 sudah tercatat)',
        'Practice Mode • Unrated (Attempt 1 already recorded)'
      );
    case 'author_daily_cap':
      return pick(
        uiLang,
        'Batas Harian Penulis Tercapai (3/24j) • Tidak Berating',
        'Daily Author Cap Reached (3/24h) • Unrated'
      );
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

export function SolverPane({
  problem,
  statementLang,
  onChangeStatementLang,
  isFullScreen = false,
  onToggleFullScreen,
  contestId,
  roomCode,
  stakes,
  unlockedModelAnswer,
  localPreviewKey,
  latestEssaySubmission,
  onSubmitted,
}: SolverPaneProps) {
  const { status, uiLang, refreshProfile } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownNote, setCooldownNote] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<GradingResult | null>(null);
  const [lastRating, setLastRating] = useState<SubmissionRatingUpdate | null>(null);
  const [lastSub, setLastSub] = useState<SubmissionRow | null>(null);
  const [lastSubmittedMcqIds, setLastSubmittedMcqIds] = useState<string[]>([]);
  const [muted, setMuted] = useState(false);
  const [resultNonce, setResultNonce] = useState(0);

  // Reset verdict overlay cleanly when switching problems
  useEffect(() => {
    setLastResult(null);
    setLastRating(null);
    setLastSub(null);
    setLastSubmittedMcqIds([]);
    setError(null);
    setCooldownNote(null);
  }, [problem.id]);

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

  const handlePayload = async (payload: SubmissionPayload) => {
    setError(null);
    setCooldownNote(null);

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
        onSubmitted?.(result, null, null, null);
      } finally {
        setSubmitting(false);
      }
      return;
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
        result?: GradingResult;
        submission?: SubmissionRow | null;
        ratingUpdate?: SubmissionRatingUpdate | null;
        editorial?: UnlockedEditorialPayload | null;
      };

      if (res.status === 429 || json.errorCode === 'submission_cooldown') {
        const msg = formatAntiCheatError(
          json.error || `submission_cooldown:${json.retryAfterSeconds ?? 5}`,
          uiLang
        );
        setCooldownNote(msg);
        return;
      }

      if (!res.ok || json.error || !json.result) {
        setError(formatAntiCheatError(json.error || t(uiLang, 'error_generic'), uiLang));
        return;
      }

      await waitEditorialHold();

      setLastResult(json.result);
      setLastRating(json.ratingUpdate ?? null);
      if (payload.format === 'MCQ') {
        setLastSubmittedMcqIds(payload.selectedOptionIds);
      }
      setResultNonce((n) => n + 1);
      triggerAudioFeedback(json.result);
      if (json.submission) setLastSub(json.submission);
      if (json.ratingUpdate?.is_rated) {
        void refreshProfile();
      }
      onSubmitted?.(json.result, json.submission ?? null, json.ratingUpdate ?? null, json.editorial ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t(uiLang, 'error_generic'));
    } finally {
      setSubmitting(false);
    }
  };

  if (!localPreviewKey && status !== 'authed') {
    return (
      <div className="empty">
        <p>{pick(uiLang, 'Masuk dengan Google untuk mengirimkan jawaban.', 'Log in with Google to submit solutions.')}</p>
        <Link href="/login" className="btn text-xs">
          {t(uiLang, 'login')}
        </Link>
      </div>
    );
  }

  const showStakesBanner = !localPreviewKey && !contestId && !roomCode && Boolean(stakes);

  // Merge unlocked model answer for EssaySolver self-audit after submission
  const essaySpec =
    problem.public_spec?.format === 'ESSAY'
      ? {
          ...problem.public_spec,
          modelAnswerId: unlockedModelAnswer?.id ?? problem.public_spec.modelAnswerId ?? '',
          modelAnswerEn: unlockedModelAnswer?.en ?? problem.public_spec.modelAnswerEn ?? '',
        }
      : null;

  const effectiveQuestionFormat = normalizeQuestionFormat(problem.question_format, problem.format);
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
          <span>
            {problem.format === 'ESSAY'
              ? pick(uiLang, 'Rubrik Resmi & Peer Review', 'Official Rubric & Peer Review')
              : pick(uiLang, 'Penilaian Server Otomatis', 'Server Auto-Graded')}
          </span>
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
        <div className="rounded-md border border-wa/40 bg-wa/10 px-3 py-2 text-xs text-wa">{error}</div>
      )}

      {lastResult && (
        <div
          key={`verdict-${resultNonce}`}
          className={`pkc-editorial-settle rounded-[2px] border border-l-2 px-3.5 py-3 text-xs ${
            lastResult.validationError
              ? 'border-line border-l-pr bg-pr/5'
              : lastResult.verdict === 'AC'
                ? 'border-line border-l-ac bg-ac/5'
                : lastResult.verdict === 'PR'
                  ? 'border-line border-l-pr bg-pr/5'
                  : 'border-line border-l-wa bg-wa/5'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <VerdictPill verdict={lastResult.verdict} />
            {!lastResult.validationError && (
              <span className="mono tabular-nums font-semibold text-fg">
                {lastResult.score} / {lastResult.maxScore}
              </span>
            )}
          </div>
          <p className="mt-1.5 text-fg">{lastResult.validationError ?? lastResult.diagnostic}</p>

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
      )}

      {problem.public_spec?.format === 'MCQ' && effectiveQuestionFormat === 'kompleks_bs' && (
        <KompleksBsSolver
          formatPayload={problem.format_payload}
          statementLang={resolved.langUsed}
          uiLang={uiLang}
          submitting={submitting}
          gradedExpectedSequence={lastResult && !lastResult.validationError ? (lastResult.bsExpectedSequence ?? null) : null}
          gradedNonce={resultNonce}
          onSubmit={(bsSequence) =>
            void handlePayload({ format: 'MCQ', selectedOptionIds: [bsSequence], bsSequence })
          }
        />
      )}

      {safeMcqSpec && effectiveQuestionFormat !== 'kompleks_bs' && (
        <McqSolver
          spec={safeMcqSpec}
          statementLang={resolved.langUsed}
          onChangeStatementLang={onChangeStatementLang}
          uiLang={uiLang}
          submitting={submitting}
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
          onSubmit={(rawValue) => void handlePayload({ format: 'NUMERIC', rawValue })}
        />
      )}

      {problem.public_spec?.format === 'JOURNAL' && (
        <JournalSolver
          uiLang={uiLang}
          submitting={submitting}
          onSubmit={(lines) => void handlePayload({ format: 'JOURNAL', lines })}
        />
      )}

      {essaySpec && (
        <EssaySolver
          spec={essaySpec}
          statement={resolved.statement}
          statementLang={resolved.langUsed}
          onChangeStatementLang={onChangeStatementLang}
          uiLang={uiLang}
          submitting={submitting}
          latestSubmission={lastSub ?? latestEssaySubmission}
          onSubmit={(responses) => void handlePayload({ format: 'ESSAY', responses })}
        />
      )}
    </div>
  );
}
