'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { ExternalLink, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateTime } from '@/lib/data';
import {
  isMultiPartEssay,
  normalizeEssayParts,
  parseStoredEssayReview,
  type EssayGradingOutcome,
  type EssayPeerReviewRecord,
  type EssayReviewPayload,
  type PeerReviewRubricScoreItem,
} from '@/lib/essay-types';
import { pick, resolveLocalizedText, resolveProblemTitle } from '@/lib/i18n/dictionary';
import { fetchProblemEditorial, normalizeProblemRow, SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { SUBMISSION_DETAIL_COLUMNS } from '@/lib/supabase/columns';
import type { Problem, SubmissionRow, UiLanguage, UnlockedEditorialPayload } from '@/lib/types';
import { EssayReviewPanel } from './EssayReviewPanel';

export interface SubmissionDetailDrawerProps {
  open: boolean;
  submission: SubmissionRow | null;
  problem: Problem | null;
  uiLang: UiLanguage;
  onClose: () => void;
  onSubmissionUpdated?: (updated: Partial<SubmissionRow> & { id: string }) => void;
}

function normalizePeerRubricScores(raw: unknown): PeerReviewRubricScoreItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => ({
      criterion_id: typeof item.criterion_id === 'string' ? item.criterion_id : `c${idx + 1}`,
      criterion_title:
        typeof item.criterion_title === 'string' && item.criterion_title.trim()
          ? item.criterion_title
          : `Criterion ${idx + 1}`,
      part_label: typeof item.part_label === 'string' ? item.part_label : null,
      awarded_points: Number(item.awarded_points) || 0,
      max_points: Number(item.max_points) || 0,
    }));
}

export function SubmissionDetailDrawer({
  open,
  submission,
  problem,
  uiLang,
  onClose,
  onSubmissionUpdated,
}: SubmissionDetailDrawerProps) {
  const { supabase, user } = useAuth();
  const [mounted, setMounted] = useState(false);
  const [editorial, setEditorial] = useState<UnlockedEditorialPayload | null>(null);
  const [peerReviews, setPeerReviews] = useState<EssayPeerReviewRecord[]>([]);
  const [loadingPeer, setLoadingPeer] = useState(false);
  const [peerToggleBusy, setPeerToggleBusy] = useState(false);
  const [peerToggleErr, setPeerToggleErr] = useState<string | null>(null);
  const [localPeerStatus, setLocalPeerStatus] = useState<string | null>(null);
  const [localReview, setLocalReview] = useState<EssayReviewPayload | null>(null);
  const [localOutcome, setLocalOutcome] = useState<EssayGradingOutcome | null>(null);
  const [fullSubmission, setFullSubmission] = useState<SubmissionRow | null>(null);
  const [fullProblem, setFullProblem] = useState<Problem | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);

  const activeSubmission = fullSubmission ?? submission;
  const activeProblem = fullProblem ?? problem;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open || !submission) return;
    setFullSubmission(null);
    setFullProblem(null);
    setLocalPeerStatus(submission.peer_review_status ?? 'none');
    setLocalReview(parseStoredEssayReview(submission.ai_review));
    setLocalOutcome(null);
    setPeerToggleErr(null);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submission, onClose]);

  useEffect(() => {
    if (!open || !submission || !supabase) return;
    let active = true;

    (async () => {
      setLoadingPeer(true);
      setLoadingDetails(true);
      try {
        const needsFullSub =
          !submission.payload ||
          (submission.format === 'ESSAY' &&
            submission.essay_answers === undefined &&
            submission.ai_review === undefined);
        const needsFullProb =
          submission.format === 'ESSAY' && (!problem || problem.essay_parts === undefined);

        const [subDetailRes, probDetailRes, edRes, peerRes] = await Promise.all([
          needsFullSub
            ? supabase
                .from('submissions')
                .select(SUBMISSION_DETAIL_COLUMNS)
                .eq('id', submission.id)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
          needsFullProb
            ? supabase
                .from('problems_public')
                .select(SAFE_PROBLEM_COLUMNS)
                .eq('id', submission.problem_id)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
          fetchProblemEditorial(supabase, submission.problem_id),
          submission.format === 'ESSAY'
            ? supabase
                .from('essay_peer_reviews')
                .select('id, submission_id, problem_id, reviewer_id, rubric_scores, total_score, max_score, feedback, created_at')
                .eq('submission_id', submission.id)
                .order('created_at', { ascending: false })
            : Promise.resolve({ data: [], error: null }),
        ]);

        if (!active) return;
        if (!subDetailRes.error && subDetailRes.data) {
          const loadedSub = subDetailRes.data as SubmissionRow;
          setFullSubmission(loadedSub);
          setLocalPeerStatus(loadedSub.peer_review_status ?? 'none');
          setLocalReview(parseStoredEssayReview(loadedSub.ai_review));
        }
        if (!probDetailRes.error && probDetailRes.data) {
          setFullProblem(normalizeProblemRow(probDetailRes.data));
        }
        setEditorial(edRes.unlocked ? edRes : null);
        if (!peerRes.error && Array.isArray(peerRes.data)) {
          setPeerReviews(
            peerRes.data.map((r) => ({
              id: String(r.id),
              submission_id: String(r.submission_id),
              problem_id: String(r.problem_id),
              reviewer_id: String(r.reviewer_id),
              rubric_scores: normalizePeerRubricScores(r.rubric_scores),
              total_score: Number(r.total_score) || 0,
              max_score: Number(r.max_score) || 0,
              feedback: String(r.feedback ?? ''),
              created_at: String(r.created_at ?? ''),
            }))
          );
        } else {
          setPeerReviews([]);
        }
      } finally {
        if (active) {
          setLoadingPeer(false);
          setLoadingDetails(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [open, submission, problem, supabase]);

  const essayParts = useMemo(
    () => (activeProblem?.format === 'ESSAY' ? normalizeEssayParts(activeProblem.essay_parts) : []),
    [activeProblem?.format, activeProblem?.essay_parts]
  );
  const multiPart = isMultiPartEssay(essayParts);

  const essayAnswersMap = useMemo<Record<string, string>>(() => {
    if (!activeSubmission || activeSubmission.format !== 'ESSAY') return {};
    if (activeSubmission.essay_answers && typeof activeSubmission.essay_answers === 'object') {
      return activeSubmission.essay_answers;
    }
    if (
      activeSubmission.payload &&
      activeSubmission.payload.format === 'ESSAY' &&
      activeSubmission.payload.responses &&
      typeof activeSubmission.payload.responses === 'object'
    ) {
      return activeSubmission.payload.responses;
    }
    return {};
  }, [activeSubmission]);

  if (!open || !mounted || !activeSubmission) return null;

  const isOwnSubmission = Boolean(user && user.id === activeSubmission.user_id);
  const isPracticeEssay = activeSubmission.format === 'ESSAY' && !activeSubmission.contest_id;
  const effectivePeerStatus = localPeerStatus ?? activeSubmission.peer_review_status ?? 'none';

  const handleTogglePeerReview = async () => {
    if (!supabase || peerToggleBusy || !isPracticeEssay) return;
    setPeerToggleBusy(true);
    setPeerToggleErr(null);
    const nextEnabled = effectivePeerStatus !== 'open';
    try {
      const { data, error } = await supabase.rpc('toggle_submission_peer_review', {
        p_submission_id: activeSubmission.id,
        p_enabled: nextEnabled,
      });
      if (error) {
        setPeerToggleErr(error.message);
        return;
      }
      const nextStatus =
        data && typeof data === 'object' && 'peer_review_status' in data
          ? String((data as { peer_review_status?: string }).peer_review_status)
          : nextEnabled
            ? 'open'
            : 'none';
      setLocalPeerStatus(nextStatus);
      onSubmissionUpdated?.({
        id: activeSubmission.id,
        peer_review_status: nextStatus as SubmissionRow['peer_review_status'],
      });
    } finally {
      setPeerToggleBusy(false);
    }
  };

  const problemCode = activeProblem?.code ?? '';
  const problemTitle = activeProblem ? resolveProblemTitle(activeProblem, uiLang, activeProblem.code) : '';
  const editorialText = editorial?.unlocked
    ? uiLang === 'id'
      ? editorial.editorial_id || editorial.editorial_en || null
      : editorial.editorial_en || editorial.editorial_id || null
    : null;

  const hasTfCounts =
    typeof activeSubmission.correct_count === 'number' &&
    typeof activeSubmission.total_count === 'number' &&
    activeSubmission.total_count > 0;
  const tfPct = hasTfCounts
    ? Math.round((activeSubmission.correct_count! / activeSubmission.total_count!) * 100)
    : null;

  const effectiveStatus =
    localOutcome?.status ??
    activeSubmission.status ??
    (hasTfCounts
      ? activeSubmission.correct_count === activeSubmission.total_count
        ? 'solved'
        : activeSubmission.correct_count! > 0
          ? 'partial'
          : 'incorrect'
      : activeSubmission.verdict === 'AC'
        ? 'solved'
        : activeSubmission.verdict === 'PR'
          ? 'pending_review'
          : 'attempted');

  const effectiveScore = localOutcome?.score ?? activeSubmission.score;
  const effectiveMax = localOutcome?.max_score ?? activeSubmission.max_score;
  const effectivePct =
    localOutcome?.score_pct ??
    activeSubmission.score_pct ??
    (effectiveMax > 0 ? Math.round((effectiveScore / effectiveMax) * 100) : 0);

  const modal = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={pick(uiLang, 'Detail Pengumpulan', 'Submission Details')}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-3xl flex-col overflow-hidden rounded-[2px] border border-line-strong bg-canvas"
      >
        {/* Fixed Header */}
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line bg-[var(--bg-surface)] px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="mono flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-subtle">
              {problemCode && <span className="font-semibold text-gold">{problemCode}</span>}
              <span>·</span>
              <span>{activeSubmission.format}</span>
              {typeof activeSubmission.attempt_number === 'number' && activeSubmission.attempt_number >= 1 && (
                <>
                  <span>·</span>
                  <span>#{activeSubmission.attempt_number}</span>
                </>
              )}
              <span>·</span>
              <span>{formatDateTime(activeSubmission.created_at, uiLang)}</span>
            </div>
            <h2 className="font-serif text-lg font-medium text-fg">
              {problemTitle || pick(uiLang, 'Detail Pengumpulan', 'Submission Details')}
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {problemCode && (
              <Link
                href={`/problems/${problemCode}`}
                onClick={onClose}
                className="btn-ghost min-h-[36px] px-2.5 py-1 text-xs"
              >
                <span>{pick(uiLang, 'Buka Soal', 'Open Problem')}</span>
                <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.5} />
              </Link>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={pick(uiLang, 'Tutup', 'Close')}
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-fg"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto peak-scrollbar px-5 py-5">
          {/* Status & Score Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-line bg-panel px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`mono rounded-[2px] border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${
                  effectiveStatus === 'solved'
                    ? 'border-[#5F9E6B]/60 bg-[#5F9E6B]/10 text-[#5F9E6B]'
                    : effectiveStatus === 'partial' || effectiveStatus === 'pending_review'
                      ? 'border-gold/60 bg-gold/10 text-gold'
                      : 'border-[#C95B4C]/60 bg-[#C95B4C]/10 text-[#C95B4C]'
                }`}
              >
                {effectiveStatus === 'solved'
                  ? pick(uiLang, 'Selesai', 'Solved')
                  : effectiveStatus === 'partial'
                    ? pick(uiLang, 'Sebagian', 'Partial')
                    : effectiveStatus === 'incorrect'
                      ? pick(uiLang, 'Salah', 'Incorrect')
                      : effectiveStatus === 'pending_review'
                        ? pick(uiLang, 'Menunggu Ulasan', 'Pending Review')
                        : pick(uiLang, 'Dicoba', 'Attempted')}
              </span>

              <span className="mono tabular-nums font-semibold text-fg">
                {hasTfCounts
                  ? `${activeSubmission.correct_count}/${activeSubmission.total_count} (${tfPct}%)`
                  : activeSubmission.format === 'ESSAY'
                    ? effectiveStatus === 'pending_review'
                      ? pick(uiLang, 'Menunggu', 'Pending')
                      : `${effectiveScore}/${effectiveMax} (${Math.round(effectivePct)}%)`
                    : effectiveStatus === 'solved'
                      ? pick(uiLang, 'Benar', 'Correct')
                      : pick(uiLang, 'Salah', 'Incorrect')}
              </span>
            </div>

            {isPracticeEssay && isOwnSubmission && (
              <button
                type="button"
                disabled={peerToggleBusy}
                onClick={() => void handleTogglePeerReview()}
                className="btn-ghost min-h-[34px] px-2.5 py-1 text-xs"
              >
                {effectivePeerStatus === 'open'
                  ? pick(uiLang, 'Tutup Ulasan Rekan', 'Close Peer Review')
                  : pick(uiLang, 'Buka Ulasan Rekan', 'Reopen Peer Review')}
              </button>
            )}
          </div>

          {peerToggleErr && (
            <div className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-xs text-wa">
              {peerToggleErr}
            </div>
          )}

          {/* Submitted Answers */}
          <section className="space-y-2.5">
            <h3 className="eyebrow">
              {pick(uiLang, 'Jawaban Terkirim', 'Submitted Answers')}
            </h3>

            {loadingDetails && !fullSubmission ? (
              <p className="rounded-[2px] border border-line bg-panel/40 px-3.5 py-3 text-xs text-muted">
                {pick(uiLang, 'Memuat detail jawaban...', 'Loading submission details...')}
              </p>
            ) : activeSubmission.format === 'ESSAY' ? (
              multiPart ? (
                <div className="space-y-3">
                  {essayParts.map((part) => {
                    const ans = (essayAnswersMap[part.id] ?? '').trim();
                    const promptText = resolveLocalizedText(
                      { id: part.prompt_id, en: part.prompt_en },
                      uiLang
                    );
                    return (
                      <div
                        key={part.id}
                        className="space-y-1.5 rounded-[2px] border border-line bg-panel/60 p-3.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="mono font-semibold text-gold">{part.label})</span>
                          <span className="mono tabular-nums text-[11px] text-subtle">
                            [{part.max_points} {pick(uiLang, 'poin', 'pts')}]
                          </span>
                        </div>
                        {promptText && <p className="text-muted">{promptText}</p>}
                        <div className="whitespace-pre-wrap rounded-[2px] border border-line/70 bg-canvas px-3 py-2.5 text-sm leading-relaxed text-fg">
                          {ans || (
                            <span className="italic text-subtle">
                              {pick(uiLang, 'Tidak ada jawaban', 'No answer submitted')}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="whitespace-pre-wrap rounded-[2px] border border-line bg-panel/60 px-3.5 py-3 text-sm leading-relaxed text-fg">
                  {Object.values(essayAnswersMap)
                    .map((v) => v.trim())
                    .filter(Boolean)
                    .join('\n\n') || (
                    <span className="italic text-subtle">
                      {pick(uiLang, 'Tidak ada jawaban', 'No answer submitted')}
                    </span>
                  )}
                </div>
              )
            ) : activeSubmission.payload?.format === 'MCQ' ? (
              <div className="mono rounded-[2px] border border-line bg-panel/60 px-3.5 py-2.5 text-xs text-fg">
                {activeSubmission.payload.bsSequence
                  ? `${pick(uiLang, 'Urutan Benar/Salah:', 'True/False Sequence:')} ${activeSubmission.payload.bsSequence}`
                  : `${pick(uiLang, 'Pilihan:', 'Selected:')} ${(activeSubmission.payload.selectedOptionIds ?? []).join(', ') || '—'}`}
              </div>
            ) : (
              <div className="rounded-[2px] border border-line bg-panel/60 px-3.5 py-2.5 text-xs text-muted">
                {activeSubmission.diagnostic || '—'}
              </div>
            )}
          </section>

          {/* Automated Essay Review Panel (with Retry AI Review if null) */}
          {isPracticeEssay && (
            <section className="space-y-2">
              <h3 className="eyebrow">
                {pick(uiLang, 'Ulasan Esai Otomatis', 'Automated Essay Review')}
              </h3>
              <EssayReviewPanel
                submissionId={activeSubmission.id}
                targetTable="submissions"
                problemId={activeSubmission.problem_id}
                contestId={null}
                essayParts={essayParts}
                essayPartKeys={editorial?.essay_part_keys ?? null}
                editorial={editorialText}
                initialReview={localReview}
                autoRun={false}
                uiLang={uiLang}
                statementLang={uiLang}
                onReviewUpdated={(rev, outcome) => {
                  setLocalReview(rev);
                  if (outcome) {
                    setLocalOutcome(outcome);
                    onSubmissionUpdated?.({
                      id: activeSubmission.id,
                      ai_review: rev,
                      score: outcome.score,
                      max_score: outcome.max_score,
                      score_pct: outcome.score_pct,
                      status: outcome.status,
                      verdict: outcome.verdict ?? (outcome.is_correct ? 'AC' : 'WA'),
                      is_correct: outcome.is_correct,
                      rating_applied: outcome.rating_applied || activeSubmission.rating_applied,
                      rating_delta: outcome.rating_applied
                        ? outcome.rating_delta
                        : activeSubmission.rating_delta,
                    });
                  } else {
                    onSubmissionUpdated?.({ id: activeSubmission.id, ai_review: rev });
                  }
                }}
              />
            </section>
          )}

          {/* Received Peer Reviews */}
          {isPracticeEssay && (
            <section className="space-y-2.5 border-t border-line pt-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="eyebrow">
                  {pick(uiLang, 'Ulasan Rekan yang Diterima', 'Peer Reviews Received')} (
                  {peerReviews.length})
                </h3>
                <span className="mono text-[11px] uppercase tracking-wider text-subtle">
                  {effectivePeerStatus === 'open'
                    ? pick(uiLang, 'Terbuka di Antrean', 'Open in Queue')
                    : effectivePeerStatus === 'reviewed'
                      ? pick(uiLang, 'Sudah Diulas', 'Reviewed')
                      : pick(uiLang, 'Tertutup', 'Closed')}
                </span>
              </div>

              {loadingPeer ? (
                <p className="text-xs text-subtle">
                  {pick(uiLang, 'Memuat ulasan rekan...', 'Loading peer reviews...')}
                </p>
              ) : peerReviews.length === 0 ? (
                <p className="rounded-[2px] border border-line bg-panel/40 px-3.5 py-3 text-xs text-muted">
                  {pick(
                    uiLang,
                    'Belum ada ulasan rekan untuk pengumpulan ini.',
                    'No peer reviews have been submitted for this essay yet.'
                  )}
                </p>
              ) : (
                <div className="space-y-3">
                  {peerReviews.map((pr, idx) => (
                    <div
                      key={pr.id}
                      className="space-y-2.5 rounded-[2px] border border-line bg-panel p-3.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-line/60 pb-2">
                        <span className="mono font-semibold text-fg">
                          {pick(uiLang, `Pengulas Rekan #${idx + 1}`, `Peer Reviewer #${idx + 1}`)}
                        </span>
                        <span className="mono tabular-nums font-semibold text-gold">
                          {pr.total_score} / {pr.max_score} {pick(uiLang, 'poin', 'pts')}
                        </span>
                      </div>

                      {pr.rubric_scores.length > 0 && (
                        <div className="space-y-1">
                          {pr.rubric_scores.map((rs, rIdx) => (
                            <div
                              key={`${rs.criterion_id}-${rIdx}`}
                              className="flex items-center justify-between gap-2 text-[11px]"
                            >
                              <span className="text-muted">
                                {rs.criterion_title}
                                {rs.part_label ? ` (${rs.part_label})` : ''}
                              </span>
                              <span className="mono tabular-nums text-fg">
                                {rs.awarded_points} / {rs.max_points}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      <p className="whitespace-pre-wrap border-t border-line/60 pt-2 leading-relaxed text-fg">
                        {pr.feedback}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
