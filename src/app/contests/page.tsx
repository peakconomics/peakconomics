'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Pencil, Shield, Trash2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchWithSWR, invalidateCachePrefix } from '@/lib/client-cache';
import { pick, t } from '@/lib/i18n/dictionary';
import { resolveLocalizedField } from '@/lib/localize';
import { CONTEST_LIST_COLUMNS } from '@/lib/supabase/columns';
import { useLoad } from '@/lib/useLoad';
import { formatDateTime } from '@/lib/data';
import type { Contest, ContestScheduleMode } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import type { DeleteContestTarget } from '@/components/contests/DeleteContestModal';

const ContestBuilderPanel = dynamic(
  () => import('@/components/contests/ContestBuilderPanel').then((m) => m.ContestBuilderPanel),
  {
    ssr: false,
    loading: () => (
      <div className="rounded-[2px] border border-line bg-panel px-4 py-8 text-center text-xs text-muted">
        Loading Contest Builder…
      </div>
    ),
  }
);

const DeleteContestModal = dynamic(
  () => import('@/components/contests/DeleteContestModal').then((m) => m.DeleteContestModal),
  { ssr: false }
);

interface ContestsData {
  contests: Contest[];
  regCounts: Record<string, number>;
  myRegs: Set<string>;
}

function classify(c: Contest, now: number): 'active' | 'upcoming' | 'past' {
  const s = new Date(c.starts_at).getTime();
  const e = new Date(c.ends_at).getTime();
  if (now < s) return 'upcoming';
  if (now <= e) return 'active';
  return 'past';
}

export default function ContestsPage() {
  const { supabase, user, status, isAdmin, uiLang } = useAuth();
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingContest, setEditingContest] = useState<Contest | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteContestTarget | null>(null);
  const [deletedIds, setDeletedIds] = useState<Set<string>>(() => new Set());
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const { data, loading, error, reload } = useLoad<ContestsData>(async () => {
    if (!supabase) return { contests: [], regCounts: {}, myRegs: new Set() };

    const [contestsSwr, rRes] = await Promise.all([
      fetchWithSWR<Contest[]>(
        'contests:list',
        async () => {
          const { data: rows, error: cErr } = await supabase
            .from('contests')
            .select(CONTEST_LIST_COLUMNS)
            .order('starts_at', { ascending: false });
          if (cErr) throw new Error(cErr.message);
          return (rows ?? []) as Contest[];
        },
        { ttlMs: 2 * 60 * 1000 }
      ),
      supabase.from('contest_registrations').select('contest_id, user_id'),
    ]);

    const regCounts: Record<string, number> = {};
    const myRegs = new Set<string>();
    for (const r of (rRes.data ?? []) as { contest_id: string; user_id: string }[]) {
      regCounts[r.contest_id] = (regCounts[r.contest_id] ?? 0) + 1;
      if (user && r.user_id === user.id) myRegs.add(r.contest_id);
    }

    return {
      contests: contestsSwr.data,
      regCounts,
      myRegs,
    };
  }, [supabase, user?.id]);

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
    invalidateCachePrefix('contests:');
    reload();
  };

  const handleOpenEdit = (contest: Contest) => {
    setEditingContest(contest);
    setBuilderOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleted = (result: { deletedId: string; slug: string }) => {
    setDeletedIds((prev) => {
      const next = new Set(prev);
      next.add(result.deletedId);
      return next;
    });
    if (editingContest?.id === result.deletedId) {
      setEditingContest(null);
      setBuilderOpen(false);
    }
    const msg = pick(
      uiLang,
      `Kontes '${result.slug}' berhasil dihapus permanen.`,
      `Contest '${result.slug}' permanently deleted.`
    );
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 6000);
    reload();
  };

  const now = Date.now();
  const visibleContests = (data?.contests ?? []).filter((c) => !deletedIds.has(c.id));
  const active: Contest[] = [];
  const upcoming: Contest[] = [];
  const past: Contest[] = [];
  for (const c of visibleContests) {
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
        <div className="w-full max-w-full overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>{pick(uiLang, 'Kontes', 'Contest')}</th>
                <th>{pick(uiLang, 'Jadwal & Mode', 'Schedule & Mode')}</th>
                <th className="w-24">{pick(uiLang, 'Durasi', 'Duration')}</th>
                <th className="w-24">{pick(uiLang, 'Peserta', 'Registered')}</th>
                <th className={isAdmin ? 'w-64 text-right' : 'w-36 text-right'}>
                  {pick(uiLang, 'Aksi', 'Action')}
                </th>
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
                      {(() => {
                        const ct = resolveLocalizedField(
                          uiLang === 'id' ? c.title_id : c.title_en,
                          uiLang === 'id' ? c.title_en : c.title_id,
                          c.slug,
                          { primaryLang: uiLang, code: c.slug }
                        );
                        return (
                          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                            <Link
                              href={`/contests/${c.slug}`}
                              className="font-serif text-base font-medium text-fg hover:text-gold hover:underline"
                            >
                              {ct.text}
                            </Link>
                            <LangFallbackBadge
                              isFallback={ct.isFallback}
                              sourceLang={ct.sourceLang}
                              uiLang={uiLang}
                              className="self-center"
                            />
                          </div>
                        );
                      })()}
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
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        {bucket === 'upcoming' && status === 'authed' ? (
                          <button
                            type="button"
                            onClick={() => void toggleReg(c.id, isReg)}
                            className={
                              isReg
                                ? 'btn-ghost min-h-[36px] px-2.5 py-1 text-xs'
                                : 'btn-gold min-h-[36px] px-2.5 py-1 text-xs'
                            }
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
                                ? 'btn-gold min-h-[36px] px-3 py-1 text-xs'
                                : 'btn-ghost min-h-[36px] px-3 py-1 text-xs'
                            }
                          >
                            {bucket === 'active'
                              ? pick(uiLang, 'Masuk Ujian', 'Enter Exam')
                              : pick(uiLang, 'Buka', 'Open')}
                          </Link>
                        )}

                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(c)}
                              title={pick(uiLang, 'Edit Kontes', 'Edit Contest')}
                              aria-label={pick(uiLang, 'Edit Kontes', 'Edit Contest')}
                              className="inline-flex min-h-[36px] items-center justify-center rounded-[2px] border border-line px-2 py-1 text-xs text-muted transition-colors hover:border-line-strong hover:text-fg"
                            >
                              <Pencil className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteTarget({
                                  id: c.id,
                                  slug: c.slug,
                                  title_id: c.title_id,
                                  title_en: c.title_en,
                                })
                              }
                              title={pick(uiLang, 'Hapus Kontes', 'Delete Contest')}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-[2px] border border-[#C95B4C] px-2.5 py-1 text-xs font-medium text-[#C95B4C] transition-colors hover:bg-[#C95B4C]/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                              <span className="hidden sm:inline">
                                {pick(uiLang, 'Hapus', 'Delete')}
                              </span>
                            </button>
                          </>
                        )}
                      </div>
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
            onClick={() => {
              if (builderOpen) {
                setBuilderOpen(false);
                setEditingContest(null);
              } else {
                setEditingContest(null);
                setBuilderOpen(true);
              }
            }}
            className="btn-gold text-xs"
          >
            {builderOpen
              ? pick(uiLang, 'Tutup Pembuat', 'Close Builder')
              : `+ ${t(uiLang, 'create_contest')}`}
          </button>
        )}
      </header>

      {toastMsg && (
        <div
          role="status"
          className="rounded-[2px] border border-ac/50 bg-ac/10 px-4 py-2.5 text-xs font-medium text-ac"
        >
          {toastMsg}
        </div>
      )}

      {builderOpen && isAdmin && (
        <ContestBuilderPanel
          editingContest={editingContest}
          onSaved={() => {
            setBuilderOpen(false);
            setEditingContest(null);
            reload();
          }}
          onCancel={() => {
            setBuilderOpen(false);
            setEditingContest(null);
          }}
          onRequestDelete={(contest) =>
            setDeleteTarget({
              id: contest.id,
              slug: contest.slug,
              title_id: contest.title_id,
              title_en: contest.title_en,
            })
          }
        />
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

      {isAdmin && deleteTarget && (
        <DeleteContestModal
          open={Boolean(deleteTarget)}
          contest={deleteTarget}
          uiLang={uiLang}
          onClose={() => setDeleteTarget(null)}
          onDeleted={handleDeleted}
        />
      )}
    </Container>
  );
}
