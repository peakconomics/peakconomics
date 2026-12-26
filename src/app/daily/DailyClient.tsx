'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  HelpCircle,
  RefreshCw,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  buildDailyShareCard,
  DAILY_ANSWER_SECONDS,
  DAILY_MAX_SCORE,
  DAILY_PREVIEW_SECONDS,
  DAILY_ROUNDS_COUNT,
  DAILY_TIER_META,
  getJakartaDateString,
  getRarityTierLabel,
} from '@/lib/daily-matcher';
import {
  fetchWithSWR,
  invalidateCachePrefix,
  purgeStaleTrillionCaches,
} from '@/lib/client-cache';
import type { CatalogProblemSummary } from '@/app/api/problems/catalog/route';
import type { CompactRoundAnswerBank } from '@/app/api/daily/answers/route';
import {
  playLockIn,
  playPreviewTick,
  playTierChime,
  playTryAgainBuzz,
  playUrgentTick,
} from '@/lib/daily-sound-fx';
import {
  computeRemainingHoldMs,
  DAILY_SUBMIT_HOLD_MS,
  prefersReducedMotion,
} from '@/lib/editorial-motion';
import { domainLabel, pick, t } from '@/lib/i18n/dictionary';
import { normalizePublicDomain } from '@/lib/domains';
import { isSoundMuted, setSoundMuted, subscribeSoundPref } from '@/lib/sound-fx';
import { getSiteUrl } from '@/lib/site-config';
import type {
  DailyAnswerBankPrompt,
  DailyAnswerEntry,
  DailyLeaderboardEntry,
  DailyPositiveTier,
  DailyPromptPublic,
  DailyPuzzlePublic,
  DailyRoundResult,
  DailyRunRow,
  DailyTierPoints,
} from '@/lib/types';
import { TreasuryHeroIllustration } from '@/components/daily/DailyArtwork';
import { PostRunAnswerExplorer } from '@/components/daily/PostRunAnswerExplorer';
import { RarityScaleReveal } from '@/components/daily/RarityScaleReveal';
import { JournalTabs } from '@/components/journal/JournalTabs';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { EmptyState, ErrorNote, GoogleButton, Loading } from '@/components/ui/Primitives';

type GamePhase = 'lobby' | 'preview' | 'answering' | 'revealing' | 'revealed' | 'summary';
type ActiveModal = 'none' | 'leaderboard' | 'rules';

interface PublicTodayResponse {
  today: string;
  editionDate?: string;
  puzzle: DailyPuzzlePublic | null;
  rounds?: Array<{
    roundIndex: number;
    prompt_id: string;
    prompt_en: string;
    isFiniteSet: boolean;
    totalAnswers: number;
  }>;
  aiConfigured: boolean;
  leaderboard: DailyLeaderboardEntry[];
  error?: string;
  errorCode?: string;
}

interface TodayPayload {
  today: string;
  puzzle: DailyPuzzlePublic | null;
  run: DailyRunRow | null;
  streak: {
    daily_streak: number;
    best_daily_streak: number;
    last_daily_date: string | null;
  };
  isAdmin: boolean;
  aiConfigured: boolean;
  leaderboard: DailyLeaderboardEntry[];
  totalAnswersByRound: Record<number, number>;
  error?: string;
  errorCode?: string;
  diagnostic?: string;
}

const DAILY_RUN_SELECT_COLUMNS =
  'id, puzzle_id, user_id, current_round, round_started_at, rounds_data, total_score, completed, completed_at';

function unpackCompactAnswerBank(rounds: CompactRoundAnswerBank[]): DailyAnswerBankPrompt[] {
  const tiersOrder: DailyPositiveTier[] = [100, 85, 60, 30, 15, 10];
  return rounds.map((r) => {
    const answers: DailyAnswerEntry[] = [];
    for (const tier of tiersOrder) {
      const list = r.tiers?.[tier] ?? [];
      for (const packed of list) {
        const parts = packed.split('|').map((s) => s.trim()).filter(Boolean);
        if (parts.length === 0) continue;
        answers.push({
          canonical: parts[0],
          aliases: parts.slice(1),
          tier,
        });
      }
    }
    return {
      index: r.index,
      answers,
      sampleTopAnswers: Array.isArray(r.sampleTopAnswers) ? r.sampleTopAnswers : [],
    };
  });
}

const ALL_TIERS: DailyTierPoints[] = [0, 10, 15, 30, 60, 85, 100];
const SEEN_RULES_STORAGE_KEY = 'peak_trillion_seen_rules';

interface GuestDailyState {
  puzzleId: string;
  editionDate: string;
  rounds: DailyRoundResult[];
  completed: boolean;
  sampleTopByRound: string[][] | null;
  fullAnswerBankByRound: DailyAnswerBankPrompt[] | null;
}

function guestDailyStorageKey(editionDate: string): string {
  return `peak_trillion_guest_${editionDate}`;
}

function readGuestDailyState(editionDate: string, puzzleId: string): GuestDailyState | null {
  if (typeof window === 'undefined' || !editionDate) return null;
  try {
    const raw = window.sessionStorage.getItem(guestDailyStorageKey(editionDate));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GuestDailyState>;
    if (parsed.puzzleId !== puzzleId || !Array.isArray(parsed.rounds)) return null;
    return {
      puzzleId: parsed.puzzleId,
      editionDate,
      rounds: parsed.rounds,
      completed: Boolean(parsed.completed),
      sampleTopByRound: Array.isArray(parsed.sampleTopByRound) ? parsed.sampleTopByRound : null,
      fullAnswerBankByRound: Array.isArray(parsed.fullAnswerBankByRound)
        ? parsed.fullAnswerBankByRound
        : null,
    };
  } catch {
    return null;
  }
}

function writeGuestDailyState(state: GuestDailyState): void {
  if (typeof window === 'undefined' || !state.editionDate) return;
  try {
    window.sessionStorage.setItem(guestDailyStorageKey(state.editionDate), JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to textarea execCommand fallback
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function formatEditorialDate(isoDate: string, lang: 'id' | 'en'): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return dt
    .toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    })
    .toUpperCase();
}

export default function PeakTrillionDailyPage() {
  const { supabase, user, profile, isAdmin, status, uiLang, refreshProfile } = useAuth();

  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [todayData, setTodayData] = useState<TodayPayload | null>(null);

  // Active daily run state (strictly starts in 'lobby'; Round 1 NEVER auto-starts on mount)
  const [phase, setPhase] = useState<GamePhase>('lobby');
  const [modal, setModal] = useState<ActiveModal>('none');
  const [exampleOpen, setExampleOpen] = useState<boolean>(true);
  const [guestCompletedLocal, setGuestCompletedLocal] = useState(false);
  const [roundIdx, setRoundIdx] = useState(0);
  const [previewSec, setPreviewSec] = useState(DAILY_PREVIEW_SECONDS);
  const [timeLeftMs, setTimeLeftMs] = useState(DAILY_ANSWER_SECONDS * 1000);
  const [answerInput, setAnswerInput] = useState('');
  const [checkingGuess, setCheckingGuess] = useState(false);
  const [wrongAttempts, setWrongAttempts] = useState(0);
  const [retryNotice, setRetryNotice] = useState<string | null>(null);
  const [shakeNonce, setShakeNonce] = useState(0);
  const [rounds, setRounds] = useState<DailyRoundResult[]>([]);
  const [lastReveal, setLastReveal] = useState<DailyRoundResult | null>(null);
  const [sampleTopByRound, setSampleTopByRound] = useState<string[][] | null>(null);
  const [fullAnswerBankByRound, setFullAnswerBankByRound] = useState<
    DailyAnswerBankPrompt[] | null
  >(null);
  const [loadingAnswers, setLoadingAnswers] = useState(false);
  const [answersError, setAnswersError] = useState<string | null>(null);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);
  const [challengeCopied, setChallengeCopied] = useState(false);
  const [challengeCopyErr, setChallengeCopyErr] = useState(false);
  const [relatedProblem, setRelatedProblem] = useState<CatalogProblemSummary | null>(null);

  // Default example scoring block expanded on first visit (`peak_trillion_seen_rules !== '1'`)
  useEffect(() => {
    try {
      setExampleOpen(window.localStorage.getItem(SEEN_RULES_STORAGE_KEY) !== '1');
    } catch {
      setExampleOpen(true);
    }
  }, []);

  // Sound mute sync
  const [muted, setMuted] = useState(false);
  useEffect(() => {
    setMuted(isSoundMuted());
    return subscribeSoundPref(setMuted);
  }, []);

  // Discreet collapsible Admin footer state
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminMsg, setAdminMsg] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const answerStartMsRef = useRef<number>(0);
  const lastUrgentSecRef = useRef<number>(99);
  const roundFinalizedRef = useRef<boolean>(false);
  const checkingGuessRef = useRef<boolean>(false);
  const wrongAttemptsRef = useRef<number>(0);

  // Close modals on Escape
  useEffect(() => {
    if (modal === 'none') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModal('none');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal]);

  const loadToday = useCallback(async (forceFresh = false) => {
    setLoading(true);
    setLoadErr(null);
    const todayStr = getJakartaDateString();
    purgeStaleTrillionCaches(todayStr);

    const streakInfo = {
      daily_streak: typeof profile?.daily_streak === 'number' ? profile.daily_streak : 0,
      best_daily_streak:
        typeof profile?.best_daily_streak === 'number' ? profile.best_daily_streak : 0,
      last_daily_date: (profile?.last_daily_date as string | null) ?? null,
    };

    try {
      const fetchPublicPrompts = async (): Promise<PublicTodayResponse> => {
        const res = await fetch(`/api/daily/today?date=${encodeURIComponent(todayStr)}`);
        const json = (await res.json()) as PublicTodayResponse;
        if (!res.ok || !json.puzzle) {
          throw new Error(json.error || 'Today’s edition is temporarily unavailable.');
        }
        return json;
      };

      if (forceFresh) {
        invalidateCachePrefix('trillion:');
      }

      const { data: pubJson } = await fetchWithSWR<PublicTodayResponse>(
        `trillion:prompts:${todayStr}`,
        fetchPublicPrompts,
        { ttlMs: 86_400_000 }
      );

      const totalAnswersByRound: Record<number, number> = {};
      for (const r of pubJson.rounds ?? []) {
        totalAnswersByRound[r.roundIndex] = r.totalAnswers;
      }

      let run: DailyRunRow | null = null;
      if (user && supabase && pubJson.puzzle) {
        const { data: runRow } = await supabase
          .from('daily_runs')
          .select(DAILY_RUN_SELECT_COLUMNS)
          .eq('puzzle_id', pubJson.puzzle.id)
          .eq('user_id', user.id)
          .maybeSingle();
        if (runRow) run = runRow as DailyRunRow;
      }

      const merged: TodayPayload = {
        today: pubJson.today || todayStr,
        puzzle: pubJson.puzzle,
        run,
        streak: streakInfo,
        isAdmin,
        aiConfigured: Boolean(pubJson.aiConfigured),
        leaderboard: pubJson.leaderboard ?? [],
        totalAnswersByRound,
      };

      setTodayData(merged);
      setFullAnswerBankByRound(null);
      setAnswersError(null);

      if (run?.completed) {
        setGuestCompletedLocal(false);
        setRounds(run.rounds_data ?? []);
      } else if (run && run.rounds_data?.length > 0) {
        setGuestCompletedLocal(false);
        setRounds(run.rounds_data);
        setRoundIdx(run.current_round);
      } else if (!run && pubJson.puzzle) {
        const savedGuest = readGuestDailyState(pubJson.puzzle.puzzle_date, pubJson.puzzle.id);
        if (savedGuest) {
          setRounds(savedGuest.rounds);
          setRoundIdx(savedGuest.rounds.length);
          setGuestCompletedLocal(savedGuest.completed);
          setSampleTopByRound(savedGuest.sampleTopByRound);
        } else {
          setGuestCompletedLocal(false);
          setRounds([]);
          setRoundIdx(0);
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : t(uiLang, 'error_generic');
      setTodayData({
        today: todayStr,
        puzzle: null,
        run: null,
        streak: streakInfo,
        isAdmin,
        aiConfigured: true,
        leaderboard: [],
        totalAnswersByRound: {},
        error: msg,
      });
    } finally {
      setLoading(false);
    }
  }, [
    uiLang,
    user?.id,
    supabase,
    isAdmin,
    profile?.daily_streak,
    profile?.best_daily_streak,
    profile?.last_daily_date,
  ]);

  // Lazy post-run answer bank fetch: strictly triggered ONLY after Round 7 completes and player expands answers
  const handleLoadFullAnswers = useCallback(async () => {
    const editionDate = todayData?.puzzle?.puzzle_date;
    if (!editionDate || fullAnswerBankByRound || loadingAnswers) return;
    setLoadingAnswers(true);
    setAnswersError(null);
    try {
      const { data: packed } = await fetchWithSWR<{
        editionDate: string;
        puzzleId: string;
        rounds: CompactRoundAnswerBank[];
      }>(
        `trillion:answers:${editionDate}`,
        async () => {
          const res = await fetch(`/api/daily/answers?date=${encodeURIComponent(editionDate)}`);
          const json = (await res.json()) as {
            editionDate?: string;
            puzzleId?: string;
            rounds?: CompactRoundAnswerBank[];
            error?: string;
          };
          if (!res.ok || !Array.isArray(json.rounds)) {
            throw new Error(json.error || 'Unable to load answer bank.');
          }
          return {
            editionDate: json.editionDate || editionDate,
            puzzleId: json.puzzleId || '',
            rounds: json.rounds,
          };
        },
        { ttlMs: 86_400_000 }
      );
      const unpacked = unpackCompactAnswerBank(packed.rounds);
      setFullAnswerBankByRound(unpacked);
      setSampleTopByRound(unpacked.map((r) => r.sampleTopAnswers));
    } catch (err) {
      setAnswersError(
        err instanceof Error
          ? err.message
          : pick(uiLang, 'Gagal memuat daftar jawaban.', 'Unable to load full answer list.')
      );
    } finally {
      setLoadingAnswers(false);
    }
  }, [todayData?.puzzle?.puzzle_date, fullAnswerBankByRound, loadingAnswers, uiLang]);

  useEffect(() => {
    void loadToday();
  }, [loadToday, status]);

  const activePuzzle: DailyPuzzlePublic | null = todayData?.puzzle ?? null;
  const activePrompts: DailyPromptPublic[] = activePuzzle?.prompts ?? [];
  const activeTheme = activePuzzle
    ? uiLang === 'id'
      ? activePuzzle.theme_id
      : activePuzzle.theme_en
    : '';
  const activeSubtitle = activePuzzle
    ? uiLang === 'id'
      ? activePuzzle.subtitle_id
      : activePuzzle.subtitle_en
    : '';

  const currentPrompt = activePrompts[roundIdx] ?? null;
  const totalScore = rounds.reduce((s, r) => s + r.points, 0);

  // Submit guess (or timeout/skip) strictly to server — wrong guesses keep the 25s clock running
  const submitRound = useCallback(
    async (text: string, opts?: { timedOut?: boolean; skipped?: boolean }) => {
      const timedOut = Boolean(opts?.timedOut);
      const skipped = Boolean(opts?.skipped);

      if (roundFinalizedRef.current) return;
      if (!timedOut && !skipped && checkingGuessRef.current) return;
      if (!todayData?.puzzle?.id) return;

      if (timedOut || skipped) {
        roundFinalizedRef.current = true;
      }

      checkingGuessRef.current = true;
      setCheckingGuess(true);
      setSubmitErr(null);

      const submitStart = Date.now();
      const elapsed = Math.min(
        DAILY_ANSWER_SECONDS * 1000,
        Math.max(0, submitStart - answerStartMsRef.current)
      );

      try {
        const res = await fetch('/api/daily/guess', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            puzzleId: todayData.puzzle.id,
            roundIndex: roundIdx,
            answerText: text,
            timedOut,
            skipped,
            timeMs: elapsed,
            wrongAttempts: wrongAttemptsRef.current,
          }),
        });

        const json = (await res.json()) as {
          accepted?: boolean;
          canRetry?: boolean;
          wrongAttempts?: number;
          messageEn?: string;
          messageId?: string;
          error?: string;
          roundResult?: DailyRoundResult;
          run?: DailyRunRow;
          streak?: TodayPayload['streak'] | null;
          leaderboard?: DailyLeaderboardEntry[] | null;
          sampleTopAnswersByRound?: string[][] | null;
          fullAnswerBankByRound?: DailyAnswerBankPrompt[] | null;
        };

        // Krillion Try-Again Loop: wrong guess keeps clock ticking and re-focuses input immediately
        if (json.accepted === false) {
          checkingGuessRef.current = false;
          setCheckingGuess(false);

          const nextWrong =
            typeof json.wrongAttempts === 'number'
              ? json.wrongAttempts
              : wrongAttemptsRef.current + 1;
          wrongAttemptsRef.current = nextWrong;
          setWrongAttempts(nextWrong);

          const msg =
            uiLang === 'id'
              ? json.messageId || 'Belum cocok. Coba jawaban lain.'
              : json.messageEn || 'Not accepted. Try another answer.';
          setRetryNotice(msg);
          setShakeNonce((n) => n + 1);
          playTryAgainBuzz();

          setAnswerInput('');
          window.requestAnimationFrame(() => inputRef.current?.focus());
          return;
        }

        if (!res.ok || !json.roundResult) {
          throw new Error(json.error || t(uiLang, 'error_generic'));
        }

        roundFinalizedRef.current = true;
        const rev = json.roundResult;

        if (!timedOut && !skipped && rev.tier > 0) {
          // Lock the input cleanly in place for a crisp ~150ms beat before reveal
          setPhase('revealing');
          playLockIn();
          const holdMs = computeRemainingHoldMs(
            Date.now() - submitStart,
            DAILY_SUBMIT_HOLD_MS,
            prefersReducedMotion()
          );
          if (holdMs > 0) {
            await new Promise((r) => window.setTimeout(r, holdMs));
          }
        }

        checkingGuessRef.current = false;
        setCheckingGuess(false);

        setLastReveal(rev);
        setRounds((prev) => {
          const next = [...prev];
          next[roundIdx] = rev;
          // Persist guest runs in sessionStorage keyed by editionDate
          if (!json.run && todayData?.puzzle) {
            const done = roundIdx + 1 >= DAILY_ROUNDS_COUNT;
            if (done) setGuestCompletedLocal(true);
            writeGuestDailyState({
              puzzleId: todayData.puzzle.id,
              editionDate: todayData.puzzle.puzzle_date,
              rounds: next,
              completed: done,
              sampleTopByRound: json.sampleTopAnswersByRound ?? sampleTopByRound,
              fullAnswerBankByRound: json.fullAnswerBankByRound ?? fullAnswerBankByRound,
            });
          }
          return next;
        });

        if (json.sampleTopAnswersByRound) {
          setSampleTopByRound(json.sampleTopAnswersByRound);
        }
        if (json.fullAnswerBankByRound) {
          setFullAnswerBankByRound(json.fullAnswerBankByRound);
        }

        if (json.run || json.streak || json.leaderboard) {
          setTodayData((prev) =>
            prev
              ? {
                  ...prev,
                  run: json.run ?? prev.run,
                  streak: json.streak ?? prev.streak,
                  leaderboard: json.leaderboard ?? prev.leaderboard,
                }
              : prev
          );
          if (json.run?.completed) {
            void refreshProfile();
          }
        }

        setPhase('revealed');
      } catch (err) {
        roundFinalizedRef.current = false;
        checkingGuessRef.current = false;
        setCheckingGuess(false);
        setSubmitErr(err instanceof Error ? err.message : t(uiLang, 'error_generic'));
        window.requestAnimationFrame(() => inputRef.current?.focus());
      }
    },
    [todayData?.puzzle?.id, roundIdx, uiLang, refreshProfile]
  );

  // 3-Second Preview Beat timer -> stamps server clock & opens 25s input
  useEffect(() => {
    if (phase !== 'preview') return;

    setPreviewSec(DAILY_PREVIEW_SECONDS);
    playPreviewTick(3);
    let step = DAILY_PREVIEW_SECONDS;

    const timer = window.setInterval(() => {
      step -= 1;
      if (step >= 1) {
        setPreviewSec(step);
        playPreviewTick(step as 3 | 2 | 1);
      } else {
        window.clearInterval(timer);
        roundFinalizedRef.current = false;
        checkingGuessRef.current = false;
        wrongAttemptsRef.current = 0;
        lastUrgentSecRef.current = 99;
        setCheckingGuess(false);
        setWrongAttempts(0);
        setRetryNotice(null);
        setShakeNonce(0);
        setSubmitErr(null);
        setAnswerInput('');
        setTimeLeftMs(DAILY_ANSWER_SECONDS * 1000);
        answerStartMsRef.current = Date.now();
        setPhase('answering');

        if (todayData?.puzzle?.id) {
          void fetch('/api/daily/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              puzzleId: todayData.puzzle.id,
              roundIndex: roundIdx,
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((json: { roundStartedAt?: string } | null) => {
              if (json?.roundStartedAt) {
                const srvStart = new Date(json.roundStartedAt).getTime();
                if (Number.isFinite(srvStart) && srvStart < answerStartMsRef.current - 1500) {
                  answerStartMsRef.current = srvStart;
                }
              }
            })
            .catch(() => {});
        }
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [phase, roundIdx, todayData?.puzzle?.id]);

  // Auto-focus answer input as soon as answering begins
  useEffect(() => {
    if (phase === 'answering') {
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [phase]);

  // Continuous 25-Second Answer Clock with urgent ticks at <= 5s and automatic timeout finalize
  useEffect(() => {
    if (phase !== 'answering') return;

    const tick = window.setInterval(() => {
      if (roundFinalizedRef.current) return;
      const elapsed = Date.now() - answerStartMsRef.current;
      const left = Math.max(0, DAILY_ANSWER_SECONDS * 1000 - elapsed);
      setTimeLeftMs(left);

      const secLeft = Math.ceil(left / 1000);
      if (secLeft <= 5 && secLeft >= 1 && secLeft !== lastUrgentSecRef.current) {
        lastUrgentSecRef.current = secLeft;
        playUrgentTick();
      }

      if (left <= 0) {
        window.clearInterval(tick);
        void submitRound('', { timedOut: true });
      }
    }, 80);

    return () => window.clearInterval(tick);
  }, [phase, submitRound]);

  // Enter on Revealed card advances cleanly
  const handleAdvance = useCallback(() => {
    if (roundIdx + 1 >= DAILY_ROUNDS_COUNT) {
      setPhase('summary');
    } else {
      setLastReveal(null);
      setRoundIdx((r) => r + 1);
      setPhase('preview');
    }
  }, [roundIdx]);

  useEffect(() => {
    if (phase !== 'revealed') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAdvance();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, handleAdvance]);

  // Fetch 1 published public related problem from cached catalog when entering the post-run summary screen
  useEffect(() => {
    if (phase !== 'summary' || !activePuzzle) return;
    let cancelled = false;

    const loadRelated = async () => {
      try {
        const { data: cat } = await fetchWithSWR<{
          version: string;
          items: CatalogProblemSummary[];
        }>(
          'problems:catalog',
          async () => {
            const res = await fetch('/api/problems/catalog');
            if (!res.ok) throw new Error('Catalog unavailable');
            return (await res.json()) as { version: string; items: CatalogProblemSummary[] };
          },
          { ttlMs: 300_000 }
        );

        const publicProbs = cat.items ?? [];
        if (publicProbs.length === 0) {
          if (!cancelled) setRelatedProblem(null);
          return;
        }

        const solvedIds = new Set<string>();
        if (user && supabase) {
          const { data: solvedRows } = await supabase
            .from('submissions')
            .select('problem_id')
            .eq('user_id', user.id)
            .eq('verdict', 'AC');
          for (const row of (solvedRows ?? []) as { problem_id: string }[]) {
            solvedIds.add(row.problem_id);
          }
        }

        const targetDomain = normalizePublicDomain(activePrompts[0]?.domain);
        const unsolvedInDomain = publicProbs.find(
          (p) => p.domain === targetDomain && !solvedIds.has(p.id)
        );
        const anyInDomain = publicProbs.find((p) => p.domain === targetDomain);
        const recentUnsolved = publicProbs.find((p) => !solvedIds.has(p.id));
        const chosen = unsolvedInDomain ?? anyInDomain ?? recentUnsolved ?? publicProbs[0] ?? null;
        if (!cancelled) setRelatedProblem(chosen);
      } catch {
        // leave omitted on failure
      }
    };

    void loadRelated();
    return () => {
      cancelled = true;
    };
  }, [phase, supabase, activePuzzle?.id, user?.id]);

  const startDailyRun = () => {
    if (!todayData?.puzzle) return;
    try {
      window.localStorage.setItem(SEEN_RULES_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
    if (todayData.run?.completed || guestCompletedLocal) {
      if (todayData.run?.completed) {
        setRounds(todayData.run.rounds_data ?? []);
      }
      setPhase('summary');
      return;
    }
    const existingRounds = todayData.run?.rounds_data ?? rounds;
    setRounds(existingRounds);
    setRoundIdx(existingRounds.length);
    setLastReveal(null);
    setSampleTopByRound(null);
    setFullAnswerBankByRound(null);
    setSubmitErr(null);
    setRetryNotice(null);
    setWrongAttempts(0);
    wrongAttemptsRef.current = 0;
    setPhase('preview');
  };

  const handleCopyShare = async () => {
    if (!activePuzzle) return;
    const text = buildDailyShareCard({
      puzzleNumber: activePuzzle.puzzle_number,
      theme: activeTheme,
      totalScore,
      streak: todayData?.streak.daily_streak ?? 0,
      rounds,
      uiLang,
    });
    const ok = await copyTextWithFallback(text);
    if (ok) {
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2000);
    }
  };

  const siteUrl = getSiteUrl();
  const challengeUrl = activePuzzle
    ? `${siteUrl}/trillion?challenge=${encodeURIComponent(activePuzzle.puzzle_date)}`
    : `${siteUrl}/trillion`;

  const handleChallengeFriend = async () => {
    if (!activePuzzle) return;
    setChallengeCopyErr(false);
    const summary = buildDailyShareCard({
      puzzleNumber: activePuzzle.puzzle_number,
      theme: activeTheme,
      totalScore,
      streak: todayData?.streak.daily_streak ?? 0,
      rounds,
      uiLang,
    });
    const ok = await copyTextWithFallback(`${summary}\n${challengeUrl}`);
    if (ok) {
      setChallengeCopied(true);
      window.setTimeout(() => setChallengeCopied(false), 2500);
    } else {
      setChallengeCopyErr(true);
    }
  };

  const handleAdminGenerate = async (target: 'today' | 'tomorrow', clearRuns = target === 'today') => {
    setAdminBusy(true);
    setAdminMsg(null);
    try {
      const res = await fetch('/api/daily/admin/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, clearRuns }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        puzzle?: DailyPuzzlePublic;
        puzzleDate?: string;
        modelUsed?: string | null;
        clearedStaleRuns?: number;
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Generation failed.');
      const modelLabel = json.modelUsed ? ` · ${json.modelUsed}` : '';
      const clearedNote =
        typeof json.clearedStaleRuns === 'number' && json.clearedStaleRuns > 0
          ? pick(
              uiLang,
              ` (${json.clearedStaleRuns} sesi lama dihapus)`,
              ` (${json.clearedStaleRuns} stale runs cleared)`
            )
          : '';
      setAdminMsg(
        pick(
          uiLang,
          `Edisi baru diterbitkan (${json.puzzleDate}): ${json.puzzle?.theme_id}${modelLabel}${clearedNote}`,
          `Published fresh edition (${json.puzzleDate}): ${json.puzzle?.theme_en}${modelLabel}${clearedNote}`
        )
      );
      if (target === 'today') {
        invalidateCachePrefix('trillion:');
        setRounds([]);
        setRoundIdx(0);
        setLastReveal(null);
        setSampleTopByRound(null);
        setFullAnswerBankByRound(null);
        setPhase('lobby');
        await loadToday(true);
        void refreshProfile();
      }
    } catch (e) {
      setAdminMsg(e instanceof Error ? e.message : 'Error');
    } finally {
      setAdminBusy(false);
    }
  };

  const toggleSound = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6">
        <JournalTabs className="mb-6" />
        <div className="py-6">
          <Loading />
        </div>
      </div>
    );
  }

  if (loadErr || !todayData) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 px-4 py-6 sm:px-6">
        <JournalTabs className="mb-2" />
        <ErrorNote message={loadErr || t(uiLang, 'error_generic')} />
        <button type="button" onClick={() => void loadToday()} className="btn-gold">
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>{pick(uiLang, 'Coba lagi', 'Retry')}</span>
        </button>
      </div>
    );
  }

  const dailyCompleted = Boolean(todayData.run?.completed || guestCompletedLocal);
  const currentResumeRound = todayData.run?.current_round ?? rounds.length;
  const completedScoreDisplay = todayData.run?.completed
    ? (todayData.run.total_score ?? 0)
    : totalScore;
  const editionNum = todayData.puzzle
    ? String(todayData.puzzle.puzzle_number).padStart(2, '0')
    : '01';
  const formattedDate = formatEditorialDate(todayData.today, uiLang);
  const secDisplay = Math.ceil(timeLeftMs / 1000);
  const timerPct = Math.max(0, Math.min(100, (timeLeftMs / (DAILY_ANSWER_SECONDS * 1000)) * 100));
  const timerColorClass =
    secDisplay <= 5
      ? 'bg-wa'
      : secDisplay <= 10
        ? 'bg-[#D4943A]'
        : 'bg-gold';

  return (
    <div className="mx-auto flex min-h-[calc(100vh-14rem)] max-w-2xl flex-col px-4 py-6 sm:px-6">
      <JournalTabs className="mb-5" />

      {/* ══════════════════════ A. MINIMALIST TOP GAME HEADER ══════════════════════ */}
      <header className="flex items-center justify-between gap-4 border-b border-line pb-4">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => {
              if (phase === 'summary') setPhase('lobby');
            }}
            className="text-left"
          >
            <h1 className="font-serif text-xl font-medium tracking-tight text-fg sm:text-2xl">
              Peak Trillion
            </h1>
          </button>
          <p className="mono mt-0.5 text-[10px] uppercase tracking-[0.14em] text-subtle">
            {pick(uiLang, 'EDISI NO.', 'EDITION NO.')} {editionNum}
            {formattedDate ? ` · ${formattedDate}` : ''}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {todayData.streak.daily_streak > 0 && (
            <span className="mono tabular-nums mr-1 text-[11px] font-medium text-gold">
              {todayData.streak.daily_streak}d {pick(uiLang, 'untai', 'streak')}
            </span>
          )}

          <button
            type="button"
            onClick={() => setModal('leaderboard')}
            title={pick(uiLang, 'Papan Brankas Hari Ini', "Today's Vault Board")}
            aria-label={pick(uiLang, 'Papan Brankas Hari Ini', "Today's Vault Board")}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-fg"
          >
            <Trophy className="h-4 w-4" strokeWidth={1.5} />
          </button>

          <button
            type="button"
            onClick={() => setModal('rules')}
            title={pick(uiLang, 'Cara Bermain', 'How to Play')}
            aria-label={pick(uiLang, 'Cara Bermain', 'How to Play')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-fg"
          >
            <HelpCircle className="h-4 w-4" strokeWidth={1.5} />
          </button>

          <button
            type="button"
            onClick={toggleSound}
            title={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
            aria-label={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-fg"
          >
            {muted ? (
              <VolumeX className="h-4 w-4" strokeWidth={1.5} />
            ) : (
              <Volume2 className="h-4 w-4" strokeWidth={1.5} />
            )}
          </button>
        </div>
      </header>

      {/* ══════════════════════ B. CENTERED LOBBY / TITLE STAGE ══════════════════════ */}
      {phase === 'lobby' && (
        <main className="flex flex-1 flex-col justify-center py-10 sm:py-14">
          {todayData.puzzle ? (
            <div className="mx-auto w-full max-w-xl text-center">
              <div className="flex justify-center">
                <TreasuryHeroIllustration />
              </div>

              <p className="eyebrow mt-6 text-gold">
                {pick(uiLang, 'Pilar Hari Ini', "Today's Pillar")}
              </p>

              <h2 className="mt-2 font-serif text-4xl font-medium tracking-tight text-fg sm:text-5xl">
                {activeTheme}
              </h2>

              <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted">
                {activeSubtitle ||
                  pick(
                    uiLang,
                    'Tujuh kategori ekonomi terbuka, masing-masing berdurasi 25 detik. Temukan jawaban valid paling langka untuk meningkatkan valuasi brankas Anda.',
                    'Seven open-ended economics categories on a 25-second clock. Name rarer valid answers to raise your treasury valuation.'
                  )}
              </p>

              {/* Static 3-Row Untimed Pre-Game Example Block (Expanded on First Visit, Collapsible) */}
              <div className="mx-auto mt-7 max-w-lg rounded-[2px] border border-line bg-panel/60 text-left">
                <button
                  type="button"
                  aria-expanded={exampleOpen}
                  onClick={() => {
                    setExampleOpen((prev) => {
                      const next = !prev;
                      if (!next) {
                        try {
                          window.localStorage.setItem(SEEN_RULES_STORAGE_KEY, '1');
                        } catch {
                          // ignore storage errors
                        }
                      }
                      return next;
                    });
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 px-4 py-2.5 text-xs font-medium text-fg transition-colors hover:text-gold"
                >
                  <span className="mono text-[11px] uppercase tracking-[0.12em] text-gold">
                    {pick(uiLang, 'Cara Penilaian', 'How Scoring Works')}
                  </span>
                  <ChevronDown
                    strokeWidth={1.5}
                    className={`h-3.5 w-3.5 text-muted transition-transform ${exampleOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {exampleOpen && (
                  <div className="border-t border-line px-4 py-3 text-xs">
                    <p className="font-medium text-fg">
                      {pick(
                        uiLang,
                        'Contoh soal: Sebutkan sebuah bank sentral',
                        'Example prompt: Name a central bank'
                      )}
                    </p>
                    <div className="mt-2.5 divide-y divide-line/70 border-t border-line/70">
                      <div className="flex items-center justify-between gap-3 py-2">
                        <span className="text-fg">Federal Reserve</span>
                        <span className="mono tabular-nums whitespace-nowrap text-muted">
                          $10M Common
                        </span>
                      </div>
                      <div className="py-2">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-fg">Reserve Bank of Zimbabwe</span>
                          <span className="mono tabular-nums whitespace-nowrap text-gold">
                            $15M Too Clever
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-muted">
                          {pick(
                            uiLang,
                            'Jawaban yang dikira jarang tetapi sering ditebak bernilai lebih rendah dari Uncommon ($30M).',
                            'Answers players assume are obscure but guess often score less than Uncommon ($30M).'
                          )}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-3 py-2">
                        <span className="text-fg">Bank of Botswana</span>
                        <span className="mono tabular-nums whitespace-nowrap font-medium text-ac">
                          $60M Rare
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-6 flex flex-col items-center gap-3">
                <button
                  type="button"
                  onClick={startDailyRun}
                  className="btn-gold min-h-[44px] px-7 py-2.5 text-sm"
                >
                  <span>
                    {dailyCompleted
                      ? pick(
                          uiLang,
                          `Lihat Brankas & Jawaban · $${completedScoreDisplay}M`,
                          `View Vault & Answers · $${completedScoreDisplay}M`
                        )
                      : currentResumeRound > 0
                        ? pick(
                            uiLang,
                            `Lanjutkan Ronde ${currentResumeRound + 1} dari 7`,
                            `Resume Round ${currentResumeRound + 1} of 7`
                          )
                        : pick(uiLang, 'Mulai Ronde 1 (25 dtk)', 'Start 25s Round 1')}
                  </span>
                  <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                </button>

                {status !== 'authed' && (
                  <Link
                    href="/login"
                    className="text-xs text-muted underline-offset-4 transition-colors hover:text-gold hover:underline"
                  >
                    {pick(
                      uiLang,
                      'Masuk dengan Google untuk menyimpan untai harian',
                      'Sign in with Google to record your daily streak'
                    )}
                  </Link>
                )}
              </div>

              {/* Unified Horizontal Rarity Scale (Zero Emojis, Zero 7 Separate Boxes) */}
              <div className="mt-12 border-t border-line pt-6 text-left">
                <div className="mb-3 flex items-center justify-between text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">
                  <span>{pick(uiLang, 'Skala Kelangkaan', 'Rarity Scale')}</span>
                  <span className="mono tabular-nums">
                    {pick(uiLang, 'Maks $700M', 'Max $700M')}
                  </span>
                </div>
                <div className="grid grid-cols-4 divide-x divide-line border-y border-line sm:grid-cols-7">
                  {ALL_TIERS.map((pts) => {
                    const label = getRarityTierLabel(pts);
                    const isPeak = pts === 100;
                    const isTrap = pts === 15;
                    return (
                      <div
                        key={pts}
                        className={`px-1.5 py-2.5 text-center ${
                          isPeak
                            ? 'bg-gold/10'
                            : isTrap
                              ? 'bg-panel/70'
                              : 'bg-transparent'
                        }`}
                      >
                        <div
                          className={`mono tabular-nums text-xs font-medium ${
                            isPeak
                              ? 'text-gold'
                              : pts >= 60
                                ? 'text-ac'
                                : isTrap
                                  ? 'text-gold/80'
                                  : pts === 0
                                    ? 'text-subtle'
                                    : 'text-fg'
                          }`}
                        >
                          {pts}
                        </div>
                        <div className="mt-0.5 text-[10px] leading-tight text-muted">
                          {label}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            /* Honest Unavailable / Retry State */
            <div className="mx-auto max-w-md border-t border-b border-line py-8 text-center">
              <AlertCircle className="mx-auto h-5 w-5 text-gold" strokeWidth={1.5} />
              <h2 className="mt-3 font-serif text-xl font-medium text-fg">
                {pick(
                  uiLang,
                  'Edisi Hari Ini Belum Tersedia',
                  "Today's Edition Is Temporarily Unavailable"
                )}
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                {todayData.errorCode === 'AI_KEY_MISSING'
                  ? pick(
                      uiLang,
                      'Layanan penyusunan edisi harian belum dikonfigurasi pada server.',
                      'The daily edition generator is not yet configured on the server.'
                    )
                  : pick(
                      uiLang,
                      'Edisi hari ini belum selesai disusun. Silakan muat ulang beberapa saat lagi.',
                      "Today's edition could not be prepared right now. Please try again shortly."
                    )}
              </p>
              {todayData.isAdmin && todayData.diagnostic && (
                <pre className="mono mt-4 overflow-x-auto border border-wa/30 bg-wa/5 p-3 text-left text-[11px] text-wa">
                  {todayData.diagnostic}
                </pre>
              )}
              <div className="mt-5">
                <button type="button" onClick={() => void loadToday()} className="btn-gold">
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>{pick(uiLang, 'Muat Ulang', 'Retry')}</span>
                </button>
              </div>
            </div>
          )}
        </main>
      )}

      {/* ══════════════════════ C. ACTIVE GAMEPLAY STAGE (7 ROUNDS) ══════════════════════ */}
      {(phase === 'preview' ||
        phase === 'answering' ||
        phase === 'revealing' ||
        phase === 'revealed') &&
        currentPrompt && (
          <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center py-8">
            {/* Compact Top Status Bar + Razor-Thin 2px Timer/Progress Line */}
            <div className="space-y-2.5">
              <div className="flex items-baseline justify-between text-xs">
                <span className="mono tabular-nums text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
                  {pick(uiLang, 'Ronde', 'Round')} {String(roundIdx + 1).padStart(2, '0')} /{' '}
                  {String(DAILY_ROUNDS_COUNT).padStart(2, '0')}
                </span>

                <div className="flex items-baseline gap-4">
                  {(phase === 'answering' || phase === 'revealing') && (
                    <span
                      className={`mono tabular-nums text-xs font-medium ${
                        phase === 'revealing'
                          ? 'text-subtle'
                          : secDisplay <= 5
                            ? 'text-wa'
                            : secDisplay <= 10
                              ? 'text-gold'
                              : 'text-muted'
                      }`}
                    >
                      {secDisplay}s
                    </span>
                  )}
                  <span className="mono tabular-nums text-sm font-medium text-gold">
                    ${totalScore}M
                  </span>
                </div>
              </div>

              {/* Razor-Thin 2px Editorial Progress / Timer Bar */}
              <div className="h-[2px] w-full overflow-hidden bg-line">
                <div
                  className={`h-full transition-[width] duration-100 ${
                    phase === 'answering'
                      ? timerColorClass
                      : phase === 'revealing'
                        ? 'bg-gold/60'
                        : 'bg-gold/70'
                  }`}
                  style={{
                    width:
                      phase === 'answering' || phase === 'revealing'
                        ? `${timerPct}%`
                        : `${Math.round(((roundIdx + (phase === 'revealed' ? 1 : 0)) / DAILY_ROUNDS_COUNT) * 100)}%`,
                  }}
                />
              </div>

              {/* Quiet 7-Round Ledger Ticks */}
              <div className="grid grid-cols-7 gap-2 pt-1">
                {Array.from({ length: DAILY_ROUNDS_COUNT }, (_, i) => {
                  const r = rounds[i];
                  const isCurr = i === roundIdx;
                  return (
                    <div
                      key={i}
                      className={`mono tabular-nums border-t pt-1 text-center text-[10px] ${
                        r
                          ? r.tier === 100
                            ? 'border-gold text-gold'
                            : r.tier > 0
                              ? 'border-ac/70 text-ac'
                              : 'border-wa/60 text-wa'
                          : isCurr
                            ? 'border-fg text-fg'
                            : 'border-line text-subtle'
                      }`}
                    >
                      {r ? `+${r.points}` : String(i + 1).padStart(2, '0')}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Category Prompt */}
            <div className="mt-10">
              <p className="eyebrow">{domainLabel(uiLang, currentPrompt.domain)}</p>
              <h2 className="mt-2 font-serif text-2xl font-medium leading-snug tracking-tight text-fg sm:text-3xl">
                {uiLang === 'id' ? currentPrompt.promptId : currentPrompt.promptEn}
              </h2>
              <p className="mt-2 text-xs text-muted">
                {uiLang === 'id' ? currentPrompt.hintId : currentPrompt.hintEn}
              </p>
            </div>

            {/* ── PREVIEW PHASE (3-2-1 Beat) ── */}
            {phase === 'preview' && (
              <div className="mt-10 border-t border-b border-line py-10 text-center">
                <div className="eyebrow">
                  {pick(uiLang, 'Baca Kategori', 'Read the Category')}
                </div>
                <div className="mono tabular-nums mt-3 font-serif text-5xl font-medium text-gold">
                  {previewSec}
                </div>
              </div>
            )}

            {/* ── ANSWERING & BRIEF LOCKED HOLD BEAT (~500ms) ── */}
            {(phase === 'answering' || phase === 'revealing') && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!answerInput.trim() || checkingGuess || phase === 'revealing') return;
                  void submitRound(answerInput);
                }}
                className="mt-8 space-y-3"
              >
                {submitErr && <ErrorNote message={submitErr} />}

                <div
                  key={shakeNonce}
                  className={`flex flex-col gap-2.5 sm:flex-row ${
                    shakeNonce > 0 && phase === 'answering' ? 'pkc-input-nudge' : ''
                  }`}
                >
                  <input
                    ref={inputRef}
                    type="text"
                    maxLength={120}
                    autoComplete="off"
                    disabled={checkingGuess || phase === 'revealing'}
                    value={answerInput}
                    onChange={(e) => {
                      setAnswerInput(e.target.value);
                      if (retryNotice) setRetryNotice(null);
                    }}
                    placeholder={pick(
                      uiLang,
                      'Ketik jawaban dalam Bahasa Indonesia atau English…',
                      'Type an answer in English or Bahasa Indonesia…'
                    )}
                    className={`input flex-1 px-4 py-3 text-base transition-colors ${
                      phase === 'revealing'
                        ? 'border-gold bg-panel/80 text-fg opacity-95'
                        : retryNotice
                          ? 'border-wa'
                          : checkingGuess
                            ? 'opacity-75'
                            : ''
                    }`}
                  />
                  <button
                    type="submit"
                    disabled={!answerInput.trim() || checkingGuess || phase === 'revealing'}
                    className="btn-gold px-6 py-3 text-sm"
                  >
                    <span>
                      {phase === 'revealing'
                        ? pick(uiLang, 'Terkunci', 'Locked')
                        : checkingGuess
                          ? pick(uiLang, 'Memeriksa…', 'Checking…')
                          : pick(uiLang, 'Kunci', 'Lock In')}
                    </span>
                  </button>
                </div>

                {/* Inline Status + Subtle Text-Only Skip Control */}
                <div className="flex min-h-[24px] items-center justify-between gap-3 pt-1">
                  <div role="status" aria-live="polite" className="text-xs">
                    {phase === 'revealing' ? (
                      <span className="text-gold">
                        {pick(uiLang, 'Jawaban terkunci.', 'Answer locked in.')}
                      </span>
                    ) : retryNotice ? (
                      <span className="font-medium text-wa">
                        {retryNotice}
                        {wrongAttempts > 1 ? ` (${wrongAttempts})` : ''}
                      </span>
                    ) : (
                      <span className="text-subtle">
                        {pick(
                          uiLang,
                          'Jawaban salah tidak mengakhiri ronde.',
                          'Wrong guesses do not end the round.'
                        )}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={checkingGuess || phase === 'revealing'}
                    onClick={() => void submitRound('', { skipped: true })}
                    className="text-xs font-medium text-muted transition-colors hover:text-fg disabled:opacity-40"
                  >
                    {pick(uiLang, 'Lewati ronde', 'Skip')}
                  </button>
                </div>
              </form>
            )}

            {/* ── REVEALED PHASE (1px Burnished Gold Scale Marker + Clean Result) ── */}
            {phase === 'revealed' && lastReveal && (
              <RarityScaleReveal
                key={`${roundIdx}-${lastReveal.matchedCanonical ?? 'miss'}`}
                reveal={lastReveal}
                uiLang={uiLang}
                isFinalRound={roundIdx + 1 >= DAILY_ROUNDS_COUNT}
                onSettled={(tier) => playTierChime(tier)}
                onAdvance={handleAdvance}
              />
            )}
          </main>
        )}

      {/* ══════════════════════ D. END-OF-RUN SCORECARD & FULL ANSWER EXPLORER ══════════════════════ */}
      {phase === 'summary' && (
        <main className="py-8">
          <section className="text-center">
            <p className="eyebrow text-gold">
              {pick(uiLang, 'Valuasi Brankas Akhir', 'Final Treasury Valuation')}
            </p>
            <div className="mt-2 flex items-baseline justify-center gap-2">
              <span className="font-serif text-5xl font-medium tracking-tight text-gold sm:text-6xl">
                ${totalScore}M
              </span>
              <span className="mono tabular-nums text-sm text-muted">
                / ${DAILY_MAX_SCORE}M
              </span>
            </div>
            <p className="mt-2 font-serif text-lg text-fg">{activeTheme}</p>

            {/* Clean geometric share strip preview */}
            <div className="mono mt-3 text-sm tracking-[0.3em] text-gold/90">
              {rounds.map((r) => DAILY_TIER_META[r.tier]?.emoji ?? '□').join(' ')}
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void handleCopyShare()}
                className="btn-gold"
              >
                {copiedShare ? (
                  <>
                    <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>{pick(uiLang, 'Tersalin', 'Copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{pick(uiLang, 'Salin Hasil', 'Copy Results')}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setModal('leaderboard')}
                className="btn-ghost"
              >
                <span>{pick(uiLang, 'Papan Brankas', 'Vault Board')}</span>
              </button>

              <Link href="/problems" className="btn-ghost">
                <span>{t(uiLang, 'browse_problems')}</span>
              </Link>
            </div>

            {status !== 'authed' && (
              <div className="mx-auto mt-6 flex max-w-lg flex-col items-center justify-between gap-3 rounded-[2px] border border-line border-l-2 border-l-gold bg-panel px-4 py-3 text-left text-xs sm:flex-row">
                <p className="leading-relaxed text-fg">
                  {pick(
                    uiLang,
                    'Masuk untuk menyimpan Casual Elo dan streak harian.',
                    'Sign in to record your Casual Elo and daily streak.'
                  )}
                </p>
                <div className="shrink-0">
                  <GoogleButton next="/daily" />
                </div>
              </div>
            )}
          </section>

          {/* 7-Round Broadsheet Ledger & Full Answer Explorer (Lazy On-Demand Fetch) */}
          <PostRunAnswerExplorer
            prompts={activePrompts}
            rounds={rounds}
            answerBankByRound={fullAnswerBankByRound}
            sampleTopByRound={sampleTopByRound}
            totalAnswersByRound={todayData.totalAnswersByRound}
            loadingAnswers={loadingAnswers}
            answersError={answersError}
            onRequestFullBank={handleLoadFullAnswers}
            uiLang={uiLang}
          />

          {/* Post-Run Return Actions: Challenge a Friend & Practice Related Problem */}
          <section className="mt-8 space-y-4 border-t border-line pt-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="eyebrow text-gold">
                  {pick(uiLang, 'Langkah Berikutnya', 'Keep Momentum')}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {pick(
                    uiLang,
                    'Bagikan skor harian Anda atau lanjutkan latihan soal arsip di bidang terkait.',
                    'Share today’s score with a friend or sharpen this topic with an archive problem.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleChallengeFriend()}
                className="btn-gold min-h-[44px] shrink-0"
              >
                {challengeCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>{pick(uiLang, 'Tautan Disalin', 'Link Copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{pick(uiLang, 'Tantang Teman', 'Challenge a Friend')}</span>
                  </>
                )}
              </button>
            </div>

            {challengeCopyErr && (
              <div
                role="alert"
                className="rounded-[2px] border border-wa/40 bg-wa/10 px-3 py-2 text-xs text-wa"
              >
                <p>
                  {pick(
                    uiLang,
                    'Gagal menyalin. Bagikan tautan secara manual.',
                    'Copy failed. Share this link manually.'
                  )}
                </p>
                <p className="mono mt-1 break-all text-[11px] text-fg">{challengeUrl}</p>
              </div>
            )}

            {relatedProblem && (
              <Link
                href={`/problems/${encodeURIComponent(relatedProblem.code)}`}
                className="flex min-h-[44px] flex-wrap items-center justify-between gap-3 rounded-[2px] border border-line bg-panel px-4 py-3.5 transition-colors hover:border-gold/60"
              >
                <div className="min-w-0 flex-1">
                  <p className="mono text-[10px] font-medium uppercase tracking-[0.12em] text-gold">
                    {pick(uiLang, 'Latih Soal Terkait', 'Practice Related Problem')}
                  </p>
                  <p className="mt-1 truncate text-sm font-medium text-fg">
                    <span className="mono mr-2 text-xs text-muted">{relatedProblem.code}</span>
                    {uiLang === 'id'
                      ? relatedProblem.title_id || relatedProblem.title_en || relatedProblem.code
                      : relatedProblem.title_en || relatedProblem.title_id || relatedProblem.code}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="mono tabular-nums text-xs text-muted">
                    Rating {relatedProblem.rating}
                  </span>
                  <ArrowRight className="h-4 w-4 text-gold" strokeWidth={1.75} />
                </div>
              </Link>
            )}
          </section>
        </main>
      )}

      {/* ══════════════════════ E. DISCREET COLLAPSIBLE ADMIN FOOTER ══════════════════════ */}
      {todayData.isAdmin && (
        <div className="mt-auto border-t border-line/70 pt-4">
          <button
            type="button"
            aria-expanded={adminOpen}
            onClick={() => setAdminOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.1em] text-subtle transition-colors hover:text-muted"
          >
            <span>{pick(uiLang, 'Kontrol Admin', 'Admin Controls')}</span>
            <ChevronDown
              strokeWidth={1.5}
              className={`h-3 w-3 transition-transform ${adminOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {adminOpen && (
            <div className="mt-3 space-y-2.5 pb-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={adminBusy}
                  onClick={() => void handleAdminGenerate('today', true)}
                  className="btn-ghost"
                >
                  <RefreshCw
                    strokeWidth={1.5}
                    className={`h-3.5 w-3.5 ${adminBusy ? 'animate-spin' : ''}`}
                  />
                  <span>
                    {pick(uiLang, 'Reset & Regenerate Hari Ini', 'Reset & Regenerate Today')}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={adminBusy}
                  onClick={() => void handleAdminGenerate('tomorrow', false)}
                  className="btn-ghost"
                >
                  <span>
                    {pick(uiLang, 'Siapkan Edisi Besok', 'Pre-Generate Tomorrow')}
                  </span>
                </button>
              </div>
              {adminMsg && <p className="text-xs text-gold">{adminMsg}</p>}
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════ MODALS: TODAY'S VAULT BOARD & HOW TO PLAY ══════════════════════ */}
      {modal !== 'none' && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setModal('none')}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[2px] border border-line-strong bg-panel p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 className="font-serif text-lg font-medium text-fg">
                {modal === 'leaderboard'
                  ? pick(uiLang, 'Papan Brankas Hari Ini', "Today's Vault Board")
                  : pick(uiLang, 'Cara Bermain Peak Trillion', 'How to Play Peak Trillion')}
              </h2>
              <button
                type="button"
                onClick={() => setModal('none')}
                aria-label={pick(uiLang, 'Tutup', 'Close')}
                className="text-muted transition-colors hover:text-fg"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            {modal === 'leaderboard' ? (
              <div className="mt-3">
                <p className="mono mb-3 text-[10px] uppercase tracking-[0.12em] text-subtle">
                  {pick(uiLang, 'EDISI NO.', 'EDITION NO.')} {editionNum} · {formattedDate}
                </p>
                {todayData.leaderboard.length === 0 ? (
                  <EmptyState>
                    {pick(
                      uiLang,
                      'Belum ada peserta yang menyelesaikan edisi hari ini.',
                      "No completed runs for today's edition yet."
                    )}
                  </EmptyState>
                ) : (
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th className="w-8">#</th>
                        <th>{t(uiLang, 'col_user')}</th>
                        <th className="text-right">Vault</th>
                      </tr>
                    </thead>
                    <tbody>
                      {todayData.leaderboard.map((row, idx) => (
                        <tr key={row.user_id}>
                          <td
                            className={`mono tabular-nums text-xs ${
                              idx === 0 ? 'font-semibold text-gold' : 'text-subtle'
                            }`}
                          >
                            {idx + 1}
                          </td>
                          <td>
                            <HandleBadge handle={row.handle} rating={row.rating} />
                          </td>
                          <td className="mono tabular-nums text-right text-xs font-medium text-gold">
                            ${row.total_score}M
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ) : (
              <ol className="mt-4 space-y-3.5 text-sm leading-relaxed text-muted">
                <li className="flex gap-3">
                  <span className="mono text-xs text-gold">01</span>
                  <span>
                    {pick(
                      uiLang,
                      'Setiap edisi harian terdiri dari tujuh kategori ekonomi dengan waktu 25 detik per ronde. Anda dapat menjawab dalam Bahasa Indonesia maupun English; salah ketik ringan dikoreksi otomatis di server.',
                      'Each daily edition presents seven economics categories on a 25-second clock. Answers are accepted in English or Bahasa Indonesia, with minor typos corrected server-side.'
                    )}
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="mono text-xs text-gold">02</span>
                  <span>
                    {pick(
                      uiLang,
                      'Jawaban yang belum cocok tidak menghentikan ronde. Selama waktu tersisa, Anda dapat terus mencoba hingga jawaban diterima atau memilih untuk melewati ronde.',
                      'Unrecognized answers do not end the round. Keep trying while time remains until a valid answer lands, or skip to move on.'
                    )}
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="mono text-xs text-gold">03</span>
                  <span>
                    {pick(
                      uiLang,
                      'Semakin langka jawaban valid Anda, semakin tinggi nilainya: +10 (Common), +15 (Too Clever), +30 (Uncommon), +60 (Rare), +85 (Deep Cut), hingga +100 (One in a Trillion, hanya satu jawaban per ronde). Daftar lengkap seluruh jawaban terbuka setelah ronde ketujuh.',
                      'Rarer valid answers score higher: +10 (Common), +15 (Too Clever), +30 (Uncommon), +60 (Rare), +85 (Deep Cut), up to +100 (One in a Trillion, strictly one answer per round). The full tiered answer list unlocks once round seven concludes.'
                    )}
                  </span>
                </li>
              </ol>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
