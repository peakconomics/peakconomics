'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Bell,
  Calculator,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  LayoutGrid,
  Lock,
  Maximize2,
  RefreshCw,
  Send,
  ShieldAlert,
  Strikethrough,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useReaderFontSize } from '@/hooks/useReaderFontSize';
import {
  CONTEST_BLUR_GRACE_SECONDS,
  computeRemainingMs,
  createBlurGraceController,
  evaluateViolationStrike,
  formatExamClock,
  type ContestProctorEventType,
} from '@/lib/contest-engine';
import {
  formatNormalizedScore,
  resolveQuestionWeight,
} from '@/lib/contest-scoring';
import { findNextMatchingIndex, getContestTimingsStorageKey } from '@/lib/contest-qol';
import { normalizeDiagramConfig } from '@/lib/universal-graph';
import { countWordsAndChars, isMultiPartEssay } from '@/lib/essay-types';
import {
  domainLabel,
  pick,
  resolveBilingualPair,
  resolveLocalizedText,
  resolveProblemContent,
  t,
} from '@/lib/i18n/dictionary';
import { formatProblemCode, resolveLocalizedField, resolveLocalizedTitle } from '@/lib/localize';
import {
  getKompleks1234Options,
  getSebabAkibatOptions,
  hasSebabAkibatPremise,
  normalizeQuestionFormat,
  parseKompleksBsPayload,
  questionFormatLabel,
} from '@/lib/osn-formats';
import {
  clearSolverDraft,
  createEmptySolverDraft,
  getSolverDraftKey,
  hasSolverDraftContent,
  parseSelectedOptions,
  readSolverDraft,
  serializeSelectedOptions,
  SOLVER_DRAFT_DEBOUNCE_MS,
  type SolverDraftPayload,
  writeSolverDraft,
} from '@/lib/solver-draft';
import {
  acknowledgeSyncedUpdates,
  clearPendingFinalSubmit,
  clearSyncQueue,
  enqueueAnswerUpdate,
  getNextSyncBackoffMs,
  getPendingQueueList,
  isTransientConnectivityError,
  readPendingFinalSubmit,
  readSyncQueue,
  SYNC_REQUEST_TIMEOUT_MS,
  writePendingFinalSubmit,
  writeSyncQueue,
  type ContestSyncQueueMap,
  type PendingFinalSubmitState,
} from '@/lib/contest-sync-queue';
import type { Contest, Problem, UiLanguage } from '@/lib/types';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { OsnStatementBlock } from '@/components/solver/OsnStatementBlock';
import { FloatingCalculator } from '@/components/contests/FloatingCalculator';

const InteractiveEconDiagram = dynamic(
  () => import('@/components/InteractiveEconDiagram').then((m) => m.InteractiveEconDiagram),
  {
    ssr: false,
    loading: () => (
      <div className="my-3 h-56 w-full rounded-[2px] border border-line bg-panel/40" />
    ),
  }
);

type NavFilterTab = 'all' | 'blank' | 'flagged';
type AutoSaveStatus = 'idle' | 'saving' | 'saved' | 'queued' | 'error';
type NetworkSyncState = 'online' | 'offline' | 'reconnecting' | 'restored';

interface InExamClarificationAlert {
  id: string;
  question_number: number | null;
  problem_label: string;
  question: string;
  message: string;
  created_at: string;
}

const CLARIFICATION_POLL_MS = 60_000;

const OBJECTIVE_AUTOSAVE_MS = 400;
const ESSAY_AUTOSAVE_MS = 1200;

export function getContestFlagsStorageKey(userId: string, contestId: string): string {
  return `peakconomics:contest-flags:${userId}:${contestId}`;
}

export function getContestElimStorageKey(userId: string, contestId: string): string {
  return `peakconomics:contest-elim:${userId}:${contestId}`;
}

function readJsonLocalStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonLocalStorage(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function parsePartialBsMap(raw: string, count: number): Record<number, 'T' | 'F'> {
  const map: Record<number, 'T' | 'F'> = {};
  const cleaned = (raw ?? '').trim().toUpperCase();
  for (let i = 0; i < Math.min(cleaned.length, count); i += 1) {
    const ch = cleaned[i];
    if (ch === 'T' || ch === 'F') map[i] = ch;
  }
  return map;
}

function serializePartialBsMap(map: Record<number, 'T' | 'F'>, count: number): string {
  const chars = Array.from({ length: count }, (_, i) => map[i] ?? '-');
  return chars.some((c) => c === 'T' || c === 'F') ? chars.join('') : '';
}

function isAnswerPopulated(prob: Problem, rawValue: string | undefined): boolean {
  const raw = (rawValue ?? '').trim();
  if (!raw) return false;
  const qf = normalizeQuestionFormat(prob.question_format, prob.format);
  if (prob.format === 'MCQ' && qf === 'kompleks_bs') {
    const bsPayload = parseKompleksBsPayload(prob.format_payload);
    const len = bsPayload.statements.length;
    if (len === 0) return false;
    return raw.length === len && /^[TF]+$/i.test(raw);
  }
  if (prob.format === 'ESSAY') {
    if (isMultiPartEssay(prob.essay_parts) && raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        return Object.values(parsed).some((v) => typeof v === 'string' && v.trim().length > 0);
      } catch {
        return raw.length > 0;
      }
    }
    return raw.length > 0;
  }
  return true;
}

interface ContestExamShellProps {
  contest: Contest;
  /** Authoritative server-returned slots aligned 1..N with `problems` (prevents masked Q-1 mismatch). */
  examSlots?: Contest['problems'];
  /** Pre-fetched full problem rows (0ms switching, zero waterfalls). */
  problems: Problem[];
  /** Authoritative server-computed deadline in epoch ms. */
  deadlineMs: number;
  /** `serverNowMs - clientNowMs` offset so local clock drift cannot skew the timer. */
  serverOffsetMs: number;
  /** Saved answers restored from `get_contest_state` keyed by `problem.id`. */
  initialAnswers: Record<string, string>;
  initialViolations: number;
  /** Optional previously persisted `Ragu-Ragu` IDs. */
  initialFlaggedIds?: string[];
  /** Unrated virtual practice mode (post-contest): client-only answers, zero official DB writes. */
  isVirtual?: boolean;
  onFinished: () => void;
  onVirtualFinish?: (answers: Record<string, string>, flaggedIds: string[]) => Promise<void> | void;
}

export function ContestExamShell({
  contest,
  examSlots,
  problems,
  deadlineMs,
  serverOffsetMs,
  initialAnswers,
  initialViolations,
  initialFlaggedIds,
  isVirtual = false,
  onFinished,
  onVirtualFinish,
}: ContestExamShellProps) {
  const { supabase, user, uiLang } = useAuth();
  const uid = user?.id ?? 'guest';
  const tabLockEnabled = !isVirtual && contest.tab_lock_enabled !== false;
  const maxViolations = Math.max(1, Math.min(10, contest.max_tab_violations ?? 3));

  const [statementLang, setStatementLang] = useState<UiLanguage>(uiLang);
  const [activeIndex, setActiveIndex] = useState(0);
  const [navFilter, setNavFilter] = useState<NavFilterTab>('all');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Unified reading comfort font size synced across Normal, Full-Screen & CBT Zen Mode
  const {
    effectiveSize: readerFontSize,
    label: readerSizeLabel,
    canStepDown: canDecreaseFont,
    canStepUp: canIncreaseFont,
    stepDown: decreaseFont,
    stepUp: increaseFont,
    cssVars: readerCssVars,
  } = useReaderFontSize({ isFullScreen: true });

  // Mark document body as exam-active so global site navbar & footer stay hidden
  useEffect(() => {
    document.body.dataset.examActive = 'true';
    return () => {
      delete document.body.dataset.examActive;
    };
  }, []);

  // Ordered questions 1..N + relative weights -> normalized / 100 pts
  const orderedPairs = useMemo(() => {
    const byId = new Map(problems.map((p) => [p.id, p]));
    const byCode = new Map(problems.map((p) => [p.code.toUpperCase(), p]));
    const slotSource =
      Array.isArray(examSlots) && examSlots.length > 0 ? examSlots : contest.problems;

    const matched = slotSource
      .map((slot) => {
        const prob =
          (slot.problem_id ? byId.get(slot.problem_id) : undefined) ??
          byCode.get(slot.problem_code.toUpperCase());
        return prob ? { slot, problem: prob } : null;
      })
      .filter((item): item is { slot: Contest['problems'][number]; problem: Problem } => item !== null);

    // Guaranteed index-aligned fallback when lobby slots were masked (`Q-1`, `Q-2`, ...)
    if (matched.length === 0 && problems.length > 0) {
      return problems.map((prob, idx) => ({
        slot: contest.problems[idx] ?? {
          label: String(idx + 1),
          problem_code: prob.code,
          problem_id: prob.id,
          points: prob.points || 100,
        },
        problem: prob,
      }));
    }

    return matched;
  }, [examSlots, contest.problems, problems]);

  const totalWeight = useMemo(
    () =>
      orderedPairs.reduce(
        (acc, item) => acc + resolveQuestionWeight({ points: item.slot.points ?? item.problem.points }),
        0
      ),
    [orderedPairs]
  );

  const currentPair = orderedPairs[activeIndex] ?? orderedPairs[0] ?? null;

  // Per-problem draft answers (client state) + last server-persisted answers
  const [drafts, setDrafts] = useState<Record<string, string>>(() => ({ ...initialAnswers }));
  const [savedMap, setSavedMap] = useState<Record<string, string>>(() => ({ ...initialAnswers }));
  const [saveStatusByProblem, setSaveStatusByProblem] = useState<Record<string, AutoSaveStatus>>(
    () => {
      const map: Record<string, AutoSaveStatus> = {};
      for (const [k, v] of Object.entries(initialAnswers)) {
        if (v && v.trim()) map[k] = 'saved';
      }
      return map;
    }
  );
  const [saveErrorByProblem, setSaveErrorByProblem] = useState<Record<string, string>>({});

  // Persisted `Ragu-Ragu` flags & MCQ strikethrough eliminations
  const [flaggedIds, setFlaggedIds] = useState<string[]>(() => initialFlaggedIds ?? []);
  const [eliminatedByProblem, setEliminatedByProblem] = useState<Record<string, string[]>>({});
  const flagsHydratedRef = useRef(false);

  useEffect(() => {
    const storedFlags = readJsonLocalStorage<string[]>(
      getContestFlagsStorageKey(uid, contest.id),
      []
    );
    if (Array.isArray(storedFlags) && storedFlags.length > 0) {
      setFlaggedIds((prev) => Array.from(new Set([...prev, ...storedFlags])));
    }
    const storedElim = readJsonLocalStorage<Record<string, string[]>>(
      getContestElimStorageKey(uid, contest.id),
      {}
    );
    if (storedElim && typeof storedElim === 'object' && !Array.isArray(storedElim)) {
      setEliminatedByProblem(storedElim);
    }
    flagsHydratedRef.current = true;
  }, [uid, contest.id]);

  const toggleFlag = useCallback(
    (problemId: string) => {
      setFlaggedIds((prev) => {
        const next = prev.includes(problemId)
          ? prev.filter((id) => id !== problemId)
          : [...prev, problemId];
        writeJsonLocalStorage(getContestFlagsStorageKey(uid, contest.id), next);
        return next;
      });
    },
    [uid, contest.id]
  );

  const toggleEliminated = useCallback(
    (problemId: string, optionId: string) => {
      setEliminatedByProblem((prev) => {
        const current = prev[problemId] ?? [];
        const nextArr = current.includes(optionId)
          ? current.filter((x) => x !== optionId)
          : [...current, optionId];
        const next = { ...prev, [problemId]: nextArr };
        writeJsonLocalStorage(getContestElimStorageKey(uid, contest.id), next);
        return next;
      });
    },
    [uid, contest.id]
  );

  const flaggedSet = useMemo(() => new Set(flaggedIds), [flaggedIds]);
  const latestDraftsRef = useRef<Record<string, string>>(drafts);
  latestDraftsRef.current = drafts;
  const latestSavedRef = useRef<Record<string, string>>(savedMap);
  latestSavedRef.current = savedMap;
  const latestFlagsRef = useRef<string[]>(flaggedIds);
  latestFlagsRef.current = flaggedIds;

  const localDraftTimersRef = useRef<Record<string, number>>({});
  const remoteSaveTimersRef = useRef<Record<string, number>>({});
  const pendingRemoteValuesRef = useRef<Record<string, string>>({});
  const hydratedContestProblemsRef = useRef<Set<string>>(new Set());
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // Offline / connection-resilient sync queue + offline final-submit hold
  const syncQueueRef = useRef<ContestSyncQueueMap>({});
  const syncInFlightRef = useRef<boolean>(false);
  const syncAttemptRef = useRef<number>(0);
  const syncRetryTimerRef = useRef<number | null>(null);
  const restoredBannerTimerRef = useRef<number | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [networkState, setNetworkState] = useState<NetworkSyncState>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online'
  );
  const [pendingOfflineSubmit, setPendingOfflineSubmit] = useState<PendingFinalSubmitState | null>(
    null
  );
  const pendingOfflineSubmitRef = useRef<PendingFinalSubmitState | null>(null);
  pendingOfflineSubmitRef.current = pendingOfflineSubmit;

  // Quiet in-exam official clarification polling (60s interval, paused offline / hidden tab)
  const clarSinceRef = useRef<string>(new Date().toISOString());
  const [clarAlerts, setClarAlerts] = useState<InExamClarificationAlert[]>([]);
  const [unreadClarIds, setUnreadClarIds] = useState<string[]>([]);
  const [clarPopoverOpen, setClarPopoverOpen] = useState<boolean>(false);

  // Per-question active time telemetry (client-only ticks paused on hidden tab; flushed every 5s to localStorage)
  const questionTimingsRef = useRef<Record<string, number>>({});
  const timingTicksRef = useRef<number>(0);
  const currentProblemIdRef = useRef<string | null>(null);
  currentProblemIdRef.current = currentPair?.problem.id ?? null;

  useEffect(() => {
    const stored = readJsonLocalStorage<Record<string, number>>(
      getContestTimingsStorageKey(uid, contest.id),
      {}
    );
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      const clean: Record<string, number> = {};
      for (const [k, v] of Object.entries(stored)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
          clean[k] = Math.floor(v);
        }
      }
      questionTimingsRef.current = clean;
    }
  }, [uid, contest.id]);

  const persistTimingsToStorage = useCallback(() => {
    writeJsonLocalStorage(
      getContestTimingsStorageKey(uid, contest.id),
      questionTimingsRef.current
    );
  }, [uid, contest.id]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const intervalId = window.setInterval(() => {
      if (
        finishedRef.current ||
        pendingOfflineSubmitRef.current ||
        document.visibilityState !== 'visible'
      ) {
        return;
      }
      const pid = currentProblemIdRef.current;
      if (!pid) return;
      questionTimingsRef.current[pid] = (questionTimingsRef.current[pid] ?? 0) + 1;
      timingTicksRef.current += 1;
      if (timingTicksRef.current % 5 === 0) {
        persistTimingsToStorage();
      }
    }, 1000);
    return () => {
      window.clearInterval(intervalId);
      persistTimingsToStorage();
    };
  }, [persistTimingsToStorage]);

  const buildProblemDraftPayload = useCallback(
    (prob: Problem, rawAnswer: string): SolverDraftPayload => {
      const base = createEmptySolverDraft();
      const qf = normalizeQuestionFormat(prob.question_format, prob.format);
      if (prob.format === 'MCQ' && qf === 'kompleks_bs') {
        const bsMap: Record<number, 'T' | 'F'> = {};
        for (let i = 0; i < rawAnswer.length; i += 1) {
          const ch = rawAnswer[i]?.toUpperCase();
          if (ch === 'T' || ch === 'F') bsMap[i] = ch;
        }
        base.bsAnswers = bsMap;
      } else if (prob.format === 'MCQ') {
        base.selectedOption = serializeSelectedOptions(parseSelectedOptions(rawAnswer));
      } else if (prob.format === 'ESSAY') {
        if (isMultiPartEssay(prob.essay_parts) && rawAnswer.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(rawAnswer) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              const map: Record<string, string> = {};
              for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
                if (typeof v === 'string') map[k] = v;
              }
              base.essayAnswers = map;
            }
          } catch {
            base.legacyEssayText = rawAnswer;
          }
        } else {
          base.legacyEssayText = rawAnswer;
          base.essayAnswers = { legacy: rawAnswer };
        }
      } else {
        base.legacyEssayText = rawAnswer;
      }
      return base;
    },
    []
  );

  const flushAllContestDraftsSync = useCallback(() => {
    for (const timerId of Object.values(localDraftTimersRef.current)) {
      window.clearTimeout(timerId);
    }
    localDraftTimersRef.current = {};
    for (const prob of problems) {
      const raw = latestDraftsRef.current[prob.id] ?? '';
      if (!raw) continue;
      const payload = buildProblemDraftPayload(prob, raw);
      if (hasSolverDraftContent(payload)) {
        writeSolverDraft(getSolverDraftKey(uid, prob.id, contest.id), payload);
      }
    }
    if (flagsHydratedRef.current) {
      writeJsonLocalStorage(getContestFlagsStorageKey(uid, contest.id), latestFlagsRef.current);
    }
  }, [problems, uid, contest.id, buildProblemDraftPayload]);

  // Hydrate persisted solver drafts for each contest problem on mount (survives refresh & Full-Screen exit)
  useEffect(() => {
    const updates: Record<string, string> = {};
    for (const prob of problems) {
      const cacheKey = `${uid}:${prob.id}`;
      if (hydratedContestProblemsRef.current.has(cacheKey)) continue;
      hydratedContestProblemsRef.current.add(cacheKey);
      if ((latestDraftsRef.current[prob.id] ?? '').trim().length > 0) continue;

      const saved = readSolverDraft(getSolverDraftKey(uid, prob.id, contest.id));
      if (!saved || !hasSolverDraftContent(saved)) continue;

      const qf = normalizeQuestionFormat(prob.question_format, prob.format);
      if (prob.format === 'MCQ' && qf === 'kompleks_bs') {
        const bsPayload = parseKompleksBsPayload(prob.format_payload);
        const len = bsPayload.statements.length;
        if (len > 0) {
          const seq = Array.from({ length: len }, (_, i) => saved.bsAnswers[i] ?? '-').join('');
          if (seq.includes('T') || seq.includes('F')) updates[prob.id] = seq;
        }
      } else if (prob.format === 'MCQ') {
        if (saved.selectedOption) updates[prob.id] = saved.selectedOption;
      } else if (prob.format === 'ESSAY') {
        if (isMultiPartEssay(prob.essay_parts) && prob.essay_parts) {
          const hasAny = prob.essay_parts.some(
            (p) => typeof saved.essayAnswers[p.id] === 'string' && saved.essayAnswers[p.id].length > 0
          );
          if (hasAny) {
            const hydrated: Record<string, string> = {};
            for (const p of prob.essay_parts) hydrated[p.id] = saved.essayAnswers[p.id] ?? '';
            updates[prob.id] = JSON.stringify(hydrated);
          }
        } else if (saved.legacyEssayText || saved.essayAnswers.legacy) {
          updates[prob.id] = saved.legacyEssayText || saved.essayAnswers.legacy || '';
        }
      } else if (saved.legacyEssayText) {
        updates[prob.id] = saved.legacyEssayText;
      }
    }
    if (Object.keys(updates).length > 0) {
      setDrafts((prev) => ({ ...prev, ...updates }));
    }
  }, [problems, uid, contest.id]);

  // Timer & completion states
  const [remainingMs, setRemainingMs] = useState<number>(() =>
    computeRemainingMs(deadlineMs, Date.now(), serverOffsetMs)
  );
  const [finishing, setFinishing] = useState(false);
  const [confirmFinishOpen, setConfirmFinishOpen] = useState(false);
  const [lockedBanner, setLockedBanner] = useState<string | null>(null);

  // Proctoring & Exam Tools states
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isTouchOrNoFs, setIsTouchOrNoFs] = useState<boolean>(false);
  const [hasEnteredExam, setHasEnteredExam] = useState<boolean>(() => !tabLockEnabled);
  const [violations, setViolations] = useState<number>(initialViolations);
  const [violationBanner, setViolationBanner] = useState<string | null>(null);
  const [blurGraceSeconds, setBlurGraceSeconds] = useState<number | null>(null);
  const [calculatorOpen, setCalculatorOpen] = useState<boolean>(false);

  // Detect coarse-pointer (touch) devices or browsers without Fullscreen API
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const coarse =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    const noFsApi = typeof document.documentElement.requestFullscreen !== 'function';
    if (coarse || noFsApi) {
      setIsTouchOrNoFs(true);
      setHasEnteredExam(true);
    }
  }, []);

  const violationsRef = useRef(violations);
  violationsRef.current = violations;
  const finishedRef = useRef(false);
  const lastStrikeAtRef = useRef<number | null>(null);

  const exitFullscreenSafe = useCallback(() => {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
  }, []);

  const requestFullscreenSafe = useCallback(async () => {
    if (typeof document === 'undefined') return false;
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      setIsFullscreen(Boolean(document.fullscreenElement));
      setHasEnteredExam(true);
      return true;
    } catch {
      setHasEnteredExam(true);
      return false;
    }
  }, []);

  const problemById = useMemo(() => new Map(problems.map((p) => [p.id, p])), [problems]);

  // Helper to update sync queue ref + localStorage + count atomically
  const commitSyncQueue = useCallback(
    (nextQueue: ContestSyncQueueMap) => {
      syncQueueRef.current = nextQueue;
      setPendingSyncCount(Object.keys(nextQueue).length);
      if (!isVirtual) {
        writeSyncQueue(uid, contest.id, nextQueue);
      }
    },
    [isVirtual, uid, contest.id]
  );

  const showRestoredBannerBriefly = useCallback(() => {
    setNetworkState('restored');
    if (restoredBannerTimerRef.current !== null) {
      window.clearTimeout(restoredBannerTimerRef.current);
    }
    restoredBannerTimerRef.current = window.setTimeout(() => {
      restoredBannerTimerRef.current = null;
      setNetworkState((prev) => (prev === 'restored' ? 'online' : prev));
    }, 3500);
  }, []);

  // Batched resilient sync flush via `/api/contests/[id]/sync-answers` with 10s AbortController + backoff
  const flushSyncQueueNow = useCallback(
    async (options?: { markRestored?: boolean }): Promise<boolean> => {
      if (isVirtual || finishedRef.current) return true;
      const items = getPendingQueueList(syncQueueRef.current);
      if (items.length === 0) {
        if (options?.markRestored) showRestoredBannerBriefly();
        return true;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setNetworkState('offline');
        return false;
      }

      if (syncInFlightRef.current) {
        return false;
      }

      syncInFlightRef.current = true;
      if (syncRetryTimerRef.current !== null) {
        window.clearTimeout(syncRetryTimerRef.current);
        syncRetryTimerRef.current = null;
      }

      for (const item of items) {
        setSaveStatusByProblem((prev) => ({ ...prev, [item.problemId]: 'saving' }));
      }

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), SYNC_REQUEST_TIMEOUT_MS);

      try {
        const res = await fetch(`/api/contests/${encodeURIComponent(contest.id)}/sync-answers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ updates: items }),
          signal: controller.signal,
        });

        window.clearTimeout(timeoutId);

        if (!res.ok) {
          if (isTransientConnectivityError({ status: res.status })) {
            throw Object.assign(new Error(`HTTP ${res.status}`), { isTransient: true });
          }
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          for (const item of items) {
            setSaveStatusByProblem((prev) => ({ ...prev, [item.problemId]: 'error' }));
            setSaveErrorByProblem((prev) => ({
              ...prev,
              [item.problemId]: errJson.error || `HTTP ${res.status}`,
            }));
          }
          return false;
        }

        const json = (await res.json()) as {
          acknowledged?: Array<{ problemId: string; updatedAt: number }>;
          failed?: Array<{ problemId: string; error: string }>;
          expired?: boolean;
        };

        const acks = Array.isArray(json.acknowledged) ? json.acknowledged : [];
        const failed = Array.isArray(json.failed) ? json.failed : [];
        const wasOfflineOrReconnecting =
          networkState === 'offline' || networkState === 'reconnecting' || Boolean(options?.markRestored);

        // Stale-ack protection: only delete entries whose `updatedAt <= ack.updatedAt`
        const nextQueue = acknowledgeSyncedUpdates(syncQueueRef.current, acks);
        commitSyncQueue(nextQueue);
        syncAttemptRef.current = 0;

        const sentById = new Map(items.map((it) => [it.problemId, it.answer]));
        if (acks.length > 0) {
          setSavedMap((prev) => {
            const next = { ...prev };
            for (const ack of acks) {
              const sentVal = sentById.get(ack.problemId);
              if (sentVal === undefined) continue;
              if (!sentVal.trim()) delete next[ack.problemId];
              else next[ack.problemId] = sentVal.trim();
            }
            latestSavedRef.current = next;
            return next;
          });
          setSaveStatusByProblem((prev) => {
            const next = { ...prev };
            for (const ack of acks) {
              // Only mark saved if no newer local edit is still queued
              if (!nextQueue[ack.problemId]) {
                const sentVal = sentById.get(ack.problemId);
                next[ack.problemId] = sentVal && sentVal.trim() ? 'saved' : 'idle';
              }
            }
            return next;
          });
          setSaveErrorByProblem((prev) => {
            const next = { ...prev };
            for (const ack of acks) delete next[ack.problemId];
            return next;
          });
        }

        for (const f of failed) {
          if (/contest_time_expired|attempt_already_finished/i.test(f.error)) continue;
          setSaveStatusByProblem((prev) => ({ ...prev, [f.problemId]: 'error' }));
          setSaveErrorByProblem((prev) => ({ ...prev, [f.problemId]: f.error }));
        }

        if (Object.keys(nextQueue).length === 0) {
          if (wasOfflineOrReconnecting) {
            showRestoredBannerBriefly();
          } else {
            setNetworkState('online');
          }
          return true;
        }

        // More edits arrived while request was in flight — flush again right away
        window.setTimeout(() => {
          void flushSyncQueueNow();
        }, 120);
        return false;
      } catch (err) {
        window.clearTimeout(timeoutId);
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        const isTransient =
          isAbort ||
          Boolean((err as { isTransient?: boolean } | null)?.isTransient) ||
          err instanceof TypeError ||
          (typeof navigator !== 'undefined' && !navigator.onLine);

        if (isTransient) {
          setNetworkState('offline');
          for (const item of items) {
            setSaveStatusByProblem((prev) => ({ ...prev, [item.problemId]: 'queued' }));
          }
          const delay = getNextSyncBackoffMs(syncAttemptRef.current);
          syncAttemptRef.current += 1;
          syncRetryTimerRef.current = window.setTimeout(() => {
            syncRetryTimerRef.current = null;
            if (typeof navigator === 'undefined' || navigator.onLine) {
              setNetworkState('reconnecting');
              void flushSyncQueueNow({ markRestored: true });
            }
          }, delay);
        } else {
          for (const item of items) {
            setSaveStatusByProblem((prev) => ({ ...prev, [item.problemId]: 'error' }));
            setSaveErrorByProblem((prev) => ({
              ...prev,
              [item.problemId]: err instanceof Error ? err.message : 'Sync error',
            }));
          }
        }
        return false;
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [isVirtual, contest.id, networkState, commitSyncQueue, showRestoredBannerBriefly]
  );

  // Hydrate persisted offline sync queue + offline pending final submit on mount
  useEffect(() => {
    if (isVirtual) return;
    const storedQueue = readSyncQueue(uid, contest.id);
    if (Object.keys(storedQueue).length > 0) {
      syncQueueRef.current = storedQueue;
      setPendingSyncCount(Object.keys(storedQueue).length);
      setDrafts((prev) => {
        const merged = { ...prev };
        for (const entry of Object.values(storedQueue)) {
          merged[entry.problemId] = entry.answer;
        }
        latestDraftsRef.current = merged;
        return merged;
      });
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void flushSyncQueueNow();
      }
    }

    const storedPendingSubmit = readPendingFinalSubmit(uid, contest.id);
    if (storedPendingSubmit) {
      setPendingOfflineSubmit(storedPendingSubmit);
      pendingOfflineSubmitRef.current = storedPendingSubmit;
    }

    return () => {
      if (syncRetryTimerRef.current !== null) window.clearTimeout(syncRetryTimerRef.current);
      if (restoredBannerTimerRef.current !== null) window.clearTimeout(restoredBannerTimerRef.current);
    };
  }, [isVirtual, uid, contest.id, flushSyncQueueNow]);

  // Execute a single background save or clear through the deduplicated sync queue
  const executeRemoteSave = useCallback(
    async (problemId: string, rawValue: string) => {
      if (isVirtual || finishedRef.current) return;
      const prob = problemById.get(problemId);
      if (!prob) return;
      const cleaned = rawValue.trim();

      if (!cleaned) {
        if (!(latestSavedRef.current[problemId] ?? '').trim() && !syncQueueRef.current[problemId]) {
          setSaveStatusByProblem((prev) => ({ ...prev, [problemId]: 'idle' }));
          return;
        }
        const nextQueue = enqueueAnswerUpdate(syncQueueRef.current, problemId, '', Date.now());
        commitSyncQueue(nextQueue);
        await flushSyncQueueNow();
        return;
      }

      // Guard incomplete T/F sequences from failing strict length validation on server
      if (!isAnswerPopulated(prob, cleaned)) {
        return;
      }

      const nextQueue = enqueueAnswerUpdate(syncQueueRef.current, problemId, cleaned, Date.now());
      commitSyncQueue(nextQueue);
      await flushSyncQueueNow();
    },
    [isVirtual, problemById, commitSyncQueue, flushSyncQueueNow]
  );

  // Schedule debounced localStorage + background resilient auto-save
  const scheduleAutoSave = useCallback(
    (prob: Problem, nextValue: string, immediate = false) => {
      if (pendingOfflineSubmitRef.current || finishedRef.current) return;

      setDrafts((prev) => {
        const next = { ...prev, [prob.id]: nextValue };
        latestDraftsRef.current = next;
        return next;
      });

      // Local persistence (200ms debounce, or instant on clear/submit)
      const existingLocal = localDraftTimersRef.current[prob.id];
      if (existingLocal) window.clearTimeout(existingLocal);
      const persistLocal = () => {
        delete localDraftTimersRef.current[prob.id];
        if (!nextValue.trim()) {
          clearSolverDraft(getSolverDraftKey(uid, prob.id, contest.id));
          return;
        }
        const payload = buildProblemDraftPayload(prob, nextValue);
        if (hasSolverDraftContent(payload)) {
          writeSolverDraft(getSolverDraftKey(uid, prob.id, contest.id), payload);
        }
      };
      if (immediate) {
        persistLocal();
      } else {
        localDraftTimersRef.current[prob.id] = window.setTimeout(
          persistLocal,
          SOLVER_DRAFT_DEBOUNCE_MS
        );
      }

      // Virtual practice is client-only (zero server writes)
      if (isVirtual) {
        setSaveStatusByProblem((prev) => ({
          ...prev,
          [prob.id]: isAnswerPopulated(prob, nextValue) ? 'saved' : 'idle',
        }));
        return;
      }

      // Remote background auto-save via deduplicated queue (400ms objective, 1200ms essay)
      const existingRemote = remoteSaveTimersRef.current[prob.id];
      if (existingRemote) window.clearTimeout(existingRemote);
      pendingRemoteValuesRef.current[prob.id] = nextValue;

      if (immediate) {
        delete remoteSaveTimersRef.current[prob.id];
        delete pendingRemoteValuesRef.current[prob.id];
        void executeRemoteSave(prob.id, nextValue);
        return;
      }

      if (isAnswerPopulated(prob, nextValue) || !nextValue.trim()) {
        setSaveStatusByProblem((prev) => ({
          ...prev,
          [prob.id]: networkState === 'offline' ? 'queued' : 'saving',
        }));
      }
      const delay = prob.format === 'ESSAY' ? ESSAY_AUTOSAVE_MS : OBJECTIVE_AUTOSAVE_MS;
      remoteSaveTimersRef.current[prob.id] = window.setTimeout(() => {
        delete remoteSaveTimersRef.current[prob.id];
        const latestVal = pendingRemoteValuesRef.current[prob.id];
        delete pendingRemoteValuesRef.current[prob.id];
        if (latestVal !== undefined) {
          void executeRemoteSave(prob.id, latestVal);
        }
      }, delay);
    },
    [isVirtual, uid, contest.id, buildProblemDraftPayload, executeRemoteSave, networkState]
  );

  // Flush a specific question's pending debounced save immediately (on switch / blur / retry)
  const flushSaveForProblem = useCallback(
    async (problemId: string) => {
      const timerId = remoteSaveTimersRef.current[problemId];
      if (timerId) {
        window.clearTimeout(timerId);
        delete remoteSaveTimersRef.current[problemId];
      }
      const pendingVal = pendingRemoteValuesRef.current[problemId];
      delete pendingRemoteValuesRef.current[problemId];
      const valToPersist = pendingVal !== undefined ? pendingVal : latestDraftsRef.current[problemId];
      if (valToPersist === undefined) return;
      if (valToPersist.trim() === (latestSavedRef.current[problemId] ?? '').trim() && saveStatusByProblem[problemId] !== 'error') {
        return;
      }
      await executeRemoteSave(problemId, valToPersist);
    },
    [executeRemoteSave, saveStatusByProblem]
  );

  // Flush ALL pending debounced saves before finalizing the exam
  const flushAllPendingRemoteSaves = useCallback(async (): Promise<boolean> => {
    if (isVirtual) return true;
    const idsToFlush = new Set<string>(Object.keys(pendingRemoteValuesRef.current));
    for (const [pid, timerId] of Object.entries(remoteSaveTimersRef.current)) {
      window.clearTimeout(timerId);
      idsToFlush.add(pid);
    }
    remoteSaveTimersRef.current = {};

    // Also include any dirty draft whose value differs from savedMap (e.g., after localStorage hydration or retry)
    for (const prob of problems) {
      const draftVal = (latestDraftsRef.current[prob.id] ?? '').trim();
      const savedVal = (latestSavedRef.current[prob.id] ?? '').trim();
      if (draftVal && draftVal !== savedVal && isAnswerPopulated(prob, draftVal)) {
        idsToFlush.add(prob.id);
      }
    }

    let nextQueue = syncQueueRef.current;
    const now = Date.now();
    for (const pid of idsToFlush) {
      const val =
        pendingRemoteValuesRef.current[pid] !== undefined
          ? pendingRemoteValuesRef.current[pid]
          : (latestDraftsRef.current[pid] ?? '');
      delete pendingRemoteValuesRef.current[pid];
      const prob = problemById.get(pid);
      if (prob && (!val.trim() || isAnswerPopulated(prob, val))) {
        nextQueue = enqueueAnswerUpdate(nextQueue, pid, val.trim(), now);
      }
    }
    commitSyncQueue(nextQueue);
    return flushSyncQueueNow();
  }, [isVirtual, problems, problemById, commitSyncQueue, flushSyncQueueNow]);

  // Clear Answer (`Hapus Pilihan`) for objective questions
  const handleClearAnswer = useCallback(
    (prob: Problem) => {
      scheduleAutoSave(prob, '', true);
    },
    [scheduleAutoSave]
  );

  const finalizeExam = useCallback(
    async (reason: 'manual' | 'timeout' | 'tab_violation') => {
      if (finishedRef.current) return;

      // Virtual practice: stateless client-only completion (zero DB writes)
      if (isVirtual) {
        finishedRef.current = true;
        setFinishing(true);
        setConfirmFinishOpen(false);
        setMobileNavOpen(false);
        try {
          if (onVirtualFinish) {
            await onVirtualFinish({ ...latestDraftsRef.current }, [...latestFlagsRef.current]);
          }
        } finally {
          for (const p of problems) {
            clearSolverDraft(getSolverDraftKey(uid, p.id, contest.id));
          }
          exitFullscreenSafe();
          setFinishing(false);
          onFinished();
        }
        return;
      }

      if (!supabase) return;

      // Offline Final-Submit Hold: never lose answers if offline at submit time!
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        flushAllContestDraftsSync();
        const hold: PendingFinalSubmitState = {
          contestId: contest.id,
          userId: uid,
          reason,
          flaggedIds: [...latestFlagsRef.current],
          requestedAt: Date.now(),
        };
        writePendingFinalSubmit(uid, contest.id, hold);
        setPendingOfflineSubmit(hold);
        pendingOfflineSubmitRef.current = hold;
        setConfirmFinishOpen(false);
        setMobileNavOpen(false);
        setNetworkState('offline');
        return;
      }

      setFinishing(true);
      setConfirmFinishOpen(false);
      setMobileNavOpen(false);

      if (reason === 'timeout') {
        setLockedBanner(
          pick(
            uiLang,
            'Waktu kontes berakhir. Semua jawaban tersimpan sedang difinalisasi…',
            'Time expired. Finalizing all saved answers…'
          )
        );
      } else if (reason === 'tab_violation') {
        setLockedBanner(
          pick(
            uiLang,
            `Batas pelanggaran Tab-Lock (${maxViolations}/${maxViolations}) tercapai. Ujian otomatis dikumpulkan.`,
            `Tab-Lock violation limit (${maxViolations}/${maxViolations}) reached. Exam auto-submitted.`
          )
        );
      }

      try {
        // Flush any pending debounced saves cleanly before finishing
        const allSynced = await flushAllPendingRemoteSaves();
        if (!allSynced) {
          const hold: PendingFinalSubmitState = {
            contestId: contest.id,
            userId: uid,
            reason,
            flaggedIds: [...latestFlagsRef.current],
            requestedAt: Date.now(),
          };
          writePendingFinalSubmit(uid, contest.id, hold);
          setPendingOfflineSubmit(hold);
          pendingOfflineSubmitRef.current = hold;
          setLockedBanner(null);
          setFinishing(false);
          return;
        }

        const submitRes = await fetch(
          `/api/contests/${encodeURIComponent(contest.id)}/submit`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              reason,
              flaggedQuestionIds: latestFlagsRef.current,
              questionTimings: questionTimingsRef.current,
            }),
          }
        );

        if (!submitRes.ok) {
          const hold: PendingFinalSubmitState = {
            contestId: contest.id,
            userId: uid,
            reason,
            flaggedIds: [...latestFlagsRef.current],
            requestedAt: Date.now(),
          };
          writePendingFinalSubmit(uid, contest.id, hold);
          setPendingOfflineSubmit(hold);
          pendingOfflineSubmitRef.current = hold;
          setNetworkState('offline');
          setLockedBanner(null);
          setFinishing(false);
          return;
        }

        finishedRef.current = true;
        clearSyncQueue(uid, contest.id);
        clearPendingFinalSubmit(uid, contest.id);
        setPendingOfflineSubmit(null);
        pendingOfflineSubmitRef.current = null;
        try {
          window.localStorage.removeItem(getContestTimingsStorageKey(uid, contest.id));
        } catch {
          // ignore
        }
        for (const p of problems) {
          clearSolverDraft(getSolverDraftKey(uid, p.id, contest.id));
        }
        exitFullscreenSafe();
        setFinishing(false);
        onFinished();
      } catch {
        const hold: PendingFinalSubmitState = {
          contestId: contest.id,
          userId: uid,
          reason,
          flaggedIds: [...latestFlagsRef.current],
          requestedAt: Date.now(),
        };
        writePendingFinalSubmit(uid, contest.id, hold);
        setPendingOfflineSubmit(hold);
        pendingOfflineSubmitRef.current = hold;
        setNetworkState('offline');
        setLockedBanner(null);
        setFinishing(false);
      }
    },
    [
      isVirtual,
      onVirtualFinish,
      supabase,
      contest.id,
      problems,
      uid,
      uiLang,
      maxViolations,
      flushAllContestDraftsSync,
      flushAllPendingRemoteSaves,
      exitFullscreenSafe,
      onFinished,
    ]
  );

  // Listen to browser `online` / `offline` events to auto-flush queue and pending final submit
  useEffect(() => {
    if (isVirtual || typeof window === 'undefined') return;
    const onOffline = () => {
      setNetworkState('offline');
    };
    const onOnline = () => {
      setNetworkState('reconnecting');
      void flushSyncQueueNow({ markRestored: true }).then((ok) => {
        if (ok && pendingOfflineSubmitRef.current && !finishedRef.current) {
          void finalizeExam(pendingOfflineSubmitRef.current.reason);
        }
      });
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [isVirtual, flushSyncQueueNow, finalizeExam]);

  // Quiet 60s polling for new official Admin clarifications (paused offline or when tab hidden)
  useEffect(() => {
    if (isVirtual || !user || typeof window === 'undefined') return;
    let active = true;

    const pollClarifications = async () => {
      if (!active || finishedRef.current) return;
      if (!navigator.onLine || document.visibilityState !== 'visible') return;
      try {
        const res = await fetch(
          `/api/contests/${encodeURIComponent(contest.id)}/clarifications?since=${encodeURIComponent(
            clarSinceRef.current
          )}`,
          { method: 'GET', cache: 'no-store' }
        );
        if (!res.ok || !active) return;
        const json = (await res.json()) as {
          items?: InExamClarificationAlert[];
          serverNow?: string;
        };
        if (json.serverNow) {
          clarSinceRef.current = json.serverNow;
        }
        const incoming = Array.isArray(json.items) ? json.items : [];
        if (incoming.length > 0 && active) {
          setClarAlerts((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const added = incoming.filter((x) => !seen.has(x.id));
            if (added.length === 0) return prev;
            setUnreadClarIds((u) => Array.from(new Set([...u, ...added.map((x) => x.id)])));
            return [...added, ...prev].slice(0, 20);
          });
        }
      } catch {
        // Silent — never disrupts exam or adds Tab-Lock strikes
      }
    };

    const intervalId = window.setInterval(() => {
      void pollClarifications();
    }, CLARIFICATION_POLL_MS);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [isVirtual, user, contest.id]);

  // Server-anchored 1000ms countdown interval
  useEffect(() => {
    const tick = () => {
      const rem = computeRemainingMs(deadlineMs, Date.now(), serverOffsetMs);
      setRemainingMs(rem);
      if (rem <= 0 && !finishedRef.current) {
        void finalizeExam('timeout');
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [deadlineMs, serverOffsetMs, finalizeExam]);

  // Log proctoring violation cleanly with 1500ms debounce
  const reportViolation = useCallback(
    async (eventType: ContestProctorEventType) => {
      if (!tabLockEnabled || !hasEnteredExam || finishedRef.current || !supabase) return;
      const nowMs = Date.now();
      const check = evaluateViolationStrike({
        currentViolations: violationsRef.current,
        maxViolations,
        eventType,
        lastStrikeAtMs: lastStrikeAtRef.current,
        nowMs,
        debounceMs: 1500,
      });

      if (check.debounced) return;
      if (eventType !== 'copy_attempt') {
        lastStrikeAtRef.current = nowMs;
        setViolations(check.nextViolations);
        setViolationBanner(
          pick(
            uiLang,
            `Peringatan Tab-Lock: aktivitas keluar terdeteksi (Pelanggaran ${check.nextViolations} dari ${maxViolations}).`,
            `Tab-Lock warning: focus departure recorded (Violation ${check.nextViolations} of ${maxViolations}).`
          )
        );
      }

      const { data } = await supabase.rpc('log_contest_violation', {
        p_contest_id: contest.id,
        p_event_type: eventType,
      });

      const res = data as { violations?: number; auto_submitted?: boolean } | null;
      if (typeof res?.violations === 'number') {
        setViolations(res.violations);
      }
      if (res?.auto_submitted || check.autoSubmit) {
        await finalizeExam('tab_violation');
      }
    },
    [tabLockEnabled, hasEnteredExam, supabase, maxViolations, uiLang, contest.id, finalizeExam]
  );

  // Lock background scroll and attach proctoring listeners while exam shell is open
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      flushAllContestDraftsSync();
      if (!finishedRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    const blurGrace = createBlurGraceController({
      graceSeconds: CONTEST_BLUR_GRACE_SECONDS,
      onTick: (sec) => setBlurGraceSeconds(sec),
      onViolation: (ev) => {
        void reportViolation(ev);
      },
    });

    const onFullscreenChange = () => {
      flushAllContestDraftsSync();
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (tabLockEnabled && hasEnteredExam && !isTouchOrNoFs && !fs && !finishedRef.current) {
        void reportViolation('fullscreen_exit');
      }
    };

    const onVisibilityChange = () => {
      if (!tabLockEnabled || !hasEnteredExam || finishedRef.current) return;
      blurGrace.handleVisibilityChange(document.visibilityState === 'hidden' ? 'hidden' : 'visible');
    };

    const onWindowBlur = () => {
      if (!tabLockEnabled || !hasEnteredExam || finishedRef.current) return;
      blurGrace.handleWindowBlur(document.visibilityState === 'hidden' ? 'hidden' : 'visible');
    };

    const onWindowFocus = () => {
      blurGrace.handleWindowFocus();
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onWindowFocus);

    return () => {
      blurGrace.dispose();
      setBlurGraceSeconds(null);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
    };
  }, [tabLockEnabled, hasEnteredExam, isTouchOrNoFs, reportViolation, flushAllContestDraftsSync]);

  // Switch question cleanly at 0ms + flush current question's pending remote save & timing
  const goToIndex = useCallback(
    (nextIdx: number) => {
      if (nextIdx < 0 || nextIdx >= orderedPairs.length) return;
      const prevProb = orderedPairs[activeIndex]?.problem;
      if (prevProb && nextIdx !== activeIndex) {
        persistTimingsToStorage();
        void flushSaveForProblem(prevProb.id);
      }
      setActiveIndex(nextIdx);
      setMobileNavOpen(false);
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    },
    [orderedPairs, activeIndex, flushSaveForProblem, persistTimingsToStorage]
  );

  // Live summary counts (based on populated draft or saved value so UI stays immediate)
  const questionStats = useMemo(() => {
    let answered = 0;
    let flagged = 0;
    const answeredIdSet = new Set<string>();
    for (const item of orderedPairs) {
      const pid = item.problem.id;
      const isAns =
        isAnswerPopulated(item.problem, drafts[pid]) ||
        isAnswerPopulated(item.problem, savedMap[pid]);
      if (isAns) {
        answered += 1;
        answeredIdSet.add(pid);
      }
      if (flaggedSet.has(pid)) {
        flagged += 1;
      }
    }
    const blank = Math.max(0, orderedPairs.length - answered);
    return { answered, flagged, blank, answeredIdSet };
  }, [orderedPairs, drafts, savedMap, flaggedSet]);

  const needsFullscreenGate =
    tabLockEnabled &&
    !isTouchOrNoFs &&
    !finishedRef.current &&
    (!hasEnteredExam ||
      (typeof document !== 'undefined' &&
        Boolean(document.documentElement.requestFullscreen) &&
        !isFullscreen));

  // Guarded keyboard shortcuts (strictly disabled inside inputs/textareas/modals/floating-calculator/modifiers)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        confirmFinishOpen ||
        needsFullscreenGate ||
        mobileNavOpen ||
        finishing ||
        pendingOfflineSubmitRef.current ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        return;
      }

      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('[data-floating-calculator="true"]')) {
        return;
      }

      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl) {
        if (activeEl.closest('[data-floating-calculator="true"]')) {
          return;
        }
        const tag = activeEl.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          activeEl.isContentEditable
        ) {
          return;
        }
      }

      if (e.key === 'ArrowLeft') {
        if (activeIndex > 0) {
          e.preventDefault();
          goToIndex(activeIndex - 1);
        }
        return;
      }

      if (e.key === 'ArrowRight') {
        if (activeIndex < orderedPairs.length - 1) {
          e.preventDefault();
          goToIndex(activeIndex + 1);
        }
        return;
      }

      const lower = e.key.toLowerCase();
      if (lower === 'r' && currentPair) {
        e.preventDefault();
        toggleFlag(currentPair.problem.id);
        return;
      }

      // 1..6 or a..f option selection ONLY for single-choice objective formats
      if (currentPair && currentPair.problem.format === 'MCQ') {
        const prob = currentPair.problem;
        const qf = normalizeQuestionFormat(prob.question_format, prob.format);
        const isMulti =
          qf === 'standard' &&
          prob.public_spec?.format === 'MCQ' &&
          Boolean(prob.public_spec.multiSelect);
        if (qf === 'kompleks_bs' || isMulti) return;

        const opts =
          qf === 'sebab_akibat'
            ? getSebabAkibatOptions()
            : qf === 'kompleks_1234'
              ? getKompleks1234Options()
              : prob.public_spec?.format === 'MCQ'
                ? prob.public_spec.options
                : [];

        let optionIdx = -1;
        if (/^[1-6]$/.test(lower)) {
          optionIdx = Number(lower) - 1;
        } else if (/^[a-f]$/.test(lower)) {
          optionIdx = lower.charCodeAt(0) - 97;
        }
        if (optionIdx >= 0 && optionIdx < opts.length) {
          e.preventDefault();
          scheduleAutoSave(prob, opts[optionIdx].id);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    confirmFinishOpen,
    needsFullscreenGate,
    mobileNavOpen,
    finishing,
    activeIndex,
    orderedPairs.length,
    currentPair,
    goToIndex,
    toggleFlag,
    scheduleAutoSave,
  ]);

  // Block copy / contextmenu strictly on problem statements (still allowed in essay/numeric inputs)
  const preventStatementCopy = (e: React.SyntheticEvent) => {
    if (!tabLockEnabled) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
      return;
    }
    e.preventDefault();
    void reportViolation('copy_attempt');
  };

  // Timer color tiers: neutral > 10m, warm amber <= 10m, muted red <= 2m
  const timerColorClass =
    remainingMs <= 2 * 60_000
      ? 'border-[#C95B4C] bg-[#C95B4C]/15 text-[#B24336] dark:text-[#E6887B]'
      : remainingMs <= 10 * 60_000
        ? 'border-[#C89B3C] bg-[#C89B3C]/15 text-[#A67C24] dark:text-[#E5BD67]'
        : 'border-[var(--border-hairline)] bg-[var(--surface-recessed)] text-fg';

  const readerProseClass = 'reader-prose';

  // Filtered indices for the Navigator grid
  const visibleNavigatorItems = useMemo(() => {
    return orderedPairs
      .map((item, idx) => ({
        idx,
        problemId: item.problem.id,
        answered: questionStats.answeredIdSet.has(item.problem.id),
        flagged: flaggedSet.has(item.problem.id),
      }))
      .filter((entry) => {
        if (navFilter === 'blank') return !entry.answered;
        if (navFilter === 'flagged') return entry.flagged;
        return true;
      });
  }, [orderedPairs, questionStats.answeredIdSet, flaggedSet, navFilter]);

  const flaggedQuestionEntries = useMemo(() => {
    return orderedPairs
      .map((item, idx) => ({ idx, problemId: item.problem.id }))
      .filter((entry) => flaggedSet.has(entry.problemId));
  }, [orderedPairs, flaggedSet]);

  const renderNavigatorContent = (onCloseMobile?: () => void) => (
    <div className="flex h-full w-full min-h-0 min-w-0 flex-col overflow-x-hidden bg-[var(--surface-card)]">
      {onCloseMobile && (
        <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-4">
          <span className="text-xs font-semibold uppercase tracking-[0.1em] text-fg">
            {t(uiLang, 'cbt_navigator')}
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-[var(--border-hairline)] text-muted hover:text-fg"
            aria-label={t(uiLang, 'cbt_close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* 3-Tab Filter Strip */}
      <div className="grid w-full shrink-0 grid-cols-3 border-b border-[var(--border-hairline)] text-[11px]">
        {(
          [
            {
              key: 'all' as NavFilterTab,
              label: pick(uiLang, 'Semua', 'All'),
              count: orderedPairs.length,
            },
            {
              key: 'blank' as NavFilterTab,
              label: pick(uiLang, 'Kosong', 'Blank'),
              count: questionStats.blank,
            },
            {
              key: 'flagged' as NavFilterTab,
              label: pick(uiLang, 'Ragu', 'Flagged'),
              count: questionStats.flagged,
            },
          ] as const
        ).map((tab) => {
          const active = navFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setNavFilter(tab.key)}
              className={`min-w-0 truncate whitespace-nowrap border-b-2 px-1.5 py-2.5 text-center font-medium tabular-nums transition-colors ${
                active
                  ? 'border-[var(--accent-primary)] text-fg'
                  : 'border-transparent text-muted hover:text-fg'
              }`}
            >
              {tab.label} ({tab.count})
            </button>
          );
        })}
      </div>

      {/* 5-Column Scrollable Tile Grid (1..N) */}
      <div className="peak-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-3">
        {visibleNavigatorItems.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted">
            {navFilter === 'flagged'
              ? pick(uiLang, 'Tidak ada soal ditandai Ragu-Ragu.', 'No flagged questions.')
              : pick(uiLang, 'Semua soal sudah terjawab.', 'All questions answered.')}
          </p>
        ) : (
          <div className="grid grid-cols-5 gap-1.5">
            {visibleNavigatorItems.map((tile) => {
              const isCurrent = tile.idx === activeIndex;
              let stateClasses =
                'bg-[#F0EBE0] border-[#DCD5C5] text-[#4B584E] hover:border-[#A67C24] dark:bg-[#1A221D] dark:border-[#253029] dark:text-[#9AA69E] dark:hover:border-[#C89B3C]';
              if (tile.flagged) {
                stateClasses =
                  'bg-[#F5E6C4] border-[#B88B2B] text-[#5E420C] dark:bg-[#6B4E16] dark:border-[#C89B3C] dark:text-[#FAF0D7]';
              } else if (tile.answered) {
                stateClasses =
                  'bg-[#DCECE2] border-[#8EB297] text-[#1B3A29] dark:bg-[#214231] dark:border-[#34644B] dark:text-[#E6F2EB]';
              }

              const currentRing = isCurrent
                ? 'ring-2 ring-[var(--accent-primary)] ring-offset-1 ring-offset-[var(--surface-card)]'
                : '';

              return (
                <button
                  key={tile.problemId}
                  type="button"
                  onClick={() => goToIndex(tile.idx)}
                  aria-current={isCurrent ? 'step' : undefined}
                  aria-label={`${pick(uiLang, 'Soal', 'Question')} ${tile.idx + 1}${
                    tile.flagged ? ` (${pick(uiLang, 'Ragu-Ragu', 'Flagged')})` : ''
                  }${tile.answered ? ` (${pick(uiLang, 'Dijawab', 'Answered')})` : ''}`}
                  className={`relative flex min-h-[38px] min-w-0 items-center justify-center rounded-sm border text-xs font-medium tabular-nums transition-colors ${stateClasses} ${currentRing}`}
                >
                  <span>{tile.idx + 1}</span>
                  {tile.flagged && tile.answered && (
                    <span
                      className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[#4CA66B]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Quick-Jump Footer Controls */}
      {(questionStats.blank > 0 || questionStats.flagged > 0) && (
        <div className="shrink-0 space-y-1.5 border-t border-[var(--border-hairline)] px-4 py-2.5">
          {questionStats.blank > 0 && (
            <button
              type="button"
              onClick={() => {
                const nextIdx = findNextMatchingIndex(
                  orderedPairs.length,
                  activeIndex,
                  (idx) => !questionStats.answeredIdSet.has(orderedPairs[idx].problem.id)
                );
                if (nextIdx !== null) {
                  goToIndex(nextIdx);
                  onCloseMobile?.();
                }
              }}
              className="btn-ghost w-full justify-center py-1.5 text-[11px] tabular-nums"
            >
              {uiLang === 'id'
                ? `Soal Kosong Berikutnya (${questionStats.blank})`
                : `Next Unanswered (${questionStats.blank})`}
            </button>
          )}
          {questionStats.flagged > 0 && (
            <button
              type="button"
              onClick={() => {
                const nextIdx = findNextMatchingIndex(
                  orderedPairs.length,
                  activeIndex,
                  (idx) => flaggedSet.has(orderedPairs[idx].problem.id)
                );
                if (nextIdx !== null) {
                  goToIndex(nextIdx);
                  onCloseMobile?.();
                }
              }}
              className="inline-flex w-full items-center justify-center rounded-sm border border-[#B88B2B]/60 bg-[#F5E6C4]/40 px-2.5 py-1.5 text-[11px] font-medium text-[#5E420C] tabular-nums transition-colors hover:bg-[#F5E6C4]/70 dark:border-[#C89B3C]/60 dark:bg-[#6B4E16]/40 dark:text-[#FAF0D7] dark:hover:bg-[#6B4E16]/70"
            >
              {uiLang === 'id'
                ? `Ragu-Ragu Berikutnya (${questionStats.flagged})`
                : `Next Flagged (${questionStats.flagged})`}
            </button>
          )}
        </div>
      )}

      {/* Legend Footer */}
      <div className="shrink-0 space-y-1.5 border-t border-[var(--border-hairline)] px-4 py-3 text-[11px] text-muted">
        <div className="flex items-center justify-between tabular-nums">
          <span className="inline-flex items-center gap-2">
            <span className="h-3 w-3 rounded-[2px] border border-[#8EB297] bg-[#DCECE2] dark:border-[#34644B] dark:bg-[#214231]" />
            <span>{pick(uiLang, 'Dijawab', 'Answered')}</span>
          </span>
          <span className="mono font-medium text-fg">{questionStats.answered}</span>
        </div>
        <div className="flex items-center justify-between tabular-nums">
          <span className="inline-flex items-center gap-2">
            <span className="relative h-3 w-3 rounded-[2px] border border-[#B88B2B] bg-[#F5E6C4] dark:border-[#C89B3C] dark:bg-[#6B4E16]" />
            <span>{pick(uiLang, 'Ragu-Ragu', 'Flagged')}</span>
          </span>
          <span className="mono font-medium text-fg">{questionStats.flagged}</span>
        </div>
        <div className="flex items-center justify-between tabular-nums">
          <span className="inline-flex items-center gap-2">
            <span className="h-3 w-3 rounded-[2px] border border-[#DCD5C5] bg-[#F0EBE0] dark:border-[#253029] dark:bg-[#1A221D]" />
            <span>{pick(uiLang, 'Kosong', 'Blank')}</span>
          </span>
          <span className="mono font-medium text-fg">{questionStats.blank}</span>
        </div>
        <p className="flex items-center gap-1.5 pt-1 text-[10px] text-subtle">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[#4CA66B]" aria-hidden="true" />
          <span>
            {pick(
              uiLang,
              'Titik hijau: sudah dijawab & ditandai Ragu-Ragu',
              'Green dot: answered & flagged for review'
            )}
          </span>
        </p>
      </div>
    </div>
  );

  // Current question derived display fields
  const currentProblem = currentPair?.problem ?? null;
  const currentWeight = currentPair
    ? resolveQuestionWeight({ points: currentPair.slot.points ?? currentPair.problem.points })
    : 1;
  const currentEffectivePts =
    totalWeight > 0 ? (currentWeight / totalWeight) * 100 : 0;
  const currentSaveStatus: AutoSaveStatus = currentProblem
    ? (saveStatusByProblem[currentProblem.id] ??
      (isAnswerPopulated(currentProblem, savedMap[currentProblem.id]) ? 'saved' : 'idle'))
    : 'idle';
  const currentIsFlagged = currentProblem ? flaggedSet.has(currentProblem.id) : false;

  const resolvedContestTitle = resolveLocalizedField(
    uiLang === 'id' ? contest.title_id : contest.title_en,
    uiLang === 'id' ? contest.title_en : contest.title_id,
    contest.slug,
    { primaryLang: uiLang, code: contest.slug }
  ).text;

  return (
    <div className="fixed inset-0 z-50 flex h-dvh w-full max-w-full flex-col overflow-x-hidden bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      {/* 5-Second Window Blur Grace Countdown Warning Bar */}
      {blurGraceSeconds !== null && blurGraceSeconds > 0 && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed left-0 right-0 top-0 z-[65] flex items-center justify-center gap-2 border-b border-gold bg-[#29371F] px-4 py-2.5 text-center text-xs font-medium text-[#F0EDE4]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-gold" strokeWidth={1.75} />
          <span className="tabular-nums">
            {pick(
              uiLang,
              `Fokus jendela terlepas. Klik kembali ke ujian dalam ${blurGraceSeconds} dtk untuk menghindari pelanggaran.`,
              `Window focus lost. Click back into the exam within ${blurGraceSeconds}s to avoid a violation.`
            )}
          </span>
        </div>
      )}

      {/* Slim 52px Single-Row CBT Zen Top Bar (Zero Horizontal Question Strip) */}
      <header className="flex h-[52px] w-full max-w-full shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 sm:px-4">
        {/* Left: Contest Title + Progress Counter */}
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <div className="hidden min-w-0 items-center gap-1.5 sm:flex">
            {tabLockEnabled && (
              <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.75} />
            )}
            {isVirtual && (
              <span className="mono shrink-0 rounded-sm border border-[var(--accent-primary)]/50 bg-[var(--accent-gold-soft)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-primary)]">
                {pick(uiLang, 'Latihan Virtual', 'Virtual Practice')}
              </span>
            )}
            <span
              title={resolvedContestTitle}
              className="min-w-0 truncate font-serif text-sm font-semibold text-fg max-w-[140px] md:max-w-[180px] xl:max-w-[260px]"
            >
              {resolvedContestTitle}
            </span>
          </div>
          <span className="hidden h-4 w-[1px] shrink-0 bg-[var(--border-hairline)] sm:block" aria-hidden="true" />
          <span className="mono shrink-0 whitespace-nowrap text-[11px] text-muted tabular-nums">
            <span className="hidden xl:inline">
              {uiLang === 'id'
                ? `${questionStats.answered}/${orderedPairs.length} dijawab · ${questionStats.flagged} ragu`
                : `${questionStats.answered}/${orderedPairs.length} answered · ${questionStats.flagged} flagged`}
            </span>
            <span className="xl:hidden">
              {questionStats.answered}/{orderedPairs.length}
            </span>
          </span>
        </div>

        {/* Center: Monospace Server-Anchored Countdown Clock */}
        <div
          className={`mono flex shrink-0 items-center gap-1.5 rounded-sm border px-2 py-1 text-xs font-semibold tabular-nums sm:px-2.5 sm:text-sm ${timerColorClass}`}
        >
          <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          <span>{formatExamClock(remainingMs)}</span>
        </div>

        {/* Right: Clarification Pill, Tab-Lock Badge, Calculator, A-/A+, ID|EN, Mobile Navigator, Finish */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          {!isVirtual && clarAlerts.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setClarPopoverOpen((v) => !v);
                  setUnreadClarIds([]);
                }}
                className={`mono inline-flex h-8 items-center gap-1.5 rounded-sm border px-2 text-[11px] font-medium transition-colors ${
                  unreadClarIds.length > 0
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-gold-soft)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-hairline)] text-muted hover:text-fg'
                }`}
              >
                <Bell className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                <span className="hidden md:inline">
                  {unreadClarIds.length > 0
                    ? clarAlerts[0]?.question_number
                      ? pick(
                          uiLang,
                          `Klarifikasi Baru (Soal ${clarAlerts[0].question_number})`,
                          `New Clarification (Q${clarAlerts[0].question_number})`
                        )
                      : pick(uiLang, 'Klarifikasi Baru', 'New Clarification')
                    : pick(uiLang, `Klarifikasi (${clarAlerts.length})`, `Clarifications (${clarAlerts.length})`)}
                </span>
                <span className="md:hidden tabular-nums">{clarAlerts.length}</span>
              </button>

              {clarPopoverOpen && (
                <div
                  role="dialog"
                  aria-label={pick(uiLang, 'Klarifikasi Resmi Juri', 'Official Judge Clarifications')}
                  className="fixed right-4 top-14 z-[56] w-[min(360px,calc(100vw-2rem))] rounded-sm border border-[var(--border-strong)] bg-[var(--surface-card)] text-fg"
                >
                  <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3.5 py-2.5">
                    <span className="mono text-[11px] font-semibold uppercase tracking-wider text-fg">
                      {pick(uiLang, 'Klarifikasi Resmi', 'Official Clarifications')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setClarPopoverOpen(false)}
                      aria-label={pick(uiLang, 'Tutup', 'Close')}
                      className="text-muted hover:text-fg"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="peak-scroll max-h-72 divide-y divide-[var(--border-hairline)] overflow-y-auto px-3.5 py-1 text-xs">
                    {clarAlerts.map((item) => (
                      <div key={item.id} className="space-y-1 py-2.5">
                        <div className="mono flex items-center justify-between text-[10px] text-muted">
                          <span className="font-semibold text-[var(--accent-primary)]">
                            {item.question_number
                              ? pick(uiLang, `Soal ${item.question_number}`, `Question ${item.question_number}`)
                              : pick(uiLang, 'Umum', 'General')}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted">{item.question}</p>
                        <p className="border-l-2 border-ac bg-ac/10 px-2.5 py-1.5 text-xs text-fg">
                          <strong className="text-ac">{pick(uiLang, 'Juri:', 'Judge:')}</strong>{' '}
                          {item.message}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tabLockEnabled && (
            <div
              title={pick(uiLang, 'Pelanggaran Tab-Lock', 'Tab-Lock strikes')}
              className={`mono items-center gap-1 rounded-sm border px-2 py-1 text-[11px] tabular-nums ${
                violations > 0
                  ? 'inline-flex border-[#C95B4C] bg-[#C95B4C]/15 text-[#B24336] dark:text-[#E6887B]'
                  : 'hidden border-[var(--border-hairline)] text-muted md:inline-flex'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>
                {violations}/{maxViolations}
              </span>
            </div>
          )}

          {/* Calculator Toggle */}
          <button
            type="button"
            onClick={() => setCalculatorOpen((v) => !v)}
            aria-pressed={calculatorOpen}
            title={pick(uiLang, 'Kalkulator', 'Calculator')}
            className={`inline-flex h-8 items-center gap-1 rounded-sm border px-2 text-xs font-medium transition-colors ${
              calculatorOpen
                ? 'border-[var(--accent-primary)] bg-[var(--accent-gold-soft)] text-[var(--accent-primary)]'
                : 'border-[var(--border-hairline)] text-muted hover:text-fg'
            }`}
          >
            <Calculator className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span className="hidden 2xl:inline">{pick(uiLang, 'Kalkulator', 'Calc')}</span>
          </button>

          {/* A- / S|M|L|XL / A+ Unified Reading Size */}
          <div
            className="hidden items-center rounded-sm border border-[var(--border-hairline)] text-[11px] sm:inline-flex"
            role="group"
            aria-label={pick(uiLang, 'Ukuran teks bacaan', 'Reading font size')}
          >
            <button
              type="button"
              onClick={decreaseFont}
              disabled={!canDecreaseFont}
              aria-label={pick(uiLang, 'Perkecil teks', 'Decrease font size')}
              className="h-8 px-1.5 font-medium text-muted transition-colors hover:text-fg disabled:opacity-35"
            >
              A-
            </button>
            <span className="mono flex h-8 items-center border-l border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-1.5 text-[10px] font-semibold text-[var(--accent-primary)]">
              {readerSizeLabel}
            </span>
            <button
              type="button"
              onClick={increaseFont}
              disabled={!canIncreaseFont}
              aria-label={pick(uiLang, 'Perbesar teks', 'Increase font size')}
              className="h-8 border-l border-[var(--border-hairline)] px-1.5 font-medium text-muted transition-colors hover:text-fg disabled:opacity-35"
            >
              A+
            </button>
          </div>

          {/* Compact ID | EN Statement Toggle */}
          <div className="inline-flex rounded-sm border border-[var(--border-hairline)] text-[11px]">
            <button
              type="button"
              onClick={() => setStatementLang('id')}
              className={`h-8 px-1.5 font-medium transition-colors ${
                statementLang === 'id'
                  ? 'bg-[var(--accent-primary)] text-[#141A10]'
                  : 'text-muted hover:text-fg'
              }`}
            >
              ID
            </button>
            <button
              type="button"
              onClick={() => setStatementLang('en')}
              className={`h-8 border-l border-[var(--border-hairline)] px-1.5 font-medium transition-colors ${
                statementLang === 'en'
                  ? 'bg-[var(--accent-primary)] text-[#141A10]'
                  : 'text-muted hover:text-fg'
              }`}
            >
              EN
            </button>
          </div>

          {/* Mobile Navigator Drawer Trigger */}
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="mono inline-flex h-8 items-center gap-1 rounded-sm border border-[var(--border-hairline)] px-2 text-xs font-medium text-fg hover:border-[var(--accent-primary)] lg:hidden"
            aria-label={t(uiLang, 'cbt_navigator')}
          >
            <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.6} />
            <span className="tabular-nums">
              {activeIndex + 1}/{orderedPairs.length}
            </span>
          </button>

          {/* Finish & Submit */}
          <button
            type="button"
            disabled={finishing || Boolean(pendingOfflineSubmit)}
            onClick={() => setConfirmFinishOpen(true)}
            className="btn-gold h-8 shrink-0 whitespace-nowrap px-2.5 text-xs disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span className="hidden sm:inline">
              {pick(uiLang, 'Selesai & Kumpulkan', 'Finish & Submit')}
            </span>
            <span className="sm:hidden">{pick(uiLang, 'Selesai', 'Finish')}</span>
          </button>
        </div>
      </header>

      {/* Non-Blocking Floating Draggable Calculator + Built-in Scratchpad */}
      <FloatingCalculator
        contestId={contest.id}
        open={calculatorOpen}
        uiLang={uiLang}
        onClose={() => setCalculatorOpen(false)}
      />

      {/* Two-Column CBT Workspace: Left Reading/Answer Focus + Right 288px Navigator */}
      <div className="grid h-[calc(100dvh-52px)] w-full max-w-full grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_288px]">
        {/* Left Column: Main Focus Area */}
        <div className="flex min-h-0 flex-col overflow-hidden bg-[var(--surface-canvas)]">
          {/* Quiet Network Sync / Offline / Restored Banner Directly Below 52px Bar */}
          {!isVirtual && networkState !== 'online' && (
            <div
              role="status"
              aria-live="polite"
              className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs sm:px-8 ${
                networkState === 'restored'
                  ? 'border-[#8EB297]/70 bg-[#DCECE2]/45 text-[#1B3A29] dark:border-[#34644B] dark:bg-[#214231]/50 dark:text-[#A6D8B4]'
                  : 'border-[#C89B3C]/60 bg-[#C89B3C]/12 text-fg'
              }`}
            >
              <div className="flex items-center gap-2">
                {networkState === 'restored' ? (
                  <Wifi className="h-3.5 w-3.5 shrink-0 text-ac" strokeWidth={1.75} />
                ) : (
                  <WifiOff className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.75} />
                )}
                <span>
                  {networkState === 'restored'
                    ? pick(
                        uiLang,
                        'Koneksi pulih — semua jawaban tersinkronisasi.',
                        'Connection restored — all answers synced.'
                      )
                    : networkState === 'reconnecting'
                      ? pick(
                          uiLang,
                          'Menghubungkan ulang dan menyinkronkan jawaban…',
                          'Reconnecting and syncing pending answers…'
                        )
                      : pendingSyncCount > 0
                        ? pick(
                            uiLang,
                            `Koneksi terputus — ${pendingSyncCount} perubahan tersimpan di perangkat dan akan disinkronkan otomatis.`,
                            `Connection lost — ${pendingSyncCount} pending change(s) saved locally and will sync automatically.`
                          )
                        : pick(
                            uiLang,
                            'Koneksi terputus — jawaban Anda tetap disimpan secara lokal hingga koneksi kembali.',
                            'Connection lost — your answers remain saved locally until connection returns.'
                          )}
                </span>
              </div>
              {networkState === 'offline' && pendingSyncCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setNetworkState('reconnecting');
                    void flushSyncQueueNow({ markRestored: true });
                  }}
                  className="mono inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-primary)] underline underline-offset-2"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>{pick(uiLang, 'Sinkronkan', 'Sync Now')}</span>
                </button>
              )}
            </div>
          )}

          {/* Offline Final-Submit Hold Banner (Locks edits locally until server confirms) */}
          {pendingOfflineSubmit && (
            <div
              role="alert"
              className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#C89B3C] bg-[#C89B3C]/15 px-4 py-2.5 text-xs text-fg sm:px-8"
            >
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.75} />
                <span>
                  {pick(
                    uiLang,
                    'Pengumpulan Anda tertunda karena koneksi terputus. Jawaban sudah dikunci secara lokal dan akan dikirim otomatis segera setelah koneksi kembali.',
                    'Your submission is queued while offline. Answers are locked locally and will auto-submit as soon as connection returns.'
                  )}
                </span>
              </div>
              <button
                type="button"
                disabled={finishing}
                onClick={() => void finalizeExam(pendingOfflineSubmit.reason)}
                className="btn-gold h-7 px-2.5 text-[11px]"
              >
                {finishing
                  ? pick(uiLang, 'Mengirim…', 'Submitting…')
                  : pick(uiLang, 'Coba Kirim Sekarang', 'Retry Submit Now')}
              </button>
            </div>
          )}

          {/* Calm Violation / Lock Banner (Inside Left Column so height never overflows) */}
          {(violationBanner || lockedBanner) && (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-wa/50 bg-wa/15 px-4 py-2 text-xs text-wa sm:px-8">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span>{lockedBanner ?? violationBanner}</span>
              </div>
              {!lockedBanner && (
                <button
                  type="button"
                  onClick={() => setViolationBanner(null)}
                  className="mono text-[10px] uppercase tracking-wider hover:underline"
                >
                  {pick(uiLang, 'Tutup', 'Dismiss')}
                </button>
              )}
            </div>
          )}

          {/* Scrollable Question + Options Column */}
          <div
            ref={scrollContainerRef}
            className="peak-scroll min-h-0 flex-1 overflow-y-auto"
          >
            {!currentProblem ? (
              <div className="mx-auto max-w-[74ch] px-4 py-12 text-center text-sm text-muted sm:px-8">
                {pick(
                  uiLang,
                  'Belum ada soal yang dapat dimuat pada kontes ini.',
                  'No problems could be loaded for this contest.'
                )}
              </div>
            ) : (
              <div className="mx-auto w-full max-w-[74ch] px-4 py-6 sm:px-8">
                {(() => {
                  const prob = currentProblem;
                  const qf = normalizeQuestionFormat(prob.question_format, prob.format);
                  const currentDraft = drafts[prob.id] ?? '';
                  const safeCode = formatProblemCode(prob.code);
                  const resolvedTitle = resolveLocalizedTitle(
                    {
                      code: safeCode,
                      title_id: prob.statements?.id?.title,
                      title_en: prob.statements?.en?.title,
                    },
                    statementLang
                  );
                  const content = resolveProblemContent(
                    { code: safeCode, statements: prob.statements },
                    statementLang
                  ).statement;
                  const diagramConfig = normalizeDiagramConfig(prob.statement_diagram_config);

                  return (
                    <>
                      {/* Quiet Metadata Row + Live Auto-Save Status */}
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                        <div className="mono flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] uppercase tracking-[0.09em] text-muted tabular-nums">
                          <span className="font-semibold text-fg">
                            {uiLang === 'id'
                              ? `SOAL ${activeIndex + 1} DARI ${orderedPairs.length}`
                              : `QUESTION ${activeIndex + 1} OF ${orderedPairs.length}`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{domainLabel(statementLang, prob.domain)}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {formatNormalizedScore(currentEffectivePts)}{' '}
                            {pick(uiLang, 'POIN', 'PTS')}
                          </span>
                          {qf !== 'standard' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--accent-primary)]">
                                {questionFormatLabel(qf, prob.format, statementLang)}
                              </span>
                            </>
                          )}
                        </div>

                        {/* Auto-Save Status Indicator */}
                        <div className="mono flex items-center gap-2 text-[11px]">
                          {isVirtual && (
                            <span className="text-subtle">
                              {pick(uiLang, 'Lokal (Virtual)', 'Local (Virtual)')}
                            </span>
                          )}
                          {!isVirtual && currentSaveStatus === 'saving' && (
                            <span className="text-muted">
                              {pick(uiLang, 'Menyimpan...', 'Saving...')}
                            </span>
                          )}
                          {!isVirtual && currentSaveStatus === 'queued' && (
                            <span className="text-[var(--accent-primary)]">
                              {pick(uiLang, 'Antre offline', 'Queued offline')}
                            </span>
                          )}
                          {!isVirtual && currentSaveStatus === 'saved' && (
                            <span className="inline-flex items-center gap-1 text-ac">
                              <Check className="h-3 w-3" strokeWidth={2} />
                              <span>{pick(uiLang, 'Tersimpan', 'Saved')}</span>
                            </span>
                          )}
                          {!isVirtual && currentSaveStatus === 'error' && (
                            <button
                              type="button"
                              onClick={() => void flushSaveForProblem(prob.id)}
                              title={saveErrorByProblem[prob.id]}
                              className="text-wa underline underline-offset-2 hover:opacity-80"
                            >
                              {pick(
                                uiLang,
                                'Gagal menyimpan - Coba lagi',
                                'Save failed - Retry'
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Localized Title + Fallback Badge */}
                      <div className="mb-4 flex flex-wrap items-center gap-2">
                        <h1 className="font-serif text-xl font-semibold leading-snug text-fg sm:text-2xl">
                          {resolvedTitle.text}
                        </h1>
                        <LangFallbackBadge
                          isFallback={resolvedTitle.isFallback}
                          sourceLang={resolvedTitle.sourceLang}
                          uiLang={statementLang}
                        />
                        {currentIsFlagged && (
                          <span className="mono inline-flex items-center gap-1 rounded-sm border border-[#B88B2B] bg-[#F5E6C4] px-2 py-0.5 text-[10px] font-medium text-[#5E420C] dark:border-[#C89B3C] dark:bg-[#6B4E16] dark:text-[#FAF0D7]">
                            <Flag className="h-2.5 w-2.5" />
                            {pick(uiLang, 'Ragu-Ragu', 'Flagged')}
                          </span>
                        )}
                      </div>

                      {/* Statement Prose (Copy-Protected in Tab-Lock Mode) */}
                      <div
                        data-reader-size={readerFontSize}
                        style={readerCssVars}
                        onCopy={preventStatementCopy}
                        onContextMenu={preventStatementCopy}
                        className={`reader-prose problem-prose select-none space-y-4 font-serif ${readerProseClass}`}
                      >
                        {(() => {
                          const isLegacyTwoPartCauseEffect =
                            qf === 'sebab_akibat' && !hasSebabAkibatPremise(prob.format_payload);
                          return (
                            <>
                              {content.body && !isLegacyTwoPartCauseEffect && (
                                <MarkdownMath content={content.body} />
                              )}
                              <OsnStatementBlock
                                problemFormat={prob.format}
                                questionFormat={qf}
                                formatPayload={prob.format_payload}
                                statementLang={statementLang}
                                proseScaleClass={readerProseClass}
                                fallbackStatement={isLegacyTwoPartCauseEffect ? content.body : ''}
                              />
                            </>
                          );
                        })()}
                        {diagramConfig && (
                          <div className="my-4">
                            <InteractiveEconDiagram config={diagramConfig} readOnly />
                          </div>
                        )}
                      </div>

                      {/* Answer Input Section — Directly Below Statement in Same Column */}
                      <div className="mt-6 border-t border-[var(--border-hairline)] pt-5">
                        {/* 1. Standard MCQ, Sebab-Akibat, Kompleks 1-2-3-4 */}
                        {prob.format === 'MCQ' && qf !== 'kompleks_bs' && (() => {
                          const isMulti =
                            qf === 'standard' &&
                            prob.public_spec?.format === 'MCQ' &&
                            Boolean(prob.public_spec.multiSelect);
                          const options =
                            qf === 'sebab_akibat'
                              ? getSebabAkibatOptions()
                              : qf === 'kompleks_1234'
                                ? getKompleks1234Options()
                                : prob.public_spec?.format === 'MCQ'
                                  ? prob.public_spec.options
                                  : [];
                          const selectedIds = currentDraft
                            ? currentDraft.split(',').filter(Boolean)
                            : [];
                          const eliminated = eliminatedByProblem[prob.id] ?? [];

                          const toggleChoice = (id: string) => {
                            if (isMulti) {
                              const next = selectedIds.includes(id)
                                ? selectedIds.filter((x) => x !== id)
                                : [...selectedIds, id].sort();
                              scheduleAutoSave(prob, next.join(','));
                            } else {
                              scheduleAutoSave(prob, id);
                            }
                          };

                          return (
                            <div className="space-y-2.5">
                              {options.map((opt) => {
                                const isSel = selectedIds.includes(opt.id);
                                const isElim = eliminated.includes(opt.id);
                                const optLabel = resolveLocalizedField(
                                  statementLang === 'id' ? opt.labelId : opt.labelEn,
                                  statementLang === 'id' ? opt.labelEn : opt.labelId,
                                  opt.id,
                                  { primaryLang: statementLang }
                                ).text;
                                return (
                                  <div
                                    key={opt.id}
                                    className={`flex items-stretch rounded-sm border transition-colors ${
                                      isSel
                                        ? 'border-[var(--accent-primary)] bg-[var(--accent-gold-soft)]'
                                        : 'border-[var(--border-hairline)] bg-[var(--surface-card)] hover:border-[var(--border-strong)]'
                                    } ${isElim && !isSel ? 'opacity-50' : ''}`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => toggleChoice(opt.id)}
                                      className="flex min-w-0 flex-1 items-start gap-3 px-3.5 py-3 text-left text-sm"
                                    >
                                      <span
                                        className={`mono mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border text-xs font-semibold ${
                                          isSel
                                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[#141A10]'
                                            : 'border-[var(--border-hairline)] text-muted'
                                        }`}
                                      >
                                        {opt.id}
                                      </span>
                                      <span
                                        className={`min-w-0 flex-1 text-fg ${
                                          isElim ? 'line-through decoration-muted' : ''
                                        }`}
                                      >
                                        <MarkdownMath content={optLabel} inline />
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => toggleEliminated(prob.id, opt.id)}
                                      title={pick(
                                        uiLang,
                                        'Coret opsi (eliminasi)',
                                        'Strike out option (eliminate)'
                                      )}
                                      aria-label={pick(
                                        uiLang,
                                        `Coret opsi ${opt.id}`,
                                        `Strike out option ${opt.id}`
                                      )}
                                      aria-pressed={isElim}
                                      className={`flex shrink-0 items-center border-l border-[var(--border-hairline)] px-2.5 text-subtle transition-colors hover:text-fg ${
                                        isElim ? 'text-[var(--accent-primary)]' : ''
                                      }`}
                                    >
                                      <Strikethrough className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                );
                              })}

                              {selectedIds.length > 0 && (
                                <div className="pt-1">
                                  <button
                                    type="button"
                                    onClick={() => handleClearAnswer(prob)}
                                    className="text-xs text-muted underline decoration-[var(--border-strong)] underline-offset-4 transition-colors hover:text-fg"
                                  >
                                    {pick(uiLang, 'Hapus Pilihan', 'Clear Answer')}
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* 2. Kompleks Benar-Salah */}
                        {prob.format === 'MCQ' && qf === 'kompleks_bs' && (() => {
                          const bsPayload = parseKompleksBsPayload(prob.format_payload);
                          const count = bsPayload.statements.length;
                          const bsMap = parsePartialBsMap(currentDraft, count);
                          const selectedCount = Object.keys(bsMap).length;
                          const setRow = (idx: number, val: 'T' | 'F') => {
                            const nextMap = { ...bsMap, [idx]: val };
                            const nextSeq = serializePartialBsMap(nextMap, count);
                            scheduleAutoSave(prob, nextSeq);
                          };

                          return (
                            <div className="space-y-2.5">
                              {bsPayload.statements.map((stmt, idx) => {
                                const text = resolveLocalizedField(
                                  statementLang === 'id' ? stmt.id : stmt.en,
                                  statementLang === 'id' ? stmt.en : stmt.id,
                                  '',
                                  { primaryLang: statementLang }
                                ).text;
                                const picked = bsMap[idx];
                                return (
                                  <div
                                    key={idx}
                                    className="flex flex-col gap-3 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3.5 sm:flex-row sm:items-center sm:justify-between"
                                  >
                                    <div className="flex min-w-0 items-start gap-2.5 text-sm">
                                      <span className="mono mt-0.5 text-xs font-semibold text-muted tabular-nums">
                                        {idx + 1}.
                                      </span>
                                      <div className="min-w-0 flex-1 text-fg">
                                        <MarkdownMath content={text} inline />
                                      </div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setRow(idx, 'T')}
                                        className={`mono rounded-sm border px-3 py-1.5 text-xs font-medium transition-colors ${
                                          picked === 'T'
                                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[#141A10]'
                                            : 'border-[var(--border-hairline)] text-muted hover:text-fg'
                                        }`}
                                      >
                                        {pick(uiLang, 'Benar', 'True')}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setRow(idx, 'F')}
                                        className={`mono rounded-sm border px-3 py-1.5 text-xs font-medium transition-colors ${
                                          picked === 'F'
                                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[#141A10]'
                                            : 'border-[var(--border-hairline)] text-muted hover:text-fg'
                                        }`}
                                      >
                                        {pick(uiLang, 'Salah', 'False')}
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                                {selectedCount > 0 && selectedCount < count ? (
                                  <span className="text-muted">
                                    {pick(
                                      uiLang,
                                      `Pilih Benar/Salah untuk seluruh ${count} pernyataan agar tersimpan otomatis (${selectedCount}/${count}).`,
                                      `Select True/False for all ${count} rows to auto-save (${selectedCount}/${count}).`
                                    )}
                                  </span>
                                ) : (
                                  <span />
                                )}
                                {selectedCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => handleClearAnswer(prob)}
                                    className="text-muted underline decoration-[var(--border-strong)] underline-offset-4 transition-colors hover:text-fg"
                                  >
                                    {pick(uiLang, 'Hapus Pilihan', 'Clear Answer')}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })()}

                        {/* 3. Structured Multi-Part Essay */}
                        {prob.format === 'ESSAY' && isMultiPartEssay(prob.essay_parts) && (() => {
                          const parts = prob.essay_parts ?? [];
                          let answersMap: Record<string, string> = {};
                          if (currentDraft.trim().startsWith('{')) {
                            try {
                              const parsed = JSON.parse(currentDraft) as unknown;
                              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                                answersMap = parsed as Record<string, string>;
                              }
                            } catch {
                              answersMap = {};
                            }
                          }

                          const updatePart = (partId: string, val: string) => {
                            const nextMap: Record<string, string> = { ...answersMap, [partId]: val };
                            scheduleAutoSave(prob, JSON.stringify(nextMap));
                          };

                          return (
                            <div className="space-y-4">
                              {parts.map((part) => {
                                const partPrompt = resolveLocalizedField(
                                  statementLang === 'id' ? part.prompt_id : part.prompt_en,
                                  statementLang === 'id' ? part.prompt_en : part.prompt_id,
                                  '',
                                  { primaryLang: statementLang }
                                ).text;
                                const val = answersMap[part.id] ?? '';
                                const stats = countWordsAndChars(val);
                                return (
                                  <div
                                    key={part.id}
                                    className="space-y-2.5 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="mono inline-flex items-center gap-1.5 text-xs font-semibold text-fg">
                                        <span className="rounded-sm border border-[var(--accent-primary)]/40 bg-[var(--accent-gold-soft)] px-1.5 py-0.5 text-[var(--accent-primary)]">
                                          ({part.label})
                                        </span>
                                        <span>
                                          {pick(uiLang, `Bagian (${part.label})`, `Part (${part.label})`)}
                                        </span>
                                      </span>
                                      <span className="mono text-[11px] text-muted tabular-nums">
                                        {part.max_points} {pick(uiLang, 'poin', 'pts')}
                                      </span>
                                    </div>
                                    {partPrompt && (
                                      <div className="text-sm text-fg">
                                        <MarkdownMath content={partPrompt} />
                                      </div>
                                    )}
                                    <textarea
                                      rows={5}
                                      value={val}
                                      onChange={(e) => updatePart(part.id, e.target.value)}
                                      onBlur={() => void flushSaveForProblem(prob.id)}
                                      placeholder={pick(
                                        uiLang,
                                        `Tulis analisis dan perhitungan untuk bagian (${part.label})…`,
                                        `Write your analysis and derivations for part (${part.label})…`
                                      )}
                                      className="input peak-scroll text-sm"
                                    />
                                    <div className="mono flex justify-end text-[11px] text-subtle tabular-nums">
                                      {stats.words} {pick(uiLang, 'kata', 'words')} · {stats.chars}{' '}
                                      {pick(uiLang, 'karakter', 'chars')}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()}

                        {/* 4. Legacy Single Essay */}
                        {prob.format === 'ESSAY' && !isMultiPartEssay(prob.essay_parts) && (
                          <div className="space-y-2">
                            <textarea
                              rows={8}
                              value={currentDraft}
                              onChange={(e) => scheduleAutoSave(prob, e.target.value)}
                              onBlur={() => void flushSaveForProblem(prob.id)}
                              placeholder={pick(
                                uiLang,
                                'Tulis analisis, langkah penurunan, dan kesimpulan Anda di sini…',
                                'Write your analysis, derivations, and conclusions here…'
                              )}
                              className="input peak-scroll text-sm"
                            />
                            <div className="mono flex justify-end text-[11px] text-subtle tabular-nums">
                              {countWordsAndChars(currentDraft).words}{' '}
                              {pick(uiLang, 'kata', 'words')} ·{' '}
                              {countWordsAndChars(currentDraft).chars}{' '}
                              {pick(uiLang, 'karakter', 'chars')}
                            </div>
                          </div>
                        )}

                        {/* 5. Legacy Numeric Fallback */}
                        {prob.format === 'NUMERIC' && (
                          <div className="space-y-2">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={currentDraft}
                              onChange={(e) => scheduleAutoSave(prob, e.target.value)}
                              onBlur={() => void flushSaveForProblem(prob.id)}
                              placeholder={pick(
                                uiLang,
                                'Masukkan jawaban numerik…',
                                'Enter numerical answer…'
                              )}
                              className="input mono max-w-xs text-sm"
                            />
                            {currentDraft.trim() && (
                              <div>
                                <button
                                  type="button"
                                  onClick={() => handleClearAnswer(prob)}
                                  className="text-xs text-muted underline decoration-[var(--border-strong)] underline-offset-4 hover:text-fg"
                                >
                                  {pick(uiLang, 'Hapus Pilihan', 'Clear Answer')}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>
            )}
          </div>

          {/* Sticky Bottom CBT Action Bar */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-2.5 sm:px-8">
            <button
              type="button"
              disabled={activeIndex === 0}
              onClick={() => goToIndex(activeIndex - 1)}
              className="btn-ghost h-9 px-3 text-xs disabled:opacity-35"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>{pick(uiLang, 'Sebelumnya', 'Previous')}</span>
            </button>

            <button
              type="button"
              disabled={!currentProblem}
              onClick={() => currentProblem && toggleFlag(currentProblem.id)}
              aria-pressed={currentIsFlagged}
              className={`inline-flex h-9 items-center gap-1.5 rounded-sm border px-3 text-xs font-medium transition-colors ${
                currentIsFlagged
                  ? 'border-[#B88B2B] bg-[#F5E6C4] text-[#5E420C] dark:border-[#C89B3C] dark:bg-[#6B4E16] dark:text-[#FAF0D7]'
                  : 'border-[var(--border-hairline)] bg-transparent text-muted hover:border-[var(--border-strong)] hover:text-fg'
              }`}
            >
              <Flag className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{pick(uiLang, 'Ragu-Ragu', 'Flag for Review')}</span>
            </button>

            {activeIndex < orderedPairs.length - 1 ? (
              <button
                type="button"
                onClick={() => goToIndex(activeIndex + 1)}
                className="btn-ghost h-9 px-3 text-xs"
              >
                <span>{pick(uiLang, 'Berikutnya', 'Next')}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={finishing || Boolean(pendingOfflineSubmit)}
                onClick={() => setConfirmFinishOpen(true)}
                className="btn-gold h-9 px-3.5 text-xs disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{pick(uiLang, 'Tinjau & Kumpulkan', 'Review & Submit')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Right Column: Desktop 288px CBT Question Navigator */}
        <aside
          aria-label={t(uiLang, 'cbt_navigator')}
          className="hidden w-[288px] max-w-[288px] min-h-0 flex-col overflow-hidden border-l border-[var(--border-hairline)] bg-[var(--surface-card)] lg:flex"
        >
          {renderNavigatorContent()}
        </aside>
      </div>

      {/* Mobile Slide-Over Navigator Drawer (< 1024px) */}
      {mobileNavOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t(uiLang, 'cbt_navigator')}
          className="fixed inset-0 z-[58] flex lg:hidden"
        >
          <button
            type="button"
            aria-label={t(uiLang, 'cbt_close')}
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/55"
          />
          <div className="h-full w-[288px] max-w-[85vw] border-l border-[var(--border-hairline)] bg-[var(--surface-card)]">
            {renderNavigatorContent(() => setMobileNavOpen(false))}
          </div>
        </div>
      )}

      {/* Fullscreen Entry / Re-Entry Gate Overlay */}
      {needsFullscreenGate && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-canvas/95 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-4 rounded-[2px] border border-line-strong bg-panel p-6">
            <div className="mono flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-gold">
              <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{pick(uiLang, 'Gerbang Mode Fokus & Tab-Lock', 'Tab-Lock Focus Gate')}</span>
            </div>
            <h2 className="font-serif text-xl font-medium text-fg">
              {hasEnteredExam
                ? pick(uiLang, 'Kembali ke Layar Penuh', 'Return to Fullscreen')
                : pick(uiLang, 'Masuk Ruang Ujian Terkunci', 'Enter Locked Exam Session')}
            </h2>
            <p className="text-xs leading-relaxed text-muted">
              {pick(
                uiLang,
                `Kontes ini mengaktifkan Mode Fokus & Tab-Lock. Berpindah tab, berpindah jendela, atau keluar dari layar penuh dicatat secara otomatis. Setelah ${maxViolations} pelanggaran, ujian akan dikumpulkan otomatis.`,
                `This contest enforces Tab-Lock Exam Mode. Switching tabs, leaving the window, or exiting fullscreen is logged automatically. Reaching ${maxViolations} violations will auto-submit your attempt.`
              )}
            </p>
            <button
              type="button"
              onClick={() => void requestFullscreenSafe()}
              className="btn-gold w-full justify-center py-2.5 text-xs"
            >
              <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>
                {hasEnteredExam
                  ? pick(uiLang, 'Lanjutkan Layar Penuh', 'Resume Fullscreen')
                  : pick(uiLang, 'Aktifkan Layar Penuh & Mulai', 'Enable Fullscreen & Begin')}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Pre-Submit Review Confirmation Modal (with Clickable Ragu-Ragu Pills) */}
      {confirmFinishOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={pick(uiLang, 'Tinjau & Kumpulkan Ujian', 'Review & Submit Exam')}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
        >
          <div className="flex max-h-[90vh] w-full max-w-md flex-col rounded-sm border border-[var(--border-strong)] bg-[var(--surface-card)]">
            <div className="shrink-0 border-b border-[var(--border-hairline)] px-5 py-4">
              <h3 className="font-serif text-lg font-medium text-fg">
                {pick(uiLang, 'Tinjau & Kumpulkan Ujian', 'Review & Submit Exam')}
              </h3>
            </div>

            <div className="peak-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {/* Summary Counters */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-sm border border-[#8EB297]/60 bg-[#DCECE2]/50 p-2.5 dark:border-[#34644B] dark:bg-[#214231]/50">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {pick(uiLang, 'Dijawab', 'Answered')}
                  </div>
                  <div className="mono mt-0.5 text-lg font-semibold text-fg tabular-nums">
                    {questionStats.answered}
                  </div>
                </div>
                <div className="rounded-sm border border-[#B88B2B]/60 bg-[#F5E6C4]/50 p-2.5 dark:border-[#C89B3C] dark:bg-[#6B4E16]/50">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {pick(uiLang, 'Ragu-Ragu', 'Flagged')}
                  </div>
                  <div className="mono mt-0.5 text-lg font-semibold text-fg tabular-nums">
                    {questionStats.flagged}
                  </div>
                </div>
                <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-2.5">
                  <div className="mono text-[10px] uppercase tracking-wider text-muted">
                    {pick(uiLang, 'Tidak Dijawab', 'Unanswered')}
                  </div>
                  <div className="mono mt-0.5 text-lg font-semibold text-fg tabular-nums">
                    {questionStats.blank}
                  </div>
                </div>
              </div>

              {/* Clickable Numbered Amber Pills for Flagged Questions */}
              {flaggedQuestionEntries.length > 0 && (
                <div className="space-y-2">
                  <p className="mono text-[11px] uppercase tracking-wider text-muted">
                    {pick(
                      uiLang,
                      'Soal Ditandai Ragu-Ragu (klik untuk meninjau):',
                      'Flagged Questions (click to jump):'
                    )}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {flaggedQuestionEntries.map((entry) => (
                      <button
                        key={entry.problemId}
                        type="button"
                        onClick={() => {
                          setConfirmFinishOpen(false);
                          goToIndex(entry.idx);
                        }}
                        className="mono inline-flex h-8 min-w-[34px] items-center justify-center rounded-sm border border-[#B88B2B] bg-[#F5E6C4] px-2 text-xs font-semibold text-[#5E420C] tabular-nums transition-opacity hover:opacity-85 dark:border-[#C89B3C] dark:bg-[#6B4E16] dark:text-[#FAF0D7]"
                      >
                        {entry.idx + 1}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Warning Note when Unanswered or Flagged Remain */}
              {(questionStats.flagged > 0 || questionStats.blank > 0) && (
                <div className="flex items-start gap-2 rounded-sm border border-[#C89B3C]/50 bg-[#C89B3C]/10 px-3 py-2.5 text-xs text-fg">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
                  <span>
                    {pick(
                      uiLang,
                      `Masih ada ${questionStats.blank} soal belum dijawab dan ${questionStats.flagged} soal ditandai Ragu-Ragu. Setelah dikumpulkan, jawaban tidak dapat diubah.`,
                      `You still have ${questionStats.blank} unanswered and ${questionStats.flagged} flagged questions. Once submitted, answers cannot be edited.`
                    )}
                  </span>
                </div>
              )}

              {questionStats.flagged === 0 && questionStats.blank === 0 && (
                <p className="text-xs leading-relaxed text-muted">
                  {pick(
                    uiLang,
                    'Seluruh soal telah dijawab. Setelah dikumpulkan, sesi ujian Anda akan dikunci dan dinilai.',
                    'All questions have been answered. Once submitted, your attempt will be locked and graded.'
                  )}
                </p>
              )}
            </div>

            <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--border-hairline)] px-5 py-3.5">
              <button
                type="button"
                disabled={finishing}
                onClick={() => setConfirmFinishOpen(false)}
                className="btn-ghost text-xs"
              >
                {pick(uiLang, 'Kembali ke Ujian', 'Back to Exam')}
              </button>
              <button
                type="button"
                disabled={finishing}
                onClick={() => void finalizeExam('manual')}
                className="btn-gold text-xs"
              >
                {finishing
                  ? pick(uiLang, 'Mengumpulkan…', 'Submitting…')
                  : pick(uiLang, 'Konfirmasi Kumpulkan', 'Confirm Submit')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
