'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Flag, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import {
  PROBLEM_REPORT_CATEGORIES,
  REPORT_DETAILS_MAX,
  REPORT_DETAILS_MIN,
  reportCategoryLabel,
  type ProblemReportCategory,
} from '@/lib/problem-reports';
import type { UiLanguage } from '@/lib/types';
import { GoogleButton } from '@/components/ui/Primitives';

export interface ReportProblemModalProps {
  open: boolean;
  problemId: string;
  problemCode: string;
  uiLang: UiLanguage;
  onClose: () => void;
  onSubmitted: () => void;
}

export function ReportProblemModal({
  open,
  problemId,
  problemCode,
  uiLang,
  onClose,
  onSubmitted,
}: ReportProblemModalProps) {
  const [mounted, setMounted] = useState(false);
  const [category, setCategory] = useState<ProblemReportCategory>('typo_or_clarity');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  if (!open || !mounted) return null;

  const trimmedLen = details.trim().length;
  const canSubmit =
    !submitting &&
    trimmedLen >= REPORT_DETAILS_MIN &&
    trimmedLen <= REPORT_DETAILS_MAX;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/problems/${encodeURIComponent(problemId)}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          details: details.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message_en?: string;
        message_id?: string;
      };

      if (!res.ok) {
        setErrorMsg(
          (uiLang === 'id' ? data.message_id : data.message_en) ||
            data.error ||
            pick(uiLang, 'Gagal mengirim laporan. Coba lagi.', 'Failed to submit report. Please try again.')
        );
        return;
      }

      setDetails('');
      setCategory('typo_or_clarity');
      onSubmitted();
      onClose();
    } catch {
      setErrorMsg(
        pick(uiLang, 'Terjadi kesalahan jaringan. Coba lagi.', 'Network error. Please try again.')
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
        aria-labelledby="report-problem-modal-title"
        className="w-full max-w-lg rounded-[2px] border border-line-strong bg-[var(--bg-surface)] text-fg"
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <Flag className="h-4 w-4 shrink-0 text-gold" strokeWidth={1.5} />
            <h2
              id="report-problem-modal-title"
              className="truncate font-serif text-lg font-medium text-fg"
            >
              {pick(uiLang, 'Laporkan Masalah Soal', 'Report Problem Issue')}
            </h2>
            <span className="mono shrink-0 rounded-[2px] border border-line bg-canvas px-1.5 py-0.5 text-[11px] font-semibold text-gold">
              {problemCode}
            </span>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label={pick(uiLang, 'Tutup', 'Close')}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-fg"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          <fieldset className="space-y-2 border-0 p-0">
            <legend className="label">
              {pick(uiLang, 'Kategori Masalah', 'Issue Category')}
            </legend>
            <div className="space-y-2">
              {PROBLEM_REPORT_CATEGORIES.map((cat) => (
                <label
                  key={cat}
                  className={`flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-[2px] border px-3 py-2 text-xs transition-colors ${
                    category === cat
                      ? 'border-gold bg-gold/10 text-fg'
                      : 'border-line bg-canvas/50 text-muted hover:border-line-strong hover:text-fg'
                  }`}
                >
                  <input
                    type="radio"
                    name="report-category"
                    value={cat}
                    checked={category === cat}
                    disabled={submitting}
                    onChange={() => setCategory(cat)}
                    className="h-3.5 w-3.5 shrink-0 accent-[#29371F]"
                  />
                  <span className="font-medium text-fg">
                    {reportCategoryLabel(cat, uiLang)}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="space-y-1.5">
            <label htmlFor="report-problem-details" className="label">
              {pick(uiLang, 'Detail Masalah', 'Issue Details')}
            </label>
            <textarea
              id="report-problem-details"
              value={details}
              disabled={submitting}
              maxLength={REPORT_DETAILS_MAX}
              onChange={(e) => setDetails(e.target.value)}
              placeholder={pick(
                uiLang,
                'Jelaskan kesalahan ketik, masalah rumus, atau perbedaan kunci jawaban (10 hingga 500 karakter)...',
                'Describe the exact typo, formula issue, or reasoning discrepancy (10 to 500 characters)...'
              )}
              className="input min-h-[110px] w-full text-base leading-relaxed md:text-sm"
            />
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className={trimmedLen < REPORT_DETAILS_MIN ? 'text-muted' : 'text-ac'}>
                {trimmedLen < REPORT_DETAILS_MIN
                  ? pick(uiLang, 'Minimal 10 karakter', 'Minimum 10 characters')
                  : pick(uiLang, 'Siap dikirim', 'Ready to submit')}
              </span>
              <span className="mono tabular-nums text-subtle">
                {trimmedLen} / {REPORT_DETAILS_MAX}
              </span>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-[2px] border border-[#C95B4C]/60 bg-[#C95B4C]/10 px-3 py-2 text-xs text-[#C95B4C]"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="btn-ghost min-h-[36px] px-3.5 py-1.5 text-xs"
            >
              {pick(uiLang, 'Batal', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="btn-gold min-h-[36px] px-4 py-1.5 text-xs"
            >
              {submitting
                ? pick(uiLang, 'Mengirim...', 'Submitting...')
                : pick(uiLang, 'Kirim Laporan', 'Submit Report')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}

interface ReportProblemButtonProps {
  problemId: string;
  problemCode: string;
  /** Optional pre-checked open report state from parent load to avoid extra query. */
  initialHasOpenReport?: boolean;
  /** When false, checks `problem_reports` client-side on mount for authenticated users. */
  skipInitialFetch?: boolean;
  nextPath?: string;
  onReportSubmitted?: () => void;
}

export function ReportProblemButton({
  problemId,
  problemCode,
  initialHasOpenReport = false,
  skipInitialFetch = false,
  nextPath,
  onReportSubmitted,
}: ReportProblemButtonProps) {
  const { supabase, user, status, uiLang } = useAuth();
  const [hasOpenReport, setHasOpenReport] = useState(initialHasOpenReport);
  const [modalOpen, setModalOpen] = useState(false);
  const [guestPromptOpen, setGuestPromptOpen] = useState(false);
  const [confirmBanner, setConfirmBanner] = useState(false);

  useEffect(() => {
    setHasOpenReport(initialHasOpenReport);
  }, [initialHasOpenReport, problemId]);

  useEffect(() => {
    setGuestPromptOpen(false);
    setConfirmBanner(false);
  }, [problemId]);

  useEffect(() => {
    if (skipInitialFetch || !supabase || !user || !problemId) return;
    let active = true;
    supabase
      .from('problem_reports')
      .select('id')
      .eq('problem_id', problemId)
      .eq('reporter_id', user.id)
      .eq('status', 'open')
      .maybeSingle()
      .then(({ data, error }) => {
        if (active && !error && data) {
          setHasOpenReport(true);
        }
      });
    return () => {
      active = false;
    };
  }, [skipInitialFetch, supabase, user?.id, problemId]);

  return (
    <div className="inline-flex flex-col items-start gap-2">
      <button
        type="button"
        disabled={hasOpenReport}
        onClick={() => {
          if (status !== 'authed' || !user) {
            setGuestPromptOpen((v) => !v);
            return;
          }
          setModalOpen(true);
        }}
        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-xs font-medium transition-colors ${
          hasOpenReport
            ? 'cursor-not-allowed border-line bg-panel/60 text-subtle opacity-75'
            : 'border-line text-muted hover:border-line-strong hover:text-fg'
        }`}
      >
        <Flag className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
        <span>
          {hasOpenReport
            ? pick(uiLang, 'Sudah Dilaporkan', 'Reported')
            : pick(uiLang, 'Laporkan Soal', 'Report Issue')}
        </span>
      </button>

      {guestPromptOpen && status !== 'authed' && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2.5 rounded-[2px] border border-line border-l-2 border-l-gold bg-panel px-3 py-2 text-xs text-fg"
        >
          <span>
            {pick(
              uiLang,
              'Masuk dengan Google untuk melaporkan soal.',
              'Sign in with Google to report an issue.'
            )}
          </span>
          <GoogleButton next={nextPath ?? `/problems/${problemCode}`} />
        </div>
      )}

      {confirmBanner && (
        <div
          role="status"
          className="rounded-[2px] border border-[#5F9E6B]/60 bg-[#5F9E6B]/10 px-3 py-1.5 text-xs text-[#5F9E6B]"
        >
          {pick(
            uiLang,
            'Laporan terkirim. Admin akan meninjaunya.',
            'Report submitted. An admin will review it.'
          )}
        </div>
      )}

      <ReportProblemModal
        open={modalOpen}
        problemId={problemId}
        problemCode={problemCode}
        uiLang={uiLang}
        onClose={() => setModalOpen(false)}
        onSubmitted={() => {
          setHasOpenReport(true);
          setConfirmBanner(true);
          onReportSubmitted?.();
        }}
      />
    </div>
  );
}
