'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Calculator,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Lock,
  Maximize2,
  Send,
  ShieldAlert,
  Strikethrough,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  CONTEST_BLUR_GRACE_SECONDS,
  computeRemainingMs,
  createBlurGraceController,
  evaluateViolationStrike,
  formatExamClock,
  isUrgentExamTime,
  type ContestProctorEventType,
} from '@/lib/contest-engine';
import { parseEconDiagramConfig } from '@/lib/econ-models';
import { countWordsAndChars, isMultiPartEssay } from '@/lib/essay-types';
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
import { domainLabel, pick, resolveBilingualPair, resolveLocalizedText, resolveProblemContent } from '@/lib/i18n/dictionary';
import {
  getKompleks1234Options,
  getSebabAkibatOptions,
  normalizeQuestionFormat,
  parseBsSequence,
  parseKompleksBsPayload,
  questionFormatLabel,
  serializeBsSequence,
} from '@/lib/osn-formats';
import type { Contest, Problem, UiLanguage } from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { OsnStatementBlock } from '@/components/solver/OsnStatementBlock';
import { CalculatorPanel } from '@/components/solver/SolverDeskTools';

const InteractiveEconDiagram = dynamic(
  () => import('@/components/InteractiveEconDiagram').then((m) => m.InteractiveEconDiagram),
  {
    ssr: false,
    loading: () => (
      <div className="my-3 h-56 w-full rounded-[2px] border border-line bg-panel/40" />
    ),
  }
);

interface ContestExamShellProps {
  contest: Contest;
  /** Pre-fetched full problem rows (0ms switching, zero waterfalls). */
  problems: Problem[];
  /** Authoritative server-computed deadline in epoch ms. */
  deadlineMs: number;
  /** `serverNowMs - clientNowMs` offset so local clock drift cannot skew the timer. */
  serverOffsetMs: number;
  /** Saved answers restored from `get_contest_state` keyed by `problem.id`. */
  initialAnswers: Record<string, string>;
  initialViolations: number;
  onFinished: () => void;
}

export function ContestExamShell({
  contest,
  problems,
  deadlineMs,
  serverOffsetMs,
  initialAnswers,
  initialViolations,
  onFinished,
}: ContestExamShellProps) {
  const { supabase, user, uiLang } = useAuth();
  const tabLockEnabled = contest.tab_lock_enabled !== false;
  const maxViolations = Math.max(1, Math.min(10, contest.max_tab_violations ?? 3));

  const [statementLang, setStatementLang] = useState<UiLanguage>(uiLang);
  const [activeIndex, setActiveIndex] = useState(0);

  // Mark document body as exam-active so global site footer stays hidden during Tab-Lock sessions.
  useEffect(() => {
    document.body.dataset.examActive = 'true';
    return () => {
      delete document.body.dataset.examActive;
    };
  }, []);

  // Per-problem draft answers (client state) + last server-persisted answers
  const [drafts, setDrafts] = useState<Record<string, string>>(() => ({ ...initialAnswers }));
  const [savedMap, setSavedMap] = useState<Record<string, string>>(() => ({ ...initialAnswers }));
  const [eliminatedByProblem, setEliminatedByProblem] = useState<Record<string, string[]>>({});
  const latestDraftsRef = useRef<Record<string, string>>(drafts);
  latestDraftsRef.current = drafts;
  const draftDebounceTimersRef = useRef<Record<string, number>>({});
  const hydratedContestProblemsRef = useRef<Set<string>>(new Set());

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
    for (const timerId of Object.values(draftDebounceTimersRef.current)) {
      window.clearTimeout(timerId);
    }
    draftDebounceTimersRef.current = {};
    const uid = user?.id ?? 'guest';
    for (const prob of problems) {
      const raw = latestDraftsRef.current[prob.id] ?? '';
      if (!raw) continue;
      const payload = buildProblemDraftPayload(prob, raw);
      if (hasSolverDraftContent(payload)) {
        writeSolverDraft(getSolverDraftKey(uid, prob.id, contest.id), payload);
      }
    }
  }, [problems, user?.id, contest.id, buildProblemDraftPayload]);

  // Hydrate persisted solver drafts for each contest problem on mount / problem switch
  useEffect(() => {
    const uid = user?.id ?? 'guest';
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
  }, [problems, user?.id, contest.id]);

  // 200ms debounced localStorage persistence for active contest question
  const handleContestDraftUpdate = useCallback(
    (prob: Problem, nextValue: string) => {
      setDrafts((prev) => {
        const next = { ...prev, [prob.id]: nextValue };
        latestDraftsRef.current = next;
        return next;
      });
      const existingTimer = draftDebounceTimersRef.current[prob.id];
      if (existingTimer) window.clearTimeout(existingTimer);
      const uid = user?.id ?? 'guest';
      draftDebounceTimersRef.current[prob.id] = window.setTimeout(() => {
        delete draftDebounceTimersRef.current[prob.id];
        const payload = buildProblemDraftPayload(prob, nextValue);
        if (hasSolverDraftContent(payload)) {
          writeSolverDraft(getSolverDraftKey(uid, prob.id, contest.id), payload);
        }
      }, SOLVER_DRAFT_DEBOUNCE_MS);
    },
    [user?.id, contest.id, buildProblemDraftPayload]
  );

  const [savingProblemId, setSavingProblemId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveToast, setSaveToast] = useState<string | null>(null);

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

  const orderedPairs = useMemo(() => {
    const byId = new Map(problems.map((p) => [p.id, p]));
    const byCode = new Map(problems.map((p) => [p.code, p]));
    return contest.problems
      .map((slot) => {
        const prob = (slot.problem_id ? byId.get(slot.problem_id) : undefined) ?? byCode.get(slot.problem_code);
        return prob ? { slot, problem: prob } : null;
      })
      .filter((item): item is { slot: Contest['problems'][number]; problem: Problem } => item !== null);
  }, [contest.problems, problems]);

  const currentPair = orderedPairs[activeIndex] ?? orderedPairs[0] ?? null;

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
      // Some embedded / mobile browsers restrict requestFullscreen; still allow entering locked viewport
      setHasEnteredExam(true);
      return false;
    }
  }, []);

  const finalizeExam = useCallback(
    async (reason: 'manual' | 'timeout' | 'tab_violation') => {
      if (finishedRef.current || !supabase) return;
      finishedRef.current = true;
      setFinishing(true);
      setConfirmFinishOpen(false);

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
        await supabase.rpc('finish_contest_attempt', {
          p_contest_id: contest.id,
          p_reason: reason,
        });
      } finally {
        for (const p of problems) {
          clearSolverDraft(getSolverDraftKey(user?.id ?? 'guest', p.id, contest.id));
        }
        exitFullscreenSafe();
        setFinishing(false);
        onFinished();
      }
    },
    [supabase, contest.id, problems, user?.id, uiLang, maxViolations, exitFullscreenSafe, onFinished]
  );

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

  // Log proctoring violation cleanly with 1500ms debounce so tab-switch + blur never double-fire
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

      const res = data as
        | { violations?: number; auto_submitted?: boolean }
        | null;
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

  // Save a single question answer via atomic `submit_contest_answer` RPC (zero unmounting!)
  const saveAnswer = useCallback(
    async (problemId: string, answerText: string) => {
      if (!supabase || finishedRef.current) return;
      const cleaned = answerText.trim();
      if (!cleaned) return;

      setSaveError(null);
      setSaveToast(null);
      setSavingProblemId(problemId);

      try {
        const { error: rpcErr } = await supabase.rpc('submit_contest_answer', {
          p_contest_id: contest.id,
          p_problem_id: problemId,
          p_answer: cleaned,
        });

        if (rpcErr) {
          if (/contest_time_expired|attempt_already_finished/i.test(rpcErr.message)) {
            await finalizeExam('timeout');
            return;
          }
          setSaveError(rpcErr.message);
          return;
        }

        setSavedMap((prev) => ({ ...prev, [problemId]: cleaned }));
        setDrafts((prev) => ({ ...prev, [problemId]: cleaned }));
        setSaveToast(
          pick(
            uiLang,
            'Jawaban tersimpan ke server.',
            'Answer saved to server.'
          )
        );
      } finally {
        setSavingProblemId((curr) => (curr === problemId ? null : curr));
      }
    },
    [supabase, contest.id, uiLang, finalizeExam]
  );

  // Switch question cleanly at 0ms
  const goToIndex = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= orderedPairs.length) return;
    setActiveIndex(nextIdx);
    setSaveError(null);
    setSaveToast(null);
  };

  const answeredCount = orderedPairs.filter(
    (p) => Boolean((savedMap[p.problem.id] ?? '').trim())
  ).length;
  const urgentClock = isUrgentExamTime(remainingMs);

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

  const needsFullscreenGate =
    tabLockEnabled &&
    !isTouchOrNoFs &&
    !finishedRef.current &&
    (!hasEnteredExam || (typeof document !== 'undefined' && Boolean(document.documentElement.requestFullscreen) && !isFullscreen));

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-canvas text-fg">
      {/* 5-Second Window Blur Grace Countdown Warning Bar */}
      {blurGraceSeconds !== null && blurGraceSeconds > 0 && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed left-0 right-0 top-0 z-[65] flex items-center justify-center gap-2 border-b border-gold bg-[#29371F] px-4 py-2.5 text-center text-xs font-medium text-[#F0EDE4] shadow-lg"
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

      {/* Top Exam Masthead Strip */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-nav px-4 py-2.5 text-[#F0EDE4] sm:px-6">
        <div className="min-w-0">
          <div className="mono flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] uppercase tracking-[0.14em] text-[#C6CBBF]">
            <Lock className="h-3 w-3 text-gold" strokeWidth={1.75} />
            <span>
              {tabLockEnabled
                ? isTouchOrNoFs
                  ? pick(uiLang, 'PEMANTAUAN TAB AKTIF', 'TAB MONITORING ACTIVE')
                  : pick(uiLang, 'MODE UJIAN TERKUNCI', 'LOCKED EXAM MODE')
                : pick(uiLang, 'SESI KONTES AKTIF', 'ACTIVE CONTEST SESSION')}
            </span>
            <span>·</span>
            <span className="tabular-nums">
              {answeredCount} / {orderedPairs.length} {pick(uiLang, 'Tersimpan', 'Saved')}
            </span>
          </div>
          <div className="truncate font-serif text-base font-medium text-[#F0EDE4]">
            {uiLang === 'id' ? contest.title_id : contest.title_en}
          </div>
        </div>

        {/* Center Server-Anchored Clock */}
        <div
          className={`mono tabular-nums flex items-center gap-2 rounded-[2px] border px-3.5 py-1.5 text-sm font-semibold ${
            urgentClock
              ? 'border-wa bg-wa/20 text-[#FFD4CE]'
              : 'border-[#3E5033] bg-[#1A2414] text-gold'
          }`}
        >
          <Clock className="h-4 w-4" strokeWidth={1.75} />
          <span>{formatExamClock(remainingMs)}</span>
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {tabLockEnabled && (
            <div
              className={`mono tabular-nums hidden items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-[11px] sm:inline-flex ${
                violations > 0
                  ? 'border-wa/70 bg-wa/20 text-[#FFD4CE]'
                  : 'border-[#3E5033] text-[#C6CBBF]'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>
                {pick(uiLang, 'Pelanggaran', 'Strikes')}: {violations}/{maxViolations}
              </span>
            </div>
          )}

          {/* Inline Exam Calculator Toggle (Never Leaves Exam Shell) */}
          <button
            type="button"
            onClick={() => setCalculatorOpen((v) => !v)}
            aria-pressed={calculatorOpen}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-xs font-medium transition-colors md:min-h-[32px] ${
              calculatorOpen
                ? 'border-gold bg-gold/15 text-gold'
                : 'border-[#3E5033] text-[#C6CBBF] hover:border-gold/60 hover:text-white'
            }`}
          >
            <Calculator className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span className="hidden sm:inline">
              {pick(uiLang, 'Kalkulator', 'Calculator')}
            </span>
          </button>

          <div className="inline-flex rounded-[2px] border border-[#3E5033] text-[11px]">
            <button
              type="button"
              onClick={() => setStatementLang('id')}
              className={`min-h-[36px] px-2.5 py-1 font-medium md:min-h-0 md:px-2 ${statementLang === 'id' ? 'bg-gold text-[#141A10]' : 'text-[#C6CBBF] hover:text-white'}`}
            >
              ID
            </button>
            <button
              type="button"
              onClick={() => setStatementLang('en')}
              className={`min-h-[36px] border-l border-[#3E5033] px-2.5 py-1 font-medium md:min-h-0 md:px-2 ${statementLang === 'en' ? 'bg-gold text-[#141A10]' : 'text-[#C6CBBF] hover:text-white'}`}
            >
              EN
            </button>
          </div>

          <button
            type="button"
            disabled={finishing}
            onClick={() => setConfirmFinishOpen(true)}
            className="btn-gold min-h-[44px] px-3 py-1.5 text-xs md:min-h-[32px]"
          >
            <Send className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>{pick(uiLang, 'Selesai & Kumpulkan', 'Finish & Submit')}</span>
          </button>
        </div>
      </header>

      {/* Floating Anchored Exam Calculator Panel Inside Exam Shell */}
      {calculatorOpen && (
        <div
          role="dialog"
          aria-label={pick(uiLang, 'Kalkulator Ujian', 'Exam Calculator')}
          className="fixed right-4 top-16 z-[55] w-[min(320px,calc(100vw-2rem))] shadow-2xl"
        >
          <CalculatorPanel uiLang={uiLang} onClose={() => setCalculatorOpen(false)} />
        </div>
      )}

      {/* Calm Violation / Lock Banner */}
      {(violationBanner || lockedBanner) && (
        <div className="flex items-center justify-between gap-3 border-b border-wa/50 bg-wa/15 px-5 py-2 text-xs text-wa">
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

      {/* Horizontal Question Navigator Strip (0ms Switching) */}
      <nav
        aria-label="Contest questions"
        className="flex items-center gap-1.5 overflow-x-auto border-b border-line bg-panel px-4 py-2 sm:px-6"
      >
        {orderedPairs.map((item, idx) => {
          const isCurrent = idx === activeIndex;
          const isSaved = Boolean((savedMap[item.problem.id] ?? '').trim());
          const isDirty = (drafts[item.problem.id] ?? '') !== (savedMap[item.problem.id] ?? '');
          return (
            <button
              key={item.problem.id}
              type="button"
              onClick={() => goToIndex(idx)}
              className={`mono tabular-nums inline-flex shrink-0 items-center gap-1.5 rounded-[2px] border px-3 py-1.5 text-xs font-medium transition-colors ${
                isCurrent
                  ? 'border-gold bg-gold/15 text-gold'
                  : isSaved
                    ? 'border-ac/60 bg-ac/10 text-ac hover:border-ac'
                    : 'border-line bg-canvas text-muted hover:border-line-strong hover:text-fg'
              }`}
            >
              <span>{item.slot.label}</span>
              {isSaved && !isDirty && <Check className="h-3 w-3" strokeWidth={2} />}
              {isDirty && <span className="h-1.5 w-1.5 rounded-full bg-gold" />}
            </button>
          );
        })}
      </nav>

      {/* Main Split Exam Workspace */}
      <main className="flex-1 overflow-y-auto peak-scrollbar px-4 py-6 sm:px-6">
        {!currentPair ? (
          <div className="mx-auto max-w-xl py-16 text-center text-sm text-muted">
            {pick(uiLang, 'Tidak ada soal yang tersedia dalam kontes ini.', 'No questions available in this contest.')}
          </div>
        ) : (
          <ExamQuestionPane
            key={currentPair.problem.id}
            slot={currentPair.slot}
            problem={currentPair.problem}
            statementLang={statementLang}
            uiLang={uiLang}
            draftAnswer={drafts[currentPair.problem.id] ?? ''}
            savedAnswer={savedMap[currentPair.problem.id] ?? ''}
            eliminatedIds={eliminatedByProblem[currentPair.problem.id] ?? []}
            saving={savingProblemId === currentPair.problem.id}
            saveError={saveError}
            saveToast={saveToast}
            tabLockEnabled={tabLockEnabled}
            onPreventCopy={preventStatementCopy}
            onDraftChange={(val) => handleContestDraftUpdate(currentPair.problem, val)}
            onToggleEliminate={(optId) => {
              setEliminatedByProblem((prev) => {
                const curr = prev[currentPair.problem.id] ?? [];
                const next = curr.includes(optId)
                  ? curr.filter((x) => x !== optId)
                  : [...curr, optId];
                return { ...prev, [currentPair.problem.id]: next };
              });
            }}
            onSave={(ans) => void saveAnswer(currentPair.problem.id, ans)}
          />
        )}
      </main>

      {/* Bottom Prev / Next Bar */}
      <footer className="flex items-center justify-between border-t border-line bg-panel px-4 py-2.5 sm:px-6">
        <button
          type="button"
          disabled={activeIndex <= 0}
          onClick={() => goToIndex(activeIndex - 1)}
          className="btn-ghost px-3 py-1.5 text-xs"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          <span>{pick(uiLang, 'Soal Sebelumnya', 'Previous')}</span>
        </button>

        <span className="mono tabular-nums text-xs text-muted">
          {pick(uiLang, 'Soal', 'Question')} {activeIndex + 1} / {orderedPairs.length}
        </span>

        <button
          type="button"
          disabled={activeIndex >= orderedPairs.length - 1}
          onClick={() => goToIndex(activeIndex + 1)}
          className="btn-ghost px-3 py-1.5 text-xs"
        >
          <span>{pick(uiLang, 'Soal Berikutnya', 'Next')}</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </footer>

      {/* Blocking Fullscreen Gate (Tab-Lock Mode) */}
      {needsFullscreenGate && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-canvas/95 p-6 backdrop-blur-md">
          <div className="w-full max-w-md space-y-4 rounded-[2px] border border-line-strong bg-panel p-6">
            <div className="mono flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
              <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>
                {hasEnteredExam
                  ? pick(
                      uiLang,
                      `LAYAR PENUH DIPERLUKAN · PELANGGARAN ${violations} DARI ${maxViolations}`,
                      `FULLSCREEN REQUIRED · VIOLATION ${violations} OF ${maxViolations}`
                    )
                  : pick(uiLang, 'MASUK MODE UJIAN TERKUNCI', 'ENTER LOCKED EXAM MODE')}
              </span>
            </div>
            <h2 className="font-serif text-2xl font-medium text-fg">
              {hasEnteredExam
                ? pick(uiLang, 'Kembali ke Layar Penuh', 'Return to Fullscreen')
                : uiLang === 'id'
                  ? contest.title_id
                  : contest.title_en}
            </h2>
            <p className="text-xs leading-relaxed text-muted">
              {hasEnteredExam
                ? pick(
                    uiLang,
                    'Anda keluar dari mode layar penuh saat ujian berlangsung. Kembalilah ke layar penuh untuk melanjutkan pengerjaan.',
                    'You exited fullscreen while the exam is active. Re-enter fullscreen to resume answering.'
                  )
                : pick(
                    uiLang,
                    `Ujian ini mengaktifkan pengawasan Tab-Lock. Tetap di halaman ini selama pengerjaan. Melebihi ${maxViolations} pelanggaran pindah tab atau keluar layar penuh akan mengumpulkan jawaban Anda secara otomatis.`,
                    `This contest enforces Tab-Lock focus mode. Stay on this window until you submit. Reaching ${maxViolations} tab-switch or fullscreen-exit violations will automatically submit your exam.`
                  )}
            </p>
            <button
              type="button"
              onClick={() => void requestFullscreenSafe()}
              className="btn-gold w-full py-2.5 text-xs"
            >
              <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>
                {hasEnteredExam
                  ? pick(uiLang, 'Kembali ke Layar Penuh', 'Return to Fullscreen')
                  : pick(uiLang, 'Mulai Mode Layar Penuh', 'Enter Fullscreen Exam')}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Finish & Submit Confirmation Modal */}
      {confirmFinishOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md space-y-4 rounded-[2px] border border-line-strong bg-panel p-6">
            <h3 className="font-serif text-xl font-medium text-fg">
              {pick(uiLang, 'Selesaikan & Kumpulkan Ujian?', 'Finish & Submit Exam?')}
            </h3>
            <p className="text-xs leading-relaxed text-muted">
              {pick(
                uiLang,
                `Anda telah menyimpan jawaban untuk ${answeredCount} dari ${orderedPairs.length} soal. Setelah dikumpulkan, jawaban tidak dapat diubah lagi.`,
                `You have saved answers for ${answeredCount} of ${orderedPairs.length} questions. Once submitted, your attempt is locked and cannot be edited.`
              )}
            </p>
            {answeredCount < orderedPairs.length && (
              <div className="border-l-2 border-gold bg-gold/10 px-3 py-2 text-xs text-gold">
                {pick(
                  uiLang,
                  `Masih ada ${orderedPairs.length - answeredCount} soal yang belum disimpan.`,
                  `${orderedPairs.length - answeredCount} question(s) still have no saved answer.`
                )}
              </div>
            )}
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={finishing}
                onClick={() => setConfirmFinishOpen(false)}
                className="btn-ghost text-xs"
              >
                {pick(uiLang, 'Lanjut Mengerjakan', 'Keep Working')}
              </button>
              <button
                type="button"
                disabled={finishing}
                onClick={() => void finalizeExam('manual')}
                className="btn-gold text-xs"
              >
                {finishing
                  ? pick(uiLang, 'Mengumpulkan…', 'Submitting…')
                  : pick(uiLang, 'Ya, Kumpulkan Sekarang', 'Yes, Submit Exam')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface ExamQuestionPaneProps {
  slot: Contest['problems'][number];
  problem: Problem;
  statementLang: UiLanguage;
  uiLang: UiLanguage;
  draftAnswer: string;
  savedAnswer: string;
  eliminatedIds: string[];
  saving: boolean;
  saveError: string | null;
  saveToast: string | null;
  tabLockEnabled: boolean;
  onPreventCopy: (e: React.SyntheticEvent) => void;
  onDraftChange: (next: string) => void;
  onToggleEliminate: (optId: string) => void;
  onSave: (answerText: string) => void;
}

function ExamQuestionPane({
  slot,
  problem,
  statementLang,
  uiLang,
  draftAnswer,
  savedAnswer,
  eliminatedIds,
  saving,
  saveError,
  saveToast,
  tabLockEnabled,
  onPreventCopy,
  onDraftChange,
  onToggleEliminate,
  onSave,
}: ExamQuestionPaneProps) {
  const resolved = resolveProblemContent(problem, statementLang);
  const statementDiagram = useMemo(
    () => parseEconDiagramConfig(problem.statement_diagram_config),
    [problem.statement_diagram_config]
  );
  const effectiveQf = normalizeQuestionFormat(problem.question_format, problem.format);

  // MCQ options (with automatic standard options for sebab_akibat and kompleks_1234)
  const mcqOptions = useMemo(() => {
    if (problem.public_spec?.format !== 'MCQ') return [];
    if (problem.public_spec.options.length > 0) return problem.public_spec.options;
    if (effectiveQf === 'sebab_akibat') return getSebabAkibatOptions();
    if (effectiveQf === 'kompleks_1234') return getKompleks1234Options();
    return [];
  }, [problem.public_spec, effectiveQf]);

  const isMultiSelect = problem.public_spec?.format === 'MCQ' && problem.public_spec.multiSelect;
  const selectedIds = useMemo(
    () =>
      draftAnswer
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    [draftAnswer]
  );

  // Kompleks Benar-Salah state
  const bsPayload = useMemo(
    () => (effectiveQf === 'kompleks_bs' ? parseKompleksBsPayload(problem.format_payload) : null),
    [effectiveQf, problem.format_payload]
  );
  const bsRows = bsPayload?.statements ?? [];
  const parsedBs = useMemo(() => {
    if (!bsRows.length) return [] as Array<'T' | 'F' | null>;
    const existing = parseBsSequence(draftAnswer, bsRows.length);
    if (existing) return existing;
    return bsRows.map((_, idx) => {
      const ch = draftAnswer[idx]?.toUpperCase();
      return ch === 'T' || ch === 'F' ? ch : null;
    });
  }, [draftAnswer, bsRows]);

  const handleToggleMcq = (id: string) => {
    if (isMultiSelect) {
      const next = selectedIds.includes(id)
        ? selectedIds.filter((x) => x !== id)
        : [...selectedIds, id].sort();
      onDraftChange(next.join(','));
    } else {
      onDraftChange(id);
    }
  };

  const handleBsRow = (rowIdx: number, val: 'T' | 'F') => {
    const next = bsRows.map((_, i) => (i === rowIdx ? val : parsedBs[i] ?? '-'));
    const nextStr = next.join('');
    onDraftChange(nextStr);
  };

  const bsComplete = bsRows.length > 0 && parsedBs.every((v) => v === 'T' || v === 'F');

  // Structured Multi-Part Essay state inside Contest Mode (NEVER triggers AI review mid-exam)
  const essayParts = useMemo(
    () => (problem.format === 'ESSAY' && isMultiPartEssay(problem.essay_parts) ? problem.essay_parts! : []),
    [problem.format, problem.essay_parts]
  );
  const isMultiPartContestEssay = essayParts.length > 0;

  const parsedMultiEssayMap = useMemo<Record<string, string>>(() => {
    if (!isMultiPartContestEssay) return {};
    let parsedObj: Record<string, unknown> = {};
    if (draftAnswer.trim().startsWith('{')) {
      try {
        const raw = JSON.parse(draftAnswer) as unknown;
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          parsedObj = raw as Record<string, unknown>;
        }
      } catch {
        parsedObj = {};
      }
    }
    const map: Record<string, string> = {};
    for (const part of essayParts) {
      map[part.id] = typeof parsedObj[part.id] === 'string' ? (parsedObj[part.id] as string) : '';
    }
    return map;
  }, [isMultiPartContestEssay, draftAnswer, essayParts]);

  const multiPartHasAnyText =
    isMultiPartContestEssay && Object.values(parsedMultiEssayMap).some((v) => v.trim().length > 0);
  const blankContestEssayParts =
    isMultiPartContestEssay && multiPartHasAnyText
      ? essayParts.filter((p) => !(parsedMultiEssayMap[p.id] ?? '').trim())
      : [];

  const canSave =
    effectiveQf === 'kompleks_bs'
      ? bsComplete
      : isMultiPartContestEssay
        ? multiPartHasAnyText
        : draftAnswer.trim().length > 0;
  const isSynced = Boolean(savedAnswer) && savedAnswer === draftAnswer.trim();

  return (
    <div className="mx-auto grid max-w-6xl grid-cols-1 gap-8 lg:grid-cols-12">
      {/* Left: Problem Statement (protected against copy in tab-lock mode) */}
      <section
        onCopy={onPreventCopy}
        onCut={onPreventCopy}
        onContextMenu={onPreventCopy}
        className={`min-w-0 space-y-5 lg:col-span-7 lg:pr-4 ${tabLockEnabled ? 'select-none' : ''}`}
      >
        <div className="border-b border-line pb-4">
          <div className="mono flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] uppercase tracking-[0.12em] text-subtle">
            <span className="font-semibold text-gold">
              {pick(uiLang, `Soal ${slot.label}`, `Problem ${slot.label}`)}
            </span>
            <span>·</span>
            <span>{domainLabel(uiLang, problem.domain)}</span>
            <span>·</span>
            <span>{questionFormatLabel(problem.question_format, problem.format, uiLang)}</span>
            <span>·</span>
            <span className="tabular-nums">{slot.points} pts</span>
          </div>
          <h1 className="mt-2 font-serif text-2xl font-medium text-fg">
            {resolved.statement?.title || problem.code}
          </h1>
        </div>

        {isMultiPartContestEssay && (
          <div className="mono text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
            {pick(uiLang, 'Konteks Kasus / Informasi Bersama', 'Case / Shared Context')}
          </div>
        )}

        <MarkdownMath
          content={resolved.statement?.body || ''}
          className="problem-prose text-[15px] leading-[1.68] sm:text-[16px] md:text-[17px]"
        />

        {statementDiagram && <InteractiveEconDiagram config={statementDiagram} />}

        <OsnStatementBlock
          problemFormat={problem.format}
          questionFormat={problem.question_format}
          formatPayload={problem.format_payload}
          statementLang={resolved.langUsed}
        />
      </section>

      {/* Right: Answer Input & Save Bar */}
      <aside className="min-w-0 space-y-4 lg:col-span-5 lg:border-l lg:border-line lg:pl-6">
        <div className="flex items-center justify-between border-b border-line pb-2 text-xs">
          <span className="mono font-semibold uppercase tracking-[0.1em] text-muted">
            {pick(uiLang, 'Lembar Jawaban', 'Answer Sheet')}
          </span>
          {isSynced ? (
            <span className="mono inline-flex items-center gap-1 text-[11px] font-medium text-ac">
              <Check className="h-3.5 w-3.5" strokeWidth={2} />
              {pick(uiLang, 'Tersimpan', 'Saved')}
            </span>
          ) : (
            <span className="mono text-[11px] text-subtle">
              {pick(uiLang, 'Belum disimpan', 'Unsaved')}
            </span>
          )}
        </div>

        {saveError && (
          <div className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-xs text-wa">{saveError}</div>
        )}
        {saveToast && !saveError && (
          <div className="border-l-2 border-ac bg-ac/10 px-3 py-2 text-xs text-ac">{saveToast}</div>
        )}

        {/* Kompleks Benar-Salah */}
        {problem.format === 'MCQ' && effectiveQf === 'kompleks_bs' && (
          <div className="overflow-x-auto rounded-[2px] border border-line">
            <table className="w-full border-collapse text-sm">
              <tbody className="divide-y divide-line/70">
                {bsRows.map((row, idx) => {
                  const choice = parsedBs[idx];
                  const text = resolveBilingualPair(row.id, row.en, resolved.langUsed, '');
                  return (
                    <tr key={idx}>
                      <td className="mono w-8 px-3 py-3 align-top text-xs text-subtle">{idx + 1}</td>
                      <td className="px-2 py-3 align-top">
                        <MarkdownMath
                          content={text}
                          className="problem-prose text-[15px] leading-[1.68] sm:text-sm [&>p:last-child]:mb-0"
                        />
                      </td>
                      <td className="px-3 py-3 align-top text-right">
                        <div className="inline-flex rounded-[2px] border border-line">
                          <button
                            type="button"
                            onClick={() => handleBsRow(idx, 'T')}
                            className={`px-2.5 py-1 text-xs font-medium ${
                              choice === 'T' ? 'bg-gold font-semibold text-[#141A10]' : 'text-muted hover:text-fg'
                            }`}
                          >
                            {pick(uiLang, 'Benar', 'True')}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleBsRow(idx, 'F')}
                            className={`border-l border-line px-2.5 py-1 text-xs font-medium ${
                              choice === 'F' ? 'bg-gold font-semibold text-[#141A10]' : 'text-muted hover:text-fg'
                            }`}
                          >
                            {pick(uiLang, 'Salah', 'False')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Standard / Sebab-Akibat / Kompleks 1-2-3-4 MCQ */}
        {problem.format === 'MCQ' && effectiveQf !== 'kompleks_bs' && (
          <div className="space-y-2">
            {mcqOptions.map((opt) => {
              const checked = selectedIds.includes(opt.id.toUpperCase());
              const eliminated = eliminatedIds.includes(opt.id);
              const optRecord = opt as unknown as {
                id: string;
                labelId?: string;
                labelEn?: string;
                label?: string | { id?: string; en?: string };
              };
              const label =
                resolveBilingualPair(optRecord.labelId, optRecord.labelEn, resolved.langUsed, '') ||
                resolveLocalizedText(optRecord.label, resolved.langUsed, opt.id);

              return (
                <div
                  key={opt.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onToggleEliminate(opt.id);
                  }}
                  className={`group flex items-stretch rounded-[2px] border transition-colors ${
                    checked
                      ? 'border-gold border-l-2 bg-gold/10'
                      : eliminated
                        ? 'border-line/60 opacity-50'
                        : 'border-line hover:border-line-strong hover:bg-panel'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleToggleMcq(opt.id.toUpperCase())}
                    className="flex min-w-0 flex-1 items-start gap-3 p-3.5 text-left"
                  >
                    <span
                      className={`mono mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border text-[11px] font-medium ${
                        checked
                          ? 'border-gold bg-gold font-semibold text-[#141A10]'
                          : 'border-line-strong text-muted'
                      }`}
                    >
                      {opt.id}
                    </span>
                    <div className={`min-w-0 flex-1 ${eliminated ? 'line-through text-subtle' : ''}`}>
                      <MarkdownMath
                        content={label}
                        className="problem-prose text-[15px] leading-[1.68] sm:text-sm [&>p]:mb-0"
                      />
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleEliminate(opt.id)}
                    aria-label={`Eliminate option ${opt.id}`}
                    className="flex w-9 shrink-0 items-center justify-center border-l border-line/60 text-subtle hover:text-fg"
                  >
                    <Strikethrough className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Legacy NUMERIC */}
        {problem.format === 'NUMERIC' && (
          <div>
            <label className="label">{pick(uiLang, 'Jawaban Numerik', 'Numeric Answer')}</label>
            <input
              type="text"
              value={draftAnswer}
              onChange={(e) => onDraftChange(e.target.value)}
              placeholder="0"
              className="input mono text-sm"
            />
          </div>
        )}

        {/* ESSAY (Multi-Part OR Legacy Single-Part — Zero AI Review Mid-Exam) */}
        {problem.format === 'ESSAY' && isMultiPartContestEssay && (
          <div className="space-y-3.5">
            {essayParts.map((part) => {
              const val = parsedMultiEssayMap[part.id] ?? '';
              const { words, chars } = countWordsAndChars(val);
              const promptText = resolveLocalizedText(
                { id: part.prompt_id, en: part.prompt_en },
                resolved.langUsed
              );
              return (
                <div
                  key={part.id}
                  className="space-y-2 rounded-[2px] border border-line bg-panel/40 p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <span className="mono text-xs font-semibold text-gold">{part.label})</span>
                      {promptText && (
                        <MarkdownMath
                          content={promptText}
                          className="problem-prose text-[15px] leading-[1.68] sm:text-sm text-fg [&>p:last-child]:mb-0"
                        />
                      )}
                    </div>
                    <span className="mono tabular-nums shrink-0 rounded-[2px] border border-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-muted">
                      [{part.max_points} {pick(uiLang, 'poin', 'pts')}]
                    </span>
                  </div>

                  <textarea
                    value={val}
                    onChange={(e) => {
                      const nextMap = { ...parsedMultiEssayMap, [part.id]: e.target.value };
                      onDraftChange(JSON.stringify(nextMap));
                    }}
                    placeholder={pick(
                      uiLang,
                      `Tulis jawaban Anda untuk bagian ${part.label})…`,
                      `Write your response for part ${part.label})…`
                    )}
                    className="input peak-scrollbar min-h-[120px] w-full text-base leading-relaxed md:text-sm"
                  />

                  <div className="mono tabular-nums flex items-center justify-end text-[11px] text-subtle">
                    {pick(
                      uiLang,
                      `${words} kata · ${chars} karakter`,
                      `${words} words · ${chars} chars`
                    )}
                  </div>
                </div>
              );
            })}

            {blankContestEssayParts.length > 0 && (
              <div className="space-y-1 rounded-[2px] border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-fg">
                {blankContestEssayParts.map((bp) => (
                  <p key={bp.id}>
                    {pick(
                      uiLang,
                      `Bagian ${bp.label}) masih kosong (0 poin jika dikirim kosong).`,
                      `Part ${bp.label}) is currently empty (0 pts if submitted blank).`
                    )}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

        {problem.format === 'ESSAY' && !isMultiPartContestEssay && (
          <div className="space-y-1.5">
            <label className="label">{pick(uiLang, 'Jawaban Analitis', 'Analytical Response')}</label>
            <textarea
              rows={8}
              value={draftAnswer}
              onChange={(e) => onDraftChange(e.target.value)}
              placeholder={pick(
                uiLang,
                'Tulis analisis ekonomi dan langkah penurunan Anda di sini…',
                'Write your economic analysis and derivation steps here…'
              )}
              className="input peak-scrollbar min-h-[120px] w-full text-base leading-relaxed md:text-sm"
            />
            {(() => {
              const { words, chars } = countWordsAndChars(draftAnswer);
              return (
                <div className="mono tabular-nums flex items-center justify-end text-[11px] text-subtle">
                  {pick(
                    uiLang,
                    `${words} kata · ${chars} karakter`,
                    `${words} words · ${chars} chars`
                  )}
                </div>
              );
            })()}
          </div>
        )}

        <button
          type="button"
          disabled={saving || !canSave}
          onClick={() => {
            const payload =
              effectiveQf === 'kompleks_bs'
                ? serializeBsSequence(parsedBs as Array<'T' | 'F'>)
                : draftAnswer.trim();
            onSave(payload);
          }}
          className="btn-gold w-full py-2.5 text-xs"
        >
          {saving
            ? pick(uiLang, 'Menyimpan…', 'Saving…')
            : isSynced
              ? pick(uiLang, 'Jawaban Tersimpan ✓', 'Answer Saved ✓')
              : pick(uiLang, 'Simpan Jawaban', 'Save Answer')}
        </button>

        <p className="text-[11px] text-subtle">
          {pick(
            uiLang,
            'Anda dapat mengubah dan menyimpan ulang jawaban selama waktu ujian masih berjalan. Hasil dan kunci ditampilkan setelah ujian selesai.',
            'You can update and re-save your answer anytime before submitting. Results and answer keys unlock after finishing.'
          )}
        </p>
      </aside>
    </div>
  );
}
