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
  Loader2,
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
} from '@/lib/daily-matcher';
import {
  playLockIn,
  playPreviewTick,
  playRevealRiser,
  playTierChime,
  playTryAgainBuzz,
  playUrgentTick,
} from '@/lib/daily-sound-fx';
import { domainLabel, pick, t } from '@/lib/i18n/dictionary';
import { isSoundMuted, setSoundMuted, subscribeSoundPref } from '@/lib/sound-fx';
import type {
  DailyAnswerBankPrompt,
  DailyLeaderboardEntry,
  DailyPromptPublic,
  DailyPuzzlePublic,
  DailyRoundResult,
  DailyRunRow,
  DailyTierPoints,
} from '@/lib/types';
import { TreasuryHeroIllustration } from '@/components/daily/DailyArtwork';
import { PostRunAnswerExplorer } from '@/components/daily/PostRunAnswerExplorer';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { EmptyState, ErrorNote, Loading } from '@/components/ui/Primitives';

type GamePhase = 'lobby' | 'preview' | 'answering' | 'revealing' | 'revealed' | 'summary';
type ActiveModal = 'none' | 'leaderboard' | 'rules';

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
  sampleTopAnswersByRound: string[][] | null;
  fullAnswerBankByRound: DailyAnswerBankPrompt[] | null;
  error?: string;
  errorCode?: string;
  diagnostic?: string;
}

const ALL_TIERS: DailyTierPoints[] = [0, 10, 15, 30, 60, 85, 100];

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
  const { status, uiLang, refreshProfile } = useAuth();

  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [todayData, setTodayData] = useState<TodayPayload | null>(null);

  // Active daily run state
  const [phase, setPhase] = useState<GamePhase>('lobby');
  const [modal, setModal] = useState<ActiveModal>('none');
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
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);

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

  const loadToday = useCallback(async () => {
    setLoading(true);
    setLoadErr(null);
    try {
      const res = await fetch('/api/daily/today', { cache: 'no-store' });
      const json = (await res.json()) as TodayPayload;
      if (!res.ok || !json.puzzle) {
        setTodayData({
          today: json.today || '',
          puzzle: null,
          run: null,
          streak: json.streak ?? { daily_streak: 0, best_daily_streak: 0, last_daily_date: null },
          isAdmin: Boolean(json.isAdmin),
          aiConfigured: Boolean(json.aiConfigured),
          leaderboard: [],
          sampleTopAnswersByRound: null,
          fullAnswerBankByRound: null,
          error: json.error || 'Today’s edition is temporarily unavailable.',
          errorCode: json.errorCode,
          diagnostic: json.diagnostic,
        });
        return;
      }

      setTodayData(json);
      if (json.run?.completed) {
        setRounds(json.run.rounds_data ?? []);
        setSampleTopByRound(json.sampleTopAnswersByRound ?? null);
        setFullAnswerBankByRound(json.fullAnswerBankByRound ?? null);
      } else if (json.run && json.run.rounds_data?.length > 0) {
        setRounds(json.run.rounds_data);
        setRoundIdx(json.run.current_round);
        setFullAnswerBankByRound(null);
      }
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : t(uiLang, 'error_generic'));
    } finally {
      setLoading(false);
    }
  }, [uiLang]);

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

      const elapsed = Math.min(
        DAILY_ANSWER_SECONDS * 1000,
        Math.max(0, Date.now() - answerStartMsRef.current)
      );

      try {
        const res = await fetch('/api/daily/submit', {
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
        checkingGuessRef.current = false;
        setCheckingGuess(false);

        const rev = json.roundResult;

        if (rev.tier > 0) {
          playLockIn();
          playRevealRiser();
          setPhase('revealing');
          await new Promise((r) => window.setTimeout(r, 350));
        }

        setLastReveal(rev);
        setRounds((prev) => {
          const next = [...prev];
          next[roundIdx] = rev;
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
                  sampleTopAnswersByRound:
                    json.sampleTopAnswersByRound ?? prev.sampleTopAnswersByRound,
                  fullAnswerBankByRound:
                    json.fullAnswerBankByRound ?? prev.fullAnswerBankByRound,
                }
              : prev
          );
          if (json.run?.completed) {
            void refreshProfile();
          }
        }

        playTierChime(rev.tier);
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

  const startDailyRun = () => {
    if (!todayData?.puzzle) return;
    if (todayData.run?.completed) {
      setRounds(todayData.run.rounds_data ?? []);
      setSampleTopByRound(todayData.sampleTopAnswersByRound ?? null);
      setFullAnswerBankByRound(todayData.fullAnswerBankByRound ?? null);
      setPhase('summary');
      return;
    }
    const existingRounds = todayData.run?.rounds_data ?? [];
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
    try {
      await navigator.clipboard.writeText(text);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      // ignore clipboard errors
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
        setRounds([]);
        setRoundIdx(0);
        setLastReveal(null);
        setSampleTopByRound(null);
        setFullAnswerBankByRound(null);
        setPhase('lobby');
        await loadToday();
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
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <Loading />
      </div>
    );
  }

  if (loadErr || !todayData) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 px-4 py-12 sm:px-6">
        <ErrorNote message={loadErr || t(uiLang, 'error_generic')} />
        <button type="button" onClick={() => void loadToday()} className="btn-gold">
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>{pick(uiLang, 'Coba lagi', 'Retry')}</span>
        </button>
      </div>
    );
  }

  const dailyCompleted = Boolean(todayData.run?.completed);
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

              <div className="mt-8 flex flex-col items-center gap-3">
                <button
                  type="button"
                  onClick={startDailyRun}
                  className="btn-gold px-7 py-2.5 text-sm"
                >
                  <span>
                    {dailyCompleted
                      ? pick(
                          uiLang,
                          `Lihat Brankas & Jawaban · $${todayData.run?.total_score ?? 0}M`,
                          `View Vault & Answers · $${todayData.run?.total_score ?? 0}M`
                        )
                      : todayData.run && todayData.run.current_round > 0
                        ? pick(
                            uiLang,
                            `Lanjutkan Ronde ${todayData.run.current_round + 1} dari 7`,
                            `Resume Round ${todayData.run.current_round + 1} of 7`
                          )
                        : pick(uiLang, 'Mainkan Edisi Hari Ini', "Play Today's Edition")}
                  </span>
                  <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                </button>

                {status !== 'authed' && (
                  <Link
                    href="/login"
                    className="text-xs text-muted underline-offset-4 transition-colors hover:text-gold hover:underline"
                  >
                    {pick(uiLang, 'Masuk dengan Google untuk menyimpan untai harian', 'Sign in with Google to record your daily streak')}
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
                    const meta = DAILY_TIER_META[pts];
                    const isPeak = pts === 100;
                    const isTrap = pts === 15;
                    return (
                      <div
                        key={pts}
                        className={`px-2 py-2.5 text-center ${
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
                        <div className="mt-0.5 truncate text-[10px] text-muted">
                          {uiLang === 'id' ? meta.shortId : meta.shortEn}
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
                  {phase === 'answering' && (
                    <span
                      className={`mono tabular-nums text-xs font-medium ${
                        secDisplay <= 5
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
                    phase === 'answering' ? timerColorClass : 'bg-gold/70'
                  }`}
                  style={{
                    width:
                      phase === 'answering'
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

            {/* ── ANSWERING PHASE (Continuous 25s Clock + Krillion Try-Again Loop) ── */}
            {phase === 'answering' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!answerInput.trim() || checkingGuess) return;
                  void submitRound(answerInput);
                }}
                className="mt-8 space-y-3"
              >
                {submitErr && <ErrorNote message={submitErr} />}

                <div
                  key={shakeNonce}
                  className={`flex flex-col gap-2.5 sm:flex-row ${
                    shakeNonce > 0 ? 'pkc-input-shake' : ''
                  }`}
                >
                  <input
                    ref={inputRef}
                    type="text"
                    maxLength={120}
                    autoComplete="off"
                    value={answerInput}
                    onChange={(e) => setAnswerInput(e.target.value)}
                    placeholder={pick(
                      uiLang,
                      'Ketik jawaban dalam Bahasa Indonesia atau English…',
                      'Type an answer in English or Bahasa Indonesia…'
                    )}
                    className="input flex-1 px-4 py-3 text-base"
                  />
                  <button
                    type="submit"
                    disabled={!answerInput.trim() || checkingGuess}
                    className="btn-gold px-6 py-3 text-sm"
                  >
                    {checkingGuess ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                        <span>{pick(uiLang, 'Memeriksa', 'Checking')}</span>
                      </>
                    ) : (
                      <span>{pick(uiLang, 'Kunci', 'Lock In')}</span>
                    )}
                  </button>
                </div>

                {/* Inline Status + Subtle Text-Only Skip Control */}
                <div className="flex min-h-[24px] items-center justify-between gap-3 pt-1">
                  <div role="status" aria-live="polite" className="text-xs">
                    {retryNotice ? (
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
                    disabled={checkingGuess}
                    onClick={() => void submitRound('', { skipped: true })}
                    className="text-xs font-medium text-muted transition-colors hover:text-fg disabled:opacity-40"
                  >
                    {pick(uiLang, 'Lewati ronde', 'Skip')}
                  </button>
                </div>
              </form>
            )}

            {/* ── REVEALING PHASE (350ms Minimalist Beat) ── */}
            {phase === 'revealing' && (
              <div className="mt-10 border-t border-b border-line py-10 text-center">
                <p className="eyebrow text-gold">
                  {pick(uiLang, 'Mencatat Valuasi', 'Recording Valuation')}
                </p>
              </div>
            )}

            {/* ── REVEALED PHASE (Crisp Typographic Editorial Stamp) ── */}
            {phase === 'revealed' && lastReveal && (
              <div
                className={`pkc-vault-stamp mt-8 border-t border-b py-6 ${
                  lastReveal.tier === 100
                    ? 'pkc-trillion-burst border-gold/60 px-4'
                    : lastReveal.tier === 15
                      ? 'pkc-too-clever-wobble border-gold/45'
                      : 'border-line-strong'
                }`}
              >
                <div className="flex items-baseline justify-between gap-4">
                  <span
                    className={`mono text-xs font-medium uppercase tracking-[0.14em] ${
                      lastReveal.tier === 100
                        ? 'text-gold'
                        : lastReveal.tier >= 60
                          ? 'text-ac'
                          : lastReveal.tier === 15
                            ? 'text-gold/85'
                            : lastReveal.tier > 0
                              ? 'text-fg'
                              : 'text-wa'
                    }`}
                  >
                    +{lastReveal.points} ·{' '}
                    {uiLang === 'id'
                      ? DAILY_TIER_META[lastReveal.tier].labelId
                      : DAILY_TIER_META[lastReveal.tier].labelEn}
                  </span>

                  <span className="mono tabular-nums text-xs text-muted">
                    {lastReveal.points > 0 ? `+$${lastReveal.points}M` : '$0'}
                  </span>
                </div>

                <div className="mt-2 font-serif text-2xl font-medium text-fg">
                  {lastReveal.matchedCanonical ||
                    (lastReveal.skipped
                      ? pick(uiLang, 'Dilewati', 'Skipped')
                      : pick(uiLang, 'Waktu Habis', 'Time Expired'))}
                </div>

                {lastReveal.wasAutocorrected &&
                  lastReveal.matchedCanonical &&
                  lastReveal.answerText && (
                    <p className="mt-1.5 text-xs text-gold">
                      {pick(
                        uiLang,
                        `Dikoreksi otomatis: "${lastReveal.answerText}" → ${lastReveal.matchedCanonical}`,
                        `Autocorrected: "${lastReveal.answerText}" → ${lastReveal.matchedCanonical}`
                      )}
                    </p>
                  )}

                <p className="mt-3 text-sm leading-relaxed text-muted">
                  {uiLang === 'id' ? lastReveal.noteId : lastReveal.noteEn}
                </p>

                <div className="mt-6 flex items-center justify-between gap-3">
                  <span className="text-[11px] text-subtle">
                    {uiLang === 'id'
                      ? DAILY_TIER_META[lastReveal.tier].taglineId
                      : DAILY_TIER_META[lastReveal.tier].taglineEn}
                  </span>
                  <button
                    type="button"
                    onClick={handleAdvance}
                    className="btn-gold shrink-0"
                  >
                    <span>
                      {roundIdx + 1 >= DAILY_ROUNDS_COUNT
                        ? pick(uiLang, 'Ringkasan & Jawaban', 'Summary & Answers')
                        : pick(uiLang, 'Berikutnya', 'Next Prompt')}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              </div>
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
              <p className="mt-4 text-xs text-muted">
                <Link href="/login" className="text-gold underline-offset-4 hover:underline">
                  {pick(uiLang, 'Masuk dengan Google', 'Sign in with Google')}
                </Link>{' '}
                {pick(
                  uiLang,
                  'untuk mencatat skor dan untai harian Anda.',
                  'to record your score and daily streak.'
                )}
              </p>
            )}
          </section>

          {/* 7-Round Broadsheet Ledger & Full Answer Explorer */}
          <PostRunAnswerExplorer
            prompts={activePrompts}
            rounds={rounds}
            answerBankByRound={fullAnswerBankByRound}
            sampleTopByRound={sampleTopByRound}
            uiLang={uiLang}
          />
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
                      'Semakin langka jawaban valid Anda, semakin tinggi nilainya — mulai dari +10 untuk jawaban umum, +15 untuk jebakan Sok Pintar, hingga +100 untuk Satu dari Triliun. Daftar lengkap seluruh jawaban terbuka setelah ronde ketujuh.',
                      'Rarer valid answers score higher: +10 for common picks, +15 for Too Clever traps, up to +100 for One in a Trillion. The full tiered answer list unlocks once round seven concludes.'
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
