'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Calculator,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { computeContestDeadlineMs } from '@/lib/contest-engine';
import { contestSlotLabel } from '@/lib/contest-json-import';
import {
  computeNormalizedContestScore,
  formatNormalizedScore,
  resolveQuestionWeight,
} from '@/lib/contest-scoring';
import type {
  ContestLobbyState,
  ExamBlueprintSummary,
  MaskedPreExamQuestion,
} from '@/lib/contest-state';
import { domainLabel, pick, t } from '@/lib/i18n/dictionary';
import { formatProblemCode, resolveLocalizedField, resolveLocalizedTitle } from '@/lib/localize';
import { questionFormatLabel } from '@/lib/osn-formats';
import { useLoad } from '@/lib/useLoad';
import { formatDateTime, ProfileMap } from '@/lib/data';
import type {
  Contest,
  ContestReviewItem,
  ContestScheduleMode,
  ContestSolve,
  ContestStandingRow,
  ContestStateResponse,
  EconomicsDomain,
  Problem,
  QuestionFormat,
} from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { CountdownTimer } from '@/components/ui/CountdownTimer';
import { ContestEloSummary } from '@/components/contests/ContestEloSummary';
import { ContestReviewSection } from '@/components/contests/ContestReviewSection';
import { ContestStandingsPanel } from '@/components/contests/ContestStandingsPanel';
import { PreExamReadinessModal } from '@/components/contests/PreExamReadinessModal';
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

interface AdminPreviewItem {
  questionNumber: number;
  problemId: string;
  code: string;
  title_id: string;
  title_en: string;
  domain: EconomicsDomain;
  format: string;
  normalizedWeight: number;
}

interface ContestLobbyApiPayload {
  contest: Contest;
  serverNow: string;
  lobbyState: ContestLobbyState;
  blueprint: ExamBlueprintSummary;
  maskedQuestions: MaskedPreExamQuestion[];
  reviewAllowed: boolean;
  reviewLockedReason: string | null;
  reviewUnlocksAt: string | null;
  state: ContestStateResponse | null;
  registered: boolean;
  registrationCount: number;
  solves: ContestSolve[];
  clarifications: Clarification[];
  profiles: ProfileMap;
  savedMistakeIds: string[];
}

interface ContestDetailData extends ContestLobbyApiPayload {
  serverOffsetMs: number;
}

interface VirtualPracticeResult {
  normalizedScore: number;
  correctCount: number;
  wrongCount: number;
  partialCount: number;
  unansweredCount: number;
  review: ContestReviewItem[];
  problems: Problem[];
}

type LobbyTab = 'review' | 'overview' | 'standings' | 'clarifications';

function formatBlueprintFormatLabel(fmt: string, uiLang: 'id' | 'en'): string {
  if (fmt === 'essay') return pick(uiLang, 'Esai', 'Essay');
  const qf = (
    fmt === 'standard' ||
    fmt === 'sebab_akibat' ||
    fmt === 'kompleks_1234' ||
    fmt === 'kompleks_bs'
      ? fmt
      : 'standard'
  ) as QuestionFormat;
  return questionFormatLabel(qf, 'MCQ', uiLang);
}

export default function ContestDetailPage() {
  const params = useParams<{ slug: string }>();
  const router = useRouter();
  const slug = decodeURIComponent(params.slug);
  const { supabase, user, status, isAdmin, uiLang } = useAuth();

  const [tab, setTab] = useState<LobbyTab>('overview');
  const tabInitializedRef = useRef(false);
  const reviewSectionRef = useRef<HTMLDivElement | null>(null);

  // Active exam & virtual practice state
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [examOpen, setExamOpen] = useState(false);
  const [isVirtualExam, setIsVirtualExam] = useState(false);
  const [startingExam, setStartingExam] = useState(false);
  const [examErr, setExamErr] = useState<string | null>(null);
  const [activeDeadlineMs, setActiveDeadlineMs] = useState<number | null>(null);
  const [activeOffsetMs, setActiveOffsetMs] = useState<number>(0);
  const [activeExamProblems, setActiveExamProblems] = useState<Problem[] | null>(null);
  const [virtualResult, setVirtualResult] = useState<VirtualPracticeResult | null>(null);

  // Admin-only preview toggle (STRICTLY defaulted OFF so admins do not accidentally spoiler-share)
  const [adminPreviewOn, setAdminPreviewOn] = useState(false);
  const [adminPreviewLoading, setAdminPreviewLoading] = useState(false);
  const [adminPreviewItems, setAdminPreviewItems] = useState<AdminPreviewItem[] | null>(null);

  // Admin modals, Early-Release guard modal, Withdraw from Archive, Elo finalization
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [earlyReleaseModalOpen, setEarlyReleaseModalOpen] = useState(false);
  const [earlyReleaseSlugInput, setEarlyReleaseSlugInput] = useState('');
  const [releasing, setReleasing] = useState(false);
  const [unreleasing, setUnreleasing] = useState(false);
  const [releaseNotice, setReleaseNotice] = useState<string | null>(null);
  const [finalizingElo, setFinalizingElo] = useState(false);
  const [eloActionNotice, setEloActionNotice] = useState<string | null>(null);
  const [confirmRecalcOpen, setConfirmRecalcOpen] = useState(false);

  // Clarifications form
  const [clarLabel, setClarLabel] = useState('A');
  const [clarQ, setClarQ] = useState('');
  const [clarBusy, setClarBusy] = useState(false);
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});

  // Load contest lobby strictly from server-stripped `/api/contests/[slug]/lobby`
  // (ZERO direct client `supabase.from('problems')` calls for unreleased contest questions!)
  const { data, loading, error, reload } = useLoad<ContestDetailData | null>(async () => {
    const res = await fetch(`/api/contests/${encodeURIComponent(slug)}/lobby`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errJson.error || `Failed to load contest (${res.status}).`);
    }
    const payload = (await res.json()) as ContestLobbyApiPayload;
    const srvNowMs = payload.serverNow ? new Date(payload.serverNow).getTime() : NaN;
    const serverOffsetMs = Number.isFinite(srvNowMs) ? srvNowMs - Date.now() : 0;
    return {
      ...payload,
      serverOffsetMs,
    };
  }, [slug, user?.id]);

  // Sync URL `?tab=review` and default COMPLETED users to `review` tab once loaded
  useEffect(() => {
    if (!data) return;
    if (!tabInitializedRef.current) {
      tabInitializedRef.current = true;
      const urlTab =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('tab')
          : null;
      if (urlTab === 'standings') {
        setTab('standings');
      } else if (urlTab === 'clarifications') {
        setTab('clarifications');
      } else if (urlTab === 'review' && (data.lobbyState === 'COMPLETED' || virtualResult)) {
        setTab('review');
      } else if (data.lobbyState === 'COMPLETED') {
        setTab('review');
      } else {
        setTab('overview');
      }
    }
  }, [data, virtualResult]);

  const switchTab = useCallback((next: LobbyTab) => {
    setTab(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next === 'overview') url.searchParams.delete('tab');
      else url.searchParams.set('tab', next);
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  }, []);

  const jumpToReviewTab = useCallback(() => {
    switchTab('review');
    window.setTimeout(() => {
      reviewSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }, [switchTab]);

  // Admin Preview Toggle: fetches `/api/contests/[id]/admin-preview` ONLY when toggled ON
  const handleToggleAdminPreview = async () => {
    if (!isAdmin || !data?.contest) return;
    const nextOn = !adminPreviewOn;
    setAdminPreviewOn(nextOn);
    if (!nextOn) return;
    if (adminPreviewItems) return;

    setAdminPreviewLoading(true);
    try {
      const res = await fetch(
        `/api/contests/${encodeURIComponent(data.contest.id)}/admin-preview`,
        { method: 'GET', cache: 'no-store' }
      );
      if (res.ok) {
        const json = (await res.json()) as { items?: AdminPreviewItem[] };
        setAdminPreviewItems(Array.isArray(json.items) ? json.items : []);
      } else {
        setAdminPreviewOn(false);
      }
    } finally {
      setAdminPreviewLoading(false);
    }
  };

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

  // Fetch sanitized active exam questions strictly from server-side `/api/contests/[id]/exam-questions`
  const fetchExamQuestionsFromServer = useCallback(
    async (contestId: string, virtual: boolean): Promise<Problem[]> => {
      const url = virtual
        ? `/api/contests/${encodeURIComponent(contestId)}/exam-questions?virtual=1`
        : `/api/contests/${encodeURIComponent(contestId)}/exam-questions`;
      const res = await fetch(url, { method: 'GET', cache: 'no-store' });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        throw new Error(errJson.message || errJson.error || `Failed to load exam questions (${res.status}).`);
      }
      const json = (await res.json()) as { problems?: Problem[] };
      return Array.isArray(json.problems) ? json.problems : [];
    },
    []
  );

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
        setReadinessOpen(false);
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

      const fetchedProblems = await fetchExamQuestionsFromServer(data.contest.id, false);
      if (fetchedProblems.length === 0) {
        setExamErr(
          pick(
            uiLang,
            'Soal kontes belum tersedia untuk dimuat.',
            'No contest questions were returned for this exam.'
          )
        );
        return;
      }

      setReadinessOpen(false);
      setIsVirtualExam(false);
      setActiveOffsetMs(offsetMs);
      setActiveDeadlineMs(dlMs ?? new Date(data.contest.ends_at).getTime());
      setActiveExamProblems(fetchedProblems);
      setExamOpen(true);
    } catch (err) {
      setExamErr(err instanceof Error ? err.message : 'Failed to start exam.');
    } finally {
      setStartingExam(false);
    }
  };

  // Launch post-contest Virtual Practice (Unrated, client-only, never touches standings or Elo)
  const handleStartVirtualPractice = async () => {
    if (!data?.contest || startingExam) return;
    setExamErr(null);
    setStartingExam(true);
    try {
      const fetchedProblems = await fetchExamQuestionsFromServer(data.contest.id, true);
      if (fetchedProblems.length === 0) {
        setExamErr(
          pick(
            uiLang,
            'Soal latihan virtual tidak tersedia untuk kontes ini.',
            'No questions available for virtual practice.'
          )
        );
        return;
      }
      const durationMs = Math.max(5, data.contest.duration_minutes || 60) * 60_000;
      setIsVirtualExam(true);
      setActiveOffsetMs(0);
      setActiveDeadlineMs(Date.now() + durationMs);
      setActiveExamProblems(fetchedProblems);
      setExamOpen(true);
    } catch (err) {
      setExamErr(err instanceof Error ? err.message : 'Failed to launch virtual practice.');
    } finally {
      setStartingExam(false);
    }
  };

  const handleVirtualFinish = async (
    virtualAnswers: Record<string, string>,
    flaggedIds: string[]
  ) => {
    if (!data?.contest) return;
    try {
      const res = await fetch(
        `/api/contests/${encodeURIComponent(data.contest.id)}/exam-questions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ answers: virtualAnswers, flaggedIds }),
        }
      );
      if (res.ok) {
        const graded = (await res.json()) as VirtualPracticeResult;
        setVirtualResult(graded);
        switchTab('review');
      }
    } catch {
      // Non-fatal
    }
  };

  // Guarded Release to Public Archive (`POST /api/contests/[id]/release-archive`)
  const submitReleaseToArchive = async (forceEarlyRelease: boolean, confirmSlug?: string) => {
    if (!isAdmin || !data?.contest || releasing) return;
    setReleasing(true);
    setReleaseNotice(null);
    setExamErr(null);
    try {
      const res = await fetch(
        `/api/contests/${encodeURIComponent(data.contest.id)}/release-archive`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            forceEarlyRelease,
            ...(confirmSlug ? { confirmSlug } : {}),
          }),
        }
      );
      const json = (await res.json().catch(() => ({}))) as {
        releasedCount?: number;
        error?: string;
        message?: string;
      };
      if (res.status === 409 && json.error === 'EARLY_RELEASE_BLOCKED') {
        setEarlyReleaseSlugInput('');
        setEarlyReleaseModalOpen(true);
        return;
      }
      if (!res.ok) {
        setExamErr(json.message || json.error || 'Failed to release contest questions.');
        return;
      }
      setEarlyReleaseModalOpen(false);
      setEarlyReleaseSlugInput('');
      setReleaseNotice(
        pick(
          uiLang,
          `${json.releasedCount ?? 0} soal khusus kontes berhasil dirilis ke Arsip Soal publik.`,
          `Released ${json.releasedCount ?? 0} contest-only question(s) into the public Problem Archive.`
        )
      );
      invalidateCachePrefix('problems:');
      invalidateCachePrefix('contests:');
      reload();
    } finally {
      setReleasing(false);
    }
  };

  const handleReleaseClick = () => {
    if (!data?.contest) return;
    const srvNow = Date.now() + data.serverOffsetMs;
    const endMs = new Date(data.contest.ends_at).getTime();
    if (Number.isFinite(endMs) && srvNow < endMs) {
      setEarlyReleaseSlugInput('');
      setEarlyReleaseModalOpen(true);
      return;
    }
    void submitReleaseToArchive(false);
  };

  // Admin-only Withdraw from Archive (`POST /api/contests/[id]/unrelease-archive`)
  const handleUnreleaseFromArchive = async () => {
    if (!isAdmin || !data?.contest || unreleasing) return;
    setUnreleasing(true);
    setReleaseNotice(null);
    setExamErr(null);
    try {
      const res = await fetch(
        `/api/contests/${encodeURIComponent(data.contest.id)}/unrelease-archive`,
        { method: 'POST' }
      );
      const json = (await res.json().catch(() => ({}))) as {
        unreleasedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setExamErr(json.error || 'Failed to withdraw questions from archive.');
        return;
      }
      setReleaseNotice(
        pick(
          uiLang,
          `${json.unreleasedCount ?? 0} soal kontes ditarik kembali dari Arsip Publik menjadi privat.`,
          `Withdrew ${json.unreleasedCount ?? 0} contest question(s) from the public archive back to private.`
        )
      );
      invalidateCachePrefix('problems:');
      invalidateCachePrefix('contests:');
      reload();
    } finally {
      setUnreleasing(false);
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
        problem_code: formatProblemCode(saved.code, false, true),
        problem_id: saved.id,
        points: saved.points,
      },
    ];
    await fetch(`/api/contests/${data.contest.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problems: nextSlots }),
    });
    setAdminPreviewItems(null);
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

  // Clean Summary Standings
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
  const lobbyState = data.lobbyState;
  const scheduleMode: ContestScheduleMode =
    contest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';

  const participant = data.state?.participant ?? null;
  const isCompleted = lobbyState === 'COMPLETED';
  const showReviewTab = isCompleted || Boolean(virtualResult);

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

  const isHostOrAdmin = Boolean(isAdmin || (user && contest.created_by === user.id));
  const maxViolations = contest.max_tab_violations ?? 3;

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

  // Render full-viewport CBT Zen Mode Exam Shell when active or virtual exam is open
  if (examOpen && personalDeadlineMs && activeExamProblems && activeExamProblems.length > 0) {
    return (
      <ContestExamShell
        contest={contest}
        problems={activeExamProblems}
        deadlineMs={personalDeadlineMs}
        serverOffsetMs={activeOffsetMs || data.serverOffsetMs}
        initialAnswers={isVirtualExam ? {} : savedAnswersMap}
        initialViolations={isVirtualExam ? 0 : (participant?.tab_switch_count ?? 0)}
        initialFlaggedIds={isVirtualExam ? [] : (participant?.flagged_question_ids ?? undefined)}
        isVirtual={isVirtualExam}
        onVirtualFinish={handleVirtualFinish}
        onFinished={() => {
          setExamOpen(false);
          setActiveExamProblems(null);
          if (!isVirtualExam) {
            tabInitializedRef.current = false;
            reload();
          }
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

            {!contest.problems_released ? (
              <button
                type="button"
                disabled={releasing}
                onClick={handleReleaseClick}
                className="btn-ghost border-gold/50 px-3 py-1 text-xs text-gold hover:bg-gold/10"
              >
                <Globe className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>
                  {releasing
                    ? pick(uiLang, 'Merilis…', 'Releasing…')
                    : pick(uiLang, 'Rilis Soal ke Arsip Publik', 'Release Questions to Public Archive')}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={unreleasing}
                onClick={() => void handleUnreleaseFromArchive()}
                className="btn-ghost border-[#C95B4C]/60 px-3 py-1 text-xs text-[#C95B4C] hover:bg-[#C95B4C]/10"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>
                  {unreleasing
                    ? pick(uiLang, 'Menarik…', 'Withdrawing…')
                    : pick(uiLang, 'Tarik dari Arsip', 'Withdraw from Archive')}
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
                {data.blueprint.totalQuestions} {pick(uiLang, 'soal', 'questions')}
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

          {/* Right Action & 5-State Canonical Contest Lobby CTA */}
          <div className="flex flex-col items-end gap-2.5">
            {lobbyState === 'UPCOMING' && (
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

            {(lobbyState === 'NOT_STARTED' || lobbyState === 'IN_PROGRESS') && (
              <div className="rounded-[2px] border border-line bg-panel px-4 py-2.5 text-right">
                <div className="mono text-[10px] uppercase tracking-[0.12em] text-subtle">
                  {lobbyState === 'IN_PROGRESS' && scheduleMode === 'open_window'
                    ? pick(uiLang, 'Sisa Waktu Pribadi', 'Personal Time Left')
                    : pick(uiLang, 'Berakhir dalam', 'Ends in')}
                </div>
                <CountdownTimer
                  targetIso={
                    lobbyState === 'IN_PROGRESS' && personalDeadlineMs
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

            {lobbyState === 'COMPLETED' && participant && (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <div className="mono inline-flex items-center gap-2 rounded-[2px] border border-line bg-panel px-3 py-1.5 text-xs tabular-nums">
                  <CheckCircle2 className="h-3.5 w-3.5 text-ac" strokeWidth={1.8} />
                  <span className="text-muted">{pick(uiLang, 'Selesai', 'Completed')}</span>
                  <span className="text-line-strong">·</span>
                  <span className="font-semibold text-fg">
                    {formatNormalizedScore(participantNormalizedScore)} / 100
                  </span>
                  {contest.rated &&
                    typeof participant.elo_delta === 'number' &&
                    participant.elo_status === 'finalized' && (
                      <>
                        <span className="text-line-strong">·</span>
                        <span
                          className={
                            participant.elo_delta >= 0
                              ? 'font-semibold text-ac'
                              : 'font-semibold text-wa'
                          }
                        >
                          Elo {participant.elo_delta >= 0 ? `+${participant.elo_delta}` : participant.elo_delta}
                        </span>
                      </>
                    )}
                </div>
              </div>
            )}

            {lobbyState === 'ENDED_NOT_PARTICIPATED' && (
              <div className="mono rounded-[2px] border border-line px-3 py-1.5 text-xs uppercase tracking-[0.12em] text-muted">
                {pick(uiLang, 'Kontes Selesai', 'Contest Ended')}
              </div>
            )}

            {/* Primary Lobby CTA strictly driven by 5-state machine (NEVER disabled Start Exam on COMPLETED) */}
            {lobbyState === 'COMPLETED' ? (
              <button
                type="button"
                onClick={jumpToReviewTab}
                className="btn-gold px-5 py-2.5 text-xs"
              >
                <span>{pick(uiLang, 'Lihat Hasil & Pembahasan', 'View Results & Review')}</span>
              </button>
            ) : lobbyState === 'ENDED_NOT_PARTICIPATED' ? (
              <button
                type="button"
                disabled={startingExam}
                onClick={() => void handleStartVirtualPractice()}
                className="btn-ghost border-gold/60 px-4 py-2 text-xs text-fg hover:border-gold hover:text-gold"
              >
                <Play className="h-3.5 w-3.5 text-gold" strokeWidth={1.8} />
                <span>
                  {startingExam
                    ? pick(uiLang, 'Memuat Latihan Virtual…', 'Loading Virtual Practice…')
                    : pick(uiLang, 'Latihan Virtual (Unrated)', 'Virtual Practice (Unrated)')}
                </span>
              </button>
            ) : status !== 'authed' ? (
              <Link href="/login" className="btn-gold text-xs">
                {pick(uiLang, 'Masuk untuk Mengikuti Kontes', 'Log in to Enter Contest')}
              </Link>
            ) : lobbyState === 'UPCOMING' ? (
              <button
                type="button"
                onClick={() => void handleToggleReg()}
                className={data.registered ? 'btn-ghost text-xs' : 'btn-gold text-xs'}
              >
                {data.registered
                  ? pick(uiLang, 'Terdaftar', 'Registered')
                  : pick(uiLang, 'Daftar Kontes', 'Register')}
              </button>
            ) : lobbyState === 'IN_PROGRESS' ? (
              <button
                type="button"
                disabled={startingExam}
                onClick={() => void handleStartOrResumeExam()}
                className="btn-gold px-5 py-2.5 text-xs"
              >
                <Play className="h-3.5 w-3.5" strokeWidth={2} />
                <span>
                  {startingExam
                    ? pick(uiLang, 'Mempersiapkan Ujian…', 'Preparing Exam…')
                    : pick(uiLang, 'Lanjutkan Ujian', 'Resume Exam')}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={startingExam}
                onClick={() => setReadinessOpen(true)}
                className="btn-gold px-5 py-2.5 text-xs"
              >
                <Play className="h-3.5 w-3.5" strokeWidth={2} />
                <span>{pick(uiLang, 'Mulai Ujian', 'Start Exam')}</span>
              </button>
            )}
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
      <div className="flex flex-wrap items-center gap-2 border-b border-line">
        {showReviewTab && (
          <button
            type="button"
            onClick={() => switchTab('review')}
            className={`tab ${tab === 'review' ? 'tab-active' : ''}`}
          >
            {pick(uiLang, 'Hasil & Pembahasan', 'Results & Review')}
          </button>
        )}
        <button
          type="button"
          onClick={() => switchTab('overview')}
          className={`tab ${tab === 'overview' ? 'tab-active' : ''}`}
        >
          {pick(uiLang, 'Informasi & Struktur', 'Overview & Blueprint')}
        </button>
        <button
          type="button"
          onClick={() => switchTab('standings')}
          className={`tab ${tab === 'standings' ? 'tab-active' : ''}`}
        >
          {pick(uiLang, 'Klasemen', 'Standings')} ({standingsRows.length})
        </button>
        <button
          type="button"
          onClick={() => switchTab('clarifications')}
          className={`tab ${tab === 'clarifications' ? 'tab-active' : ''}`}
        >
          {pick(uiLang, 'Klarifikasi', 'Clarifications')} ({data.clarifications.length})
        </button>
      </div>

      {/* Persistent Results & Review Tab (COMPLETED official attempt OR Virtual Practice result) */}
      {tab === 'review' && showReviewTab && (
        <div ref={reviewSectionRef} className="space-y-6">
          {isCompleted && participant ? (
            <Panel title={pick(uiLang, 'Ringkasan Ujian Anda', 'Your Attempt Summary')}>
              <ContestEloSummary
                contest={contest}
                participant={participant}
                normalizedScore={participantNormalizedScore}
                maxViolations={maxViolations}
                uiLang={uiLang}
              />

              {data.reviewAllowed && data.state?.review && data.state.review.length > 0 ? (
                <ContestReviewSection
                  contest={contest}
                  reviewItems={data.state.review}
                  problems={[]}
                  persistedFlaggedIds={participant.flagged_question_ids}
                  initialSavedMistakeIds={data.savedMistakeIds}
                  userId={user?.id}
                  uiLang={uiLang}
                  onEssayGraded={reload}
                />
              ) : (
                <div className="mt-4 space-y-2 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-4 text-xs text-muted">
                  <div className="flex items-start gap-2.5">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.6} />
                    <div className="space-y-1.5">
                      <p className="leading-relaxed text-fg">
                        {data.reviewLockedReason === 'hidden_by_host'
                          ? pick(
                              uiLang,
                              'Jawaban Anda telah disimpan. Penyelenggara menonaktifkan tampilan kunci jawaban setelah kontes.',
                              'Your answers have been saved. The host has disabled post-contest answer key visibility.'
                            )
                          : pick(
                              uiLang,
                              `Jawaban Anda telah disimpan. Kunci jawaban dan pembahasan lengkap akan terbuka setelah kontes selesai pada ${formatDateTime(
                                data.reviewUnlocksAt ?? contest.ends_at,
                                uiLang
                              )}.`,
                              `Your answers have been saved. Full answer keys and editorials unlock once the contest ends at ${formatDateTime(
                                data.reviewUnlocksAt ?? contest.ends_at,
                                uiLang
                              )}.`
                            )}
                      </p>
                      {participant.finished_at && (
                        <p className="mono text-[11px] text-subtle">
                          {pick(uiLang, 'Dikumpulkan pada:', 'Submitted at:')}{' '}
                          {formatDateTime(participant.finished_at, uiLang)}
                        </p>
                      )}
                      {data.reviewLockedReason === 'synchronized_active_lock' && (
                        <div className="mono inline-flex items-center gap-2 pt-1 text-[11px] text-gold">
                          <span>{pick(uiLang, 'Terbuka dalam:', 'Unlocks in:')}</span>
                          <CountdownTimer
                            targetIso={data.reviewUnlocksAt ?? contest.ends_at}
                            serverOffsetMs={data.serverOffsetMs}
                            onExpire={reload}
                            className="font-semibold text-gold"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </Panel>
          ) : virtualResult ? (
            <Panel title={pick(uiLang, 'Hasil Latihan Virtual (Unrated)', 'Virtual Practice Results (Unrated)')}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-sm border border-[var(--accent-primary)]/40 bg-[var(--accent-gold-soft)] px-4 py-3 text-xs">
                <span className="text-fg">
                  {pick(
                    uiLang,
                    'Sesi ini adalah Latihan Virtual tidak berating dan tidak dicatat pada klasemen resmi atau Competitive Rating.',
                    'This session is an unrated Virtual Practice run and does not affect official standings or Competitive Rating.'
                  )}
                </span>
                <span className="mono text-sm font-semibold text-fg tabular-nums">
                  {formatNormalizedScore(virtualResult.normalizedScore)} / 100
                </span>
              </div>

              <ContestReviewSection
                contest={contest}
                reviewItems={virtualResult.review}
                problems={virtualResult.problems}
                isVirtual
                userId={user?.id}
                uiLang={uiLang}
              />
            </Panel>
          ) : null}
        </div>
      )}

      {/* Overview & Anti-Spoiler Blueprint Tab */}
      {tab === 'overview' && (
        <div className="space-y-6">
          {/* Exam Rules & Blueprint */}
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

            {/* Exam Blueprint Summary Pills (Domain & Format Breakdown — Zero Spoilers) */}
            {data.blueprint.totalQuestions > 0 && (
              <div className="mt-2 space-y-2.5 rounded-[2px] border border-line bg-[var(--surface-recessed)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="mono text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                    {pick(uiLang, 'Cetak Biru Ujian', 'Exam Blueprint')}
                  </span>

                  {/* Admin-Only Title Preview Toggle (Defaulted OFF) */}
                  {isAdmin && (
                    <button
                      type="button"
                      disabled={adminPreviewLoading}
                      onClick={() => void handleToggleAdminPreview()}
                      className={`mono inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        adminPreviewOn
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-gold-soft)] text-[var(--accent-primary)]'
                          : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-muted hover:text-fg'
                      }`}
                    >
                      {adminPreviewOn ? (
                        <EyeOff className="h-3.5 w-3.5" strokeWidth={1.6} />
                      ) : (
                        <Eye className="h-3.5 w-3.5" strokeWidth={1.6} />
                      )}
                      <span>
                        {adminPreviewLoading
                          ? pick(uiLang, 'Memuat…', 'Loading…')
                          : pick(uiLang, 'Pratinjau Judul (Admin)', 'Admin Title Preview')}
                      </span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {data.blueprint.domains.map((d) => (
                    <span
                      key={d.domain}
                      className="mono rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-0.5 text-[11px] text-fg tabular-nums"
                    >
                      {domainLabel(uiLang, d.domain)} · {d.count}
                    </span>
                  ))}
                  {data.blueprint.formats.map((f) => (
                    <span
                      key={f.format}
                      className="mono rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-canvas)] px-2 py-0.5 text-[11px] text-muted tabular-nums"
                    >
                      {formatBlueprintFormatLabel(f.format, uiLang)} · {f.count}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Anti-Spoiler Notice */}
            {!(isAdmin && adminPreviewOn) && (
              <p className="mt-3 text-xs text-muted">
                {pick(
                  uiLang,
                  'Judul dan isi soal disembunyikan sampai Anda memulai ujian.',
                  'Question titles and statements stay hidden until you begin the exam.'
                )}
              </p>
            )}

            {/* Masked Pre-Exam Question Schedule Table (Zero Title/Code Leakage) */}
            <div className="peak-scroll mt-3 overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="w-28">{pick(uiLang, 'Soal', 'Question')}</th>
                    {isAdmin && adminPreviewOn && (
                      <th>{pick(uiLang, 'Judul (Pratinjau Admin)', 'Title (Admin Preview)')}</th>
                    )}
                    <th>{t(uiLang, 'col_domain')}</th>
                    <th>{t(uiLang, 'col_type')}</th>
                    <th className="w-32 text-right">{pick(uiLang, 'Bobot (/ 100)', 'Weight (/ 100)')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.maskedQuestions.map((row) => {
                    const previewItem =
                      isAdmin && adminPreviewOn && adminPreviewItems
                        ? adminPreviewItems.find((it) => it.questionNumber === row.questionNumber)
                        : null;
                    const resolvedPreviewTitle = previewItem
                      ? resolveLocalizedTitle(
                          {
                            code: previewItem.code,
                            title_id: previewItem.title_id,
                            title_en: previewItem.title_en,
                          },
                          uiLang
                        )
                      : null;

                    return (
                      <tr key={row.questionNumber}>
                        <td className="mono whitespace-nowrap font-semibold text-gold tabular-nums">
                          {pick(uiLang, `Soal ${row.questionNumber}`, `Question ${row.questionNumber}`)}
                        </td>
                        {isAdmin && adminPreviewOn && (
                          <td className="text-xs text-fg">
                            {previewItem && resolvedPreviewTitle ? (
                              <span className="inline-flex flex-wrap items-center gap-1.5">
                                <span className="mono text-[11px] text-muted">{previewItem.code}</span>
                                <span>·</span>
                                <span className="font-medium">{resolvedPreviewTitle.text}</span>
                              </span>
                            ) : (
                              <span className="text-subtle">—</span>
                            )}
                          </td>
                        )}
                        <td className="whitespace-nowrap text-xs text-fg">
                          {domainLabel(uiLang, row.domain)}
                        </td>
                        <td className="mono whitespace-nowrap text-xs text-muted">
                          {formatBlueprintFormatLabel(row.format, uiLang)}
                        </td>
                        <td className="mono whitespace-nowrap text-right text-xs text-muted tabular-nums">
                          {formatNormalizedScore(row.normalizedWeight)} {pick(uiLang, 'poin', 'pts')}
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

      {/* Clean Summary Standings Tab */}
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
                    {data.maskedQuestions.map((mq, idx) => {
                      const slotLabel = contest.problems[idx]?.label ?? String(mq.questionNumber);
                      return (
                        <button
                          key={mq.questionNumber}
                          type="button"
                          onClick={() => setClarLabel(slotLabel)}
                          className={`mono shrink-0 px-2.5 py-1.5 font-medium tabular-nums ${
                            clarLabel === slotLabel ? 'bg-gold text-[#141A10]' : 'text-muted hover:text-fg'
                          }`}
                        >
                          {mq.questionNumber}
                        </button>
                      );
                    })}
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

      {/* Pre-Exam Readiness Confirmation Modal (Before Starting Timer) */}
      <PreExamReadinessModal
        open={readinessOpen}
        contestTitle={resolvedContestTitle.text}
        durationMinutes={contest.duration_minutes}
        questionCount={data.blueprint.totalQuestions}
        scheduleMode={scheduleMode}
        tabLockEnabled={contest.tab_lock_enabled !== false}
        maxViolations={maxViolations}
        starting={startingExam}
        uiLang={uiLang}
        onCancel={() => setReadinessOpen(false)}
        onConfirm={() => void handleStartOrResumeExam()}
      />

      {/* Admin Early-Release Guard Typed-Slug Confirmation Modal */}
      {isAdmin && earlyReleaseModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={pick(uiLang, 'Konfirmasi Rilis Lebih Awal', 'Early Archive Release Confirmation')}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-md rounded-sm border border-[#C95B4C] bg-[var(--surface-card)] text-fg">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
              <div className="flex items-center gap-2 text-[#C95B4C]">
                <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                <h2 className="font-serif text-base font-semibold">
                  {pick(uiLang, 'Kontes Belum Berakhir', 'Contest Has Not Ended')}
                </h2>
              </div>
              <button
                type="button"
                disabled={releasing}
                onClick={() => setEarlyReleaseModalOpen(false)}
                aria-label={pick(uiLang, 'Tutup', 'Close')}
                className="text-muted hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 px-5 py-4 text-xs leading-relaxed text-muted">
              <p className="text-fg">
                {pick(
                  uiLang,
                  `Kontes ini dijadwalkan berakhir pada ${formatDateTime(contest.ends_at, uiLang)}. Merilis soal sekarang akan langsung membuka seluruh soal privat kontes ke Arsip Publik.`,
                  `This contest is scheduled to end at ${formatDateTime(contest.ends_at, uiLang)}. Releasing questions now will immediately expose all private contest problems in the public Problem Archive.`
                )}
              </p>
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-fg">
                  {pick(
                    uiLang,
                    `Ketik slug kontes "${contest.slug}" untuk melanjutkan rilis lebih awal:`,
                    `Type contest slug "${contest.slug}" to confirm early release:`
                  )}
                </label>
                <input
                  type="text"
                  value={earlyReleaseSlugInput}
                  onChange={(e) => setEarlyReleaseSlugInput(e.target.value)}
                  placeholder={contest.slug}
                  className="input mono w-full text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] px-5 py-3.5">
              <button
                type="button"
                disabled={releasing}
                onClick={() => setEarlyReleaseModalOpen(false)}
                className="btn-ghost text-xs"
              >
                {pick(uiLang, 'Batal', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={releasing || earlyReleaseSlugInput.trim() !== contest.slug}
                onClick={() => void submitReleaseToArchive(true, earlyReleaseSlugInput.trim())}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border border-[#C95B4C] bg-[#C95B4C] px-3.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {releasing
                  ? pick(uiLang, 'Merilis…', 'Releasing…')
                  : pick(uiLang, 'Konfirmasi Rilis Lebih Awal', 'Confirm Early Release')}
              </button>
            </div>
          </div>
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
