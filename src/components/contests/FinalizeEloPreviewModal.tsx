'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Calculator, RefreshCw, X } from 'lucide-react';
import { formatDateTimeWithZone } from '@/lib/contest-qol';
import { pick, t } from '@/lib/i18n/dictionary';
import type { ContestScheduleMode, UiLanguage } from '@/lib/types';

interface EloPreviewPayload {
  contestMode: ContestScheduleMode;
  isRated: boolean;
  finalized: boolean;
  endsAt: string;
  isActiveWindow: boolean;
  totalParticipants: number;
  unfinalizedParticipants: number;
  pendingUngradedEssays: number;
  canFinalize: boolean;
  blockReason: 'unrated' | 'pending_essays' | 'no_unfinalized' | null;
}

export interface FinalizeEloPreviewModalProps {
  open: boolean;
  contestId: string;
  finalizing: boolean;
  uiLang: UiLanguage;
  onClose: () => void;
  onConfirmFinalize: (forceRecalculate: boolean) => void;
}

export function FinalizeEloPreviewModal({
  open,
  contestId,
  finalizing,
  uiLang,
  onClose,
  onConfirmFinalize,
}: FinalizeEloPreviewModalProps) {
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<EloPreviewPayload | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setErr(null);
    fetch(`/api/contests/${encodeURIComponent(contestId)}/elo-preview`, {
      method: 'GET',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error || `HTTP ${res.status}`);
        }
        return (await res.json()) as EloPreviewPayload;
      })
      .then((json) => {
        if (active) setPreview(json);
      })
      .catch((e) => {
        if (active) setErr(e instanceof Error ? e.message : 'Failed to load Elo preview.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !finalizing) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      active = false;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, contestId, finalizing, onClose]);

  if (!open) return null;

  const canFinalizeNow = Boolean(preview && preview.canFinalize && !finalizing);
  const canRecalculate = Boolean(
    preview &&
      preview.isRated &&
      preview.pendingUngradedEssays === 0 &&
      preview.totalParticipants > 0 &&
      preview.unfinalizedParticipants === 0 &&
      !finalizing
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t(uiLang, 'contest_elo_preview_title')}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-md flex-col rounded-sm border border-[var(--border-strong)] bg-[var(--surface-card)] text-fg">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Calculator className="h-4 w-4 text-[var(--accent-primary)]" strokeWidth={1.7} />
            <h2 className="font-serif text-lg font-medium text-fg">
              {t(uiLang, 'contest_elo_preview_title')}
            </h2>
          </div>
          <button
            type="button"
            disabled={finalizing}
            onClick={onClose}
            aria-label={pick(uiLang, 'Tutup', 'Close')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-[var(--border-hairline)] text-muted hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="peak-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {loading ? (
            <p className="py-6 text-center text-muted">
              {pick(uiLang, 'Memuat pratinjau Elo…', 'Loading Elo dry-run preview…')}
            </p>
          ) : err ? (
            <div role="alert" className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-wa">
              {err}
            </div>
          ) : preview ? (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-3">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {pick(uiLang, 'Mode Kontes', 'Contest Mode')}
                  </div>
                  <div className="mt-1 font-medium text-fg">
                    {preview.contestMode === 'open_window'
                      ? pick(uiLang, 'Jendela Terbuka', 'Open Window')
                      : pick(uiLang, 'Serentak', 'Synchronized')}
                  </div>
                </div>

                <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-3">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {pick(uiLang, 'Status Rating', 'Rating Status')}
                  </div>
                  <div className="mt-1 font-medium text-fg">
                    {preview.isRated
                      ? pick(uiLang, 'Dinilai (Rated)', 'Rated')
                      : pick(uiLang, 'Tidak Dinilai', 'Unrated')}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-2.5">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {pick(uiLang, 'Total Peserta', 'Total')}
                  </div>
                  <div className="mono mt-0.5 text-lg font-semibold text-fg tabular-nums">
                    {preview.totalParticipants}
                  </div>
                </div>

                <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-2.5">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {pick(uiLang, 'Belum Final', 'Unfinalized')}
                  </div>
                  <div className="mono mt-0.5 text-lg font-semibold text-gold tabular-nums">
                    {preview.unfinalizedParticipants}
                  </div>
                </div>

                <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-2.5">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {pick(uiLang, 'Esai Tertunda', 'Pending Essays')}
                  </div>
                  <div
                    className={`mono mt-0.5 text-lg font-semibold tabular-nums ${
                      preview.pendingUngradedEssays > 0 ? 'text-wa' : 'text-fg'
                    }`}
                  >
                    {preview.pendingUngradedEssays}
                  </div>
                </div>
              </div>

              {preview.contestMode === 'synchronized' && preview.isActiveWindow && (
                <div className="flex items-start gap-2 rounded-sm border border-[#C89B3C]/60 bg-[#C89B3C]/10 p-3 text-fg">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
                  <span>
                    {pick(
                      uiLang,
                      `Kontes serentak masih aktif hingga ${formatDateTimeWithZone(preview.endsAt, uiLang)}. Finalisasi penuh disarankan setelah kontes berakhir.`,
                      `This Synchronized contest is still active until ${formatDateTimeWithZone(preview.endsAt, uiLang)}. Finalizing is recommended once the window closes.`
                    )}
                  </span>
                </div>
              )}

              {preview.blockReason === 'unrated' && (
                <div className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-wa">
                  {pick(
                    uiLang,
                    'Kontes ini berstatus Tidak Dinilai (Unrated). Aktifkan status Dinilai di Pengaturan jika ingin memfinalisasi Elo.',
                    'This contest is marked Unrated. Enable Rated in Settings before finalizing Elo.'
                  )}
                </div>
              )}

              {preview.blockReason === 'pending_essays' && (
                <div className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-wa">
                  {pick(
                    uiLang,
                    `Terdapat ${preview.pendingUngradedEssays} jawaban esai yang belum dinilai. Selesaikan penilaian esai sebelum memfinalisasi Elo.`,
                    `${preview.pendingUngradedEssays} essay submission(s) are still ungraded. Grade all pending essays before finalizing Elo.`
                  )}
                </div>
              )}

              {preview.blockReason === 'no_unfinalized' && (
                <div className="border-l-2 border-[var(--accent-primary)] bg-[var(--accent-gold-soft)] px-3 py-2 text-fg">
                  {preview.totalParticipants === 0
                    ? pick(
                        uiLang,
                        'Belum ada peserta yang menyelesaikan ujian ini.',
                        'No participants have finished this contest yet.'
                      )
                    : pick(
                        uiLang,
                        'Seluruh peserta yang selesai sudah memiliki Elo yang difinalisasi.',
                        'All finished participants already have finalized Elo records.'
                      )}
                </div>
              )}

              <p className="leading-relaxed text-muted">
                {t(uiLang, 'contest_elo_hybrid_note')}
              </p>
            </>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-hairline)] px-5 py-3.5">
          <button
            type="button"
            disabled={finalizing}
            onClick={onClose}
            className="btn-ghost text-xs"
          >
            {t(uiLang, 'cancel')}
          </button>

          {canRecalculate && (
            <button
              type="button"
              disabled={finalizing}
              onClick={() => onConfirmFinalize(true)}
              className="btn-ghost border-[var(--accent-primary)]/60 text-xs text-gold hover:bg-gold/10"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{pick(uiLang, 'Hitung Ulang Elo', 'Recalculate Elo')}</span>
            </button>
          )}

          <button
            type="button"
            disabled={!canFinalizeNow}
            onClick={() => onConfirmFinalize(false)}
            className="btn-gold text-xs disabled:opacity-40"
          >
            {finalizing
              ? pick(uiLang, 'Memproses Elo…', 'Finalizing Elo…')
              : t(uiLang, 'contest_elo_finalize_now')}
          </button>
        </div>
      </div>
    </div>
  );
}
