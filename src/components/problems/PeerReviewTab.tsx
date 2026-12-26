'use client';

import React, { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateTime } from '@/lib/data';
import {
  type EssayPeerReviewRecord,
  type PeerReviewQueueItem,
} from '@/lib/essay-types';
import {
  domainLabel,
  pick,
  t,
} from '@/lib/i18n/dictionary';
import { resolveLocalizedTitle, resolveProblemRowTitle } from '@/lib/localize';
import type { MistakeNotebookEntry } from '@/lib/mistakes';
import type { EconomicsDomain, Problem, SubmissionRow, UiLanguage, Verdict } from '@/lib/types';
import { EmptyState, GoogleButton, Loading, Panel } from '@/components/ui/Primitives';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { Pagination } from '@/components/ui/Pagination';
import { StatusIcon } from '@/components/ui/StatusBadge';

const PeerReviewDrawer = dynamic(
  () => import('./PeerReviewDrawer').then((mod) => mod.PeerReviewDrawer),
  { ssr: false }
);

export type ReviewSubTab = 'queue' | 'my_feedback' | 'mistakes_bookmarks';

export interface SavedContestMistakeRow {
  problem_id: string;
  problem_code: string;
  title_id: string;
  title_en: string;
  domain: string;
  rating: number;
  source_contest_id: string | null;
  source_contest_slug: string | null;
  source_contest_title: string | null;
  is_contest_only: boolean;
  created_at: string;
}

interface PeerReviewTabProps {
  uiLang: UiLanguage;
  loading: boolean;
  queue: PeerReviewQueueItem[];
  queuePage: number;
  queuePageSize: number;
  queueTotalCount: number;
  onQueuePageChange: (page: number) => void;
  onQueuePageSizeChange: (size: number) => void;
  myEssaySubmissions: SubmissionRow[];
  reviewsBySubmissionId: Record<string, EssayPeerReviewRecord[]>;
  problemById: Record<string, Problem>;
  activeMistakes: MistakeNotebookEntry<Problem>[];
  clearedMistakes: MistakeNotebookEntry<Problem>[];
  savedContestMistakes?: SavedContestMistakeRow[];
  bookmarkedProblems: Problem[];
  userVerdict: Record<string, Verdict>;
  bookmarkBusyId: string | null;
  onToggleBookmark: (problemId: string) => void;
  onBrowseEssayProblems: () => void;
  onBrowseProblems: () => void;
  onQueueItemReviewed: (submissionId: string) => void;
  onPeerStatusChanged: (submissionId: string, nextStatus: 'open' | 'none') => void;
}

function formatRelativeTime(iso: string, uiLang: UiLanguage): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return pick(uiLang, 'Baru saja', 'Just now');
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return pick(uiLang, `${mins} mnt lalu`, `${mins}m ago`);
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return pick(uiLang, `${hrs} jam lalu`, `${hrs}h ago`);
  const days = Math.floor(hrs / 24);
  return pick(uiLang, `${days} hari lalu`, `${days}d ago`);
}

export function PeerReviewTab({
  uiLang,
  loading,
  queue,
  queuePage,
  queuePageSize,
  queueTotalCount,
  onQueuePageChange,
  onQueuePageSizeChange,
  myEssaySubmissions,
  reviewsBySubmissionId,
  problemById,
  activeMistakes,
  clearedMistakes,
  savedContestMistakes = [],
  bookmarkedProblems,
  userVerdict,
  bookmarkBusyId,
  onToggleBookmark,
  onBrowseEssayProblems,
  onBrowseProblems,
  onQueueItemReviewed,
  onPeerStatusChanged,
}: PeerReviewTabProps) {
  const { supabase, status } = useAuth();
  const [subTab, setSubTab] = useState<ReviewSubTab>('queue');
  const [mbFilter, setMbFilter] = useState<'mistakes' | 'bookmarks'>('mistakes');
  const [resolvedMistakesOpen, setResolvedMistakesOpen] = useState(false);
  const [activeQueueItem, setActiveQueueItem] = useState<PeerReviewQueueItem | null>(null);
  const [confirmBanner, setConfirmBanner] = useState<string | null>(null);
  const [toggleBusyId, setToggleBusyId] = useState<string | null>(null);
  const [toggleErr, setToggleErr] = useState<string | null>(null);

  const myOpenOrReviewed = useMemo(
    () =>
      myEssaySubmissions.filter(
        (s) =>
          s.format === 'ESSAY' &&
          !s.contest_id &&
          (s.peer_review_status === 'open' ||
            s.peer_review_status === 'reviewed' ||
            (reviewsBySubmissionId[s.id]?.length ?? 0) > 0)
      ),
    [myEssaySubmissions, reviewsBySubmissionId]
  );

  const activeProblemIds = useMemo(
    () => new Set(activeMistakes.map((m) => m.problem.id)),
    [activeMistakes]
  );

  // Deduplicate saved contest mistakes against active archive mistakes
  const uniqueContestMistakes = useMemo(
    () => savedContestMistakes.filter((item) => !activeProblemIds.has(item.problem_id)),
    [savedContestMistakes, activeProblemIds]
  );

  const totalActiveMistakeCount = activeMistakes.length + uniqueContestMistakes.length;
  const totalMistakeCount = totalActiveMistakeCount + clearedMistakes.length;

  const handleToggleMyPeerStatus = async (sub: SubmissionRow) => {
    if (!supabase || toggleBusyId) return;
    setToggleBusyId(sub.id);
    setToggleErr(null);
    const nextEnabled = sub.peer_review_status !== 'open';
    try {
      const { error } = await supabase.rpc('toggle_submission_peer_review', {
        p_submission_id: sub.id,
        p_enabled: nextEnabled,
      });
      if (error) {
        setToggleErr(error.message);
        return;
      }
      onPeerStatusChanged(sub.id, nextEnabled ? 'open' : 'none');
    } finally {
      setToggleBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* 3 Sub-Tabs inside Review */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
          <button
            type="button"
            onClick={() => setSubTab('queue')}
            className={`min-h-[36px] transition-colors ${
              subTab === 'queue' ? 'font-semibold text-gold' : 'text-muted hover:text-fg'
            }`}
          >
            {pick(uiLang, 'Antrean Ulasan', 'Open Queue')}{' '}
            <span className="mono tabular-nums text-[11px] text-subtle">({queueTotalCount})</span>
          </button>
          <span className="text-line-strong">/</span>
          <button
            type="button"
            onClick={() => setSubTab('my_feedback')}
            className={`min-h-[36px] transition-colors ${
              subTab === 'my_feedback' ? 'font-semibold text-gold' : 'text-muted hover:text-fg'
            }`}
          >
            {pick(uiLang, 'Ulasan untuk Esai Saya', 'Feedback on My Essays')}{' '}
            <span className="mono tabular-nums text-[11px] text-subtle">
              ({myOpenOrReviewed.length})
            </span>
          </button>
          <span className="text-line-strong">/</span>
          <button
            type="button"
            onClick={() => setSubTab('mistakes_bookmarks')}
            className={`min-h-[36px] transition-colors ${
              subTab === 'mistakes_bookmarks'
                ? 'font-semibold text-gold'
                : 'text-muted hover:text-fg'
            }`}
          >
            {pick(uiLang, 'Kesalahan & Marka', 'Mistakes & Bookmarks')}{' '}
            <span className="mono tabular-nums text-[11px] text-subtle">
              ({totalActiveMistakeCount + bookmarkedProblems.length})
            </span>
          </button>
        </div>
      </div>

      {confirmBanner && (
        <div
          role="status"
          className="rounded-[2px] border border-ac/50 bg-ac/10 px-4 py-2.5 text-xs font-medium text-ac"
        >
          {confirmBanner}
        </div>
      )}

      {toggleErr && (
        <div className="border-l-2 border-wa bg-wa/10 px-3.5 py-2 text-xs text-wa">
          {toggleErr}
        </div>
      )}

      {/* SUB-TAB 1: OPEN QUEUE */}
      {subTab === 'queue' && (
        <Panel>
          {status !== 'authed' ? (
            <div className="flex flex-wrap items-center justify-between gap-3 py-4 text-xs text-muted">
              <p>
                {pick(
                  uiLang,
                  'Masuk dengan Google untuk mengulas esai rekan dan melihat antrean ulasan.',
                  'Sign in with Google to review peer essays and access the open queue.'
                )}
              </p>
              <GoogleButton next="/problems?tab=review" />
            </div>
          ) : loading ? (
            <Loading />
          ) : queue.length === 0 ? (
            <div className="rounded-[2px] border border-line bg-[var(--bg-surface)] p-5 text-sm">
              <h3 className="font-serif text-lg font-medium text-fg">
                {pick(
                  uiLang,
                  'Belum ada esai rekan di antrean saat ini',
                  'No peer essays in the queue right now'
                )}
              </h3>
              <ol className="mt-3 space-y-1.5 text-xs leading-relaxed text-muted">
                <li>
                  {pick(
                    uiLang,
                    '1. Kirim jawaban esai latihan dengan opsi Minta Ulasan Rekan aktif.',
                    '1. Submit any practice essay with Request Peer Review enabled.'
                  )}
                </li>
                <li>
                  {pick(
                    uiLang,
                    '2. Peserta lain menilai jawaban anonim Anda berdasarkan rubrik penilaian.',
                    '2. Other solvers grade your anonymized response against the scoring rubric.'
                  )}
                </li>
                <li>
                  {pick(
                    uiLang,
                    '3. Kembali ke sini untuk mengulas esai yang dikirim peserta lain saat tersedia.',
                    '3. Return here to review essays submitted by peers once available.'
                  )}
                </li>
              </ol>
              <div className="mt-4">
                <button
                  type="button"
                  onClick={onBrowseEssayProblems}
                  className="btn-gold min-h-[40px] text-xs"
                >
                  {pick(uiLang, 'Lihat Soal Esai', 'Browse Essay Problems')}
                </button>
              </div>
            </div>
          ) : (
            <>
            <div className="divide-y divide-line/70">
              {queue.map((item) => {
                const resolvedTitle = resolveLocalizedTitle(
                  {
                    code: item.problem_code,
                    title_id: item.title_id,
                    title_en: item.title_en,
                  },
                  uiLang
                );
                return (
                  <div
                    key={item.submission_id}
                    className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="mono flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-subtle">
                        <span className="font-semibold text-gold">{item.problem_code}</span>
                        <span>·</span>
                        <span>{domainLabel(uiLang, item.domain as EconomicsDomain)}</span>
                        <span>·</span>
                        <span className="font-medium text-fg">{item.solver_alias}</span>
                        <span>·</span>
                        <span>{formatRelativeTime(item.submitted_at, uiLang)}</span>
                        <span>·</span>
                        <span className="tabular-nums">
                          {item.existing_review_count}{' '}
                          {pick(uiLang, 'ulasan', item.existing_review_count === 1 ? 'review' : 'reviews')}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-serif text-base font-medium text-fg">
                        <span>{resolvedTitle.text}</span>
                        <LangFallbackBadge
                          isFallback={resolvedTitle.isFallback}
                          sourceLang={resolvedTitle.sourceLang}
                          uiLang={uiLang}
                          className="self-center"
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveQueueItem(item)}
                      className="btn-gold min-h-[40px] shrink-0 px-4 text-xs"
                    >
                      {pick(uiLang, 'Ulas Esai', 'Review Essay')}
                    </button>
                  </div>
                );
              })}
            </div>
            <Pagination
              currentPage={queuePage}
              totalItems={queueTotalCount}
              pageSize={queuePageSize}
              onPageChange={onQueuePageChange}
              onPageSizeChange={onQueuePageSizeChange}
              itemLabel={{ en: 'essays', id: 'esai' }}
              locale={uiLang}
              className="mt-4"
            />
            </>
          )}
        </Panel>
      )}

      {/* SUB-TAB 2: FEEDBACK ON MY ESSAYS */}
      {subTab === 'my_feedback' && (
        <Panel>
          {status !== 'authed' ? (
            <div className="flex flex-wrap items-center justify-between gap-3 py-4 text-xs text-muted">
              <p>
                {pick(
                  uiLang,
                  'Masuk dengan Google untuk melihat ulasan rekan atas esai Anda.',
                  'Sign in with Google to view peer feedback on your essays.'
                )}
              </p>
              <GoogleButton next="/problems?tab=review" />
            </div>
          ) : loading ? (
            <Loading />
          ) : myOpenOrReviewed.length === 0 ? (
            <EmptyState
              action={
                <button
                  type="button"
                  onClick={onBrowseEssayProblems}
                  className="btn-ghost text-xs"
                >
                  {pick(uiLang, 'Lihat Soal Esai', 'Browse Essay Problems')}
                </button>
              }
            >
              {pick(
                uiLang,
                'Belum ada esai Anda yang terbuka atau menerima ulasan rekan. Aktifkan "Minta Ulasan Rekan" saat mengirim esai latihan.',
                'None of your essays are open for or have received peer reviews yet. Enable "Request Peer Review" when submitting a practice essay.'
              )}
            </EmptyState>
          ) : (
            <div className="space-y-4">
              {myOpenOrReviewed.map((sub) => {
                const prob = problemById[sub.problem_id];
                const resolvedTitle = prob
                  ? resolveProblemRowTitle(prob, uiLang)
                  : { text: sub.problem_id, isFallback: false, sourceLang: null };
                const reviews = reviewsBySubmissionId[sub.id] ?? [];
                const isOpen = sub.peer_review_status === 'open';
                return (
                  <div
                    key={sub.id}
                    className="space-y-3 rounded-[2px] border border-line bg-panel/60 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/70 pb-3">
                      <div className="min-w-0 space-y-1">
                        <div className="mono flex flex-wrap items-center gap-2 text-[11px] text-subtle">
                          {prob && (
                            <Link
                              href={`/problems/${prob.code}`}
                              className="font-semibold text-gold hover:underline"
                            >
                              {prob.code}
                            </Link>
                          )}
                          <span>·</span>
                          <span>{formatDateTime(sub.created_at, uiLang)}</span>
                          <span>·</span>
                          <span
                            className={`rounded-[2px] border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                              isOpen
                                ? 'border-gold/50 bg-gold/10 text-gold'
                                : 'border-ac/50 bg-ac/10 text-ac'
                            }`}
                          >
                            {isOpen
                              ? pick(uiLang, 'Terbuka', 'Open')
                              : pick(uiLang, 'Sudah Diulas', 'Reviewed')}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-serif text-base font-medium text-fg">
                          <span>{resolvedTitle.text}</span>
                          <LangFallbackBadge
                            isFallback={resolvedTitle.isFallback}
                            sourceLang={resolvedTitle.sourceLang}
                            uiLang={uiLang}
                            className="self-center"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={toggleBusyId === sub.id}
                        onClick={() => void handleToggleMyPeerStatus(sub)}
                        className="btn-ghost min-h-[36px] shrink-0 px-3 py-1 text-xs"
                      >
                        {isOpen
                          ? pick(uiLang, 'Tutup Ulasan', 'Close Peer Review')
                          : pick(uiLang, 'Buka Kembali Ulasan', 'Reopen Peer Review')}
                      </button>
                    </div>

                    {reviews.length === 0 ? (
                      <p className="text-xs text-muted">
                        {pick(
                          uiLang,
                          'Menunggu peserta lain mengirimkan ulasan berdasarkan rubrik.',
                          'Waiting for peers to submit rubric feedback on your anonymized essay.'
                        )}
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {reviews.map((rev, idx) => (
                          <div
                            key={rev.id}
                            className="space-y-2 rounded-[2px] border border-line bg-canvas p-3 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2 border-b border-line/60 pb-1.5">
                              <span className="mono font-semibold text-fg">
                                {pick(uiLang, `Ulasan #${idx + 1}`, `Peer Review #${idx + 1}`)}
                              </span>
                              <span className="mono tabular-nums font-semibold text-gold">
                                {rev.total_score} / {rev.max_score} {pick(uiLang, 'poin', 'pts')}
                              </span>
                            </div>

                            {rev.rubric_scores.length > 0 && (
                              <div className="space-y-1">
                                {rev.rubric_scores.map((rs, rIdx) => (
                                  <div
                                    key={`${rs.criterion_id}-${rIdx}`}
                                    className="flex items-center justify-between gap-2 text-[11px]"
                                  >
                                    <span className="text-muted">
                                      {rs.criterion_title}
                                      {rs.part_label ? ` (${rs.part_label})` : ''}
                                    </span>
                                    <span className="mono tabular-nums text-fg">
                                      {rs.awarded_points} / {rs.max_points}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}

                            <p className="whitespace-pre-wrap border-t border-line/60 pt-2 leading-relaxed text-fg">
                              {rev.feedback}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      )}

      {/* SUB-TAB 3: MISTAKES & BOOKMARKS (preserved without regression) */}
      {subTab === 'mistakes_bookmarks' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-3 font-medium">
              <button
                type="button"
                onClick={() => setMbFilter('mistakes')}
                className={mbFilter === 'mistakes' ? 'font-semibold text-gold' : 'text-muted hover:text-fg'}
              >
                {pick(uiLang, 'Buku Kesalahan', 'Mistake Notebook')}{' '}
                <span className="mono tabular-nums text-[11px] text-subtle">
                  ({totalActiveMistakeCount})
                </span>
              </button>
              <span className="text-line-strong">/</span>
              <button
                type="button"
                onClick={() => setMbFilter('bookmarks')}
                className={mbFilter === 'bookmarks' ? 'font-semibold text-gold' : 'text-muted hover:text-fg'}
              >
                {pick(uiLang, 'Tersimpan', 'Bookmarked')}{' '}
                <span className="mono tabular-nums text-[11px] text-subtle">
                  ({bookmarkedProblems.length})
                </span>
              </button>
            </div>
            <p className="text-xs text-subtle">
              {mbFilter === 'mistakes'
                ? pick(
                    uiLang,
                    'Terisi otomatis dari soal yang salah pada Percobaan ke-1.',
                    'Auto-populated from problems missed on Attempt #1.'
                  )
                : pick(
                    uiLang,
                    'Soal pilihan yang Anda tandai untuk dipelajari ulang.',
                    'Problems you saved for targeted revision.'
                  )}
            </p>
          </div>

          <Panel>
            {mbFilter === 'mistakes' ? (
              totalMistakeCount === 0 ? (
                <EmptyState
                  action={
                    <button
                      type="button"
                      onClick={onBrowseProblems}
                      className="btn-ghost text-xs"
                    >
                      {t(uiLang, 'browse_problems')}
                    </button>
                  }
                >
                  {pick(
                    uiLang,
                    'Belum ada catatan kesalahan. Soal yang salah pada Percobaan ke-1 akan otomatis masuk di sini.',
                    'Your Mistake Notebook is clear. Any problem missed on Attempt #1 appears here automatically.'
                  )}
                </EmptyState>
              ) : (
                <div className="space-y-5">
                  {totalActiveMistakeCount === 0 ? (
                    <div className="border-b border-line/70 py-3 text-xs text-ac">
                      {pick(
                        uiLang,
                        'Semua kesalahan percobaan pertama Anda sudah berhasil diselesaikan.',
                        'All Attempt #1 mistakes have been cleared in practice.'
                      )}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="tbl">
                        <thead>
                          <tr>
                            <th>{t(uiLang, 'col_code')}</th>
                            <th>{t(uiLang, 'col_title')}</th>
                            <th>{t(uiLang, 'col_domain')}</th>
                            <th>{t(uiLang, 'col_status')}</th>
                            <th className="text-right">{t(uiLang, 'col_rating')}</th>
                            <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeMistakes.map((m) => (
                            <tr key={m.problem.id}>
                              <td className="mono whitespace-nowrap text-xs font-semibold text-link">
                                <Link href={`/problems/${m.problem.code}`} className="hover:underline">
                                  {m.problem.code}
                                </Link>
                              </td>
                              <td className="font-medium text-fg">
                                {(() => {
                                  const rt = resolveProblemRowTitle(m.problem, uiLang);
                                  return (
                                    <>
                                      <Link href={`/problems/${m.problem.code}`} className="hover:text-gold hover:underline">
                                        {rt.text}
                                      </Link>
                                      <LangFallbackBadge
                                        isFallback={rt.isFallback}
                                        sourceLang={rt.sourceLang}
                                        uiLang={uiLang}
                                        className="ml-1.5 align-middle"
                                      />
                                    </>
                                  );
                                })()}
                              </td>
                              <td className="whitespace-nowrap text-xs text-muted">
                                {domainLabel(uiLang, m.problem.domain)}
                              </td>
                              <td className="whitespace-nowrap text-xs">
                                <span className="mono text-[11px] font-semibold uppercase tracking-wider text-wa">
                                  {pick(uiLang, 'Belum Terpecahkan', 'Needs Review')}
                                </span>
                              </td>
                              <td className="mono tabular-nums text-right text-xs font-semibold text-fg">
                                {m.problem.rating}
                              </td>
                              <td className="whitespace-nowrap text-right">
                                <Link
                                  href={`/problems/${m.problem.code}`}
                                  className="text-xs font-medium text-gold hover:underline"
                                >
                                  {pick(uiLang, 'Latih ulang →', 'Re-drill →')}
                                </Link>
                              </td>
                            </tr>
                          ))}
                          {uniqueContestMistakes.map((cm) => {
                            const releasedPublic = problemById[cm.problem_id];
                            const href =
                              releasedPublic && !cm.is_contest_only
                                ? `/problems/${releasedPublic.code}`
                                : cm.source_contest_slug
                                  ? `/contests/${cm.source_contest_slug}?tab=review`
                                  : '/contests';
                            const codeText =
                              releasedPublic?.code || cm.problem_code || 'CNT';
                            const titleRes = resolveLocalizedTitle(
                              {
                                code: codeText,
                                title_id: cm.title_id,
                                title_en: cm.title_en,
                              },
                              uiLang
                            );
                            return (
                              <tr key={`contest-mistake-${cm.problem_id}`}>
                                <td className="mono whitespace-nowrap text-xs font-semibold text-link">
                                  <Link href={href} className="hover:underline">
                                    {codeText}
                                  </Link>
                                </td>
                                <td className="font-medium text-fg">
                                  <div className="flex flex-wrap items-baseline gap-1.5">
                                    <Link href={href} className="hover:text-gold hover:underline">
                                      {titleRes.text}
                                    </Link>
                                    {cm.source_contest_title && (
                                      <span className="mono rounded-[2px] border border-line bg-canvas px-1.5 py-0.5 text-[10px] text-muted">
                                        {cm.source_contest_title}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="whitespace-nowrap text-xs text-muted">
                                  {cm.domain
                                    ? domainLabel(uiLang, cm.domain as EconomicsDomain)
                                    : '—'}
                                </td>
                                <td className="whitespace-nowrap text-xs">
                                  <span className="mono text-[11px] font-semibold uppercase tracking-wider text-wa">
                                    {pick(uiLang, 'Dari Kontes', 'From Contest')}
                                  </span>
                                </td>
                                <td className="mono tabular-nums text-right text-xs text-muted">
                                  {releasedPublic ? releasedPublic.rating : cm.rating || '—'}
                                </td>
                                <td className="whitespace-nowrap text-right">
                                  <Link
                                    href={href}
                                    className="text-xs font-medium text-gold hover:underline"
                                  >
                                    {releasedPublic && !cm.is_contest_only
                                      ? pick(uiLang, 'Latih ulang →', 'Re-drill →')
                                      : pick(uiLang, 'Lihat Pembahasan →', 'View Review →')}
                                  </Link>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {clearedMistakes.length > 0 && (
                    <div className="rounded-[2px] border border-line bg-panel/50">
                      <button
                        type="button"
                        aria-expanded={resolvedMistakesOpen}
                        onClick={() => setResolvedMistakesOpen((v) => !v)}
                        className="flex min-h-[44px] w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-medium text-fg transition-colors hover:text-gold"
                      >
                        <span className="mono text-[11px] uppercase tracking-[0.1em] text-muted">
                          {pick(
                            uiLang,
                            `Kesalahan Tuntas (${clearedMistakes.length})`,
                            `Resolved Mistakes (${clearedMistakes.length})`
                          )}
                        </span>
                        <ChevronDown
                          strokeWidth={1.5}
                          className={`h-4 w-4 text-muted transition-transform ${
                            resolvedMistakesOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {resolvedMistakesOpen && (
                        <div className="overflow-x-auto border-t border-line px-3 py-1">
                          <table className="tbl">
                            <thead>
                              <tr>
                                <th>{t(uiLang, 'col_code')}</th>
                                <th>{t(uiLang, 'col_title')}</th>
                                <th>{t(uiLang, 'col_domain')}</th>
                                <th>{t(uiLang, 'col_status')}</th>
                                <th className="text-right">{t(uiLang, 'col_rating')}</th>
                                <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {clearedMistakes.map((m) => (
                                <tr key={m.problem.id}>
                                  <td className="mono whitespace-nowrap text-xs font-semibold text-link">
                                    <Link href={`/problems/${m.problem.code}`} className="hover:underline">
                                      {m.problem.code}
                                    </Link>
                                  </td>
                                  <td className="font-medium text-fg">
                                    {(() => {
                                      const rt = resolveProblemRowTitle(m.problem, uiLang);
                                      return (
                                        <>
                                          <Link
                                            href={`/problems/${m.problem.code}`}
                                            className="hover:text-gold hover:underline"
                                          >
                                            {rt.text}
                                          </Link>
                                          <LangFallbackBadge
                                            isFallback={rt.isFallback}
                                            sourceLang={rt.sourceLang}
                                            uiLang={uiLang}
                                            className="ml-1.5 align-middle"
                                          />
                                        </>
                                      );
                                    })()}
                                  </td>
                                  <td className="whitespace-nowrap text-xs text-muted">
                                    {domainLabel(uiLang, m.problem.domain)}
                                  </td>
                                  <td className="whitespace-nowrap text-xs">
                                    <span className="mono inline-block rounded-[2px] border border-ac/50 bg-ac/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ac">
                                      {pick(uiLang, 'Tuntas', 'Cleared')}
                                    </span>
                                  </td>
                                  <td className="mono tabular-nums text-right text-xs font-semibold text-fg">
                                    {m.problem.rating}
                                  </td>
                                  <td className="whitespace-nowrap text-right">
                                    <Link
                                      href={`/problems/${m.problem.code}`}
                                      className="text-xs font-medium text-muted hover:text-gold hover:underline"
                                    >
                                      {pick(uiLang, 'Buka →', 'View →')}
                                    </Link>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            ) : bookmarkedProblems.length === 0 ? (
              <EmptyState
                action={
                  <button
                    type="button"
                    onClick={onBrowseProblems}
                    className="btn-ghost text-xs"
                  >
                    {t(uiLang, 'browse_problems')}
                  </button>
                }
              >
                {pick(
                  uiLang,
                  'Belum ada soal yang disimpan. Klik ikon bookmark pada soal mana pun untuk menyimpannya di sini.',
                  'No bookmarked problems yet. Click the bookmark icon on any problem to save it here.'
                )}
              </EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="w-10 text-center">{t(uiLang, 'col_status')}</th>
                      <th>{t(uiLang, 'col_code')}</th>
                      <th>{t(uiLang, 'col_title')}</th>
                      <th>{t(uiLang, 'col_domain')}</th>
                      <th className="text-right">{t(uiLang, 'col_rating')}</th>
                      <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bookmarkedProblems.map((p) => {
                      const verdict = userVerdict[p.id] ?? 'UNSOLVED';
                      return (
                        <tr key={p.id}>
                          <td className="text-center">
                            <div className="flex justify-center">
                              <StatusIcon verdict={verdict} uiLang={uiLang} />
                            </div>
                          </td>
                          <td className="mono whitespace-nowrap text-xs font-semibold text-link">
                            <Link href={`/problems/${p.code}`} className="hover:underline">
                              {p.code}
                            </Link>
                          </td>
                          <td className="font-medium text-fg">
                            {(() => {
                              const rt = resolveProblemRowTitle(p, uiLang);
                              return (
                                <>
                                  <Link href={`/problems/${p.code}`} className="hover:text-gold hover:underline">
                                    {rt.text}
                                  </Link>
                                  <LangFallbackBadge
                                    isFallback={rt.isFallback}
                                    sourceLang={rt.sourceLang}
                                    uiLang={uiLang}
                                    className="ml-1.5 align-middle"
                                  />
                                </>
                              );
                            })()}
                          </td>
                          <td className="whitespace-nowrap text-xs text-muted">
                            {domainLabel(uiLang, p.domain)}
                          </td>
                          <td className="mono tabular-nums text-right text-xs font-semibold text-fg">
                            {p.rating}
                          </td>
                          <td className="whitespace-nowrap text-right">
                            <div className="inline-flex items-center gap-3">
                              <button
                                type="button"
                                disabled={bookmarkBusyId === p.id}
                                onClick={() => onToggleBookmark(p.id)}
                                className="text-[11px] text-muted hover:text-wa"
                              >
                                {pick(uiLang, 'Hapus', 'Remove')}
                              </button>
                              <Link
                                href={`/problems/${p.code}`}
                                className="text-xs font-medium text-gold hover:underline"
                              >
                                {pick(uiLang, 'Kerjakan →', 'Solve →')}
                              </Link>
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
        </div>
      )}

      {/* Interactive Peer Review Modal Drawer (loaded dynamically ONLY when opened) */}
      {activeQueueItem && (
        <PeerReviewDrawer
          open={Boolean(activeQueueItem)}
          item={activeQueueItem}
          uiLang={uiLang}
          onClose={() => setActiveQueueItem(null)}
          onSubmitted={(submittedId) => {
            setActiveQueueItem(null);
            onQueueItemReviewed(submittedId);
            setConfirmBanner(
              pick(uiLang, 'Ulasan rekan berhasil dikirim.', 'Peer review submitted.')
            );
          }}
        />
      )}
    </div>
  );
}
