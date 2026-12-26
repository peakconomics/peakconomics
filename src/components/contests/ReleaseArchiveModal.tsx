'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Globe, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { formatDateTimeWithZone } from '@/lib/contest-qol';
import type { ArchiveReleaseTier } from '@/lib/contest-release';
import { pick, t } from '@/lib/i18n/dictionary';
import type { UiLanguage } from '@/lib/types';

export interface ReleaseArchiveModalProps {
  open: boolean;
  mode: 'release' | 'unrelease';
  contestId: string;
  endsAt: string;
  isActiveContest: boolean;
  contestOriginCount: number;
  linkedPublicCount: number;
  busy: boolean;
  error: string | null;
  uiLang: UiLanguage;
  onCancel: () => void;
  onConfirmRelease: (tier: ArchiveReleaseTier, confirmEarlyRelease: boolean) => void;
  onConfirmUnrelease: () => void;
}

export function ReleaseArchiveModal({
  open,
  mode,
  endsAt,
  isActiveContest,
  contestOriginCount,
  linkedPublicCount,
  busy,
  error,
  uiLang,
  onCancel,
  onConfirmRelease,
  onConfirmUnrelease,
}: ReleaseArchiveModalProps) {
  const [tier, setTier] = useState<ArchiveReleaseTier>('official');
  const [earlyConfirmed, setEarlyConfirmed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTier('official');
    setEarlyConfirmed(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const formattedEndsAt = formatDateTimeWithZone(endsAt, uiLang);
  const canSubmitRelease = !busy && (!isActiveContest || earlyConfirmed);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={
        mode === 'release'
          ? t(uiLang, 'contest_release_modal_title')
          : t(uiLang, 'contest_unrelease_modal_title')
      }
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-sm border border-[var(--border-strong)] bg-[var(--surface-card)] text-fg">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
          <div className="flex items-center gap-2">
            {mode === 'release' ? (
              <Globe className="h-4 w-4 text-[var(--accent-primary)]" strokeWidth={1.7} />
            ) : (
              <RotateCcw className="h-4 w-4 text-[#C95B4C]" strokeWidth={1.7} />
            )}
            <h2 className="font-serif text-lg font-medium text-fg">
              {mode === 'release'
                ? t(uiLang, 'contest_release_modal_title')
                : t(uiLang, 'contest_unrelease_modal_title')}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label={pick(uiLang, 'Tutup', 'Close')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-[var(--border-hairline)] text-muted hover:text-fg disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="peak-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {mode === 'release' ? (
            <>
              <div className="space-y-2 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-3.5">
                <p className="font-medium text-fg">
                  {t(uiLang, 'contest_release_what_happens')}
                </p>
                <ol className="list-decimal space-y-2 pl-4 leading-relaxed text-muted">
                  <li>
                    {pick(
                      uiLang,
                      `${contestOriginCount} soal khusus kontes (CNT-) akan tampil di arsip publik /problems sehingga siapa pun dapat berlatih dan memperoleh rating Kasual.`,
                      `${contestOriginCount} private contest questions (CNT-) become visible in the public /problems archive for everyone to practice and earn Casual rating.`
                    )}
                  </li>
                  <li>
                    {pick(
                      uiLang,
                      'Klasemen kontes (KLASEMEN), jawaban peserta, dan Elo Kompetitif yang sudah ada tidak berubah atau terhapus.',
                      'Existing contest standings (KLASEMEN), submitted answers, and Competitive Elo are not altered or deleted.'
                    )}
                  </li>
                  <li>
                    {pick(
                      uiLang,
                      'Anda dapat menyembunyikannya kembali kapan saja melalui tombol Tarik dari Arsip tanpa menghilangkan riwayat kontes.',
                      'You can hide them again anytime using Unrelease from Archive without losing contest records.'
                    )}
                  </li>
                </ol>
                {linkedPublicCount > 0 && (
                  <p className="border-t border-[var(--border-hairline)] pt-2 text-[11px] text-subtle">
                    {pick(
                      uiLang,
                      `${linkedPublicCount} soal publik tertaut tidak berubah.`,
                      `${linkedPublicCount} linked public problems remain unchanged.`
                    )}
                  </p>
                )}
              </div>

              {/* Target Archive Tier Radio Selector */}
              <div className="space-y-2">
                <span className="mono block text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                  {t(uiLang, 'contest_release_tier_label')}
                </span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label
                    className={`flex cursor-pointer items-start gap-2.5 rounded-sm border p-3 transition-colors ${
                      tier === 'official'
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-gold-soft)]'
                        : 'border-[var(--border-hairline)] bg-[var(--surface-canvas)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="release-archive-tier"
                      value="official"
                      checked={tier === 'official'}
                      onChange={() => setTier('official')}
                      className="mt-0.5 accent-[var(--accent-primary)]"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 font-medium text-fg">
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.7} />
                        <span>{t(uiLang, 'contest_release_tier_official')}</span>
                      </div>
                      <p className="text-[11px] leading-snug text-muted">
                        {t(uiLang, 'contest_release_tier_official_desc')}
                      </p>
                    </div>
                  </label>

                  <label
                    className={`flex cursor-pointer items-start gap-2.5 rounded-sm border p-3 transition-colors ${
                      tier === 'community'
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-gold-soft)]'
                        : 'border-[var(--border-hairline)] bg-[var(--surface-canvas)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="release-archive-tier"
                      value="community"
                      checked={tier === 'community'}
                      onChange={() => setTier('community')}
                      className="mt-0.5 accent-[var(--accent-primary)]"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-medium text-fg">
                        {t(uiLang, 'contest_release_tier_community')}
                      </div>
                      <p className="text-[11px] leading-snug text-muted">
                        {t(uiLang, 'contest_release_tier_community_desc')}
                      </p>
                    </div>
                  </label>
                </div>
              </div>

              {/* Active-Contest Early-Release Guard */}
              {isActiveContest && (
                <div className="space-y-3 rounded-sm border border-[#C95B4C] bg-[#C95B4C]/10 p-3.5">
                  <div className="flex items-start gap-2 text-[#B24336] dark:text-[#E6887B]">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
                    <p className="leading-relaxed">
                      {pick(
                        uiLang,
                        `Peringatan: Kontes ini masih berlangsung hingga ${formattedEndsAt}. Merilis soal sekarang akan membuat soal dan kunci jawaban terlihat di arsip publik sementara peserta lain masih bisa mengikuti ujian.`,
                        `Warning: This contest is still active until ${formattedEndsAt}. Releasing now exposes questions and answer keys in the public archive while others can still compete.`
                      )}
                    </p>
                  </div>
                  <label className="flex cursor-pointer items-start gap-2 text-xs font-medium text-fg">
                    <input
                      type="checkbox"
                      checked={earlyConfirmed}
                      onChange={(e) => setEarlyConfirmed(e.target.checked)}
                      className="mt-0.5 accent-[#C95B4C]"
                    />
                    <span>{t(uiLang, 'contest_release_early_checkbox')}</span>
                  </label>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-2.5 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-4 leading-relaxed text-muted">
              <p className="text-fg">
                {pick(
                  uiLang,
                  `${contestOriginCount} soal asal kontes akan disembunyikan kembali dari halaman Arsip Soal publik (/problems) dan dikembalikan menjadi soal privat khusus kontes.`,
                  `${contestOriginCount} contest-origin question(s) will be hidden from the public Problems archive (/problems) again and restored to private contest-only visibility.`
                )}
              </p>
              {linkedPublicCount > 0 && (
                <p>
                  {pick(
                    uiLang,
                    `${linkedPublicCount} soal publik tertaut (PKO-/PKC-) tetap tampil di arsip dan tidak terpengaruh.`,
                    `${linkedPublicCount} linked public problem(s) (PKO-/PKC-) remain untouched in the archive.`
                  )}
                </p>
              )}
              <p>
                {pick(
                  uiLang,
                  'Klasemen kontes (KLASEMEN), jawaban peserta, dan riwayat Elo Kompetitif tidak akan terhapus.',
                  'Contest standings (KLASEMEN), submitted answers, and Competitive Elo history remain completely intact.'
                )}
              </p>
            </div>
          )}

          {error && (
            <div role="alert" className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-xs text-wa">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-hairline)] px-5 py-3.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="btn-ghost text-xs"
          >
            {t(uiLang, 'cancel')}
          </button>
          {mode === 'release' ? (
            <button
              type="button"
              disabled={!canSubmitRelease}
              onClick={() => onConfirmRelease(tier, isActiveContest && earlyConfirmed)}
              className={
                isActiveContest
                  ? 'inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border border-[#C95B4C] bg-[#C95B4C] px-3.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40'
                  : 'btn-gold text-xs disabled:opacity-40'
              }
            >
              {busy
                ? pick(uiLang, 'Merilis…', 'Releasing…')
                : t(uiLang, 'contest_release_btn')}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={onConfirmUnrelease}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border border-[#C95B4C] bg-[#C95B4C] px-3.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {busy
                ? pick(uiLang, 'Menarik…', 'Withdrawing…')
                : t(uiLang, 'contest_unrelease_btn')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
