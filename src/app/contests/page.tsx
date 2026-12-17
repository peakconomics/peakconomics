'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Lock,
  Pencil,
  Plus,
  Search,
  Shield,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, resolveLocalizedText, t } from '@/lib/i18n/dictionary';
import { normalizeProblemRows, SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { useLoad } from '@/lib/useLoad';
import { formatDateTime } from '@/lib/data';
import type { Contest, ContestScheduleMode, Problem } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';
import {
  EmbeddedQuestionDrawer,
  type SavedContestQuestionSummary,
} from '@/components/contests/EmbeddedQuestionDrawer';

interface ContestsData {
  contests: Contest[];
  publishedProblems: Problem[];
  regCounts: Record<string, number>;
  myRegs: Set<string>;
}

interface BuilderSlot {
  id: string;
  code: string;
  titleId: string;
  titleEn: string;
  points: number;
  visibility: 'public' | 'contest_only';
}

function classify(c: Contest, now: number): 'active' | 'upcoming' | 'past' {
  const s = new Date(c.starts_at).getTime();
  const e = new Date(c.ends_at).getTime();
  if (now < s) return 'upcoming';
  if (now <= e) return 'active';
  return 'past';
}

function defaultLocalDatetime(offsetMinutes: number): string {
  const d = new Date(Date.now() + offsetMinutes * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const VIOLATION_OPTIONS: EditorialSelectOption<string>[] = [
  { value: '1', label: '1 strike (instant lock)' },
  { value: '2', label: '2 strikes' },
  { value: '3', label: '3 strikes (Recommended)' },
  { value: '5', label: '5 strikes' },
];

export default function ContestsPage() {
  const { supabase, user, status, isAdmin, uiLang } = useAuth();
  const [creating, setCreating] = useState(false);

  // Contest builder fields
  const [slug, setSlug] = useState('');
  const [titleId, setTitleId] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [descId, setDescId] = useState('');
  const [descEn, setDescEn] = useState('');
  const [scheduleMode, setScheduleMode] = useState<ContestScheduleMode>('synchronized');
  const [startsAt, setStartsAt] = useState(() => defaultLocalDatetime(30));
  const [endsAt, setEndsAt] = useState(() => defaultLocalDatetime(24 * 60));
  const [duration, setDuration] = useState(90);
  const [rated, setRated] = useState(true);
  const [tabLockEnabled, setTabLockEnabled] = useState(true);
  const [maxTabViolations, setMaxTabViolations] = useState('3');
  const [showResultsAfterFinish, setShowResultsAfterFinish] = useState(true);

  // Builder questions state
  const [attachedSlots, setAttachedSlots] = useState<BuilderSlot[]>([]);
  const [showArchivePicker, setShowArchivePicker] = useState(false);
  const [archiveSearch, setArchiveSearch] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);

  const [createErr, setCreateErr] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { data, loading, error, reload } = useLoad<ContestsData>(async () => {
    if (!supabase) return { contests: [], publishedProblems: [], regCounts: {}, myRegs: new Set() };

    let probQuery = supabase
      .from('problems_public')
      .select('*')
      .eq('status', 'published')
      .order('created_at', { ascending: false });

    const [cRes, rRes, pRes] = await Promise.all([
      supabase.from('contests').select('*').order('starts_at', { ascending: false }),
      supabase.from('contest_registrations').select('contest_id, user_id'),
      isAdmin
        ? probQuery
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (cRes.error) throw new Error(cRes.error.message);

    let probsRaw = pRes.data;
    if (isAdmin && pRes.error && /problems_public/i.test(pRes.error.message)) {
      const fallback = await supabase
        .from('problems')
        .select(SAFE_PROBLEM_COLUMNS)
        .eq('status', 'published')
        .order('created_at', { ascending: false });
      probsRaw = fallback.data;
    }

    const regCounts: Record<string, number> = {};
    const myRegs = new Set<string>();
    for (const r of (rRes.data ?? []) as { contest_id: string; user_id: string }[]) {
      regCounts[r.contest_id] = (regCounts[r.contest_id] ?? 0) + 1;
      if (user && r.user_id === user.id) myRegs.add(r.contest_id);
    }

    return {
      contests: (cRes.data ?? []) as Contest[],
      publishedProblems: normalizeProblemRows(probsRaw as unknown[]),
      regCounts,
      myRegs,
    };
  }, [supabase, user?.id, isAdmin]);

  const filteredArchive = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    const attachedIds = new Set(attachedSlots.map((s) => s.id));
    return (data?.publishedProblems ?? []).filter((p) => {
      if (attachedIds.has(p.id)) return false;
      if ((p.visibility ?? 'public') === 'contest_only') return false;
      if (!q) return true;
      const tId = resolveLocalizedText(p.statements?.id?.title, 'id', '').toLowerCase();
      const tEn = resolveLocalizedText(p.statements?.en?.title, 'en', '').toLowerCase();
      return p.code.toLowerCase().includes(q) || tId.includes(q) || tEn.includes(q);
    });
  }, [data?.publishedProblems, archiveSearch, attachedSlots]);

  const addExistingProblem = (p: Problem) => {
    setAttachedSlots((prev) => {
      if (prev.some((s) => s.id === p.id)) return prev;
      return [
        ...prev,
        {
          id: p.id,
          code: p.code,
          titleId: p.statements?.id?.title || p.code,
          titleEn: p.statements?.en?.title || p.code,
          points: p.points || 100,
          visibility: p.visibility ?? 'public',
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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user || !isAdmin) return;
    setCreateErr(null);

    const cleanSlug = slug.trim().toLowerCase();
    if (!/^[a-z0-9-]{3,60}$/.test(cleanSlug)) {
      setCreateErr(
        pick(
          uiLang,
          'Slug harus 3–60 huruf kecil, angka, atau tanda hubung.',
          'Slug must be 3–60 lowercase letters, digits, or hyphens.'
        )
      );
      return;
    }
    if (!titleId.trim() && !titleEn.trim()) {
      setCreateErr(pick(uiLang, 'Judul kontes wajib diisi.', 'Contest title is required.'));
      return;
    }
    if (!startsAt) {
      setCreateErr(pick(uiLang, 'Waktu mulai wajib diisi.', 'Start time is required.'));
      return;
    }
    if (scheduleMode === 'open_window' && (!endsAt || new Date(endsAt).getTime() <= new Date(startsAt).getTime())) {
      setCreateErr(
        pick(
          uiLang,
          'Waktu tutup jendela harus lebih akhir daripada waktu buka.',
          'Window closing time must be later than window opening time.'
        )
      );
      return;
    }
    if (attachedSlots.length === 0) {
      setCreateErr(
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
      label: String.fromCharCode(65 + idx),
      problem_code: slot.code,
      problem_id: slot.id,
      points: Math.max(1, Math.round(slot.points || 100)),
    }));

    setSubmitting(true);
    try {
      const res = await fetch('/api/contests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: cleanSlug,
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
          is_formal: true,
          problems: slots,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setCreateErr(json.error || pick(uiLang, 'Gagal membuat kontes.', 'Failed to create contest.'));
        return;
      }

      setCreating(false);
      setSlug('');
      setTitleId('');
      setTitleEn('');
      setDescId('');
      setDescEn('');
      setAttachedSlots([]);
      setShowArchivePicker(false);
      reload();
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleReg = async (contestId: string, registered: boolean) => {
    if (!supabase || !user) return;
    if (registered) {
      await supabase
        .from('contest_registrations')
        .delete()
        .eq('contest_id', contestId)
        .eq('user_id', user.id);
    } else {
      await supabase
        .from('contest_registrations')
        .insert({ contest_id: contestId, user_id: user.id });
    }
    reload();
  };

  const now = Date.now();
  const active: Contest[] = [];
  const upcoming: Contest[] = [];
  const past: Contest[] = [];
  for (const c of data?.contests ?? []) {
    const bucket = classify(c, now);
    if (bucket === 'active') active.push(c);
    else if (bucket === 'upcoming') upcoming.push(c);
    else past.push(c);
  }

  const renderSection = (heading: string, rows: Contest[], emptyMsg: string) => (
    <Panel title={heading}>
      {rows.length === 0 ? (
        <EmptyState>{emptyMsg}</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>{pick(uiLang, 'Kontes', 'Contest')}</th>
                <th>{pick(uiLang, 'Jadwal & Mode', 'Schedule & Mode')}</th>
                <th className="w-24">{pick(uiLang, 'Durasi', 'Duration')}</th>
                <th className="w-24">{pick(uiLang, 'Peserta', 'Registered')}</th>
                <th className="w-36 text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const isReg = data?.myRegs.has(c.id) ?? false;
                const bucket = classify(c, now);
                const mode: ContestScheduleMode =
                  c.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';

                return (
                  <tr key={c.id}>
                    <td>
                      <Link
                        href={`/contests/${c.slug}`}
                        className="font-serif text-base font-medium text-fg hover:text-gold hover:underline"
                      >
                        {uiLang === 'id' ? c.title_id : c.title_en}
                      </Link>
                      <div className="mono mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] uppercase tracking-[0.1em] text-subtle">
                        <span className="text-fg">
                          {mode === 'open_window'
                            ? pick(
                                uiLang,
                                `JENDELA TERBUKA · TIMER PRIBADI ${c.duration_minutes} MNT`,
                                `OPEN WINDOW · ${c.duration_minutes} MIN PERSONAL TIMER`
                              )
                            : pick(
                                uiLang,
                                'SERENTAK · JADWAL HOST',
                                'SYNCHRONIZED · HOST SCHEDULE'
                              )}
                        </span>
                        <span>·</span>
                        <span>
                          {c.problems.length} {pick(uiLang, 'soal', 'questions')}
                        </span>
                        {c.tab_lock_enabled !== false && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 text-gold">
                              <Shield className="h-3 w-3" strokeWidth={1.5} />
                              {pick(uiLang, 'TAB-LOCK', 'TAB-LOCK')}
                            </span>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="mono whitespace-nowrap text-xs text-muted">
                      <div>{formatDateTime(c.starts_at, uiLang)}</div>
                      {mode === 'open_window' && (
                        <div className="text-[11px] text-subtle">
                          {pick(uiLang, 'Tutup:', 'Closes:')} {formatDateTime(c.ends_at, uiLang)}
                        </div>
                      )}
                    </td>
                    <td className="mono tabular-nums whitespace-nowrap text-xs text-muted">
                      {c.duration_minutes}m
                    </td>
                    <td className="mono tabular-nums text-xs text-muted">
                      {data?.regCounts[c.id] ?? 0}
                    </td>
                    <td className="text-right">
                      {bucket === 'upcoming' && status === 'authed' ? (
                        <button
                          type="button"
                          onClick={() => void toggleReg(c.id, isReg)}
                          className={isReg ? 'btn-ghost px-2.5 py-1 text-xs' : 'btn-gold px-2.5 py-1 text-xs'}
                        >
                          {isReg
                            ? pick(uiLang, 'Terdaftar', 'Registered')
                            : pick(uiLang, 'Daftar', 'Register')}
                        </button>
                      ) : (
                        <Link
                          href={`/contests/${c.slug}`}
                          className={
                            bucket === 'active'
                              ? 'btn-gold px-3 py-1 text-xs'
                              : 'btn-ghost px-3 py-1 text-xs'
                          }
                        >
                          {bucket === 'active'
                            ? pick(uiLang, 'Masuk Ujian', 'Enter Exam')
                            : pick(uiLang, 'Buka', 'Open')}
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );

  return (
    <Container className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="max-w-2xl">
          <p className="eyebrow text-gold">{t(uiLang, 'nav_contests')}</p>
          <h1 className="mt-1 font-serif text-3xl font-medium tracking-tight text-fg">
            {t(uiLang, 'nav_contests')}
          </h1>
          <p className="mt-1.5 text-sm text-muted">
            {pick(
              uiLang,
              'Kompetisi pemecahan masalah ekonomi berwaktu dengan mode Serentak atau Jendela Terbuka serta pengawasan Tab-Lock.',
              'Timed economics problem-solving contests with Synchronized or Open Window scheduling and Tab-Lock exam mode.'
            )}
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="btn-gold text-xs"
          >
            {creating
              ? pick(uiLang, 'Tutup Pembuat', 'Close Builder')
              : `+ ${t(uiLang, 'create_contest')}`}
          </button>
        )}
      </header>

      {creating && isAdmin && (
        <Panel title={pick(uiLang, 'Pembuat Kontes Terpadu', 'Unified Contest Builder')}>
          <form onSubmit={handleCreate} className="space-y-6 pt-2">
            {createErr && <ErrorNote message={createErr} />}

            {/* Core Metadata */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="label">Slug (URL)</label>
                <input
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="econ-round-01"
                  className="input mono text-xs"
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
                </div>
              </div>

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
                  {attachedSlots.map((slot, idx) => {
                    const label = String.fromCharCode(65 + idx);
                    const title = uiLang === 'id' ? slot.titleId : slot.titleEn;
                    return (
                      <div key={slot.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-xs">
                        <span className="mono inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-gold/50 bg-gold/10 font-semibold text-gold">
                          {label}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="mono font-medium text-fg">{slot.code}</span>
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
                          <div className="mt-0.5 truncate text-muted">{title}</div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            max={1000}
                            value={slot.points}
                            onChange={(e) => {
                              const pts = Math.max(1, Number(e.target.value) || 100);
                              setAttachedSlots((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, points: pts } : row))
                              );
                            }}
                            aria-label={`Points for ${label}`}
                            className="input mono w-20 py-1 text-right text-xs"
                          />
                          <span className="mono text-[10px] text-subtle">pts</span>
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
                          {slot.visibility === 'contest_only' && (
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
                  })}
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
                  {filteredArchive.length === 0 ? (
                    <p className="py-2 text-xs text-muted">
                      {pick(uiLang, 'Tidak ada soal arsip yang cocok.', 'No matching archive problems.')}
                    </p>
                  ) : (
                    <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                      {filteredArchive.slice(0, 30).map((p) => {
                        const title =
                          resolveLocalizedText(p.statements?.[uiLang]?.title, uiLang, '') ||
                          resolveLocalizedText(p.statements?.id?.title, 'id', '') ||
                          p.code;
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
              <button type="button" onClick={() => setCreating(false)} className="btn-ghost text-xs">
                {t(uiLang, 'cancel')}
              </button>
              <button type="submit" disabled={submitting} className="btn-gold text-xs">
                {submitting
                  ? pick(uiLang, 'Menerbitkan Kontes…', 'Publishing Contest…')
                  : pick(uiLang, 'Terbitkan Kontes', 'Publish Contest')}
              </button>
            </div>
          </form>
        </Panel>
      )}

      {error && <ErrorNote message={error} />}

      {loading && !data ? (
        <Loading />
      ) : (
        <div className="space-y-6">
          {renderSection(
            t(uiLang, 'active_contests'),
            active,
            pick(uiLang, 'Belum ada kontes yang sedang berlangsung.', 'No active contests right now.')
          )}
          {renderSection(
            pick(uiLang, 'Kontes Mendatang', 'Upcoming Contests'),
            upcoming,
            pick(uiLang, 'Belum ada kontes terjadwal.', 'No upcoming contests scheduled.')
          )}
          {renderSection(
            pick(uiLang, 'Kontes Selesai', 'Past Contests'),
            past,
            pick(uiLang, 'Belum ada riwayat kontes.', 'No past contests yet.')
          )}
        </div>
      )}

      <EmbeddedQuestionDrawer
        open={drawerOpen}
        onClose={() => {
          setDrawerOpen(false);
          setEditingQuestionId(null);
        }}
        editProblemId={editingQuestionId}
        onSaved={handleQuestionSavedFromDrawer}
      />
    </Container>
  );
}
