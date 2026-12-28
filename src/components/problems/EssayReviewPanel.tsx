'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { pick, resolveLocalizedText } from '@/lib/i18n/dictionary';
import type {
  EssayGradingOutcome,
  EssayReviewPayload,
  EssaySubQuestionKey,
  EssaySubQuestionPublic,
} from '@/lib/essay-types';
import type { UiLanguage } from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';

export interface EssayReviewPanelProps {
  submissionId: string;
  targetTable: 'submissions' | 'contest_submissions';
  problemId: string;
  contestId?: string | null;
  essayParts?: EssaySubQuestionPublic[] | null;
  essayPartKeys?: EssaySubQuestionKey[] | null;
  editorial?: string | null;
  initialReview?: EssayReviewPayload | null;
  /** True in Practice Archive immediately after submitting; strictly false in Contest breakdown. */
  autoRun?: boolean;
  uiLang: UiLanguage;
  statementLang: UiLanguage;
  onReviewUpdated?: (review: EssayReviewPayload, gradingOutcome?: EssayGradingOutcome | null) => void;
}

function getPartAccentClasses(awarded: number, max: number, isBlank: boolean): string {
  if (isBlank || max <= 0) {
    return 'border-line border-l-[3px] border-l-[#C95B4C] bg-[#C95B4C]/10';
  }
  const pct = (awarded / max) * 100;
  if (pct >= 75) {
    return 'border-line border-l-[3px] border-l-[#5F9E6B] bg-[#5F9E6B]/10';
  }
  if (pct >= 40) {
    return 'border-line border-l-[3px] border-l-[#DDA84B] bg-[#DDA84B]/10';
  }
  return 'border-line border-l-[3px] border-l-[#C95B4C] bg-[#C95B4C]/10';
}

export function EssayReviewPanel({
  submissionId,
  targetTable,
  problemId,
  contestId = null,
  essayParts = null,
  essayPartKeys = null,
  editorial = null,
  initialReview = null,
  autoRun = false,
  uiLang,
  statementLang,
  onReviewUpdated,
}: EssayReviewPanelProps) {
  const [review, setReview] = useState<EssayReviewPayload | null>(initialReview);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showSolution, setShowSolution] = useState(false);
  const lastAutoTriggeredId = useRef<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setReview(initialReview ?? null);
    setErrorMsg(null);
  }, [submissionId, initialReview]);

  const runReview = useCallback(async () => {
    if (!submissionId || loading) return;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setLoading(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/essays/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          submissionId,
          targetTable,
          problemId,
          contestId: contestId || null,
          language: uiLang,
        }),
      });

      if (controller.signal.aborted) return;

      const json = (await res.json().catch(() => ({}))) as {
        review?: EssayReviewPayload;
        gradingOutcome?: EssayGradingOutcome | null;
        error?: string;
        retryAfterSeconds?: number;
        message_en?: string;
        message_id?: string;
      };

      if (res.status === 429) {
        const waitSec = Math.max(1, Number(json.retryAfterSeconds) || 30);
        const serverMsg = uiLang === 'id' ? json.message_id : json.message_en;
        setErrorMsg(
          serverMsg ||
            pick(
              uiLang,
              `Tunggu ${waitSec} detik sebelum meminta ulasan esai lagi.`,
              `Please wait ${waitSec} seconds before requesting another essay review.`
            )
        );
        return;
      }

      if (!res.ok || !json.review) {
        setErrorMsg(
          pick(
            uiLang,
            'Ulasan esai sedang tidak tersedia. Anda dapat mencoba lagi atau menggunakan daftar rubrik manual di bawah.',
            'Essay review is temporarily unavailable. You can retry or use the manual rubric checklist below.'
          )
        );
        return;
      }

      setReview(json.review);
      onReviewUpdated?.(json.review, json.gradingOutcome ?? null);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setErrorMsg(
        pick(
          uiLang,
          'Ulasan esai sedang tidak tersedia. Anda dapat mencoba lagi atau menggunakan daftar rubrik manual di bawah.',
          'Essay review is temporarily unavailable. You can retry or use the manual rubric checklist below.'
        )
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setLoading(false);
      }
    }
  }, [submissionId, targetTable, problemId, contestId, uiLang, loading, onReviewUpdated]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Auto-trigger in Practice Archive right after essay submission completes
  useEffect(() => {
    if (!autoRun || !submissionId || review || loading) return;
    if (lastAutoTriggeredId.current === submissionId) return;
    lastAutoTriggeredId.current = submissionId;
    void runReview();
  }, [autoRun, submissionId, review, loading, runReview]);

  const partKeyById = new Map<string, EssaySubQuestionKey>();
  const partKeyByLabel = new Map<string, EssaySubQuestionKey>();
  for (const k of essayPartKeys ?? []) {
    partKeyById.set(k.part_id, k);
    partKeyByLabel.set(k.label.toLowerCase(), k);
  }

  const partMetaById = new Map<string, EssaySubQuestionPublic>();
  for (const p of essayParts ?? []) {
    partMetaById.set(p.id, p);
  }

  // Contest post-finish initial state (when no review has been run yet)
  if (!review && !loading && !errorMsg) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-line bg-panel px-4 py-3 text-xs">
        <span className="text-muted">
          {pick(
            uiLang,
            'Dapatkan umpan balik terstruktur per bagian berdasarkan rubrik dan poin kunci.',
            'Get structured per-part feedback grounded in the official rubric and key points.'
          )}
        </span>
        <button
          type="button"
          onClick={() => void runReview()}
          className="btn-gold min-h-[40px] px-3.5 py-1.5 text-xs"
        >
          {pick(uiLang, 'Jalankan Ulasan Esai', 'Run Essay Review')}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-[2px] border border-line bg-panel p-4">
      {/* Loading Skeleton State */}
      {loading && (
        <div
          role="status"
          aria-live="polite"
          className="space-y-2.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)]/50 p-3.5 text-xs"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="eyebrow text-gold">
              {pick(uiLang, 'Ulasan Esai', 'Essay Review')}
            </span>
            <span className="mono text-[11px] text-subtle">
              {pick(uiLang, 'Memproses rubrik...', 'Evaluating rubric...')}
            </span>
          </div>
          <div className="space-y-2">
            <div className="h-3 w-3/4 rounded-[2px] bg-[var(--border-hairline)]/80" />
            <div className="h-3 w-1/2 rounded-[2px] bg-[var(--border-hairline)]/60" />
            <div className="h-12 w-full rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)]/60" />
          </div>
        </div>
      )}

      {/* Calm Muted-Amber Inline Error Banner */}
      {errorMsg && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-[#C89B3C]/60 bg-[#C89B3C]/10 px-3.5 py-2.5 text-xs text-[#8C6514] dark:text-[#E5BD67]"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            disabled={loading}
            onClick={() => void runReview()}
            className="btn-ghost min-h-[36px] border-[#C89B3C]/60 px-2.5 py-1 text-xs text-fg hover:border-[#C89B3C]"
          >
            <RefreshCw className="h-3 w-3" strokeWidth={1.6} />
            <span>{pick(uiLang, 'Ulangi Ulasan', 'Retry Review')}</span>
          </button>
        </div>
      )}

      {/* Review Output */}
      {review && (
        <div className="space-y-4">
          {/* Top Summary Strip */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="eyebrow text-gold">
                  {pick(uiLang, 'Ulasan Esai', 'Essay Review')}
                </span>
                <span className="mono tabular-nums rounded-[2px] border border-line-strong bg-canvas px-2 py-0.5 text-xs font-semibold text-fg">
                  {pick(
                    uiLang,
                    `Skor: ${review.overall_score} / ${review.max_score} poin`,
                    `Score: ${review.overall_score} / ${review.max_score} pts`
                  )}
                </span>
              </div>
              <p className="text-sm leading-relaxed text-fg">{review.overall_summary}</p>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => void runReview()}
              className="btn-ghost min-h-[36px] shrink-0 px-2.5 py-1 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>{pick(uiLang, 'Ulangi Ulasan', 'Retry Review')}</span>
            </button>
          </div>

          {/* Per-Part Feedback Cards */}
          <div className="space-y-3">
            {review.part_reviews.map((pr) => {
              const partMeta = partMetaById.get(pr.part_id);
              const partPrompt = partMeta
                ? resolveLocalizedText(
                    { id: partMeta.prompt_id, en: partMeta.prompt_en },
                    statementLang
                  )
                : '';
              const keyEntry =
                partKeyById.get(pr.part_id) ?? partKeyByLabel.get(pr.part_label.toLowerCase());
              const keyPointsText = keyEntry
                ? resolveLocalizedText(
                    { id: keyEntry.key_points_id, en: keyEntry.key_points_en },
                    statementLang
                  )
                : '';

              return (
                <div
                  key={`${pr.part_id}-${pr.part_label}`}
                  className={`space-y-2.5 rounded-[2px] border p-3.5 text-xs ${getPartAccentClasses(
                    pr.awarded_points,
                    pr.max_points,
                    pr.is_blank
                  )}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="mono tabular-nums font-semibold text-fg">
                      {pick(
                        uiLang,
                        `Bagian ${pr.part_label}) · ${pr.awarded_points} / ${pr.max_points} poin`,
                        `Part ${pr.part_label}) · ${pr.awarded_points} / ${pr.max_points} pts`
                      )}
                    </span>
                    {pr.is_blank && (
                      <span className="mono text-[10px] uppercase tracking-wider text-[#C95B4C]">
                        {pick(uiLang, 'Kosong', 'Blank')}
                      </span>
                    )}
                  </div>

                  {partPrompt && (
                    <div className="text-[11px] text-muted">
                      <MarkdownMath content={partPrompt} className="text-xs [&>p:last-child]:mb-0" />
                    </div>
                  )}

                  {pr.strengths.length > 0 && (
                    <div className="space-y-1">
                      <div className="font-semibold text-[#5F9E6B]">
                        {pick(uiLang, 'Kelebihan', 'Strengths')}
                      </div>
                      <ul className="ml-4 list-disc space-y-0.5 text-fg">
                        {pr.strengths.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {pr.missing_concepts.length > 0 && (
                    <div className="space-y-1">
                      <div className="font-semibold text-[#C95B4C]">
                        {pick(uiLang, 'Konsep Terlewat', 'Missing Concepts')}
                      </div>
                      <ul className="ml-4 list-disc space-y-0.5 text-fg">
                        {pr.missing_concepts.map((m, idx) => (
                          <li key={idx}>{m}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {pr.improvement_tip && (
                    <div className="border-t border-line/60 pt-2 text-fg">
                      <span className="font-semibold text-gold">
                        {pick(uiLang, 'Saran Perbaikan:', 'Improvement Tip:')}{' '}
                      </span>
                      <span>{pr.improvement_tip}</span>
                    </div>
                  )}

                  {/* Per-Part Official Grading Key Points (revealed when comparing) */}
                  {showSolution && keyPointsText && (
                    <div className="mt-2 rounded-[2px] border border-line bg-canvas p-2.5">
                      <div className="mono text-[10px] font-semibold uppercase tracking-wider text-gold">
                        {pick(
                          uiLang,
                          `Poin Kunci Penilaian — Bagian ${pr.part_label})`,
                          `Grading Key Points — Part ${pr.part_label})`
                        )}
                      </div>
                      <MarkdownMath
                        content={keyPointsText}
                        className="mt-1 text-xs [&>p:last-child]:mb-0"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Rubric Breakdown Table */}
          {review.rubric_reviews.length > 0 && (
            <div className="space-y-2 border-t border-line pt-3">
              <div className="eyebrow">
                {pick(uiLang, 'Rincian Rubrik', 'Rubric Breakdown')}
              </div>
              <div className="overflow-x-auto rounded-[2px] border border-line bg-canvas">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-line bg-panel-alt/50 text-[10px] uppercase tracking-wider text-subtle">
                      <th className="px-3 py-2 text-left">
                        {pick(uiLang, 'Kriteria', 'Criterion')}
                      </th>
                      <th className="px-3 py-2 text-left">
                        {pick(uiLang, 'Bagian', 'Part')}
                      </th>
                      <th className="w-24 px-3 py-2 text-right">
                        {pick(uiLang, 'Skor', 'Score')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {review.rubric_reviews.map((rr, idx) => (
                      <tr key={idx} className="border-b border-line/60 last:border-b-0">
                        <td className="px-3 py-2">
                          <div className="font-medium text-fg">{rr.criterion_title}</div>
                          {rr.comment && (
                            <div className="mt-0.5 text-[11px] text-muted">{rr.comment}</div>
                          )}
                        </td>
                        <td className="mono whitespace-nowrap px-3 py-2 text-[11px] text-subtle">
                          {rr.part_label
                            ? pick(uiLang, `Bagian ${rr.part_label})`, `Part ${rr.part_label})`)
                            : pick(uiLang, 'Keseluruhan', 'Overall')}
                        </td>
                        <td className="mono tabular-nums whitespace-nowrap px-3 py-2 text-right font-semibold text-fg">
                          {rr.awarded_points} / {rr.max_points}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Compare with Official Solution Toggle */}
          {(Boolean(editorial?.trim()) || (essayPartKeys && essayPartKeys.length > 0)) && (
            <div className="border-t border-line pt-3">
              <button
                type="button"
                aria-expanded={showSolution}
                onClick={() => setShowSolution((v) => !v)}
                className="btn-ghost min-h-[40px] w-full justify-between px-3 py-2 text-xs sm:w-auto"
              >
                <span className="inline-flex items-center gap-1.5">
                  <BookOpen className="h-3.5 w-3.5 text-gold" strokeWidth={1.6} />
                  <span>
                    {pick(
                      uiLang,
                      'Bandingkan dengan Pembahasan Resmi',
                      'Compare with Official Solution'
                    )}
                  </span>
                </span>
                {showSolution ? (
                  <ChevronDown className="h-3.5 w-3.5 text-gold" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-muted" />
                )}
              </button>

              {showSolution && editorial && (
                <div className="mt-3 rounded-[2px] border border-line bg-canvas p-3.5">
                  <div className="eyebrow mb-2 text-gold">
                    {pick(uiLang, 'Pembahasan Publik', 'Public Editorial')}
                  </div>
                  <MarkdownMath content={editorial} className="text-sm" />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
