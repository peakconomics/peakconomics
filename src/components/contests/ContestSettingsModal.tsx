'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Settings, X } from 'lucide-react';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { pick, t } from '@/lib/i18n/dictionary';
import type { Contest, UiLanguage } from '@/lib/types';

export interface ContestSettingsModalProps {
  open: boolean;
  contest: Contest;
  hasFinalizedElo: boolean;
  uiLang: UiLanguage;
  onClose: () => void;
  onSaved: () => void;
}

function toDatetimeLocalValue(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(
    dt.getHours()
  )}:${pad(dt.getMinutes())}`;
}

export function ContestSettingsModal({
  open,
  contest,
  hasFinalizedElo,
  uiLang,
  onClose,
  onSaved,
}: ContestSettingsModalProps) {
  const [titleId, setTitleId] = useState(contest.title_id);
  const [titleEn, setTitleEn] = useState(contest.title_en);
  const [descId, setDescId] = useState(contest.description_id);
  const [descEn, setDescEn] = useState(contest.description_en);
  const [startsLocal, setStartsLocal] = useState(() => toDatetimeLocalValue(contest.starts_at));
  const [endsLocal, setEndsLocal] = useState(() => toDatetimeLocalValue(contest.ends_at));
  const [durationMinutes, setDurationMinutes] = useState(contest.duration_minutes);
  const [isRated, setIsRated] = useState(Boolean(contest.rated));
  const [showBreakdown, setShowBreakdown] = useState(contest.show_results_after_finish !== false);
  const [maxTabViolations, setMaxTabViolations] = useState(
    contest.tab_lock_enabled === false ? 0 : (contest.max_tab_violations ?? 3)
  );
  const [confirmRatedChange, setConfirmRatedChange] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitleId(contest.title_id ?? '');
    setTitleEn(contest.title_en ?? '');
    setDescId(contest.description_id ?? '');
    setDescEn(contest.description_en ?? '');
    setStartsLocal(toDatetimeLocalValue(contest.starts_at));
    setEndsLocal(toDatetimeLocalValue(contest.ends_at));
    setDurationMinutes(contest.duration_minutes);
    setIsRated(Boolean(contest.rated));
    setShowBreakdown(contest.show_results_after_finish !== false);
    setMaxTabViolations(
      contest.tab_lock_enabled === false ? 0 : (contest.max_tab_violations ?? 3)
    );
    setConfirmRatedChange(false);
    setErr(null);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, contest, saving, onClose]);

  if (!open) return null;

  const startsDate = startsLocal ? new Date(startsLocal) : null;
  const endsDate = endsLocal ? new Date(endsLocal) : null;
  const invalidDates =
    !startsDate ||
    !endsDate ||
    Number.isNaN(startsDate.getTime()) ||
    Number.isNaN(endsDate.getTime()) ||
    endsDate.getTime() <= startsDate.getTime();
  const endsInPast = Boolean(
    endsDate && !Number.isNaN(endsDate.getTime()) && endsDate.getTime() < Date.now()
  );
  const ratedChangedWithFinalized = hasFinalizedElo && isRated !== Boolean(contest.rated);
  const missingBothTitles = !titleId.trim() && !titleEn.trim();

  const canSave =
    !saving &&
    !missingBothTitles &&
    !invalidDates &&
    durationMinutes >= 1 &&
    durationMinutes <= 600 &&
    maxTabViolations >= 0 &&
    maxTabViolations <= 20 &&
    (!ratedChangedWithFinalized || confirmRatedChange);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave || !startsDate || !endsDate) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch(`/api/contests/${encodeURIComponent(contest.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title_id: titleId.trim(),
          title_en: titleEn.trim(),
          short_description_id: descId.trim(),
          short_description_en: descEn.trim(),
          starts_at: startsDate.toISOString(),
          ends_at: endsDate.toISOString(),
          duration_minutes: Math.round(durationMinutes),
          is_rated: isRated,
          show_breakdown_after_finish: showBreakdown,
          tab_lock_max_violations: Math.round(maxTabViolations),
          confirmRatedChange: ratedChangedWithFinalized ? confirmRatedChange : undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErr(json.error || pick(uiLang, 'Gagal menyimpan pengaturan.', 'Failed to save settings.'));
        return;
      }
      invalidateCachePrefix('contests:');
      onSaved();
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Network error.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t(uiLang, 'contest_settings_title')}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
    >
      <form
        onSubmit={handleSave}
        className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-sm border border-[var(--border-strong)] bg-[var(--surface-card)] text-fg"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-[var(--accent-primary)]" strokeWidth={1.7} />
            <h2 className="font-serif text-lg font-medium text-fg">
              {t(uiLang, 'contest_settings_title')}
            </h2>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label={pick(uiLang, 'Tutup', 'Close')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-[var(--border-hairline)] text-muted hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="peak-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label">{pick(uiLang, 'Judul (ID)', 'Title (ID)')}</label>
              <input
                type="text"
                value={titleId}
                onChange={(e) => setTitleId(e.target.value)}
                className="input text-xs"
              />
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Judul (EN)', 'Title (EN)')}</label>
              <input
                type="text"
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
                className="input text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label">{pick(uiLang, 'Deskripsi Singkat (ID)', 'Short Description (ID)')}</label>
              <textarea
                rows={2}
                value={descId}
                onChange={(e) => setDescId(e.target.value)}
                className="input peak-scroll text-xs"
              />
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Deskripsi Singkat (EN)', 'Short Description (EN)')}</label>
              <textarea
                rows={2}
                value={descEn}
                onChange={(e) => setDescEn(e.target.value)}
                className="input peak-scroll text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label">{pick(uiLang, 'Waktu Mulai', 'Starts At')}</label>
              <input
                type="datetime-local"
                value={startsLocal}
                onChange={(e) => setStartsLocal(e.target.value)}
                className="input mono text-xs"
              />
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Waktu Berakhir', 'Ends At')}</label>
              <input
                type="datetime-local"
                value={endsLocal}
                onChange={(e) => setEndsLocal(e.target.value)}
                className="input mono text-xs"
              />
            </div>
          </div>

          {endsInPast && !invalidDates && (
            <div className="flex items-start gap-2 rounded-sm border border-[#C89B3C]/60 bg-[#C89B3C]/10 px-3 py-2.5 text-fg">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
              <span>{t(uiLang, 'contest_settings_past_end_warn')}</span>
            </div>
          )}

          {invalidDates && (
            <p className="text-wa">
              {pick(
                uiLang,
                'Waktu berakhir harus lebih lambat dari waktu mulai.',
                'End time must be strictly after start time.'
              )}
            </p>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label">{pick(uiLang, 'Durasi (1–600 menit)', 'Duration (1–600 min)')}</label>
              <input
                type="number"
                min={1}
                max={600}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value) || 0)}
                className="input mono text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="label">
                {pick(
                  uiLang,
                  'Batas Pelanggaran Tab-Lock (0 = nonaktif, maks 20)',
                  'Tab-Lock Max Violations (0 = off, max 20)'
                )}
              </label>
              <input
                type="number"
                min={0}
                max={20}
                value={maxTabViolations}
                onChange={(e) => setMaxTabViolations(Number(e.target.value) || 0)}
                className="input mono text-xs tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-2.5 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-3.5">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className="font-medium text-fg">
                {pick(uiLang, 'Kontes Dinilai (Elo Kompetitif)', 'Rated Contest (Competitive Elo)')}
              </span>
              <input
                type="checkbox"
                checked={isRated}
                onChange={(e) => setIsRated(e.target.checked)}
                className="accent-[var(--accent-primary)]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-2.5">
              <span className="font-medium text-fg">
                {pick(
                  uiLang,
                  'Tampilkan Pembahasan & Kunci Setelah Selesai',
                  'Show Solutions & Keys After Finish'
                )}
              </span>
              <input
                type="checkbox"
                checked={showBreakdown}
                onChange={(e) => setShowBreakdown(e.target.checked)}
                className="accent-[var(--accent-primary)]"
              />
            </label>
          </div>

          {ratedChangedWithFinalized && (
            <div className="space-y-2.5 rounded-sm border border-[#C95B4C]/70 bg-[#C95B4C]/10 p-3.5">
              <div className="flex items-start gap-2 text-[#B24336] dark:text-[#E6887B]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p className="leading-relaxed">{t(uiLang, 'contest_settings_rated_warn')}</p>
              </div>
              <label className="flex cursor-pointer items-start gap-2 font-medium text-fg">
                <input
                  type="checkbox"
                  checked={confirmRatedChange}
                  onChange={(e) => setConfirmRatedChange(e.target.checked)}
                  className="mt-0.5 accent-[#C95B4C]"
                />
                <span>{t(uiLang, 'contest_settings_rated_confirm')}</span>
              </label>
            </div>
          )}

          {err && (
            <div role="alert" className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-xs text-wa">
              {err}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-hairline)] px-5 py-3.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="btn-ghost text-xs"
          >
            {t(uiLang, 'cancel')}
          </button>
          <button
            type="submit"
            disabled={!canSave}
            className="btn-gold text-xs disabled:opacity-40"
          >
            {saving
              ? pick(uiLang, 'Menyimpan…', 'Saving…')
              : pick(uiLang, 'Simpan Pengaturan', 'Save Settings')}
          </button>
        </div>
      </form>
    </div>
  );
}
