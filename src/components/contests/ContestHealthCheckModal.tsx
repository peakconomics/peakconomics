'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, X, XCircle } from 'lucide-react';
import type { HealthCheckItem } from '@/app/api/contests/[id]/health-check/route';
import { pick } from '@/lib/i18n/dictionary';
import type { UiLanguage } from '@/lib/types';

interface HealthCheckResponse {
  ok: boolean;
  checkedAt: string;
  questionCount: number;
  totalWeight: number;
  checks: HealthCheckItem[];
}

export interface ContestHealthCheckModalProps {
  open: boolean;
  contestId: string;
  uiLang: UiLanguage;
  onClose: () => void;
  onEditQuestion?: (problemId: string, isContestOnly: boolean) => void;
}

export function ContestHealthCheckModal({
  open,
  contestId,
  uiLang,
  onClose,
  onEditQuestion,
}: ContestHealthCheckModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<HealthCheckResponse | null>(null);

  const runCheck = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/contests/${encodeURIComponent(contestId)}/health-check`, {
        method: 'GET',
        cache: 'no-store',
      });
      const json = (await res.json().catch(() => ({}))) as HealthCheckResponse & { error?: string };
      if (!res.ok) {
        setError(
          json.error ||
            pick(uiLang, 'Gagal menjalankan cek kesiapan kontes.', 'Failed to run contest health check.')
        );
        return;
      }
      setData(json);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : pick(uiLang, 'Kesalahan jaringan.', 'Network error.')
      );
    } finally {
      setLoading(false);
    }
  }, [contestId, uiLang]);

  useEffect(() => {
    if (!open) return;
    void runCheck();
  }, [open, runCheck]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={pick(uiLang, 'Cek Kesiapan Kontes', 'Contest Health Check')}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-[2px] border border-line-strong bg-panel text-fg">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <p className="mono text-[10px] font-semibold uppercase tracking-[0.12em] text-gold">
              {pick(uiLang, 'Pemeriksaan Pra-Ujian (Admin)', 'Pre-Flight Check (Admin)')}
            </p>
            <h2 className="mt-0.5 font-serif text-lg font-medium text-fg">
              {pick(uiLang, 'Cek Kesiapan Kontes', 'Contest Health Check')}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void runCheck()}
              className="btn-ghost px-2.5 py-1 text-xs disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{pick(uiLang, 'Jalankan Ulang', 'Re-run')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={pick(uiLang, 'Tutup', 'Close')}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[2px] border border-line text-muted hover:text-fg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="peak-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {loading && !data && (
            <div className="rounded-[2px] border border-line bg-canvas px-4 py-8 text-center text-xs text-muted">
              {pick(
                uiLang,
                'Menjalankan 5 pemeriksaan termasuk simulasi serialisasi non-admin…',
                'Running 5 checks including non-admin serialization dry run…'
              )}
            </div>
          )}

          {error && (
            <div className="rounded-[2px] border border-[#C95B4C]/60 bg-[#C95B4C]/10 px-4 py-3 text-xs text-[#C95B4C]">
              {error}
            </div>
          )}

          {data && (
            <>
              <div
                className={`rounded-[2px] border px-4 py-3 text-xs font-medium ${
                  data.ok
                    ? 'border-[#4CA66B]/60 bg-[#4CA66B]/10 text-[#2E7D4F] dark:text-[#7AD49A]'
                    : 'border-[#C95B4C]/60 bg-[#C95B4C]/10 text-[#B24336] dark:text-[#E6887B]'
                }`}
              >
                {data.ok
                  ? pick(
                      uiLang,
                      `Semua pemeriksaan lulus. ${data.questionCount} soal siap diakses peserta non-admin (total bobot ${data.totalWeight}).`,
                      `All checks passed. ${data.questionCount} question(s) ready for non-admin participants (total weight ${data.totalWeight}).`
                    )
                  : pick(
                      uiLang,
                      'Terdapat masalah yang perlu diperbaiki sebelum kontes dibuka untuk peserta.',
                      'Issues detected. Resolve them before opening this contest to participants.'
                    )}
              </div>

              <div className="divide-y divide-line rounded-[2px] border border-line bg-canvas">
                {data.checks.map((check) => (
                  <div key={check.id} className="space-y-2 p-3.5 text-xs">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        {check.passed ? (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#4CA66B]" />
                        ) : (
                          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#C95B4C]" />
                        )}
                        <div>
                          <div className="font-medium text-fg">
                            {uiLang === 'id' ? check.title_id : check.title_en}
                          </div>
                          <div className="mt-0.5 text-muted">
                            {uiLang === 'id' ? check.summary_id : check.summary_en}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`mono shrink-0 rounded-[2px] border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          check.passed
                            ? 'border-[#4CA66B]/60 bg-[#4CA66B]/10 text-[#2E7D4F] dark:text-[#7AD49A]'
                            : 'border-[#C95B4C]/60 bg-[#C95B4C]/10 text-[#B24336] dark:text-[#E6887B]'
                        }`}
                      >
                        {check.passed
                          ? pick(uiLang, 'Lulus', 'Pass')
                          : pick(uiLang, 'Gagal', 'Fail')}
                      </span>
                    </div>

                    {check.issues.length > 0 && (
                      <ul className="ml-6 space-y-1.5 border-l border-[#C95B4C]/40 pl-3">
                        {check.issues.map((issue, idx) => (
                          <li key={idx} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg">
                            <span>{uiLang === 'id' ? issue.message_id : issue.message_en}</span>
                            {issue.questionId && onEditQuestion && (
                              <button
                                type="button"
                                onClick={() => onEditQuestion(issue.questionId!, issue.isContestOnly)}
                                className="mono shrink-0 text-[10px] font-medium text-gold underline underline-offset-2 hover:opacity-80"
                              >
                                {pick(uiLang, `Perbaiki Soal #${issue.questionNumber ?? ''}`, `Edit Q#${issue.questionNumber ?? ''}`)}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="flex shrink-0 justify-end border-t border-line px-5 py-3">
          <button type="button" onClick={onClose} className="btn-ghost text-xs">
            {pick(uiLang, 'Tutup', 'Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
