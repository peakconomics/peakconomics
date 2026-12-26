'use client';

import React, { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Globe,
  Lock,
  Play,
  Plus,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { computeContestDeadlineMs, computeRemainingMs } from '@/lib/contest-engine';
import { pick, resolveLocalizedText, t } from '@/lib/i18n/dictionary';
import { resolveLocalizedField } from '@/lib/localize';
import { isMultiPartEssay, parseStoredEssayReview } from '@/lib/essay-types';
import {
  normalizeProblemRows,
  SAFE_PROBLEM_COLUMNS,
  SAFE_PROBLEM_COLUMNS_LEGACY,
} from '@/lib/problems-api';
import {
  CONTEST_CLARIFICATION_COLUMNS,
  CONTEST_DETAIL_COLUMNS,
  CONTEST_SOLVE_COLUMNS,
} from '@/lib/supabase/columns';
import { useLoad } from '@/lib/useLoad';
import { fetchProfiles, formatDateTime, ProfileMap } from '@/lib/data';
import type {
  Contest,
  ContestScheduleMode,
  ContestSolve,
  ContestStateResponse,
  Problem,
} from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { CountdownTimer } from '@/components/ui/CountdownTimer';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { EssayReviewPanel } from '@/components/problems/EssayReviewPanel';
import { ReportProblemButton } from '@/components/problems/ReportProblemModal';
import type { SavedContestQuestionSummary } from '@/components/contests/EmbeddedQuestionDrawer';

const ContestExamShell = dynamic(
  () => import('@/components/contests/ContestExamShell').then((m) => m.ContestExamShell),
  { ssr: false }
);

const EmbeddedQuestionDrawer = dynamic(
  () => import('@/components/contests/EmbeddedQuestionDrawer').then((m) => m.EmbeddedQuestionDrawer),
  { ssr: false }
);

const DeleteContestModal = dynamic(
  () => import('@/components/contests/DeleteContestModal').then((m) => m.DeleteContestModal),
  { ssr: false }
);

interface Clarification {
  id: string;
  user_id: string;
  problem_label: string;
  question: string;
  answer: string | null;
  created_at: string;
}

interface ContestDetailData {
  contest: Contest | null;
  serverOffsetMs: number;
  state: ContestStateResponse | null;
  problems: Problem[];
  registered: boolean;
  regIds: string[];
  solves: ContestSolve[];
  clarifications: Clarification[];
  profiles: ProfileMap;
}

export default function ContestDetailPage() {
  const params = useParams<{ slug: string }>();
  const router = useRouter();
  const slug = decodeURIComponent(params.slug);
  const { supabase, user, status, isAdmin, uiLang } = useAuth();

  const [tab, setTab] = useState<'overview' | 'standings' | 'clarifications'>('overview');
  const [examOpen, setExamOpen] = useState(false);
  const [startingExam, setStartingExam] = useState(false);
  const [examErr, setExamErr] = useState<string | null>(null);
  const [activeDeadlineMs, setActiveDeadlineMs] = useState<number | null>(null);
  const [activeOffsetMs, setActiveOffsetMs] = useState<number>(0);
  const [activeExamProblems, setActiveExamProblems] = useState<Problem[] | null>(null);

  // Admin question drawer, release & delete modal state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [releaseNotice, setReleaseNotice] = useState<string | null>(null);

  // Clarifications form
  const [clarLabel, setClarLabel] = useState('A');
  const [clarQ, setClarQ] = useState('');
  const [clarBusy, setClarBusy] = useState(false);
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});

  const batchFetchContestProblems = useCallback(
    async (contest: Contest): Promise<Problem[]> => {
      if (!supabase || contest.problems.length === 0) return [];
      const ids = contest.problems
        .map((s) => s.problem_id)
        .filter((v): v is string => Boolean(v));
      const codes = contest.problems.map((s) => s.problem_code);

      const primary =
        ids.length > 0
          ? await supabase.from('problems_public').select(SAFE_PROBLEM_COLUMNS).in('id', ids)
          : await supabase.from('problems_public').select(SAFE_PROBLEM_COLUMNS).in('code', codes);

      let rowsData: unknown[] | null = primary.data;
      let rowsErr = primary.error;

      if (rowsErr && /problems_public|essay_parts|is_official/i.test(rowsErr.message)) {
        const retry1 =
          ids.length > 0
            ? await supabase.from('problems').select(SAFE_PROBLEM_COLUMNS).in('id', ids)
            : await supabase.from('problems').select(SAFE_PROBLEM_COLUMNS).in('code', codes);
        rowsData = retry1.data;
        rowsErr = retry1.error;
        if (rowsErr && /essay_parts|is_official/i.test(rowsErr.message)) {
          const retry2 =
            ids.length > 0
              ? await supabase.from('problems').select(SAFE_PROBLEM_COLUMNS_LEGACY).in('id', ids)
              : await supabase.from('problems').select(SAFE_PROBLEM_COLUMNS_LEGACY).in('code', codes);
          rowsData = retry2.data;
        }
      }

      const byId = new Map(normalizeProblemRows(rowsData as unknown[]).map((p) => [p.id, p]));
      const byCode = new Map(normalizeProblemRows(rowsData as unknown[]).map((p) => [p.code, p]));
      return contest.problems
        .map((slot) => (slot.problem_id ? byId.get(slot.problem_id) : undefined) ?? byCode.get(slot.problem_code))
        .filter((p): p is Problem => Boolean(p));
    },
    [supabase]
  );

  const { data, loading, error, reload } = useLoad<ContestDetailData>(async () => {
    if (!supabase) {
      return {
        contest: null,
        serverOffsetMs: 0,
        state: null,
        problems: [],
        registered: false,
        regIds: [],
        solves: [],
        clarifications: [],
        profiles: {},
      };
    }

    const { data: contestRow, error: cErr } = await supabase
      .from('contests')
      .select(CONTEST_DETAIL_COLUMNS)
      .eq('slug', slug)
      .maybeSingle();

    if (cErr) throw new Error(cErr.message);
    if (!contestRow) {
      return {
        contest: null,
        serverOffsetMs: 0,
        state: null,
        problems: [],
        registered: false,
        regIds: [],
        solves: [],
        clarifications: [],
        profiles: {},
      };
    }

    const contest = contestRow as Contest;

    // Batch fetch server state, registrations, solves, clarifications, and readable problems in parallel
    const [stateRes, regsRes, solvesRes, clarsRes, probs] = await Promise.all([
      supabase.rpc('get_contest_state', { p_contest_id: contest.id }),
      supabase.from('contest_registrations').select('user_id').eq('contest_id', contest.id),
      supabase.from('contest_solves').select(CONTEST_SOLVE_COLUMNS).eq('contest_id', contest.id),
      supabase
        .from('contest_clarifications')
        .select(CONTEST_CLARIFICATION_COLUMNS)
        .eq('contest_id', contest.id)
        .order('created_at', { ascending: false }),
      batchFetchContestProblems(contest),
    ]);

    const stateData =
      !stateRes.error && stateRes.data && typeof stateRes.data === 'object'
        ? (stateRes.data as ContestStateResponse)
        : null;

    const serverNowMs = stateData?.server_now ? new Date(stateData.server_now).getTime() : NaN;
    const serverOffsetMs = Number.isFinite(serverNowMs) ? serverNowMs - Date.now() : 0;

    const regIds = ((regsRes.data ?? []) as { user_id: string }[]).map((r) => r.user_id);
    const solves = (solvesRes.data ?? []) as ContestSolve[];
    const clarifications = (clarsRes.data ?? []) as Clarification[];
    const proctorUserIds = (stateData?.host_proctor_summary ?? []).map((p) => p.user_id);

    const profiles = await fetchProfiles(supabase, [
      ...regIds,
      ...solves.map((s) => s.user_id),
      ...clarifications.map((c) => c.user_id),
      ...proctorUserIds,
    ]);

    return {
      contest,
      serverOffsetMs,
      state: stateData,
      problems: probs,
      registered: Boolean(user && regIds.includes(user.id)),
      regIds,
      solves,
      clarifications,
      profiles,
    };
  }, [supabase, slug, user?.id, batchFetchContestProblems]);

  const handleToggleReg = async () => {
    if (!supabase || !user || !data?.contest) return;
    if (data.registered) {
      await supabase
        .from('contest_registrations')
        .delete()
        .eq('contest_id', data.contest.id)
        .eq('user_id', user.id);
    } else {
      await supabase
        .from('contest_registrations')
        .insert({ contest_id: data.contest.id, user_id: user.id });
    }
    invalidateCachePrefix('contests:');
    reload();
  };

  const handleStartOrResumeExam = async () => {
    if (!supabase || !user || !data?.contest || startingExam) return;
    setExamErr(null);
    setStartingExam(true);

    try {
      const { data: startRes, error: startErr } = await supabase.rpc('start_contest_attempt', {
        p_contest_id: data.contest.id,
      });

      if (startErr) {
        if (/contest_not_started/i.test(startErr.message)) {
          setExamErr(pick(uiLang, 'Kontes belum dimulai.', 'Contest has not started yet.'));
        } else if (/contest_ended/i.test(startErr.message)) {
          setExamErr(pick(uiLang, 'Jendela kontes telah ditutup.', 'Contest window has closed.'));
        } else {
          setExamErr(startErr.message);
        }
        return;
      }

      const payload = (startRes ?? {}) as {
        server_now?: string;
        deadline_at?: string;
        finished_at?: string | null;
      };

      if (payload.finished_at) {
        reload();
        return;
      }

      const srvNowMs = payload.server_now ? new Date(payload.server_now).getTime() : Date.now();
      const offsetMs = Number.isFinite(srvNowMs) ? srvNowMs - Date.now() : 0;
      const dlMs = payload.deadline_at
        ? new Date(payload.deadline_at).getTime()
        : computeContestDeadlineMs({
            scheduleMode: data.contest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized',
            endsAt: data.contest.ends_at,
            durationMinutes: data.contest.duration_minutes,
          });

      // Now that `started_at` is persisted, batch pre-fetch ALL contest problems (including `contest_only`)
      const fetchedProblems = await batchFetchContestProblems(data.contest);

      if (fetchedProblems.length === 0) {
        setExamErr(
          pick(
            uiLang,
            'Soal kontes belum siap dimuat. Pastikan migrasi database 012 telah dijalankan.',
            'Contest questions could not be loaded. Ensure database migration 012 is applied.'
          )
        );
        return;
      }

      setActiveOffsetMs(offsetMs);
      setActiveDeadlineMs(dlMs ?? new Date(data.contest.ends_at).getTime());
      setActiveExamProblems(fetchedProblems);
      setExamOpen(true);
    } finally {
      setStartingExam(false);
    }
  };

  const handleReleaseQuestions = async () => {
    if (!supabase || !isAdmin || !data?.contest || releasing) return;
    setReleasing(true);
    setReleaseNotice(null);
    try {
      const { data: res, error: relErr } = await supabase.rpc('release_contest_problems', {
        p_contest_id: data.contest.id,
      });
      if (relErr) {
        setExamErr(relErr.message);
        return;
      }
      const count = (res as { released_count?: number } | null)?.released_count ?? 0;
      setReleaseNotice(
        pick(
          uiLang,
          `${count} soal khusus kontes berhasil dirilis ke Arsip Soal publik.`,
          `Released ${count} contest-only question(s) into the public Problem Archive.`
        )
      );
      invalidateCachePrefix('problems:');
      invalidateCachePrefix('contests:');
      reload();
    } finally {
      setReleasing(false);
    }
  };

  const handleAppendQuestion = async (saved: SavedContestQuestionSummary) => {
    if (!data?.contest) return;
    const existing = data.contest.problems ?? [];
    const nextLabel = String.fromCharCode(65 + existing.length);
    const nextSlots = [
      ...existing,
      {
        label: nextLabel,
        problem_code: saved.code,
        problem_id: saved.id,
        points: saved.points,
      },
    ];
    await fetch(`/api/contests/${data.contest.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problems: nextSlots }),
    });
    invalidateCachePrefix('contests:');
    invalidateCachePrefix('problems:');
    reload();
  };

  const handleAskClarification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user || !data?.contest || !clarQ.trim()) return;
    setClarBusy(true);
    await supabase.from('contest_clarifications').insert({
      contest_id: data.contest.id,
      user_id: user.id,
      problem_label: clarLabel,
      question: clarQ.trim(),
    });
    setClarBusy(false);
    setClarQ('');
    reload();
  };

  const handleAnswerClarification = async (clarId: string) => {
    if (!supabase || !isAdmin) return;
    const ans = (answerDrafts[clarId] ?? '').trim();
    if (!ans) return;
    await supabase
      .from('contest_clarifications')
      .update({ answer: ans, answered_at: new Date().toISOString() })
      .eq('id', clarId);
    reload();
  };

  // Build standings cleanly combining contest_solves & host_proctor_summary
  const standings = useMemo(() => {
    if (!data?.contest) return [];
    const proctorByUser = new Map(
      (data.state?.host_proctor_summary ?? []).map((p) => [p.user_id, p])
    );

    const byUser = new Map<
      string,
      {
        userId: string;
        score: number;
        penalty: number;
        byLabel: Record<string, ContestSolve>;
        violations: number | null;
        finishReason: string | null;
      }
    >();

    for (const uid of data.regIds) {
      const pInfo = proctorByUser.get(uid);
      byUser.set(uid, {
        userId: uid,
        score: pInfo?.total_score ?? 0,
        penalty: pInfo?.penalty_minutes ?? 0,
        byLabel: {},
        violations: pInfo ? pInfo.tab_switch_count : null,
        finishReason: pInfo?.finish_reason ?? null,
      });
    }

    for (const s of data.solves) {
      const pInfo = proctorByUser.get(s.user_id);
      const cur = byUser.get(s.user_id) ?? {
        userId: s.user_id,
        score: 0,
        penalty: 0,
        byLabel: {},
        violations: pInfo ? pInfo.tab_switch_count : null,
        finishReason: pInfo?.finish_reason ?? null,
      };
      cur.byLabel[s.label] = s;
      if (!pInfo) {
        if (s.solved) {
          cur.score += s.score;
          cur.penalty += (s.solved_minute ?? 0) + Math.max(0, s.attempts - 1) * 10;
        }
      }
      byUser.set(s.user_id, cur);
    }

    for (const pInfo of data.state?.host_proctor_summary ?? []) {
      const cur = byUser.get(pInfo.user_id);
      if (cur) {
        cur.score = pInfo.total_score;
        cur.penalty = pInfo.penalty_minutes;
        cur.violations = pInfo.tab_switch_count;
        cur.finishReason = pInfo.finish_reason;
      } else {
        byUser.set(pInfo.user_id, {
          userId: pInfo.user_id,
          score: pInfo.total_score,
          penalty: pInfo.penalty_minutes,
          byLabel: {},
          violations: pInfo.tab_switch_count,
          finishReason: pInfo.finish_reason,
        });
      }
    }

    return [...byUser.values()].sort((a, b) => b.score - a.score || a.penalty - b.penalty);
  }, [data]);

  // Never unmount visible contest content on background reload!
  if (loading && !data) {
    return (
      <Container>
        <Loading />
      </Container>
    );
  }
  if (error) {
    return (
      <Container>
        <ErrorNote message={error} />
      </Container>
    );
  }
  if (!data?.contest) {
    return (
      <Container>
        <Panel>
          <EmptyState
            action={
              <Link href="/contests" className="btn-ghost text-xs">
                ← {t(uiLang, 'nav_contests')}
              </Link>
            }
          >
            {pick(uiLang, 'Kontes tidak ditemukan.', 'Contest not found.')}
          </EmptyState>
        </Panel>
      </Container>
    );
  }

  const contest = data.contest;
  const serverNowMs = Date.now() + data.serverOffsetMs;
  const startMs = new Date(contest.starts_at).getTime();
  const endMs = new Date(contest.ends_at).getTime();
  const phase: 'upcoming' | 'active' | 'past' =
    serverNowMs < startMs ? 'upcoming' : serverNowMs < endMs ? 'active' : 'past';
  const scheduleMode: ContestScheduleMode =
    contest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';

  const participant = data.state?.participant ?? null;
  const hasFinished = Boolean(participant?.finished_at);
  const hasActiveAttempt = Boolean(participant?.started_at && !participant?.finished_at);
  const savedAnswersMap: Record<string, string> = {};
  for (const row of data.state?.saved_answers ?? []) {
    savedAnswersMap[row.problem_id] = row.answer_text;
  }

  const personalDeadlineMs =
    activeDeadlineMs ??
    (data.state?.deadline_at
      ? new Date(data.state.deadline_at).getTime()
      : computeContestDeadlineMs({
          scheduleMode,
          endsAt: contest.ends_at,
          durationMinutes: contest.duration_minutes,
          startedAt: participant?.started_at,
        }));

  const attemptTimeLeft = personalDeadlineMs
    ? computeRemainingMs(personalDeadlineMs, Date.now(), data.serverOffsetMs)
    : 0;

  const isHostOrAdmin = isAdmin || (user && contest.created_by === user.id);
  const maxViolations = contest.max_tab_violations ?? 3;

  // Render full-viewport Locked Exam Shell when exam is actively open
  if (examOpen && personalDeadlineMs && (activeExamProblems ?? data.problems).length > 0) {
    return (
      <ContestExamShell
        contest={contest}
        problems={activeExamProblems ?? data.problems}
        deadlineMs={personalDeadlineMs}
        serverOffsetMs={activeOffsetMs || data.serverOffsetMs}
        initialAnswers={savedAnswersMap}
        initialViolations={participant?.tab_switch_count ?? 0}
        onFinished={() => {
          setExamOpen(false);
          setActiveExamProblems(null);
          reload();
        }}
      />
    );
  }

  return (
    <Container className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <Link
          href="/contests"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-gold"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>{t(uiLang, 'nav_contests')}</span>
        </Link>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="btn-ghost px-3 py-1 text-xs"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>{pick(uiLang, 'Tambah Soal Kontes', 'Add Contest Question')}</span>
            </button>
            {!contest.problems_released && (
              <button
                type="button"
                disabled={releasing}
                onClick={() => void handleReleaseQuestions()}
                className="btn-ghost border-gold/50 px-3 py-1 text-xs text-gold hover:bg-gold/10"
              >
                <Globe className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>
                  {releasing
                    ? pick(uiLang, 'Merilis…', 'Releasing…')
                    : pick(uiLang, 'Rilis Soal ke Arsip Publik', 'Release Questions to Public Archive')}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setDeleteModalOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border border-[#C95B4C] px-3 py-1 text-xs font-medium text-[#C95B4C] transition-colors hover:bg-[#C95B4C]/10"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>{pick(uiLang, 'Hapus Kontes', 'Delete Contest')}</span>
            </button>
          </div>
        )}
      </div>

      {/* Editorial Contest Masthead */}
      <section className="space-y-4 border-b border-line-strong/80 pb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="mono flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] uppercase tracking-[0.12em] text-subtle">
              <span className="text-gold">
                {scheduleMode === 'open_window'
                  ? pick(
                      uiLang,
                      `JENDELA TERBUKA · TIMER PRIBADI ${contest.duration_minutes} MNT`,
                      `OPEN WINDOW · ${contest.duration_minutes} MIN PERSONAL TIMER`
                    )
                  : pick(uiLang, 'SERENTAK · JADWAL HOST', 'SYNCHRONIZED · HOST SCHEDULE')}
              </span>
              <span>·</span>
              <span>
                {contest.problems.length} {pick(uiLang, 'soal', 'questions')}
              </span>
              {contest.tab_lock_enabled !== false && (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 text-fg">
                    <Shield className="h-3 w-3 text-gold" strokeWidth={1.5} />
                    {pick(uiLang, `Tab-Lock (${maxViolations} batas)`, `Tab-Lock (${maxViolations} max strikes)`)}
                  </span>
                </>
              )}
              {contest.problems_released && (
                <>
                  <span>·</span>
                  <span className="text-ac">{pick(uiLang, 'Soal Dirilis ke Arsip', 'Questions Public')}</span>
                </>
              )}
            </div>

            {(() => {
              const resolvedContestTitle = resolveLocalizedField(
                uiLang === 'id' ? contest.title_id : contest.title_en,
                uiLang === 'id' ? contest.title_en : contest.title_id,
                contest.slug,
                { primaryLang: uiLang, code: contest.slug }
              );
              const resolvedContestDesc = resolveLocalizedField(
                uiLang === 'id' ? contest.description_id : contest.description_en,
                uiLang === 'id' ? contest.description_en : contest.description_id,
                '',
                { primaryLang: uiLang }
              );
              return (
                <>
                  <h1 className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
                    <span>{resolvedContestTitle.text}</span>
                    <LangFallbackBadge
                      isFallback={resolvedContestTitle.isFallback}
                      sourceLang={resolvedContestTitle.sourceLang}
                      uiLang={uiLang}
                      className="self-center"
                    />
                  </h1>

                  {resolvedContestDesc.text && (
                    <p className="mt-2 max-w-2xl text-sm text-muted">
                      {resolvedContestDesc.text}
                    </p>
                  )}
                </>
              );
            })()}

            <div className="mono mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              <span>
                {scheduleMode === 'open_window'
                  ? pick(uiLang, 'Buka:', 'Opens:')
                  : pick(uiLang, 'Mulai:', 'Starts:')}{' '}
                <strong className="font-medium text-fg">{formatDateTime(contest.starts_at, uiLang)}</strong>
              </span>
              <span>
                {scheduleMode === 'open_window'
                  ? pick(uiLang, 'Tutup:', 'Closes:')
                  : pick(uiLang, 'Selesai:', 'Ends:')}{' '}
                <strong className="font-medium text-fg">{formatDateTime(contest.ends_at, uiLang)}</strong>
              </span>
            </div>
          </div>

          {/* Right Action & Server-Anchored Clock */}
          <div className="flex flex-col items-end gap-2.5">
            {phase === 'upcoming' && (
              <div className="rounded-[2px] border border-line bg-panel px-4 py-2.5 text-right">
                <div className="mono text-[10px] uppercase tracking-[0.12em] text-subtle">
                  {pick(uiLang, 'Mulai dalam', 'Starts in')}
                </div>
                <CountdownTimer
                  targetIso={contest.starts_at}
                  serverOffsetMs={data.serverOffsetMs}
                  onExpire={reload}
                  className="text-lg font-semibold text-gold"
                />
              </div>
            )}

            {phase === 'active' && !hasFinished && (
              <div className="rounded-[2px] border border-line bg-panel px-4 py-2.5 text-right">
                <div className="mono text-[10px] uppercase tracking-[0.12em] text-subtle">
                  {hasActiveAttempt && scheduleMode === 'open_window'
                    ? pick(uiLang, 'Sisa Waktu Pribadi', 'Personal Time Left')
                    : pick(uiLang, 'Berakhir dalam', 'Ends in')}
                </div>
                <CountdownTimer
                  targetIso={
                    hasActiveAttempt && personalDeadlineMs
                      ? new Date(personalDeadlineMs).toISOString()
                      : contest.ends_at
                  }
                  serverOffsetMs={data.serverOffsetMs}
                  urgentWarning
                  onExpire={reload}
                  className="text-lg font-semibold text-gold"
                />
              </div>
            )}

            {phase === 'past' && (
              <div className="mono rounded-[2px] border border-line px-3 py-1.5 text-xs uppercase tracking-[0.12em] text-muted">
                {pick(uiLang, 'Kontes Selesai', 'Contest Ended')}
              </div>
            )}

            {/* Primary Lobby CTA */}
            {status !== 'authed' ? (
              <Link href="/login" className="btn-gold text-xs">
                {pick(uiLang, 'Masuk untuk Mengikuti Kontes', 'Log in to Enter Contest')}
              </Link>
            ) : phase === 'upcoming' ? (
              <button
                type="button"
                onClick={() => void handleToggleReg()}
                className={data.registered ? 'btn-ghost text-xs' : 'btn-gold text-xs'}
              >
                {data.registered
                  ? pick(uiLang, 'Terdaftar', 'Registered')
                  : pick(uiLang, 'Daftar Kontes', 'Register')}
              </button>
            ) : phase === 'active' && !hasFinished ? (
              <button
                type="button"
                disabled={startingExam || (hasActiveAttempt && attemptTimeLeft <= 0)}
                onClick={() => void handleStartOrResumeExam()}
                className="btn-gold px-5 py-2.5 text-xs"
              >
                <Play className="h-3.5 w-3.5" strokeWidth={2} />
                <span>
                  {startingExam
                    ? pick(uiLang, 'Mempersiapkan Ujian…', 'Preparing Exam…')
                    : hasActiveAttempt
                      ? pick(uiLang, 'Lanjutkan Ujian', 'Resume Exam')
                      : pick(uiLang, 'Mulai Ujian', 'Start Exam')}
                </span>
              </button>
            ) : null}
          </div>
        </div>

        {examErr && <ErrorNote message={examErr} />}
        {releaseNotice && (
          <div className="border-l-2 border-ac bg-ac/10 px-3.5 py-2 text-xs text-ac">{releaseNotice}</div>
        )}
      </section>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-line">
        <button
          type="button"
          onClick={() => setTab('overview')}
          className={`tab ${tab === 'overview' ? 'tab-active' : ''}`}
        >
          {hasFinished
            ? pick(uiLang, 'Hasil & Pembahasan', 'Results & Review')
            : pick(uiLang, 'Informasi & Soal', 'Briefing & Overview')}
        </button>
        <button
          type="button"
          onClick={() => setTab('standings')}
          className={`tab ${tab === 'standings' ? 'tab-active' : ''}`}
        >
          {pick(uiLang, 'Klasemen', 'Standings')} ({standings.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('clarifications')}
          className={`tab ${tab === 'clarifications' ? 'tab-active' : ''}`}
        >
          {pick(uiLang, 'Klarifikasi', 'Clarifications')} ({data.clarifications.length})
        </button>
      </div>

      {/* Overview / Post-Finish Results Tab */}
      {tab === 'overview' && (
        <div className="space-y-6">
          {/* Post-Finish Summary & Green/Red Review */}
          {hasFinished && participant && (
            <Panel title={pick(uiLang, 'Ringkasan Ujian Anda', 'Your Attempt Summary')}>
              <div className="grid grid-cols-2 gap-4 py-3 sm:grid-cols-4">
                <div className="rounded-[2px] border border-line bg-panel p-3.5">
                  <div className="eyebrow">{pick(uiLang, 'Total Skor', 'Total Score')}</div>
                  <div className="mono tabular-nums mt-1 text-2xl font-semibold text-gold">
                    {participant.total_score}
                  </div>
                </div>
                <div className="rounded-[2px] border border-line bg-panel p-3.5">
                  <div className="eyebrow">{pick(uiLang, 'Status Selesai', 'Finish Reason')}</div>
                  <div className="mt-1.5 text-sm font-medium text-fg">
                    {participant.finish_reason === 'timeout'
                      ? pick(uiLang, 'Waktu Habis', 'Time Expired')
                      : participant.finish_reason === 'tab_violation'
                        ? pick(uiLang, 'Batas Tab-Lock', 'Tab-Lock Auto-Submit')
                        : pick(uiLang, 'Dikumpulkan Manual', 'Submitted Manually')}
                  </div>
                </div>
                <div className="rounded-[2px] border border-line bg-panel p-3.5">
                  <div className="eyebrow">{pick(uiLang, 'Waktu Pengerjaan', 'Elapsed Time')}</div>
                  <div className="mono tabular-nums mt-1 text-lg font-medium text-fg">
                    {participant.penalty_minutes}m
                  </div>
                </div>
                <div className="rounded-[2px] border border-line bg-panel p-3.5">
                  <div className="eyebrow">{pick(uiLang, 'Pelanggaran Tab-Lock', 'Tab-Lock Strikes')}</div>
                  <div
                    className={`mono tabular-nums mt-1 text-lg font-medium ${
                      participant.tab_switch_count > 0 ? 'text-wa' : 'text-ac'
                    }`}
                  >
                    {participant.tab_switch_count} / {maxViolations}
                  </div>
                </div>
              </div>

              {data.state?.review && data.state.review.length > 0 ? (
                <div className="mt-4 space-y-3 border-t border-line pt-4">
                  <div className="eyebrow">
                    {pick(uiLang, 'Rincian Jawaban & Pembahasan', 'Answer Breakdown & Editorials')}
                  </div>
                  {data.state.review.map((item) => {
                    const prob = data.problems.find((p) => p.id === item.problem_id);
                    const editorial =
                      uiLang === 'id'
                        ? item.editorial_id || item.editorial_en
                        : item.editorial_en || item.editorial_id;
                    const isCorrect = item.is_correct === true;
                    const isWrong = item.is_correct === false;

                    return (
                      <div
                        key={item.problem_id}
                        className={`rounded-[2px] border border-l-[3px] p-4 ${
                          isCorrect
                            ? 'border-line border-l-ac bg-ac/10'
                            : isWrong
                              ? 'border-line border-l-wa bg-wa/10'
                              : 'border-line border-l-gold bg-panel'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`mono inline-flex h-6 w-6 items-center justify-center rounded-[2px] text-xs font-semibold ${
                                isCorrect
                                  ? 'bg-ac text-[#111410]'
                                  : isWrong
                                    ? 'bg-wa text-[#F0EDE4]'
                                    : 'bg-gold text-[#141A10]'
                              }`}
                            >
                              {item.problem_label}
                            </span>
                            <span className="font-serif text-base font-medium text-fg">
                              {prob
                                ? resolveLocalizedText(prob.statements?.[uiLang]?.title, uiLang, prob.code)
                                : item.problem_label}
                            </span>
                          </div>

                          <div className="mono tabular-nums flex items-center gap-3 text-xs">
                            {typeof item.correct_count === 'number' &&
                            typeof item.total_count === 'number' &&
                            item.total_count > 0 &&
                            item.correct_count > 0 &&
                            item.correct_count < item.total_count ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-gold">
                                {pick(
                                  uiLang,
                                  `Sebagian (${item.correct_count}/${item.total_count})`,
                                  `Partial (${item.correct_count}/${item.total_count})`
                                )}
                              </span>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  isCorrect ? 'text-ac' : isWrong ? 'text-wa' : 'text-gold'
                                }`}
                              >
                                {isCorrect ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" strokeWidth={2} />
                                    {pick(uiLang, 'Benar', 'Correct')}
                                  </>
                                ) : isWrong ? (
                                  <>
                                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                                    {pick(uiLang, 'Salah', 'Incorrect')}
                                  </>
                                ) : (
                                  pick(uiLang, 'Tercatat', 'Recorded')
                                )}
                              </span>
                            )}
                            <span className="font-semibold text-fg">
                              {item.score} / {item.max_score}
                            </span>
                          </div>
                        </div>

                        {prob?.format === 'ESSAY' ? (
                          <div className="mt-3 space-y-3">
                            {/* Submitted Essay Responses (Multi-Part or Legacy) */}
                            {(() => {
                              const parts = isMultiPartEssay(prob.essay_parts) ? prob.essay_parts! : [];
                              const answersMap: Record<string, string> = (() => {
                                if (item.essay_answers && typeof item.essay_answers === 'object') {
                                  return item.essay_answers;
                                }
                                if (item.answer_text?.trim().startsWith('{')) {
                                  try {
                                    const parsed = JSON.parse(item.answer_text) as unknown;
                                    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                                      return parsed as Record<string, string>;
                                    }
                                  } catch {
                                    // fall through
                                  }
                                }
                                return { legacy: item.answer_text || '' };
                              })();

                              if (parts.length > 0) {
                                return (
                                  <div className="space-y-2">
                                    {parts.map((part) => {
                                      const ans = (answersMap[part.id] ?? '').trim();
                                      return (
                                        <div
                                          key={part.id}
                                          className="rounded-[2px] border border-line bg-canvas p-2.5 text-xs"
                                        >
                                          <div className="mono mb-1 flex items-center justify-between text-[11px] font-semibold text-gold">
                                            <span>{pick(uiLang, `Bagian ${part.label})`, `Part ${part.label})`)}</span>
                                            <span className="tabular-nums text-subtle">
                                              [{part.max_points} {pick(uiLang, 'poin', 'pts')}]
                                            </span>
                                          </div>
                                          <p className="whitespace-pre-wrap text-fg">
                                            {ans || pick(uiLang, '(Tidak dijawab)', '(Left blank)')}
                                          </p>
                                        </div>
                                      );
                                    })}
                                  </div>
                                );
                              }

                              return (
                                <div className="rounded-[2px] border border-line bg-canvas p-2.5 text-xs">
                                  <div className="mono mb-1 text-[10px] uppercase tracking-wider text-subtle">
                                    {pick(uiLang, 'Jawaban Esai Anda', 'Your Essay Response')}
                                  </div>
                                  <p className="whitespace-pre-wrap text-fg">
                                    {answersMap.legacy || item.answer_text || '—'}
                                  </p>
                                </div>
                              );
                            })()}

                            {/* Post-Finish Unlocked Automated Essay Review (NEVER mounted during live exam) */}
                            {item.submission_id && (
                              <EssayReviewPanel
                                submissionId={item.submission_id}
                                targetTable="contest_submissions"
                                problemId={item.problem_id}
                                contestId={contest.id}
                                essayParts={prob.essay_parts ?? null}
                                essayPartKeys={item.essay_part_keys ?? null}
                                editorial={editorial || null}
                                initialReview={parseStoredEssayReview(item.ai_review)}
                                autoRun={false}
                                uiLang={uiLang}
                                statementLang={uiLang}
                              />
                            )}
                          </div>
                        ) : (
                          <>
                            <div className="mono mt-2.5 flex flex-wrap items-center gap-4 text-xs">
                              <span>
                                {pick(uiLang, 'Jawaban Anda:', 'Your Answer:')}{' '}
                                <strong className={isCorrect ? 'text-ac' : isWrong ? 'text-wa' : 'text-fg'}>
                                  {item.answer_text || '—'}
                                </strong>
                              </span>
                              {item.correct_option && (
                                <span>
                                  {pick(uiLang, 'Jawaban Benar:', 'Correct Answer:')}{' '}
                                  <strong className="text-ac">{item.correct_option}</strong>
                                </span>
                              )}
                            </div>

                            {editorial && (
                              <details className="mt-3 border-t border-line/70 pt-2.5">
                                <summary className="cursor-pointer text-xs font-medium text-gold hover:underline">
                                  {pick(uiLang, 'Lihat Pembahasan Resmi', 'Read Official Editorial')}
                                </summary>
                                <div className="mt-2.5">
                                  <MarkdownMath content={editorial} />
                                </div>
                              </details>
                            )}
                          </>
                        )}

                        <div className="mt-3 border-t border-line/70 pt-2.5">
                          <ReportProblemButton
                            problemId={item.problem_id}
                            problemCode={prob?.code || item.problem_label}
                            nextPath={`/contests/${contest.slug}`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-3 text-xs text-muted">
                  {pick(
                    uiLang,
                    'Jawaban Anda telah dikunci. Rincian kunci jawaban akan tersedia setelah jendela kontes berakhir.',
                    'Your submission is locked. Detailed answer breakdowns unlock once the contest window closes.'
                  )}
                </p>
              )}
            </Panel>
          )}

          {/* Exam Rules & Briefing */}
          <Panel title={pick(uiLang, 'Aturan & Struktur Ujian', 'Exam Briefing & Integrity Rules')}>
            <div className="grid grid-cols-1 gap-4 py-3 text-xs text-muted sm:grid-cols-2">
              <div className="space-y-1.5 rounded-[2px] border border-line bg-panel p-4">
                <div className="flex items-center gap-2 font-semibold text-fg">
                  <Clock className="h-4 w-4 text-gold" strokeWidth={1.5} />
                  <span>
                    {scheduleMode === 'open_window'
                      ? pick(uiLang, 'Mode Jendela Terbuka (Timer Pribadi)', 'Open Window Mode (Personal Timer)')
                      : pick(uiLang, 'Mode Serentak (Jadwal Host)', 'Synchronized Mode (Shared Clock)')}
                  </span>
                </div>
                <p className="leading-relaxed">
                  {scheduleMode === 'open_window'
                    ? pick(
                        uiLang,
                        `Timer pribadi Anda (${contest.duration_minutes} menit) dimulai tepat saat Anda menekan "Mulai Ujian" dan tidak direset jika halaman dimuat ulang. Waktu tetap dibatasi oleh penutupan jendela kontes.`,
                        `Your personal ${contest.duration_minutes}-minute countdown starts the moment you click "Start Exam" and survives page refreshes, capped by the window closing time.`
                      )
                    : pick(
                        uiLang,
                        `Seluruh peserta mengikuti jam server yang sama (${contest.duration_minutes} menit) dan ujian berakhir serentak.`,
                        `All participants share the exact same server-anchored ${contest.duration_minutes}-minute clock and end simultaneously.`
                      )}
                </p>
              </div>

              <div className="space-y-1.5 rounded-[2px] border border-line bg-panel p-4">
                <div className="flex items-center gap-2 font-semibold text-fg">
                  <Lock className="h-4 w-4 text-gold" strokeWidth={1.5} />
                  <span>
                    {contest.tab_lock_enabled !== false
                      ? pick(uiLang, 'Pengawasan Fokus & Tab-Lock Aktif', 'Tab-Lock Focus Mode Active')
                      : pick(uiLang, 'Pengawasan Tab-Lock Nonaktif', 'Standard Exam Mode')}
                  </span>
                </div>
                <p className="leading-relaxed">
                  {contest.tab_lock_enabled !== false
                    ? pick(
                        uiLang,
                        `Ujian berjalan dalam layar penuh tanpa menu navigasi. Keluar dari layar penuh atau berpindah tab akan tercatat; mencapai ${maxViolations} pelanggaran akan mengumpulkan jawaban secara otomatis.`,
                        `The exam runs in fullscreen without navigation chrome. Exiting fullscreen or switching tabs is logged; reaching ${maxViolations} strikes auto-submits your exam.`
                      )
                    : pick(
                        uiLang,
                        'Semua soal dimuat sekaligus sehingga perpindahan antar soal berlangsung instan tanpa jeda muat ulang.',
                        'All questions pre-load in a single batch for instant 0ms navigation between problems.'
                      )}
                </p>
              </div>
            </div>

            {/* Question Syllabus Preview (Titles hidden for unstarted non-admins to prevent spoilers!) */}
            <div className="mt-2 overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="w-16">#</th>
                    <th>{pick(uiLang, 'Soal', 'Question')}</th>
                    <th className="w-24 text-right">{pick(uiLang, 'Poin', 'Points')}</th>
                  </tr>
                </thead>
                <tbody>
                  {contest.problems.map((slot) => {
                    const prob =
                      data.problems.find((p) => p.id === slot.problem_id || p.code === slot.problem_code) ?? null;
                    const canRevealTitle = Boolean(isHostOrAdmin || hasFinished || contest.problems_released);
                    const title =
                      canRevealTitle && prob
                        ? resolveLocalizedText(prob.statements?.[uiLang]?.title, uiLang, prob.code)
                        : pick(uiLang, 'Terkunci hingga Anda memulai ujian', 'Locked until you start the exam');

                    return (
                      <tr key={slot.label}>
                        <td className="mono font-semibold text-gold">{slot.label}</td>
                        <td className={canRevealTitle ? 'text-fg' : 'italic text-subtle'}>
                          {title}
                        </td>
                        <td className="mono tabular-nums text-right text-xs text-muted">
                          {slot.points} pts
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {/* Standings Tab */}
      {tab === 'standings' && (
        <Panel title={pick(uiLang, 'Klasemen', 'Standings')}>
          {standings.length === 0 ? (
            <EmptyState>
              {pick(uiLang, 'Belum ada peserta pada klasemen.', 'No participants on the standings yet.')}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="w-12">#</th>
                    <th>{t(uiLang, 'col_user')}</th>
                    <th className="w-24">{pick(uiLang, 'Skor', 'Score')}</th>
                    <th className="w-24">{pick(uiLang, 'Waktu', 'Time')}</th>
                    {isHostOrAdmin && (
                      <th className="w-36">{pick(uiLang, 'Tab-Lock', 'Violations')}</th>
                    )}
                    {contest.problems.map((slot) => (
                      <th key={slot.label} className="mono w-14 text-center">
                        {slot.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {standings.map((row, idx) => {
                    const prof = data.profiles[row.userId];
                    return (
                      <tr key={row.userId}>
                        <td className="mono tabular-nums text-xs text-muted">{idx + 1}</td>
                        <td>
                          {prof ? (
                            <HandleBadge handle={prof.handle} rating={prof.rating} />
                          ) : (
                            <span className="mono text-xs text-muted">user</span>
                          )}
                        </td>
                        <td className="mono tabular-nums font-semibold text-fg">{row.score}</td>
                        <td className="mono tabular-nums text-xs text-muted">{row.penalty}m</td>
                        {isHostOrAdmin && (
                          <td className="mono tabular-nums text-xs">
                            {row.violations === null ? (
                              <span className="text-subtle">—</span>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 ${
                                  row.violations >= maxViolations
                                    ? 'font-semibold text-wa'
                                    : row.violations > 0
                                      ? 'text-gold'
                                      : 'text-ac'
                                }`}
                              >
                                {row.violations > 0 && <AlertTriangle className="h-3 w-3" />}
                                <span>
                                  {row.violations}/{maxViolations}
                                </span>
                                {row.finishReason === 'tab_violation' && (
                                  <span className="text-[10px] uppercase text-wa">(AUTO)</span>
                                )}
                              </span>
                            )}
                          </td>
                        )}
                        {contest.problems.map((slot) => {
                          const s = row.byLabel[slot.label];
                          return (
                            <td key={slot.label} className="mono tabular-nums text-center text-xs">
                              {!s ? (
                                <span className="text-subtle">·</span>
                              ) : s.solved ? (
                                <span className="font-semibold text-ac">+{s.score}</span>
                              ) : (
                                <span className="text-wa">0</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {/* Clarifications Tab */}
      {tab === 'clarifications' && (
        <div className="space-y-4">
          {status === 'authed' && (
            <Panel title={pick(uiLang, 'Ajukan Klarifikasi', 'Ask a Clarification')}>
              <form onSubmit={handleAskClarification} className="space-y-3 pt-2">
                <div className="flex flex-wrap gap-2">
                  <div className="inline-flex rounded-[2px] border border-line bg-panel text-xs">
                    {contest.problems.map((slot) => (
                      <button
                        key={slot.label}
                        type="button"
                        onClick={() => setClarLabel(slot.label)}
                        className={`mono px-2.5 py-1.5 font-medium ${
                          clarLabel === slot.label ? 'bg-gold text-[#141A10]' : 'text-muted hover:text-fg'
                        }`}
                      >
                        {slot.label}
                      </button>
                    ))}
                  </div>
                  <input
                    value={clarQ}
                    onChange={(e) => setClarQ(e.target.value)}
                    placeholder={pick(uiLang, 'Tulis pertanyaan klarifikasi…', 'Write your clarification question…')}
                    className="input flex-1 text-sm"
                  />
                  <button type="submit" disabled={clarBusy || !clarQ.trim()} className="btn-gold text-xs">
                    {t(uiLang, 'submit')}
                  </button>
                </div>
              </form>
            </Panel>
          )}

          <Panel title={pick(uiLang, 'Klarifikasi', 'Clarifications')}>
            {data.clarifications.length === 0 ? (
              <EmptyState>
                {pick(uiLang, 'Belum ada klarifikasi.', 'No clarifications yet.')}
              </EmptyState>
            ) : (
              <div className="divide-y divide-line">
                {data.clarifications.map((c) => {
                  const asker = data.profiles[c.user_id];
                  return (
                    <div key={c.id} className="space-y-1.5 py-3 text-sm">
                      <div className="flex items-center justify-between text-xs text-muted">
                        <span className="flex items-center gap-2">
                          <span className="mono font-semibold text-gold">{c.problem_label}</span>
                          {asker && <HandleBadge handle={asker.handle} rating={asker.rating} />}
                        </span>
                        <span className="mono text-[11px]">{formatDateTime(c.created_at, uiLang)}</span>
                      </div>
                      <p className="text-fg">{c.question}</p>
                      {c.answer ? (
                        <div className="border-l-2 border-ac bg-ac/10 px-3 py-1.5 text-xs text-fg">
                          <span className="font-semibold text-ac">{pick(uiLang, 'Juri:', 'Judge:')}</span>{' '}
                          {c.answer}
                        </div>
                      ) : isAdmin ? (
                        <div className="flex gap-2 pt-1">
                          <input
                            value={answerDrafts[c.id] ?? ''}
                            onChange={(e) =>
                              setAnswerDrafts((p) => ({ ...p, [c.id]: e.target.value }))
                            }
                            placeholder={pick(uiLang, 'Tulis jawaban juri…', 'Reply as judge…')}
                            className="input flex-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void handleAnswerClarification(c.id)}
                            className="btn-gold px-3 text-xs"
                          >
                            {pick(uiLang, 'Balas', 'Reply')}
                          </button>
                        </div>
                      ) : (
                        <p className="text-xs text-subtle">
                          {pick(uiLang, 'Menunggu jawaban juri.', 'Awaiting judge response.')}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      )}

      {isAdmin && (
        <>
          <EmbeddedQuestionDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            contestId={contest.id}
            onSaved={(saved) => void handleAppendQuestion(saved)}
          />
          <DeleteContestModal
            open={deleteModalOpen}
            contest={{
              id: contest.id,
              slug: contest.slug,
              title_id: contest.title_id,
              title_en: contest.title_en,
            }}
            uiLang={uiLang}
            onClose={() => setDeleteModalOpen(false)}
            onDeleted={() => {
              router.replace('/contests');
            }}
          />
        </>
      )}
    </Container>
  );
}
