'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { pick } from '@/lib/i18n/dictionary';
import type { UiLanguage } from '@/lib/types';
import type { ContestDeleteSummary } from '@/app/api/contests/[id]/delete-summary/route';

export interface DeleteContestTarget {
  id: string;
  slug: string;
  title_id: string;
  title_en: string;
}

export interface DeleteContestModalProps {
  open: boolean;
  contest: DeleteContestTarget | null;
  uiLang: UiLanguage;
  onClose: () => void;
  onDeleted: (result: {
    deletedId: string;
    slug: string;
    deletedPrivateProblemCount: number;
    removedMediaCount: number;
  }) => void;
}

export function DeleteContestModal({
  open,
  contest,
  uiLang,
  onClose,
  onDeleted,
}: DeleteContestModalProps) {
  const [mounted, setMounted] = useState(false);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summary, setSummary] = useState<ContestDeleteSummary | null>(null);
  const [summaryErr, setSummaryErr] = useState<string | null>(null);
  const [confirmSlug, setConfirmSlug] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open || !contest) {
      setConfirmSlug('');
      setDeleteErr(null);
      setSummaryErr(null);
      setSummary(null);
      return;
    }

    let active = true;
    setLoadingSummary(true);
    setSummaryErr(null);
    setDeleteErr(null);
    setConfirmSlug('');

    fetch(`/api/contests/${encodeURIComponent(contest.id)}/delete-summary`)
      .then(async (res) => {
        const json = (await res.json()) as ContestDeleteSummary & { error?: string };
        if (!res.ok) {
          throw new Error(
            json.error ||
              pick(
                uiLang,
                'Gagal memuat ringkasan dampak penghapusan kontes.',
                'Failed to load contest deletion summary.'
              )
          );
        }
        if (active) setSummary(json);
      })
      .catch((err) => {
        if (active) {
          setSummaryErr(err instanceof Error ? err.message : 'Failed to load summary.');
        }
      })
      .finally(() => {
        if (active) setLoadingSummary(false);
      });

    return () => {
      active = false;
    };
  }, [open, contest, uiLang]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, deleting, onClose]);

  if (!open || !mounted || !contest) return null;

  const expectedSlug = summary?.slug || contest.slug;
  const displayTitle =
    uiLang === 'id'
      ? summary?.title_id || contest.title_id || contest.title_en
      : summary?.title_en || contest.title_en || contest.title_id;
  const slugMatches = confirmSlug.trim() === expectedSlug && expectedSlug.length > 0;

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slugMatches || deleting) return;

    setDeleting(true);
    setDeleteErr(null);
    try {
      const res = await fetch(`/api/contests/${encodeURIComponent(contest.id)}`, {
        method: 'DELETE',
      });
      const json = (await res.json()) as {
        deletedId?: string;
        slug?: string;
        deletedPrivateProblemCount?: number;
        removedMediaCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setDeleteErr(
          json.error ||
            pick(uiLang, 'Gagal menghapus kontes.', 'Failed to delete contest.')
        );
        return;
      }

      invalidateCachePrefix('contests:');
      invalidateCachePrefix('problems:');
      invalidateCachePrefix('rankings:');

      onDeleted({
        deletedId: json.deletedId ?? contest.id,
        slug: json.slug ?? expectedSlug,
        deletedPrivateProblemCount: json.deletedPrivateProblemCount ?? 0,
        removedMediaCount: json.removedMediaCount ?? 0,
      });
      onClose();
    } catch (err) {
      setDeleteErr(
        err instanceof Error
          ? err.message
          : pick(uiLang, 'Terjadi kesalahan jaringan.', 'Network error.')
      );
    } finally {
      setDeleting(false);
    }
  };

  const modal = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !deleting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-contest-title"
        className="w-full max-w-lg rounded-[2px] border border-line-strong bg-canvas shadow-none"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line bg-panel px-5 py-4">
          <div className="min-w-0">
            <div className="mono flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#C95B4C]">
              <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>{pick(uiLang, 'TINDAKAN ADMIN BERISIKO', 'DESTRUCTIVE ADMIN ACTION')}</span>
            </div>
            <h2
              id="delete-contest-title"
              className="mt-1 font-serif text-xl font-medium text-fg"
            >
              {pick(uiLang, 'Hapus Kontes Permanen', 'Delete Contest Permanently')}
            </h2>
          </div>
          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            aria-label={pick(uiLang, 'Tutup', 'Close')}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[2px] border border-line text-muted hover:border-line-strong hover:text-fg disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleConfirmDelete} className="space-y-4 px-5 py-4 text-sm">
          <div className="rounded-[2px] border border-line bg-panel/60 px-3.5 py-2.5">
            <div className="font-serif text-base font-medium text-fg">{displayTitle}</div>
            <div className="mono mt-0.5 text-xs text-subtle">{expectedSlug}</div>
          </div>

          {/* Impact Summary */}
          {loadingSummary ? (
            <div className="space-y-2 rounded-[2px] border border-line bg-panel/40 p-3.5">
              <div className="h-3.5 w-2/3 bg-panel-alt" />
              <div className="h-3.5 w-1/2 bg-panel-alt" />
              <div className="h-3.5 w-3/4 bg-panel-alt" />
            </div>
          ) : summaryErr ? (
            <div
              role="alert"
              className="rounded-[2px] border border-[#C95B4C] bg-[#C95B4C]/10 px-3.5 py-2.5 text-xs text-[#C95B4C]"
            >
              {summaryErr}
            </div>
          ) : summary ? (
            <div className="space-y-2.5">
              <div className="rounded-[2px] border border-line bg-panel/40 p-3.5">
                <div className="mono mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  {pick(uiLang, 'Ringkasan Dampak Penghapusan', 'Deletion Impact Summary')}
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2 border-b border-line/60 pb-1.5">
                    <dt className="text-muted">{pick(uiLang, 'Peserta', 'Participants')}</dt>
                    <dd className="mono tabular-nums font-semibold text-fg">
                      {summary.participant_count}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-b border-line/60 pb-1.5">
                    <dt className="text-muted">{pick(uiLang, 'Submisi kontes', 'Submissions')}</dt>
                    <dd className="mono tabular-nums font-semibold text-fg">
                      {summary.submission_count}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <dt className="text-muted">
                      {pick(uiLang, 'Soal privat (dihapus)', 'Private questions (deleted)')}
                    </dt>
                    <dd className="mono tabular-nums font-semibold text-[#C95B4C]">
                      {summary.private_question_count}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <dt className="text-muted">
                      {pick(uiLang, 'Soal arsip (aman)', 'Public archive (kept)')}
                    </dt>
                    <dd className="mono tabular-nums font-semibold text-ac">
                      {summary.linked_public_question_count}
                    </dd>
                  </div>
                </dl>
                <p className="mt-2.5 border-t border-line/60 pt-2 text-[11px] leading-relaxed text-muted">
                  {pick(
                    uiLang,
                    'Semua data peserta, submisi, log proctoring, dan soal khusus kontes (CNT-) akan dihapus permanen. Soal arsip publik (PKO- / PKC-) tidak akan terhapus.',
                    'All participant rows, contest submissions, proctoring logs, and private contest-only (CNT-) questions will be permanently removed. Public archive problems (PKO- / PKC-) are never deleted.'
                  )}
                </p>
              </div>

              {summary.has_finalized_ratings && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-[2px] border border-gold/60 bg-gold/10 px-3.5 py-2.5 text-xs leading-relaxed text-fg"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-gold" strokeWidth={1.75} />
                  <span>
                    {pick(
                      uiLang,
                      'Kontes ini telah mencatat rating Elo. Menghapusnya akan menghapus halaman kontes dan klasemen, sementara riwayat rating historis pada profil pengguna tetap dipertahankan.',
                      'This contest has already recorded Elo ratings. Deleting it removes the contest page and standings, while preserving historical rating entries on user profiles.'
                    )}
                  </span>
                </div>
              )}
            </div>
          ) : null}

          {/* Two-step slug confirmation input */}
          <div className="space-y-1.5">
            <label htmlFor="confirm-contest-slug" className="block text-xs text-muted">
              {pick(
                uiLang,
                'Ketik slug kontes di bawah ini untuk mengonfirmasi penghapusan permanen:',
                'Type the exact contest slug below to confirm permanent deletion:'
              )}{' '}
              <code className="mono rounded-[2px] border border-line bg-panel px-1.5 py-0.5 font-semibold text-fg">
                {expectedSlug}
              </code>
            </label>
            <input
              id="confirm-contest-slug"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={confirmSlug}
              onChange={(e) => setConfirmSlug(e.target.value)}
              placeholder={expectedSlug}
              disabled={deleting}
              className="input mono text-base md:text-sm"
            />
          </div>

          {deleteErr && (
            <div
              role="alert"
              className="rounded-[2px] border border-[#C95B4C] bg-[#C95B4C]/10 px-3.5 py-2.5 text-xs text-[#C95B4C]"
            >
              {deleteErr}
            </div>
          )}

          {/* Footer actions */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
            <button
              type="button"
              disabled={deleting}
              onClick={onClose}
              className="btn-ghost min-h-[44px] px-4 text-xs"
            >
              {pick(uiLang, 'Batal', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={!slugMatches || deleting || loadingSummary || Boolean(summaryErr)}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[2px] border border-[#C95B4C] bg-[#C95B4C] px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>
                {deleting
                  ? pick(uiLang, 'Menghapus…', 'Deleting…')
                  : pick(uiLang, 'Hapus Kontes Permanen', 'Delete Contest Permanently')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
