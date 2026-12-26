'use client';

import React, { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Calculator,
  Clock,
  Globe,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { computeContestDeadlineMs, computeRemainingMs } from '@/lib/contest-engine';
import { contestSlotLabel } from '@/lib/contest-json-import';
import {
  computeNormalizedContestScore,
  formatNormalizedScore,
  resolveQuestionWeight,
} from '@/lib/contest-scoring';
import { pick, t } from '@/lib/i18n/dictionary';
import { formatProblemCode, resolveLocalizedField, resolveLocalizedTitle } from '@/lib/localize';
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
  ContestStandingRow,
  ContestStateResponse,
  Problem,
} from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { CountdownTimer } from '@/components/ui/CountdownTimer';
import { ContestEloSummary } from '@/components/contests/ContestEloSummary';
import { ContestReviewSection } from '@/components/contests/ContestReviewSection';
import { ContestStandingsPanel } from '@/components/contests/ContestStandingsPanel';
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

  // Admin question drawer, release, Elo finalize & delete modal state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [releaseNotice, setReleaseNotice] = useState<string | null>(null);
  const [finalizingElo, setFinalizingElo] = useState(false);
  const [eloActionNotice, setEloActionNotice] = useState<string | null>(null);
  const [confirmRecalcOpen, setConfirmRecalcOpen] = useState(false);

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
    const nextLabel = contestSlotLabel(existing.length);
    const nextSlots = [
      ...existing,
      {
        label: nextLabel,
        problem_code: formatProblemCode(saved.code),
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

  const handleFinalizeElo = async (forceRecalculate = false) => {
    if (!isAdmin || !data?.contest || finalizingElo) return;
    setFinalizingElo(true);
    setEloActionNotice(null);
    setExamErr(null);
    setConfirmRecalcOpen(false);
    try {
      const res = await fetch(`/api/contests/${encodeURIComponent(data.contest.id)}/finalize-elo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceRecalculate }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        result?: { status?: string; finalized_count?: number };
      };
      if (!res.ok) {
        setExamErr(json.error || pick(uiLang, 'Gagal memfinalisasi Elo.', 'Failed to finalize Elo.'));
        return;
      }
      const statusStr = json.result?.status ?? 'finalized';
      const count = json.result?.finalized_count ?? 0;
      if (statusStr === 'pending_window') {
        setEloActionNotice(
          pick(
            uiLang,
            'Kontes serentak belum berakhir. Gunakan "Hitung Ulang Elo" hanya setelah kontes selesai.',
            'Synchronized contest window is still active. Finalize after contest end.'
          )
        );
      } else if (statusStr === 'pending_essay') {
        setEloActionNotice(
          pick(
            uiLang,
            'Sebagian jawaban esai peserta masih menunggu penilaian sebelum Elo dapat difinalisasi.',
            'Some participant essays are still pending grading before Elo can be finalized.'
          )
        );
      } else if (statusStr === 'unrated') {
        setEloActionNotice(pick(uiLang, 'Kontes ini tidak berating.', 'This contest is unrated.'));
      } else {
        setEloActionNotice(
          pick(
            uiLang,
            forceRecalculate
              ? `Elo dihitung ulang untuk ${count} peserta.`
              : `Finalisasi Elo selesai (${count} peserta diperbarui).`,
            forceRecalculate
              ? `Recalculated Competitive Elo for ${count} participant(s).`
              : `Competitive Elo finalized (${count} participant(s) updated).`
          )
        );
      }
      invalidateCachePrefix('contests:');
      invalidateCachePrefix('ranking:');
      reload();
    } catch (err) {
      setExamErr(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setFinalizingElo(false);
    }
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

  // Clean Summary Standings (prefers server-computed `state.standings` from migration 026,
  // with full normalized 100-pt backward-compatible fallback for legacy contests)
  const standingsRows = useMemo<ContestStandingRow[]>(() => {
    if (!data?.contest) return [];
    if (Array.isArray(data.state?.standings) && data.state.standings.length > 0) {
      return data.state.standings;
    }

    const slots = data.contest.problems ?? [];
    const totalWeight = slots.reduce((s, slot) => s + resolveQuestionWeight({ points: slot.points }), 0);
    const proctorByUser = new Map(
      (data.state?.host_proctor_summary ?? []).map((p) => [p.user_id, p])
    );

    const solvesByUser = new Map<string, ContestSolve[]>();
    for (const s of data.solves) {
      const list = solvesByUser.get(s.user_id) ?? [];
      list.push(s);
      solvesByUser.set(s.user_id, list);
    }

    const userIds = new Set<string>([
      ...solvesByUser.keys(),
      ...(data.state?.host_proctor_summary ?? [])
        .filter((p) => Boolean(p.finished_at))
        .map((p) => p.user_id),
    ]);

    const rows: ContestStandingRow[] = [];
    for (const uid of userIds) {
      const prof = data.profiles[uid];
      const pInfo = proctorByUser.get(uid);
      const userSolves = solvesByUser.get(uid) ?? [];

      let correctCount = pInfo?.correct_count ?? 0;
      let wrongCount = pInfo?.wrong_count ?? 0;
      let partialCount = pInfo?.partial_count ?? 0;
      let unansweredCount = pInfo?.unanswered_count ?? 0;
      let normalizedScore =
        typeof pInfo?.normalized_score === 'number' ? pInfo.normalized_score : null;

      if (normalizedScore === null && slots.length > 0) {
        const byLabel = new Map(userSolves.map((s) => [s.label, s]));
        let earnedNorm = 0;
        let c = 0;
        let w = 0;
        let p = 0;
        let u = 0;
        for (const slot of slots) {
          const weight = resolveQuestionWeight({ points: slot.points });
          const maxN = totalWeight > 0 ? (weight / totalWeight) * 100 : 0;
          const sv = byLabel.get(slot.label);
          if (!sv) {
            u += 1;
          } else if (sv.solved) {
            c += 1;
            earnedNorm += maxN;
          } else if (sv.score > 0 && slot.points > 0 && sv.score < slot.points) {
            p += 1;
            earnedNorm += Math.min(1, sv.score / slot.points) * maxN;
          } else {
            w += 1;
          }
        }
        normalizedScore = Math.max(0, Math.min(100, Math.round(earnedNorm * 100) / 100));
        correctCount = c;
        wrongCount = w;
        partialCount = p;
        unansweredCount = u;
      }

      rows.push({
        user_id: uid,
        handle: prof?.handle ?? 'participant',
        display_name: prof?.display_name ?? prof?.handle ?? null,
        school_name: prof?.school_name ?? prof?.school ?? null,
        normalized_score: normalizedScore ?? 0,
        total_score: pInfo?.total_score ?? 0,
        correct_count: correctCount,
        wrong_count: wrongCount,
        partial_count: partialCount,
        unanswered_count: unansweredCount,
        duration_seconds:
          typeof pInfo?.duration_seconds === 'number'
            ? pInfo.duration_seconds
            : typeof pInfo?.penalty_minutes === 'number'
              ? pInfo.penalty_minutes * 60
              : null,
        started_at: pInfo?.started_at ?? null,
        finished_at: pInfo?.finished_at ?? null,
        elo_before: pInfo?.elo_before ?? null,
        elo_after: pInfo?.elo_after ?? null,
        elo_delta: pInfo?.elo_delta ?? null,
        elo_status: pInfo?.elo_status ?? null,
        tab_switch_count: pInfo ? pInfo.tab_switch_count : null,
        finish_reason: pInfo?.finish_reason ?? null,
      });
    }

    return rows;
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

  const isHostOrAdmin = Boolean(isAdmin || (user && contest.created_by === user.id));
  const maxViolations = contest.max_tab_violations ?? 3;

  // Backward-compatible normalized / 100 score for the current participant
  const participantNormalizedScore = (() => {
    if (!participant) return 0;
    if (
      typeof participant.normalized_score === 'number' &&
      Number.isFinite(participant.normalized_score)
    ) {
      return participant.normalized_score;
    }
    const rev = data.state?.review ?? [];
    if (contest.problems.length > 0 && rev.length > 0) {
      const revByProblemId = new Map(rev.map((r) => [r.problem_id, r]));
      const answersMap: Record<
        string,
        {
          answered: boolean;
          isCorrect: boolean | null;
          correctStatements?: number | null;
          totalStatements?: number | null;
          scoreRatio?: number | null;
          earnedEssayPts?: number | null;
          maxEssayPts?: number | null;
          gradingPending?: boolean;
        }
      > = {};
      const qInputs = contest.problems.map((slot) => {
        const pid = slot.problem_id || slot.problem_code;
        const r = revByProblemId.get(pid);
        if (r) {
          const hasAns = Boolean((r.answer_text ?? '').trim());
          answersMap[pid] = {
            answered: hasAns,
            isCorrect: r.is_correct,
            correctStatements: r.correct_count,
            totalStatements: r.total_count,
            scoreRatio: r.score_ratio,
            earnedEssayPts: r.ai_review?.overall_score ?? null,
            maxEssayPts: r.ai_review?.max_score ?? null,
            gradingPending: r.format === 'ESSAY' && !r.ai_review,
          };
        }
        return {
          id: pid,
          points: slot.points,
          format: r?.format ?? 'MCQ',
          question_format: r?.question_format ?? 'standard',
        };
      });
      return computeNormalizedContestScore(qInputs, answersMap).totalScoreNormalized;
    }
    return 0;
  })();

  const contestTotalWeight = contest.problems.reduce(
    (sum, s) => sum + resolveQuestionWeight({ points: s.points }),
    0
  );

  // Render full-viewport CBT Zen Mode Exam Shell when exam is actively open
  if (examOpen && personalDeadlineMs && (activeExamProblems ?? data.problems).length > 0) {
    return (
      <ContestExamShell
        contest={contest}
        problems={activeExamProblems ?? data.problems}
        deadlineMs={personalDeadlineMs}
        serverOffsetMs={activeOffsetMs || data.serverOffsetMs}
        initialAnswers={savedAnswersMap}
        initialViolations={participant?.tab_switch_count ?? 0}
        initialFlaggedIds={participant?.flagged_question_ids ?? undefined}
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
            {contest.rated && !confirmRecalcOpen && (
              <button
                type="button"
                disabled={finalizingElo}
                onClick={() => {
                  if (contest.finalized) {
                    setConfirmRecalcOpen(true);
                  } else {
                    void handleFinalizeElo(false);
                  }
                }}
                className="btn-ghost border-gold/50 px-3 py-1 text-xs text-gold hover:bg-gold/10"
              >
                {contest.finalized ? (
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                ) : (
                  <Calculator className="h-3.5 w-3.5" strokeWidth={1.5} />
                )}
                <span>
                  {finalizingElo
                    ? pick(uiLang, 'Memproses Elo…', 'Finalizing Elo…')
                    : contest.finalized
                      ? pick(uiLang, 'Hitung Ulang Elo', 'Recalculate Elo')
                      : pick(uiLang, 'Finalisasi Elo', 'Finalize Elo')}
                </span>
              </button>
            )}
            {contest.rated && confirmRecalcOpen && (
              <div className="inline-flex items-center gap-1.5 rounded-[2px] border border-gold/60 bg-gold/10 px-2.5 py-1 text-xs">
                <span className="text-fg">
                  {pick(uiLang, 'Balik delta lama & hitung ulang?', 'Reverse prior deltas & recalculate?')}
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmRecalcOpen(false)}
                  className="btn-ghost px-2 py-0.5 text-[11px]"
                >
                  {t(uiLang, 'cancel')}
                </button>
                <button
                  type="button"
                  disabled={finalizingElo}
                  onClick={() => void handleFinalizeElo(true)}
                  className="btn-gold px-2 py-0.5 text-[11px]"
                >
                  {pick(uiLang, 'Konfirmasi', 'Confirm')}
                </button>
              </div>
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
        {eloActionNotice && (
          <div className="border-l-2 border-gold bg-gold/10 px-3.5 py-2 text-xs text-fg">{eloActionNotice}</div>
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
          {pick(uiLang, 'Klasemen', 'Standings')} ({standingsRows.length})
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
          {/* Post-Finish 5-Card Elo Summary & Complete 1..N Review */}
          {hasFinished && participant && (
            <Panel title={pick(uiLang, 'Ringkasan Ujian Anda', 'Your Attempt Summary')}>
              <ContestEloSummary
                contest={contest}
                participant={participant}
                normalizedScore={participantNormalizedScore}
                maxViolations={maxViolations}
                uiLang={uiLang}
              />

              {data.state?.review && data.state.review.length > 0 ? (
                <ContestReviewSection
                  contest={contest}
                  reviewItems={data.state.review}
                  problems={data.problems}
                  persistedFlaggedIds={participant.flagged_question_ids}
                  userId={user?.id}
                  uiLang={uiLang}
                  onEssayGraded={reload}
                />
              ) : (
                <p className="mt-3 border-t border-[var(--border-hairline)] pt-3 text-xs text-muted">
                  {data.state?.review_locked_reason === 'hidden_by_host'
                    ? pick(
                        uiLang,
                        'Jawaban Anda telah dikunci. Penyelenggara menonaktifkan tampilan kunci jawaban setelah kontes.',
                        'Your submission is locked. The host has disabled post-contest answer key visibility.'
                      )
                    : pick(
                        uiLang,
                        'Jawaban Anda telah dikunci. Hasil lengkap, kunci jawaban, dan pembahasan terbuka setelah kontes serentak berakhir.',
                        'Your submission is locked. Full results, answer keys, and editorials unlock once the contest window closes.'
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

            {/* Question Syllabus Preview (1..N numbering + normalized / 100 pts; titles hidden before exam) */}
            <div className="peak-scroll mt-2 overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="w-16">#</th>
                    <th>{pick(uiLang, 'Soal', 'Question')}</th>
                    <th className="w-32 text-right">{pick(uiLang, 'Poin (/ 100)', 'Points (/ 100)')}</th>
                  </tr>
                </thead>
                <tbody>
                  {contest.problems.map((slot, idx) => {
                    const prob =
                      data.problems.find((p) => p.id === slot.problem_id || p.code === slot.problem_code) ?? null;
                    const canRevealTitle = Boolean(isHostOrAdmin || hasFinished || contest.problems_released);
                    const safeCode = formatProblemCode(prob?.code ?? slot.problem_code);
                    const resolvedTitle =
                      canRevealTitle && prob
                        ? resolveLocalizedTitle(
                            {
                              code: safeCode,
                              title_id: prob.statements?.id?.title,
                              title_en: prob.statements?.en?.title,
                            },
                            uiLang
                          )
                        : null;
                    const w = resolveQuestionWeight({ points: slot.points });
                    const effPts = contestTotalWeight > 0 ? (w / contestTotalWeight) * 100 : 0;

                    return (
                      <tr key={`${slot.problem_code}-${idx}`}>
                        <td className="mono font-semibold text-gold tabular-nums">{idx + 1}</td>
                        <td className={canRevealTitle ? 'text-fg' : 'italic text-subtle'}>
                          {resolvedTitle ? (
                            <span className="inline-flex flex-wrap items-center gap-1.5">
                              <span>{resolvedTitle.text}</span>
                              <LangFallbackBadge
                                isFallback={resolvedTitle.isFallback}
                                sourceLang={resolvedTitle.sourceLang}
                                uiLang={uiLang}
                              />
                            </span>
                          ) : (
                            pick(uiLang, 'Terkunci hingga Anda memulai ujian', 'Locked until you start the exam')
                          )}
                        </td>
                        <td className="mono text-right text-xs text-muted tabular-nums">
                          {formatNormalizedScore(effPts)} {pick(uiLang, 'poin', 'pts')}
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

      {/* Clean Summary Standings Tab (Zero A..AX matrix, Normalized / 100, Pagination 25/50) */}
      {tab === 'standings' && (
        <Panel title={pick(uiLang, 'Klasemen', 'Standings')}>
          <ContestStandingsPanel
            contest={contest}
            rows={standingsRows}
            currentUserId={user?.id}
            isHostOrAdmin={isHostOrAdmin}
            maxViolations={maxViolations}
            uiLang={uiLang}
          />
        </Panel>
      )}

      {/* Clarifications Tab */}
      {tab === 'clarifications' && (
        <div className="space-y-4">
          {status === 'authed' && (
            <Panel title={pick(uiLang, 'Ajukan Klarifikasi', 'Ask a Clarification')}>
              <form onSubmit={handleAskClarification} className="space-y-3 pt-2">
                <div className="flex flex-wrap gap-2">
                  <div className="peak-scroll inline-flex max-w-full overflow-x-auto rounded-[2px] border border-line bg-panel text-xs">
                    {contest.problems.map((slot, idx) => (
                      <button
                        key={`${slot.label}-${idx}`}
                        type="button"
                        onClick={() => setClarLabel(slot.label)}
                        className={`mono shrink-0 px-2.5 py-1.5 font-medium tabular-nums ${
                          clarLabel === slot.label ? 'bg-gold text-[#141A10]' : 'text-muted hover:text-fg'
                        }`}
                      >
                        {idx + 1}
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
