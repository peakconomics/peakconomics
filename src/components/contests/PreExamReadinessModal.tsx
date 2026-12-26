'use client';

import React, { useEffect, useState } from 'react';
import { Clock, FileText, Maximize2, Play, Shield, Wifi, WifiOff, X } from 'lucide-react';
import { pick } from '@/lib/i18n/dictionary';
import type { ContestScheduleMode, UiLanguage } from '@/lib/types';

export interface PreExamReadinessModalProps {
  open: boolean;
  contestTitle: string;
  durationMinutes: number;
  questionCount: number;
  scheduleMode: ContestScheduleMode;
  tabLockEnabled: boolean;
  maxViolations: number;
  starting: boolean;
  uiLang: UiLanguage;
  onCancel: () => void;
  onConfirm: () => void;
}

export function PreExamReadinessModal({
  open,
  contestTitle,
  durationMinutes,
  questionCount,
  scheduleMode,
  tabLockEnabled,
  maxViolations,
  starting,
  uiLang,
  onCancel,
  onConfirm,
}: PreExamReadinessModalProps) {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    setIsOnline(navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !starting) {
        onCancel();
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, starting, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={pick(uiLang, 'Konfirmasi Kesiapan Ujian', 'Exam Readiness Confirmation')}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
    >
      <div className="w-full max-w-md rounded-sm border border-[var(--border-strong)] bg-[var(--surface-card)] text-fg">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
          <div className="min-w-0">
            <p className="mono text-[10px] uppercase tracking-[0.14em] text-[var(--accent-primary)]">
              {pick(uiLang, 'Pemeriksaan Sebelum Mulai', 'Pre-Exam Readiness Check')}
            </p>
            <h2 className="mt-1 truncate font-serif text-lg font-medium text-fg">
              {contestTitle}
            </h2>
          </div>
          <button
            type="button"
            disabled={starting}
            onClick={onCancel}
            aria-label={pick(uiLang, 'Tutup', 'Close')}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border border-[var(--border-hairline)] text-muted transition-colors hover:text-fg disabled:opacity-40"
          >
            <X className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>

        {/* Structured Checklist */}
        <div className="space-y-3 px-5 py-4 text-xs">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-3">
              <div className="mono flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted">
                <Clock className="h-3.5 w-3.5 text-[var(--accent-primary)]" strokeWidth={1.6} />
                <span>{pick(uiLang, 'Durasi', 'Duration')}</span>
              </div>
              <div className="mono mt-1 text-sm font-semibold text-fg tabular-nums">
                {durationMinutes} {pick(uiLang, 'menit', 'min')}
              </div>
            </div>

            <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-3">
              <div className="mono flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted">
                <FileText className="h-3.5 w-3.5 text-[var(--accent-primary)]" strokeWidth={1.6} />
                <span>{pick(uiLang, 'Jumlah Soal', 'Questions')}</span>
              </div>
              <div className="mono mt-1 text-sm font-semibold text-fg tabular-nums">
                {questionCount} {pick(uiLang, 'soal · Skala 100', 'questions · 100-pt')}
              </div>
            </div>
          </div>

          <ul className="space-y-2 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3.5 leading-relaxed text-muted">
            <li className="flex items-start gap-2">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.6} />
              <span>
                {scheduleMode === 'open_window'
                  ? pick(
                      uiLang,
                      'Timer pribadi dimulai segera setelah Anda menekan konfirmasi dan tetap berjalan meskipun halaman dimuat ulang.',
                      'Your personal timer begins immediately upon confirmation and keeps running across page reloads.'
                    )
                  : pick(
                      uiLang,
                      'Kontes berjalan dengan jam server serentak dan akan dikumpulkan otomatis saat waktu berakhir.',
                      'This contest runs on a shared server clock and auto-submits when the window ends.'
                    )}
              </span>
            </li>

            <li className="flex items-start gap-2">
              <Maximize2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.6} />
              <span>
                {pick(
                  uiLang,
                  'Ujian berjalan pada ruang CBT layar penuh dengan kalkulator mengambang dan catatan coretan bawaan.',
                  'The exam opens in fullscreen CBT workspace with a built-in floating calculator and scratchpad.'
                )}
              </span>
            </li>

            {tabLockEnabled && (
              <li className="flex items-start gap-2">
                <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.6} />
                <span>
                  {pick(
                    uiLang,
                    `Tab-Lock aktif: perpindahan tab atau keluar layar penuh dicatat. Mencapai ${maxViolations} pelanggaran akan mengumpulkan ujian otomatis.`,
                    `Tab-Lock is active: switching tabs or exiting fullscreen is logged. Reaching ${maxViolations} strikes auto-submits your attempt.`
                  )}
                </span>
              </li>
            )}
          </ul>

          {/* Live Network Indicator */}
          <div
            role="status"
            className={`flex items-center justify-between gap-2 rounded-sm border px-3 py-2 ${
              isOnline
                ? 'border-[#8EB297]/60 bg-[#DCECE2]/35 text-[#1B3A29] dark:border-[#34644B] dark:bg-[#214231]/40 dark:text-[#A6D8B4]'
                : 'border-[#C95B4C]/70 bg-[#C95B4C]/12 text-[#B24336] dark:text-[#E6887B]'
            }`}
          >
            <div className="flex items-center gap-2 font-medium">
              {isOnline ? (
                <Wifi className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              ) : (
                <WifiOff className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              )}
              <span>
                {isOnline
                  ? pick(uiLang, 'Koneksi internet siap', 'Network connection ready')
                  : pick(
                      uiLang,
                      'Koneksi terputus — hubungkan internet untuk memulai ujian',
                      'Offline — reconnect to start the exam'
                    )}
              </span>
            </div>
            <span className="mono text-[10px] font-semibold uppercase tracking-wider">
              {isOnline ? 'ONLINE' : 'OFFLINE'}
            </span>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] px-5 py-3.5">
          <button
            type="button"
            disabled={starting}
            onClick={onCancel}
            className="btn-ghost text-xs"
          >
            {pick(uiLang, 'Batal', 'Cancel')}
          </button>
          <button
            type="button"
            disabled={starting || !isOnline}
            onClick={onConfirm}
            className="btn-gold text-xs disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" strokeWidth={2} />
            <span>
              {starting
                ? pick(uiLang, 'Mempersiapkan Ujian…', 'Preparing Exam…')
                : pick(uiLang, 'Konfirmasi & Mulai Ujian', 'Confirm & Start Exam')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
