'use client';

import React, { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  FileJson,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchWithSWR, invalidateCachePrefix } from '@/lib/client-cache';
import { contestSlotLabel } from '@/lib/contest-json-import';
import {
  computeEffectiveWeightLabel,
  resolveQuestionWeight,
} from '@/lib/contest-scoring';
import { pick, t } from '@/lib/i18n/dictionary';
import {
  formatProblemCode,
  matchesBilingualProblemSearch,
  resolveLocalizedTitle,
} from '@/lib/localize';
import type { CatalogProblemSummary } from '@/app/api/problems/catalog/route';
import type { Contest, ContestScheduleMode } from '@/lib/types';
import { ErrorNote, Panel } from '@/components/ui/Primitives';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import type { SavedContestQuestionSummary } from '@/components/contests/EmbeddedQuestionDrawer';

const EmbeddedQuestionDrawer = dynamic(
  () => import('@/components/contests/EmbeddedQuestionDrawer').then((m) => m.EmbeddedQuestionDrawer),
  { ssr: false }
);

const ImportContestJsonModal = dynamic(
  () => import('@/components/contests/ImportContestJsonModal').then((m) => m.ImportContestJsonModal),
  { ssr: false }
);

interface BuilderSlot {
  id: string;
  code: string;
  titleId: string;
  titleEn: string;
  points: number;
  visibility: 'public' | 'contest_only';
}

export interface ContestBuilderPanelProps {
  editingContest?: Contest | null;
  onSaved: () => void;
  onCancel: () => void;
  onRequestDelete?: (contest: Contest) => void;
}

function toLocalDatetimeInput(isoOrMs: string | number): string {
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return defaultLocalDatetime(30);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultLocalDatetime(offsetMinutes: number): string {
  return toLocalDatetimeInput(Date.now() + offsetMinutes * 60_000);
}

const VIOLATION_OPTIONS: EditorialSelectOption<string>[] = [
  { value: '1', label: '1 strike (instant lock)' },
  { value: '2', label: '2 strikes' },
  { value: '3', label: '3 strikes (Recommended)' },
  { value: '5', label: '5 strikes' },
];

export function ContestBuilderPanel({
  editingContest = null,
  onSaved,
  onCancel,
  onRequestDelete,
}: ContestBuilderPanelProps) {
  const { supabase, user, isAdmin, uiLang } = useAuth();
  const isEditing = Boolean(editingContest);

  const [slug, setSlug] = useState(editingContest?.slug ?? '');
  const [titleId, setTitleId] = useState(editingContest?.title_id ?? '');
  const [titleEn, setTitleEn] = useState(editingContest?.title_en ?? '');
  const [descId, setDescId] = useState(editingContest?.description_id ?? '');
  const [descEn, setDescEn] = useState(editingContest?.description_en ?? '');
  const [scheduleMode, setScheduleMode] = useState<ContestScheduleMode>(
    editingContest?.schedule_mode === 'open_window' ? 'open_window' : 'synchronized'
  );
  const [startsAt, setStartsAt] = useState(() =>
    editingContest ? toLocalDatetimeInput(editingContest.starts_at) : defaultLocalDatetime(30)
  );
  const [endsAt, setEndsAt] = useState(() =>
    editingContest ? toLocalDatetimeInput(editingContest.ends_at) : defaultLocalDatetime(24 * 60)
  );
  const [duration, setDuration] = useState(editingContest?.duration_minutes ?? 90);
  const [rated, setRated] = useState(editingContest?.rated ?? true);
  const [tabLockEnabled, setTabLockEnabled] = useState(editingContest?.tab_lock_enabled !== false);
  const [maxTabViolations, setMaxTabViolations] = useState(
    String(editingContest?.max_tab_violations ?? 3)
  );
  const [showResultsAfterFinish, setShowResultsAfterFinish] = useState(
    editingContest?.show_results_after_finish !== false
  );

  const [attachedSlots, setAttachedSlots] = useState<BuilderSlot[]>(() =>
    (editingContest?.problems ?? []).map((slot) => ({
      id: slot.problem_id || slot.problem_code,
      code: slot.problem_code,
      titleId: slot.problem_code,
      titleEn: slot.problem_code,
      points: slot.points || 100,
      visibility: /^CNT-/i.test(slot.problem_code) ? 'contest_only' : 'public',
    }))
  );

  const [archiveItems, setArchiveItems] = useState<CatalogProblemSummary[]>([]);
  const [archiveLoaded, setArchiveLoaded] = useState(false);
  const [showArchivePicker, setShowArchivePicker] = useState(false);
  const [archiveSearch, setArchiveSearch] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [lastImportBatch, setLastImportBatch] = useState<{
    batchIds: string[];
    count: number;
  } | null>(null);
  const [undoConfirmOpen, setUndoConfirmOpen] = useState(false);
  const [undoBusy, setUndoBusy] = useState(false);
  const [undoErr, setUndoErr] = useState<string | null>(null);

  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Sync form fields whenever `editingContest?.id` switches
  useEffect(() => {
    setSubmitErr(null);
    setLastImportBatch(null);
    setUndoConfirmOpen(false);
    setUndoErr(null);
    if (!editingContest) {
      setSlug('');
      setTitleId('');
      setTitleEn('');
      setDescId('');
      setDescEn('');
      setScheduleMode('synchronized');
      setStartsAt(defaultLocalDatetime(30));
      setEndsAt(defaultLocalDatetime(24 * 60));
      setDuration(90);
      setRated(true);
      setTabLockEnabled(true);
      setMaxTabViolations('3');
      setShowResultsAfterFinish(true);
      setAttachedSlots([]);
      return;
    }

    setSlug(editingContest.slug);
    setTitleId(editingContest.title_id);
    setTitleEn(editingContest.title_en);
    setDescId(editingContest.description_id ?? '');
    setDescEn(editingContest.description_en ?? '');
    setScheduleMode(editingContest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized');
    setStartsAt(toLocalDatetimeInput(editingContest.starts_at));
    setEndsAt(toLocalDatetimeInput(editingContest.ends_at));
    setDuration(editingContest.duration_minutes ?? 90);
    setRated(Boolean(editingContest.rated));
    setTabLockEnabled(editingContest.tab_lock_enabled !== false);
    setMaxTabViolations(String(editingContest.max_tab_violations ?? 3));
    setShowResultsAfterFinish(editingContest.show_results_after_finish !== false);

    const initialSlots: BuilderSlot[] = (editingContest.problems ?? []).map((slot) => ({
      id: slot.problem_id || slot.problem_code,
      code: slot.problem_code,
      titleId: slot.problem_code,
      titleEn: slot.problem_code,
      points: slot.points || 100,
      visibility: /^CNT-/i.test(slot.problem_code) ? 'contest_only' : 'public',
    }));
    setAttachedSlots(initialSlots);

    // Enrich existing slot titles & visibilities with a slim explicit column projection
    if (supabase && initialSlots.length > 0) {
      const codes = initialSlots.map((s) => s.code);
      void supabase
        .from('problems')
        .select('id, code, visibility, statements')
        .in('code', codes)
        .then((res) => {
          if (res.error || !Array.isArray(res.data)) return;
          const byCode = new Map<
            string,
            { id: string; visibility?: string | null; statements?: Record<string, { title?: string }> }
          >();
          for (const row of res.data as Array<{
            id: string;
            code: string;
            visibility?: string | null;
            statements?: Record<string, { title?: string }>;
          }>) {
            byCode.set(row.code, row);
          }
          setAttachedSlots((prev) =>
            prev.map((slot) => {
              const found = byCode.get(slot.code);
              if (!found) return slot;
              return {
                ...slot,
                id: found.id,
                visibility: found.visibility === 'contest_only' ? 'contest_only' : 'public',
                titleId: found.statements?.id?.title ?? '',
                titleEn: found.statements?.en?.title ?? '',
              };
            })
          );
        });
    }
  }, [editingContest, supabase]);

  // Lazily load public problem catalog from Edge-cached endpoint only when Archive Picker opens
  useEffect(() => {
    if (!showArchivePicker || archiveLoaded) return;
    let active = true;
    void fetchWithSWR<{ items: CatalogProblemSummary[] }>(
      'problems:catalog',
      async () => {
        const res = await fetch('/api/problems/catalog');
        if (!res.ok) throw new Error('Failed to load catalog');
        return (await res.json()) as { items: CatalogProblemSummary[] };
      },
      { ttlMs: 5 * 60 * 1000 }
    )
      .then((res) => {
        if (!active) return;
        setArchiveItems(res.data.items ?? []);
        setArchiveLoaded(true);
      })
      .catch(() => {
        if (active) setArchiveLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [showArchivePicker, archiveLoaded]);

  const filteredArchive = useMemo(() => {
    const attachedIds = new Set(attachedSlots.map((s) => s.id));
    const attachedCodes = new Set(attachedSlots.map((s) => s.code.toUpperCase()));
    return archiveItems.filter((p) => {
      if (attachedIds.has(p.id) || attachedCodes.has(p.code.toUpperCase())) return false;
      return matchesBilingualProblemSearch(p, archiveSearch);
    });
  }, [archiveItems, archiveSearch, attachedSlots]);

  const addExistingProblem = (p: CatalogProblemSummary) => {
    setAttachedSlots((prev) => {
      if (prev.some((s) => s.id === p.id || s.code === p.code)) return prev;
      return [
        ...prev,
        {
          id: p.id,
          code: p.code,
          titleId: resolveLocalizedTitle(p, 'id').text,
          titleEn: resolveLocalizedTitle(p, 'en').text,
          points: 100,
          visibility: 'public',
        },
      ];
    });
  };

  const handleQuestionSavedFromDrawer = (saved: SavedContestQuestionSummary) => {
    setAttachedSlots((prev) => {
      const idx = prev.findIndex((s) => s.id === saved.id);
      const nextSlot: BuilderSlot = {
        id: saved.id,
        code: saved.code,
        titleId: saved.titleId,
        titleEn: saved.titleEn,
        points: saved.points,
        visibility: saved.visibility,
      };
      if (idx >= 0) {
        return prev.map((item, i) => (i === idx ? nextSlot : item));
      }
      return [...prev, nextSlot];
    });
    setEditingQuestionId(null);
  };

  const handleBulkQuestionsAttached = (
    inserted: SavedContestQuestionSummary[],
    batchIds: string[]
  ) => {
    if (inserted.length === 0) return;
    setAttachedSlots((prev) => {
      const existingIds = new Set(prev.map((s) => s.id));
      const additions: BuilderSlot[] = [];
      for (const item of inserted) {
        if (existingIds.has(item.id)) continue;
        existingIds.add(item.id);
        additions.push({
          id: item.id,
          code: item.code,
          titleId: item.titleId,
          titleEn: item.titleEn,
          points: item.points,
          visibility: 'contest_only',
        });
      }
      return [...prev, ...additions];
    });
    setUndoErr(null);
    setUndoConfirmOpen(false);
    setLastImportBatch({ batchIds, count: inserted.length });
  };

  const handleUndoLastImport = async () => {
    if (!lastImportBatch || undoBusy) return;
    setUndoBusy(true);
    setUndoErr(null);
    try {
      const res = await fetch('/api/contests/import-questions/undo', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problemIds: lastImportBatch.batchIds,
          contestId: editingContest?.id ?? null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        deletedIds?: string[];
        error?: string;
        message_en?: string;
        message_id?: string;
      };
      if (!res.ok) {
        setUndoErr(
          (uiLang === 'id' ? json.message_id : json.message_en) ||
            json.error ||
            pick(uiLang, 'Gagal membatalkan impor.', 'Failed to undo import.')
        );
        return;
      }

      const removedSet = new Set(json.deletedIds ?? lastImportBatch.batchIds);
      setAttachedSlots((prev) => prev.filter((slot) => !removedSet.has(slot.id)));
      setLastImportBatch(null);
      setUndoConfirmOpen(false);
      invalidateCachePrefix('contests:');
      invalidateCachePrefix('problems:');
    } catch (err) {
      setUndoErr(
        err instanceof Error
          ? err.message
          : pick(uiLang, 'Kesalahan jaringan.', 'Network error.')
      );
    } finally {
      setUndoBusy(false);
    }
  };

  const moveSlot = (index: number, dir: -1 | 1) => {
    setAttachedSlots((prev) => {
      const target = index + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const tmp = copy[index];
      copy[index] = copy[target];
      copy[target] = tmp;
      return copy;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user || !isAdmin) return;
    setSubmitErr(null);

    const cleanSlug = slug.trim().toLowerCase();
    if (!isEditing && !/^[a-z0-9-]{3,60}$/.test(cleanSlug)) {
      setSubmitErr(
        pick(
          uiLang,
          'Slug harus 3–60 huruf kecil, angka, atau tanda hubung.',
          'Slug must be 3–60 lowercase letters, digits, or hyphens.'
        )
      );
      return;
    }
    if (!titleId.trim() && !titleEn.trim()) {
      setSubmitErr(pick(uiLang, 'Judul kontes wajib diisi.', 'Contest title is required.'));
      return;
    }
    if (!startsAt) {
      setSubmitErr(pick(uiLang, 'Waktu mulai wajib diisi.', 'Start time is required.'));
      return;
    }
    if (
      scheduleMode === 'open_window' &&
      (!endsAt || new Date(endsAt).getTime() <= new Date(startsAt).getTime())
    ) {
      setSubmitErr(
        pick(
          uiLang,
          'Waktu tutup jendela harus lebih akhir daripada waktu buka.',
          'Window closing time must be later than window opening time.'
        )
      );
      return;
    }
    if (attachedSlots.length === 0) {
      setSubmitErr(
        pick(
          uiLang,
          'Tambahkan minimal satu soal (buat baru atau pilih dari arsip).',
          'Add at least one question (create new or pick from the archive).'
        )
      );
      return;
    }

    const startIso = new Date(startsAt).toISOString();
    const endIso =
      scheduleMode === 'open_window'
        ? new Date(endsAt).toISOString()
        : new Date(new Date(startsAt).getTime() + duration * 60_000).toISOString();

    const slots = attachedSlots.map((slot, idx) => ({
      label: contestSlotLabel(idx),
      problem_code: slot.code,
      ...(slot.id && slot.id !== slot.code ? { problem_id: slot.id } : {}),
      points: Math.max(1, Math.round(slot.points || 100)),
    }));

    setSubmitting(true);
    try {
      const endpoint = isEditing && editingContest
        ? `/api/contests/${encodeURIComponent(editingContest.id)}`
        : '/api/contests';
      const method = isEditing ? 'PATCH' : 'POST';

      const payload = {
        ...(isEditing ? {} : { slug: cleanSlug, is_formal: true }),
        title_id: titleId.trim() || titleEn.trim(),
        title_en: titleEn.trim() || titleId.trim(),
        description_id: descId.trim(),
        description_en: descEn.trim(),
        schedule_mode: scheduleMode,
        starts_at: startIso,
        ends_at: endIso,
        duration_minutes: duration,
        tab_lock_enabled: tabLockEnabled,
        max_tab_violations: Number(maxTabViolations) || 3,
        show_results_after_finish: showResultsAfterFinish,
        rated,
        problems: slots,
      };

      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setSubmitErr(
          json.error ||
            pick(
              uiLang,
              isEditing ? 'Gagal memperbarui kontes.' : 'Gagal membuat kontes.',
              isEditing ? 'Failed to update contest.' : 'Failed to create contest.'
            )
        );
        return;
      }

      invalidateCachePrefix('contests:');
      invalidateCachePrefix('problems:');
      onSaved();
    } catch (err) {
      setSubmitErr(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Panel
        title={
          isEditing
            ? pick(uiLang, 'Edit Kontes — Pembuat Terpadu', 'Edit Contest — Unified Builder')
            : pick(uiLang, 'Pembuat Kontes Terpadu', 'Unified Contest Builder')
        }
        right={
          isEditing && editingContest && isAdmin && onRequestDelete ? (
            <button
              type="button"
              onClick={() => onRequestDelete(editingContest)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border border-[#C95B4C] px-3 py-1.5 text-xs font-medium text-[#C95B4C] transition-colors hover:bg-[#C95B4C]/10"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>{pick(uiLang, 'Hapus Kontes', 'Delete Contest')}</span>
            </button>
          ) : undefined
        }
      >
        <form onSubmit={handleSubmit} className="space-y-6 pt-2">
          {submitErr && <ErrorNote message={submitErr} />}

          {/* Core Metadata */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="label">Slug (URL)</label>
              <input
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                disabled={isEditing}
                placeholder="econ-round-01"
                className="input mono text-xs disabled:opacity-60"
              />
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Judul (ID)', 'Title (ID)')}</label>
              <input
                value={titleId}
                onChange={(e) => setTitleId(e.target.value)}
                placeholder="Kompetisi Ekonomi Bulanan #1"
                className="input text-sm"
              />
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Judul (EN)', 'Title (EN)')}</label>
              <input
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
                placeholder="Monthly Economics Round #1"
                className="input text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="label">{pick(uiLang, 'Deskripsi Singkat (ID)', 'Short Description (ID)')}</label>
              <input
                value={descId}
                onChange={(e) => setDescId(e.target.value)}
                placeholder="Mikroekonomi, makroekonomi, dan analisis pasar…"
                className="input text-xs"
              />
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Deskripsi Singkat (EN)', 'Short Description (EN)')}</label>
              <input
                value={descEn}
                onChange={(e) => setDescEn(e.target.value)}
                placeholder="Microeconomics, macroeconomics, and market analysis…"
                className="input text-xs"
              />
            </div>
          </div>

          {/* Schedule Mode Selector */}
          <div className="space-y-3 border-t border-line pt-4">
            <label className="label">{pick(uiLang, 'Mode Jadwal Kontes', 'Contest Scheduling Mode')}</label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setScheduleMode('synchronized')}
                className={`rounded-[2px] border p-3.5 text-left transition-colors ${
                  scheduleMode === 'synchronized'
                    ? 'border-gold bg-gold/10 text-fg'
                    : 'border-line bg-panel text-muted hover:border-line-strong hover:text-fg'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Clock className="h-3.5 w-3.5 text-gold" strokeWidth={1.5} />
                  <span>{pick(uiLang, 'Serentak (Synchronized)', 'Synchronized (Host Schedule)')}</span>
                </div>
                <p className="mt-1 text-[11px] text-subtle">
                  {pick(
                    uiLang,
                    'Semua peserta mulai dan selesai serentak mengikuti jam resmi kontes.',
                    'All participants start and finish together on a single shared clock.'
                  )}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setScheduleMode('open_window')}
                className={`rounded-[2px] border p-3.5 text-left transition-colors ${
                  scheduleMode === 'open_window'
                    ? 'border-gold bg-gold/10 text-fg'
                    : 'border-line bg-panel text-muted hover:border-line-strong hover:text-fg'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Clock className="h-3.5 w-3.5 text-gold" strokeWidth={1.5} />
                  <span>{pick(uiLang, 'Jendela Terbuka (Open Window)', 'Open Window (Personal Timer)')}</span>
                </div>
                <p className="mt-1 text-[11px] text-subtle">
                  {pick(
                    uiLang,
                    'Peserta bebas mulai kapan saja dalam rentang jendela; timer pribadi berjalan saat menekan Mulai.',
                    'Participants enter anytime within the open window; their personal timer starts upon entering.'
                  )}
                </p>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-3">
              <div>
                <label className="label">
                  {scheduleMode === 'open_window'
                    ? pick(uiLang, 'Jendela Dibuka', 'Window Opens')
                    : pick(uiLang, 'Waktu Mulai', 'Starts At')}
                </label>
                <input
                  type="datetime-local"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  className="input mono text-xs"
                />
              </div>

              {scheduleMode === 'open_window' && (
                <div>
                  <label className="label">{pick(uiLang, 'Jendela Ditutup', 'Window Closes')}</label>
                  <input
                    type="datetime-local"
                    value={endsAt}
                    onChange={(e) => setEndsAt(e.target.value)}
                    className="input mono text-xs"
                  />
                </div>
              )}

              <div>
                <label className="label">
                  {scheduleMode === 'open_window'
                    ? pick(uiLang, 'Durasi Pribadi (menit)', 'Personal Duration (min)')
                    : pick(uiLang, 'Durasi Kontes (menit)', 'Contest Duration (min)')}
                </label>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={duration}
                  onChange={(e) => setDuration(Number(e.target.value) || 90)}
                  className="input mono text-xs"
                />
              </div>
            </div>
          </div>

          {/* Proctoring & Exam Integrity Settings */}
          <div className="grid grid-cols-1 gap-4 border-t border-line pt-4 sm:grid-cols-3">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-[2px] border border-line bg-panel/50 p-3 text-xs">
              <input
                type="checkbox"
                checked={tabLockEnabled}
                onChange={(e) => setTabLockEnabled(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                <span className="block font-semibold text-fg">
                  {pick(uiLang, 'Mode Fokus & Tab-Lock', 'Tab-Lock Exam Mode')}
                </span>
                <span className="text-[11px] text-subtle">
                  {pick(
                    uiLang,
                    'Wajib layar penuh, mencatat pindah tab/jendela, otomatis kumpul jika melebihi batas.',
                    'Requires fullscreen, logs tab/window switches, auto-submits at violation limit.'
                  )}
                </span>
              </span>
            </label>

            <div>
              <label className="label">
                {pick(uiLang, 'Batas Pelanggaran Tab-Lock', 'Max Tab-Lock Violations')}
              </label>
              <EditorialSelect
                value={maxTabViolations}
                options={VIOLATION_OPTIONS}
                onChange={setMaxTabViolations}
                disabled={!tabLockEnabled}
              />
            </div>

            <div className="space-y-2 pt-1 text-xs">
              <label className="flex cursor-pointer items-center gap-2 text-fg">
                <input
                  type="checkbox"
                  checked={rated}
                  onChange={(e) => setRated(e.target.checked)}
                />
                <span>{pick(uiLang, 'Kontes Berating', 'Rated Contest')}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-fg">
                <input
                  type="checkbox"
                  checked={showResultsAfterFinish}
                  onChange={(e) => setShowResultsAfterFinish(e.target.checked)}
                />
                <span>
                  {pick(
                    uiLang,
                    'Tampilkan hasil & kunci setelah peserta selesai',
                    'Show breakdown & keys after participant finishes'
                  )}
                </span>
              </label>
            </div>
          </div>

          {/* Unified Questions Builder */}
          <div className="space-y-3 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="label mb-0">
                  {pick(uiLang, 'Daftar Soal Kontes', 'Contest Questions')} ({attachedSlots.length})
                </label>
                <p className="text-[11px] text-subtle">
                  {pick(
                    uiLang,
                    'Buat soal baru khusus kontes (tersembunyi dari arsip publik hingga dirilis) atau pilih soal yang sudah ada.',
                    'Create fresh contest-only questions (hidden from the public archive until released) or pick existing ones.'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingQuestionId(null);
                    setDrawerOpen(true);
                  }}
                  className="btn-gold px-3 py-1.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>{pick(uiLang, 'Buat Soal Baru', 'Create New Question')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowArchivePicker((v) => !v)}
                  className="btn-ghost px-3 py-1.5 text-xs"
                >
                  <Search className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>{pick(uiLang, 'Pilih dari Arsip', 'Pick Existing Problem')}</span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setImportModalOpen(true)}
                    className="btn-ghost px-3 py-1.5 text-xs"
                  >
                    <FileJson className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{t(uiLang, 'contest_import_btn')}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Post-Import Confirmation Banner + Inline Guarded Undo */}
            {lastImportBatch && (
              <div
                role="status"
                className="space-y-2 rounded-[2px] border border-ac/50 bg-ac/10 px-3.5 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-ac">
                    {uiLang === 'id'
                      ? `Berhasil mengimpor dan melampirkan ${lastImportBatch.count} soal khusus kontes.`
                      : `Imported and attached ${lastImportBatch.count} contest-only questions.`}
                  </span>

                  {!undoConfirmOpen ? (
                    <button
                      type="button"
                      disabled={undoBusy}
                      onClick={() => {
                        setUndoErr(null);
                        setUndoConfirmOpen(true);
                      }}
                      className="btn-ghost min-h-[32px] px-2.5 py-1 text-xs"
                    >
                      <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>{t(uiLang, 'contest_import_undo_btn')}</span>
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-fg">
                        {uiLang === 'id'
                          ? `Batalkan impor ${lastImportBatch.count} soal?`
                          : `Undo import of ${lastImportBatch.count} questions?`}
                      </span>
                      <button
                        type="button"
                        disabled={undoBusy}
                        onClick={() => setUndoConfirmOpen(false)}
                        className="btn-ghost min-h-[30px] px-2.5 py-1 text-xs"
                      >
                        {t(uiLang, 'cancel')}
                      </button>
                      <button
                        type="button"
                        disabled={undoBusy}
                        onClick={() => void handleUndoLastImport()}
                        className="inline-flex min-h-[30px] items-center rounded-[2px] border border-[#C95B4C] bg-[#C95B4C]/10 px-2.5 py-1 text-xs font-semibold text-[#C95B4C] transition-colors hover:bg-[#C95B4C] hover:text-white disabled:opacity-50"
                      >
                        {undoBusy
                          ? t(uiLang, 'contest_import_undoing')
                          : t(uiLang, 'contest_import_undo_confirm')}
                      </button>
                    </div>
                  )}
                </div>

                {undoErr && (
                  <p className="text-[11px] text-[#C95B4C]" role="alert">
                    {undoErr}
                  </p>
                )}
              </div>
            )}

            {/* Attached Slots List */}
            {attachedSlots.length === 0 ? (
              <div className="rounded-[2px] border border-dashed border-line-strong bg-panel/30 px-4 py-5 text-center text-xs text-muted">
                {pick(
                  uiLang,
                  'Belum ada soal dilampirkan. Klik "+ Buat Soal Baru" untuk membuat soal khusus kontes secara langsung.',
                  'No questions attached yet. Click "+ Create New Question" to author a private contest question directly.'
                )}
              </div>
            ) : (
              <div className="divide-y divide-line rounded-[2px] border border-line bg-panel/40">
                {(() => {
                  const builderTotalWeight = attachedSlots.reduce(
                    (acc, s) => acc + resolveQuestionWeight({ points: s.points }),
                    0
                  );
                  return attachedSlots.map((slot, idx) => {
                    const safeCode = formatProblemCode(slot.code);
                    const resolvedSlotTitle = resolveLocalizedTitle(
                      {
                        code: safeCode,
                        title_id: slot.titleId,
                        title_en: slot.titleEn,
                      },
                      uiLang
                    );
                    const effectiveWeightText = computeEffectiveWeightLabel(
                      slot.points,
                      builderTotalWeight,
                      uiLang
                    );

                    return (
                      <div key={`${slot.id}-${idx}`} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-xs">
                        <span className="mono inline-flex h-6 min-w-[26px] shrink-0 items-center justify-center rounded-[2px] border border-gold/50 bg-gold/10 px-1 font-semibold text-gold tabular-nums">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="mono font-medium text-fg">{safeCode}</span>
                            {slot.visibility === 'contest_only' ? (
                              <span className="mono inline-flex items-center gap-1 border border-gold/40 bg-gold/10 px-1.5 py-0.5 text-[10px] text-gold">
                                <Lock className="h-2.5 w-2.5" />
                                {pick(uiLang, 'Khusus Kontes', 'Contest-Only')}
                              </span>
                            ) : (
                              <span className="mono border border-line px-1.5 py-0.5 text-[10px] text-subtle">
                                {pick(uiLang, 'Arsip', 'Archive')}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <span className="truncate text-muted">{resolvedSlotTitle.text}</span>
                            <LangFallbackBadge
                              isFallback={resolvedSlotTitle.isFallback}
                              sourceLang={resolvedSlotTitle.sourceLang}
                              uiLang={uiLang}
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="mono text-[10px] uppercase tracking-wider text-subtle">
                              {pick(uiLang, 'Bobot', 'Weight')}
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={1000}
                              value={slot.points}
                              onChange={(e) => {
                                const pts = Math.max(1, Number(e.target.value) || 1);
                                setAttachedSlots((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, points: pts } : row))
                                );
                              }}
                              aria-label={`${pick(uiLang, 'Bobot untuk soal', 'Weight for question')} ${idx + 1}`}
                              className="input mono w-20 py-1 text-right text-xs tabular-nums"
                            />
                          </div>
                          <span className="mono whitespace-nowrap rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-2 py-1 text-[10px] text-muted tabular-nums">
                            {effectiveWeightText}
                          </span>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveSlot(idx, -1)}
                            className="p-1 text-subtle hover:text-fg disabled:opacity-30"
                            aria-label="Move question up"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === attachedSlots.length - 1}
                            onClick={() => moveSlot(idx, 1)}
                            className="p-1 text-subtle hover:text-fg disabled:opacity-30"
                            aria-label="Move question down"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          {slot.visibility === 'contest_only' && slot.id !== slot.code && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingQuestionId(slot.id);
                                setDrawerOpen(true);
                              }}
                              className="p-1 text-subtle hover:text-gold"
                              title={pick(uiLang, 'Edit soal', 'Edit question')}
                              aria-label="Edit question"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setAttachedSlots((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="p-1 text-subtle hover:text-wa"
                            aria-label="Remove question"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            )}

            {/* Optional Archive Picker */}
            {showArchivePicker && (
              <div className="space-y-2 rounded-[2px] border border-line bg-canvas p-3">
                <input
                  type="text"
                  value={archiveSearch}
                  onChange={(e) => setArchiveSearch(e.target.value)}
                  placeholder={pick(uiLang, 'Cari kode atau judul soal arsip…', 'Search archive problem code or title…')}
                  className="input text-xs"
                />
                {!archiveLoaded ? (
                  <p className="py-2 text-xs text-muted">
                    {pick(uiLang, 'Memuat katalog arsip…', 'Loading archive catalog…')}
                  </p>
                ) : filteredArchive.length === 0 ? (
                  <p className="py-2 text-xs text-muted">
                    {pick(uiLang, 'Tidak ada soal arsip yang cocok.', 'No matching archive problems.')}
                  </p>
                ) : (
                  <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                    {filteredArchive.slice(0, 30).map((p) => {
                      const title = resolveLocalizedTitle(p, uiLang).text;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => addExistingProblem(p)}
                          className="flex items-center justify-between gap-2 rounded-[2px] border border-line bg-panel px-2.5 py-1.5 text-left text-xs hover:border-gold"
                        >
                          <span className="min-w-0 flex-1 truncate">
                            <span className="mono font-medium text-fg">{p.code}</span>{' '}
                            <span className="text-muted">— {title}</span>
                          </span>
                          <Plus className="h-3.5 w-3.5 shrink-0 text-gold" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <button type="button" onClick={onCancel} className="btn-ghost text-xs">
              {t(uiLang, 'cancel')}
            </button>
            <button type="submit" disabled={submitting} className="btn-gold text-xs">
              {submitting
                ? pick(
                    uiLang,
                    isEditing ? 'Menyimpan Perubahan…' : 'Menerbitkan Kontes…',
                    isEditing ? 'Saving Changes…' : 'Publishing Contest…'
                  )
                : pick(
                    uiLang,
                    isEditing ? 'Simpan Perubahan' : 'Terbitkan Kontes',
                    isEditing ? 'Save Changes' : 'Publish Contest'
                  )}
            </button>
          </div>
        </form>
      </Panel>

      <EmbeddedQuestionDrawer
        open={drawerOpen}
        onClose={() => {
          setDrawerOpen(false);
          setEditingQuestionId(null);
        }}
        contestId={editingContest?.id ?? null}
        editProblemId={editingQuestionId}
        onSaved={handleQuestionSavedFromDrawer}
      />

      {isAdmin && (
        <ImportContestJsonModal
          open={importModalOpen}
          contestId={editingContest?.id ?? null}
          existingQuestions={attachedSlots.map((s) => ({
            code: s.code,
            titleId: s.titleId,
            titleEn: s.titleEn,
          }))}
          onClose={() => setImportModalOpen(false)}
          onQuestionsAttached={handleBulkQuestionsAttached}
        />
      )}
    </>
  );
}
