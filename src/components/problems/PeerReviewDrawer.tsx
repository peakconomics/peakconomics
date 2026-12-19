'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  isMultiPartEssay,
  normalizeEssayParts,
  validatePeerReviewInput,
  type PeerReviewQueueItem,
  type PeerReviewRubricScoreItem,
} from '@/lib/essay-types';
import { pick, resolveBilingualPair, resolveLocalizedText } from '@/lib/i18n/dictionary';
import type { UiLanguage } from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';

interface PeerReviewDrawerProps {
  open: boolean;
  item: PeerReviewQueueItem | null;
  uiLang: UiLanguage;
  onClose: () => void;
  onSubmitted: (submissionId: string) => void;
}

function formatPeerRpcError(message: string, uiLang: UiLanguage): string {
  if (/SELF_REVIEW_FORBIDDEN/i.test(message)) {
    return pick(
      uiLang,
      'Anda tidak dapat mengulas jawaban esai milik Anda sendiri.',
      'You cannot review your own essay submission.'
    );
  }
  if (/essay_peer_reviews_unique_reviewer|duplicate key/i.test(message)) {
    return pick(
      uiLang,
      'Anda sudah mengirimkan ulasan untuk jawaban esai ini.',
      'You have already submitted a peer review for this essay.'
    );
  }
  if (/SUBMISSION_NOT_OPEN/i.test(message)) {
    return pick(
      uiLang,
      'Pengumpulan ini sudah tidak terbuka untuk ulasan rekan.',
      'This submission is no longer open for peer review.'
    );
  }
  if (/FEEDBACK_TOO_SHORT/i.test(message)) {
    return pick(
      uiLang,
      'Masukan ulasan harus minimal 10 karakter.',
      'Written feedback must be at least 10 characters.'
    );
  }
  return message;
}

export function PeerReviewDrawer({
  open,
  item,
  uiLang,
  onClose,
  onSubmitted,
}: PeerReviewDrawerProps) {
  const { supabase } = useAuth();
  const [mounted, setMounted] = useState(false);
  const [detailItem, setDetailItem] = useState<PeerReviewQueueItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [scoresById, setScoresById] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Lazy-load full statement, essay_parts, rubric_criteria, and essay_answers ONLY when reviewer clicks "Review Essay"
  useEffect(() => {
    if (!open || !item || !supabase) {
      setDetailItem(null);
      return;
    }
    const alreadyHasDetails =
      Boolean(item.statement_id || item.statement_en) ||
      item.essay_parts.length > 0 ||
      Object.keys(item.essay_answers ?? {}).length > 0;

    if (alreadyHasDetails) {
      setDetailItem(item);
      setLoadingDetail(false);
      return;
    }

    let active = true;
    setLoadingDetail(true);
    setError(null);
    (async () => {
      try {
        const { data, error: rpcErr } = await supabase.rpc('get_peer_review_submission_detail', {
          p_submission_id: item.submission_id,
        });
        if (!active) return;
        if (rpcErr || !data || typeof data !== 'object') {
          setError(
            rpcErr
              ? formatPeerRpcError(rpcErr.message, uiLang)
              : pick(uiLang, 'Gagal memuat detail esai.', 'Failed to load essay details.')
          );
          setDetailItem(item);
          return;
        }
        const d = data as Record<string, unknown>;
        setDetailItem({
          ...item,
          statement_id: String(d.statement_id ?? item.statement_id ?? ''),
          statement_en: String(d.statement_en ?? item.statement_en ?? ''),
          essay_parts: normalizeEssayParts(d.essay_parts),
          rubric_criteria: Array.isArray(d.rubric_criteria)
            ? (d.rubric_criteria as PeerReviewQueueItem['rubric_criteria'])
            : item.rubric_criteria,
          essay_answers:
            d.essay_answers && typeof d.essay_answers === 'object' && !Array.isArray(d.essay_answers)
              ? (d.essay_answers as Record<string, string>)
              : item.essay_answers,
        });
      } finally {
        if (active) setLoadingDetail(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [open, item, supabase, uiLang]);

  const resolvedItem = detailItem ?? item;

  const rubricRows = useMemo(() => {
    if (!resolvedItem) return [];
    const partLabelById = new Map<string, string>();
    for (const p of resolvedItem.essay_parts) {
      partLabelById.set(p.id, p.label);
    }

    if (Array.isArray(resolvedItem.rubric_criteria) && resolvedItem.rubric_criteria.length > 0) {
      return resolvedItem.rubric_criteria.map((c, idx) => {
        const linkedId = c.partId ?? c.part_id ?? null;
        return {
          id: c.id || `c${idx + 1}`,
          title:
            resolveBilingualPair(c.titleId, c.titleEn, uiLang, '') ||
            pick(uiLang, `Kriteria ${idx + 1}`, `Criterion ${idx + 1}`),
          guidance: resolveBilingualPair(c.guidanceId, c.guidanceEn, uiLang, ''),
          partLabel: linkedId ? (partLabelById.get(linkedId) ?? null) : null,
          maxPoints: Math.max(1, Math.round(Number(c.maxPoints) || 10)),
        };
      });
    }

    if (resolvedItem.essay_parts.length > 0) {
      return resolvedItem.essay_parts.map((p) => ({
        id: p.id,
        title: pick(uiLang, `Bagian ${p.label})`, `Part ${p.label})`),
        guidance: resolveLocalizedText({ id: p.prompt_id, en: p.prompt_en }, uiLang),
        partLabel: p.label,
        maxPoints: Math.max(1, Math.round(p.max_points)),
      }));
    }

    return [
      {
        id: 'overall',
        title: pick(uiLang, 'Analisis & Penalaran Ekonomi', 'Economic Analysis & Reasoning'),
        guidance: '',
        partLabel: null,
        maxPoints: 100,
      },
    ];
  }, [resolvedItem, uiLang]);

  useEffect(() => {
    if (!open || !resolvedItem) return;
    const init: Record<string, number> = {};
    for (const r of rubricRows) init[r.id] = 0;
    setScoresById(init);
    setFeedback('');
    setError(null);
  }, [open, resolvedItem?.submission_id, rubricRows]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  if (!open || !mounted || !resolvedItem) return null;

  const rubricPayload: PeerReviewRubricScoreItem[] = rubricRows.map((row) => ({
    criterion_id: row.id,
    criterion_title: row.title,
    part_label: row.partLabel,
    awarded_points: Math.min(row.maxPoints, Math.max(0, Number(scoresById[row.id] ?? 0))),
    max_points: row.maxPoints,
  }));

  const validation = validatePeerReviewInput(rubricPayload, feedback);
  const trimmedFeedbackLen = feedback.trim().length;
  const multiPart = isMultiPartEssay(resolvedItem.essay_parts);
  const problemTitle = resolveBilingualPair(
    resolvedItem.title_id,
    resolvedItem.title_en,
    uiLang,
    resolvedItem.problem_code
  );
  const caseContext = resolveBilingualPair(
    resolvedItem.statement_id,
    resolvedItem.statement_en,
    uiLang,
    ''
  );

  const handleSubmit = async () => {
    if (!supabase || submitting) return;
    if (!validation.valid) {
      if (validation.error === 'FEEDBACK_TOO_SHORT') {
        setError(
          pick(
            uiLang,
            'Masukan ulasan harus minimal 10 karakter (tidak termasuk spasi).',
            'Feedback must be at least 10 non-whitespace characters.'
          )
        );
      } else {
        setError(
          pick(
            uiLang,
            'Periksa skor rubrik: setiap skor harus berada antara 0 dan poin maksimal.',
            'Check rubric scores: each score must be between 0 and its max points.'
          )
        );
      }
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const { error: rpcErr } = await supabase.rpc('submit_peer_review', {
        p_submission_id: resolvedItem.submission_id,
        p_rubric_scores: rubricPayload,
        p_feedback: feedback.trim(),
      });

      if (rpcErr) {
        setError(formatPeerRpcError(rpcErr.message, uiLang));
        return;
      }

      onSubmitted(resolvedItem.submission_id);
    } catch (e) {
      setError(
        e instanceof Error
          ? formatPeerRpcError(e.message, uiLang)
          : pick(uiLang, 'Gagal mengirim ulasan rekan.', 'Failed to submit peer review.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const modal = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={pick(uiLang, 'Ulas Esai Rekan', 'Review Peer Essay')}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-4xl flex-col overflow-hidden rounded-[2px] border border-line-strong bg-canvas"
      >
        {/* Fixed Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-[var(--bg-surface)] px-5 py-3.5">
          <div className="min-w-0">
            <div className="mono flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-[0.12em]">
              <span className="font-semibold text-gold">
                {pick(uiLang, 'Ulas Esai Rekan', 'Review Peer Essay')}
              </span>
              <span className="text-subtle">·</span>
              <span className="rounded-[2px] border border-line-strong bg-canvas px-1.5 py-0.5 font-semibold text-fg">
                {resolvedItem.solver_alias}
              </span>
              <span className="text-subtle">·</span>
              <span className="text-muted">{resolvedItem.problem_code}</span>
            </div>
            <h2 className="mt-0.5 truncate font-serif text-lg font-medium text-fg">
              {problemTitle}
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label={pick(uiLang, 'Tutup', 'Close')}
            className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-fg"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </header>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto peak-scrollbar px-5 py-5">
          {/* 1. Problem Case Context */}
          <section className="space-y-2 border-b border-line pb-5">
            <h3 className="eyebrow">
              {pick(uiLang, 'Konteks Kasus', 'Case Context')}
            </h3>
            {caseContext ? (
              <MarkdownMath content={caseContext} className="text-sm" />
            ) : (
              <p className="text-xs italic text-subtle">
                {pick(uiLang, '(Tidak ada narasi pengantar)', '(No case context provided)')}
              </p>
            )}
          </section>

          {/* 2. Sub-Questions & Anonymized Solver Responses */}
          <section className="space-y-3 border-b border-line pb-5">
            <h3 className="eyebrow">
              {pick(uiLang, 'Jawaban Peserta Anonim', 'Anonymized Solver Response')}
            </h3>

            {loadingDetail ? (
              <p className="text-xs text-muted">
                {pick(uiLang, 'Memuat soal dan jawaban peserta...', 'Loading problem and solver response...')}
              </p>
            ) : multiPart ? (
              <div className="space-y-3.5">
                {resolvedItem.essay_parts.map((part) => {
                  const promptText = resolveLocalizedText(
                    { id: part.prompt_id, en: part.prompt_en },
                    uiLang
                  );
                  const ans = (resolvedItem.essay_answers?.[part.id] ?? '').trim();
                  return (
                    <div
                      key={part.id}
                      className="space-y-2 rounded-[2px] border border-line bg-panel/50 p-3.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="mono text-xs font-semibold text-gold">
                            {part.label})
                          </span>
                          {promptText && (
                            <MarkdownMath
                              content={promptText}
                              className="text-xs text-muted [&>p:last-child]:mb-0"
                            />
                          )}
                        </div>
                        <span className="mono tabular-nums shrink-0 rounded-[2px] border border-line bg-canvas px-2 py-0.5 text-[11px] text-muted">
                          [{part.max_points} {pick(uiLang, 'poin', 'pts')}]
                        </span>
                      </div>

                      <div className="whitespace-pre-wrap rounded-[2px] border border-line bg-canvas px-3.5 py-2.5 text-sm leading-relaxed text-fg">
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
              <div className="whitespace-pre-wrap rounded-[2px] border border-line bg-panel/50 px-4 py-3 text-sm leading-relaxed text-fg">
                {Object.values(resolvedItem.essay_answers ?? {})
                  .map((v) => (typeof v === 'string' ? v.trim() : ''))
                  .filter(Boolean)
                  .join('\n\n') || (
                  <span className="italic text-subtle">
                    {pick(uiLang, 'Tidak ada jawaban', 'No answer submitted')}
                  </span>
                )}
              </div>
            )}
          </section>

          {/* 3. Scoring Rubric Form */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="eyebrow">
                {pick(uiLang, 'Formulir Rubrik Penilaian', 'Scoring Rubric Form')}
              </h3>
              <div className="mono tabular-nums rounded-[2px] border border-gold/50 bg-gold/10 px-2.5 py-1 text-xs font-semibold text-gold">
                {pick(
                  uiLang,
                  `Total Skor: ${validation.totalScore} / ${validation.maxScore} poin`,
                  `Total Score: ${validation.totalScore} / ${validation.maxScore} pts`
                )}
              </div>
            </div>

            <div className="space-y-2.5">
              {rubricRows.map((row) => (
                <div
                  key={row.id}
                  className="flex flex-col gap-2 rounded-[2px] border border-line bg-panel p-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-fg">{row.title}</span>
                      {row.partLabel && (
                        <span className="mono rounded-[2px] border border-line bg-canvas px-1.5 py-0.5 text-[10px] text-gold">
                          {pick(uiLang, `Bagian ${row.partLabel})`, `Part ${row.partLabel})`)}
                        </span>
                      )}
                    </div>
                    {row.guidance && <p className="text-xs leading-relaxed text-muted">{row.guidance}</p>}
                  </div>

                  <div className="mono tabular-nums flex shrink-0 items-center gap-1.5 text-xs">
                    <input
                      type="number"
                      min={0}
                      max={row.maxPoints}
                      step={1}
                      aria-label={row.title}
                      value={scoresById[row.id] ?? 0}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        const clamped = Number.isFinite(raw)
                          ? Math.min(row.maxPoints, Math.max(0, Math.round(raw)))
                          : 0;
                        setScoresById((prev) => ({ ...prev, [row.id]: clamped }));
                      }}
                      className="input mono tabular-nums w-20 py-1 text-right text-sm"
                    />
                    <span className="text-muted">/ {row.maxPoints}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Written Economic Feedback */}
            <div className="space-y-1.5 pt-2">
              <div className="flex items-center justify-between text-xs">
                <label className="label mb-0" htmlFor="peer-review-feedback">
                  {pick(uiLang, 'Masukan Ekonomi Tertulis', 'Written Economic Feedback')}
                </label>
                <span
                  className={`mono tabular-nums text-[11px] ${
                    trimmedFeedbackLen >= 10 ? 'text-ac' : 'text-subtle'
                  }`}
                >
                  {trimmedFeedbackLen} / 10+ {pick(uiLang, 'karakter', 'chars')}
                </span>
              </div>
              <textarea
                id="peer-review-feedback"
                value={feedback}
                onChange={(e) => {
                  setFeedback(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={pick(
                  uiLang,
                  'Berikan masukan ekonomi konkret berdasarkan kriteria rubrik...',
                  'Provide concrete economic feedback referencing the rubric criteria...'
                )}
                className="input peak-scrollbar min-h-[100px] w-full text-base leading-relaxed"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-[2px] border-l-2 border-wa bg-wa/10 px-3.5 py-2.5 text-xs text-wa"
              >
                {error}
              </div>
            )}
          </section>
        </div>

        {/* Fixed Footer */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-[var(--bg-surface)] px-5 py-3.5">
          <span className="mono tabular-nums text-xs text-muted">
            {pick(
              uiLang,
              `Total Skor: ${validation.totalScore} / ${validation.maxScore} poin`,
              `Total Score: ${validation.totalScore} / ${validation.maxScore} pts`
            )}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="btn-ghost min-h-[40px] text-xs"
            >
              {pick(uiLang, 'Batal', 'Cancel')}
            </button>
            <button
              type="button"
              disabled={submitting || !validation.valid}
              onClick={() => void handleSubmit()}
              className="btn-gold min-h-[40px] px-4 text-xs"
            >
              {submitting
                ? pick(uiLang, 'Mengirim...', 'Submitting...')
                : pick(uiLang, 'Kirim Ulasan Rekan', 'Submit Peer Review')}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
