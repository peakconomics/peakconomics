'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Copy,
  Flame,
  History,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { PEAK_TRILLION_PILLARS } from '@/lib/daily-ai-schema';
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
import {
  CashStackSvg,
  GoldCoinSvg,
  TreasuryHeroIllustration,
  VaultProgressMeter,
} from '@/components/daily/DailyArtwork';
import { PostRunAnswerExplorer } from '@/components/daily/PostRunAnswerExplorer';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';

type GamePhase = 'lobby' | 'preview' | 'answering' | 'revealing' | 'revealed' | 'summary';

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
  archivePuzzles: DailyPuzzlePublic[];
  sampleTopAnswersByRound: string[][] | null;
  fullAnswerBankByRound: DailyAnswerBankPrompt[] | null;
  error?: string;
  errorCode?: string;
  diagnostic?: string;
}

const ALL_TIERS: DailyTierPoints[] = [0, 10, 15, 30, 60, 85, 100];

export default function PeakTrillionDailyPage() {
  const { status, uiLang, refreshProfile } = useAuth();

  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [todayData, setTodayData] = useState<TodayPayload | null>(null);

  // Active game state (supports Official Daily & AI-backed Practice)
  const [gameMode, setGameMode] = useState<'daily' | 'practice'>('daily');
  const [practicePuzzle, setPracticePuzzle] = useState<DailyPuzzlePublic | null>(null);
  const [practiceToken, setPracticeToken] = useState<string | null>(null);
  const [practicePillarChoice, setPracticePillarChoice] = useState<string>('');
  const [practiceGenerating, setPracticeGenerating] = useState(false);
  const [practiceErr, setPracticeErr] = useState<string | null>(null);

  const [phase, setPhase] = useState<GamePhase>('lobby');
  const [roundIdx, setRoundIdx] = useState(0);
  const [previewSec, setPreviewSec] = useState(DAILY_PREVIEW_SECONDS);
  const [timeLeftMs, setTimeLeftMs] = useState(DAILY_ANSWER_SECONDS * 1000);
  const [answerInput, setAnswerInput] = useState('');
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

  // Admin regenerate state
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminMsg, setAdminMsg] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const answerStartMsRef = useRef<number>(0);
  const lastUrgentSecRef = useRef<number>(99);
  const submittedRoundGuardRef = useRef<boolean>(false);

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
          archivePuzzles: json.archivePuzzles ?? [],
          sampleTopAnswersByRound: null,
          fullAnswerBankByRound: null,
          error: json.error || 'Failed to generate today’s Peak Trillion puzzle.',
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

  const activePuzzle: DailyPuzzlePublic | null =
    gameMode === 'practice' ? practicePuzzle : todayData?.puzzle ?? null;

  const activePrompts: DailyPromptPublic[] = activePuzzle?.prompts ?? [];
  const activeTheme = activePuzzle
    ? uiLang === 'id'
      ? activePuzzle.theme_id
      : activePuzzle.theme_en
    : '';

  const currentPrompt = activePrompts[roundIdx] ?? null;
  const totalScore = rounds.reduce((s, r) => s + r.points, 0);

  // Submit current round answer (or timeout) strictly to server
  const submitRound = useCallback(
    async (text: string, timedOut: boolean) => {
      if (submittedRoundGuardRef.current) return;
      submittedRoundGuardRef.current = true;
      setSubmitErr(null);

      const elapsed = Math.min(
        DAILY_ANSWER_SECONDS * 1000,
        Math.max(0, Date.now() - answerStartMsRef.current)
      );

      playLockIn();
      playRevealRiser();
      setPhase('revealing');

      const beatStart = Date.now();
      try {
        const res = await fetch('/api/daily/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: gameMode,
            puzzleId: gameMode === 'daily' ? todayData?.puzzle?.id : undefined,
            practicePuzzleId:
              gameMode === 'practice' && !practiceToken ? practicePuzzle?.id : undefined,
            practiceToken: gameMode === 'practice' ? practiceToken ?? undefined : undefined,
            roundIndex: roundIdx,
            answerText: text,
            timedOut,
            timeMs: elapsed,
          }),
        });

        const json = (await res.json()) as {
          error?: string;
          roundResult?: DailyRoundResult;
          run?: DailyRunRow;
          streak?: TodayPayload['streak'] | null;
          leaderboard?: DailyLeaderboardEntry[] | null;
          sampleTopAnswersByRound?: string[][] | null;
          fullAnswerBankByRound?: DailyAnswerBankPrompt[] | null;
        };

        if (!res.ok || !json.roundResult) {
          throw new Error(json.error || t(uiLang, 'error_generic'));
        }

        // Guarantee at least a crisp 350ms dramatic reveal beat
        const remainingBeat = 350 - (Date.now() - beatStart);
        if (remainingBeat > 0) {
          await new Promise((r) => window.setTimeout(r, remainingBeat));
        }

        const rev = json.roundResult;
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

        if (gameMode === 'daily' && (json.run || json.streak || json.leaderboard)) {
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
        submittedRoundGuardRef.current = false;
        setSubmitErr(err instanceof Error ? err.message : t(uiLang, 'error_generic'));
        setPhase('answering');
      }
    },
    [
      gameMode,
      todayData?.puzzle?.id,
      practicePuzzle?.id,
      practiceToken,
      roundIdx,
      uiLang,
      refreshProfile,
    ]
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
        submittedRoundGuardRef.current = false;
        lastUrgentSecRef.current = 99;
        setAnswerInput('');
        setTimeLeftMs(DAILY_ANSWER_SECONDS * 1000);
        answerStartMsRef.current = Date.now();
        setPhase('answering');

        // Stamp official server-side round_started_at for anti-cheat timer enforcement
        if (gameMode === 'daily' && todayData?.puzzle?.id) {
          void fetch('/api/daily/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              puzzleId: todayData.puzzle.id,
              roundIndex: roundIdx,
            }),
          });
        }
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [phase, roundIdx, gameMode, todayData?.puzzle?.id]);

  // Auto-focus answer input as soon as answering begins
  useEffect(() => {
    if (phase === 'answering') {
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [phase]);

  // 25-Second Answer Clock with urgent ticks at <= 5s and automatic timeout submit
  useEffect(() => {
    if (phase !== 'answering') return;

    const tick = window.setInterval(() => {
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
        void submitRound('', true);
      }
    }, 80);

    return () => window.clearInterval(tick);
  }, [phase, submitRound]);

  // Allow pressing Enter on the Revealed card to advance smoothly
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
    setGameMode('daily');
    setPracticePuzzle(null);
    setPracticeToken(null);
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
    setPhase('preview');
  };

  const startArchivePracticeRun = (archivePuzzle: DailyPuzzlePublic) => {
    setGameMode('practice');
    setPracticePuzzle(archivePuzzle);
    setPracticeToken(null);
    setPracticeErr(null);
    setRounds([]);
    setRoundIdx(0);
    setLastReveal(null);
    setSampleTopByRound(null);
    setFullAnswerBankByRound(null);
    setSubmitErr(null);
    setPhase('preview');
  };

  const startOnDemandAiPractice = async (pillarOverride?: string) => {
    setPracticeGenerating(true);
    setPracticeErr(null);
    try {
      const res = await fetch('/api/daily/practice/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pillar: pillarOverride || practicePillarChoice || undefined }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        puzzle?: DailyPuzzlePublic;
        practiceToken?: string;
      };
      if (!res.ok || !json.ok || !json.puzzle || !json.practiceToken) {
        throw new Error(json.error || 'Failed to generate AI practice set.');
      }
      setGameMode('practice');
      setPracticePuzzle(json.puzzle);
      setPracticeToken(json.practiceToken);
      setRounds([]);
      setRoundIdx(0);
      setLastReveal(null);
      setSampleTopByRound(null);
      setFullAnswerBankByRound(null);
      setSubmitErr(null);
      setPhase('preview');
    } catch (e) {
      setPracticeErr(e instanceof Error ? e.message : t(uiLang, 'error_generic'));
    } finally {
      setPracticeGenerating(false);
    }
  };

  const handleCopyShare = async () => {
    if (!activePuzzle) return;
    const text = buildDailyShareCard({
      puzzleNumber: gameMode === 'daily' ? activePuzzle.puzzle_number : 0,
      theme: activeTheme,
      totalScore,
      streak: gameMode === 'daily' ? todayData?.streak.daily_streak ?? 0 : 0,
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
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to generate.');
      const modelLabel = json.modelUsed ? ` · ${json.modelUsed}` : '';
      const clearedNote =
        typeof json.clearedStaleRuns === 'number' && json.clearedStaleRuns > 0
          ? pick(
              uiLang,
              ` (${json.clearedStaleRuns} sesi lama dibersihkan)`,
              ` (${json.clearedStaleRuns} stale run(s) cleared)`
            )
          : '';
      setAdminMsg(
        pick(
          uiLang,
          `Berhasil membuat teka-teki AI (${json.puzzleDate}): "${json.puzzle?.theme_id}" [source: ${json.puzzle?.source}${modelLabel}]${clearedNote}`,
          `Generated AI puzzle (${json.puzzleDate}): "${json.puzzle?.theme_en}" [source: ${json.puzzle?.source}${modelLabel}]${clearedNote}`
        )
      );
      if (target === 'today') {
        setRounds([]);
        setRoundIdx(0);
        setLastReveal(null);
        setSampleTopByRound(null);
        setFullAnswerBankByRound(null);
        setGameMode('daily');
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
      <Container>
        <Loading />
      </Container>
    );
  }

  if (loadErr || !todayData) {
    return (
      <Container className="space-y-4">
        <ErrorNote message={loadErr || t(uiLang, 'error_generic')} />
        <button type="button" onClick={() => void loadToday()} className="btn-gold text-xs">
          <RefreshCw className="h-3.5 w-3.5" />
          <span>{pick(uiLang, 'Coba Lagi', 'Retry')}</span>
        </button>
      </Container>
    );
  }

  const dailyCompleted = Boolean(todayData.run?.completed);
  const secDisplay = Math.ceil(timeLeftMs / 1000);
  const timerPct = Math.max(0, Math.min(100, (timeLeftMs / (DAILY_ANSWER_SECONDS * 1000)) * 100));
  const timerUrgency =
    secDisplay <= 5 ? 'critical' : secDisplay <= 10 ? 'amber' : 'normal';

  return (
    <Container className="space-y-6">
      {/* Top Strip: Title + Mode Indicator + Sound Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div className="flex items-center gap-2.5">
          <GoldCoinSvg size={32} sparkles={phase === 'summary' && totalScore >= 450} />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-serif text-lg font-bold tracking-tight text-fg sm:text-xl">
                Peak Trillion
              </h1>
              <span className="mono rounded border border-gold/35 bg-gold/10 px-1.5 py-0.5 text-[10px] font-bold text-gold">
                {gameMode === 'practice'
                  ? pick(uiLang, 'LATIHAN AI', 'AI PRACTICE')
                  : todayData.puzzle
                    ? `#${todayData.puzzle.puzzle_number} · ${todayData.today}`
                    : todayData.today}
              </span>
            </div>
            <p className="text-xs text-muted">
              {activeTheme ||
                pick(uiLang, 'Trivia Ekonomi Harian Berbasis AI', 'AI-Powered Daily Economics Trivia')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {todayData.streak.daily_streak > 0 && (
            <span className="mono tabular-nums inline-flex items-center gap-1.5 rounded border border-gold/35 bg-gold/10 px-2.5 py-1 text-xs font-bold text-gold">
              <Flame className="h-3.5 w-3.5" />
              <span>
                {todayData.streak.daily_streak}{' '}
                {pick(uiLang, 'hari', 'day streak')}
              </span>
            </span>
          )}
          <button
            type="button"
            onClick={toggleSound}
            aria-label={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
            className="btn-ghost px-2.5 py-1.5 text-xs"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
          {phase !== 'lobby' && (
            <button
              type="button"
              onClick={() => {
                setGameMode('daily');
                setPhase('lobby');
              }}
              className="btn-ghost px-2.5 py-1.5 text-xs"
            >
              {pick(uiLang, 'Lobi', 'Lobby')}
            </button>
          )}
        </div>
      </div>

      {/* ══════════════════════ LOBBY VIEW ══════════════════════ */}
      {phase === 'lobby' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Hero Launch Card + Tier Legend + Archive / On-Demand AI Practice */}
          <div className="space-y-5 lg:col-span-8">
            {todayData.puzzle ? (
              <section className="card overflow-hidden">
                <div className="flex flex-col items-center justify-between gap-6 p-6 sm:flex-row">
                  <div className="min-w-0 flex-1 space-y-3">
                    <div className="inline-flex items-center gap-1.5 rounded border border-[#4E9236]/45 bg-[#4E9236]/15 px-2 py-0.5 text-[11px] font-semibold text-[#72B649]">
                      <Sparkles className="h-3 w-3" />
                      <span>
                        {pick(uiLang, 'Pilar Ekonomi Harian · Gemini AI', 'Daily Economics Pillar · Gemini AI')}
                      </span>
                    </div>

                    <div>
                      <h2 className="font-serif text-xl font-bold leading-snug text-fg sm:text-2xl">
                        {uiLang === 'id' ? todayData.puzzle.theme_id : todayData.puzzle.theme_en}
                      </h2>
                      <p className="mt-1.5 text-xs leading-relaxed text-muted sm:text-sm">
                        {uiLang === 'id'
                          ? todayData.puzzle.subtitle_id ||
                            '7 kategori ekonomi, 25 detik per ronde. Cari jawaban valid paling langka untuk mencetak brankas hingga $700M.'
                          : todayData.puzzle.subtitle_en ||
                            '7 economics prompts, 25 seconds per round. Hunt for the rarest valid answers to stack your Treasury Vault up to $700M.'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={startDailyRun}
                        className="btn-gold text-xs"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>
                          {dailyCompleted
                            ? pick(
                                uiLang,
                                `Lihat Brankas & Jawaban ($${todayData.run?.total_score ?? 0}M)`,
                                `View Vault & Answers ($${todayData.run?.total_score ?? 0}M)`
                              )
                            : todayData.run && todayData.run.current_round > 0
                              ? pick(
                                  uiLang,
                                  `Lanjutkan Ronde ${todayData.run.current_round + 1}/7`,
                                  `Resume Round ${todayData.run.current_round + 1}/7`
                                )
                              : pick(uiLang, 'Mulai Tantangan Hari Ini', 'Play Today’s Run')}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>

                      {status !== 'authed' && (
                        <Link href="/login" className="btn-ghost text-xs">
                          {pick(uiLang, 'Masuk untuk Simpan Streak', 'Log in to Save Streak')}
                        </Link>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0">
                    <TreasuryHeroIllustration />
                  </div>
                </div>

                {/* Compact 7-Tier Rarity Legend */}
                <div className="border-t border-line bg-panel-alt/40 px-5 py-3.5">
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-subtle">
                    {pick(uiLang, '7 Tingkat Kelangkaan Brankas (Maks $700M)', '7 Vault Rarity Tiers (Max $700M)')}
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                    {ALL_TIERS.map((pts) => {
                      const meta = DAILY_TIER_META[pts];
                      return (
                        <div
                          key={pts}
                          className={`rounded border px-2 py-1.5 text-center ${
                            pts === 100
                              ? 'border-[#F4C444]/50 bg-[#F4C444]/10'
                              : pts === 15
                                ? 'border-gold/40 bg-gold/10'
                                : 'border-line bg-panel'
                          }`}
                        >
                          <div className="text-sm">{meta.emoji}</div>
                          <div className="mono tabular-nums text-xs font-bold text-fg">
                            +{pts}
                          </div>
                          <div className="truncate text-[10px] text-muted">
                            {uiLang === 'id' ? meta.labelId : meta.labelEn}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            ) : (
              /* Honest AI Unavailable / Retry Panel — Never Silently Serves Hardcoded Packs */
              <section className="card space-y-4 p-6">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
                  <div className="min-w-0 space-y-1.5">
                    <h2 className="font-serif text-base font-bold text-fg">
                      {pick(
                        uiLang,
                        'Teka-teki Harian AI Sedang Tidak Tersedia',
                        'Today’s AI Daily Puzzle Is Temporarily Unavailable'
                      )}
                    </h2>
                    <p className="text-xs leading-relaxed text-muted">
                      {todayData.errorCode === 'AI_KEY_MISSING'
                        ? pick(
                            uiLang,
                            'GEMINI_API_KEY belum dikonfigurasi pada server. Peak Trillion membutuhkan Gemini AI untuk membuat teka-teki harian baru.',
                            'GEMINI_API_KEY is not configured on the server. Peak Trillion generates fresh daily runs directly via Gemini AI.'
                          )
                        : pick(
                            uiLang,
                            'Server belum berhasil menghubungi Gemini AI untuk membuat edisi hari ini. Silakan coba lagi sebentar lagi.',
                            'The server could not reach Gemini AI to generate today’s edition. Please retry in a moment.'
                          )}
                    </p>
                    {todayData.isAdmin && todayData.diagnostic && (
                      <pre className="mono mt-2 overflow-x-auto rounded border border-wa/35 bg-wa/10 p-2.5 text-[11px] text-wa">
                        {todayData.diagnostic}
                      </pre>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void loadToday()}
                    className="btn-gold text-xs"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{pick(uiLang, 'Coba Generate Ulang', 'Retry Generation')}</span>
                  </button>
                </div>
              </section>
            )}

            {/* Pure AI Practice Mode: On-Demand AI Practice + Past AI Daily Editions */}
            <Panel
              title={pick(uiLang, 'Mode Latihan AI (Tidak Berating)', 'AI Practice Mode (Unranked)')}
              right={
                <span className="text-[11px] text-subtle">
                  {pick(uiLang, 'Arsip Harian AI & Set Instan', 'Past AI Editions & Fresh AI Sets')}
                </span>
              }
            >
              {/* On-Demand Fresh AI Practice Generator */}
              <div className="border-b border-line bg-panel-alt/30 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="font-serif text-sm font-bold text-fg">
                      {pick(uiLang, 'Buat Set Latihan AI Baru', 'Generate Fresh AI Practice Set')}
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {pick(
                        uiLang,
                        '7 pertanyaan ekonomi baru dari Gemini AI tanpa memengaruhi streak harian.',
                        '7 brand-new economics prompts from Gemini AI without affecting your daily streak.'
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={pick(uiLang, 'Pilih pilar ekonomi', 'Choose economics pillar')}
                      value={practicePillarChoice}
                      onChange={(e) => setPracticePillarChoice(e.target.value)}
                      className="input w-40 py-1.5 text-xs"
                    >
                      <option value="">
                        {pick(uiLang, 'Pilar Acak', 'Any Pillar')}
                      </option>
                      {PEAK_TRILLION_PILLARS.map((p) => (
                        <option key={p.themeEn} value={p.themeEn}>
                          {uiLang === 'id' ? p.themeId : p.themeEn}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={practiceGenerating || !todayData.aiConfigured}
                      onClick={() => void startOnDemandAiPractice()}
                      className="btn text-xs"
                    >
                      <Sparkles className={`h-3.5 w-3.5 text-gold ${practiceGenerating ? 'animate-spin' : ''}`} />
                      <span>
                        {practiceGenerating
                          ? pick(uiLang, 'Membuat…', 'Generating…')
                          : pick(uiLang, 'Mulai Latihan AI', 'Start AI Practice')}
                      </span>
                    </button>
                  </div>
                </div>
                {practiceErr && (
                  <div className="mt-2.5">
                    <ErrorNote message={practiceErr} />
                  </div>
                )}
              </div>

              {/* Past AI-Generated Daily Editions from Supabase */}
              {todayData.archivePuzzles.length === 0 ? (
                <div className="flex items-center gap-2 px-4 py-3.5 text-xs text-muted">
                  <History className="h-3.5 w-3.5 shrink-0 text-subtle" />
                  <span>
                    {pick(
                      uiLang,
                      'Arsip edisi AI sebelumnya akan muncul otomatis di sini mulai besok.',
                      'Past AI-generated daily editions will appear automatically here once previous days are archived.'
                    )}
                  </span>
                </div>
              ) : (
                <div className="divide-y divide-line">
                  {todayData.archivePuzzles.map((arch) => (
                    <div
                      key={arch.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="mono text-[11px] font-semibold text-gold">
                            #{arch.puzzle_number} · {arch.puzzle_date}
                          </span>
                          <span className="font-serif text-sm font-bold text-fg">
                            {uiLang === 'id' ? arch.theme_id : arch.theme_en}
                          </span>
                        </div>
                        {(arch.subtitle_id || arch.subtitle_en) && (
                          <p className="mt-0.5 text-xs text-muted">
                            {uiLang === 'id' ? arch.subtitle_id : arch.subtitle_en}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => startArchivePracticeRun(arch)}
                        className="btn-ghost shrink-0 text-xs"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{pick(uiLang, 'Latihan', 'Practice')}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            {/* Admin AI Generation Panel */}
            {todayData.isAdmin && (
              <Panel
                title={pick(uiLang, 'Kontrol Admin Peak Trillion', 'Admin Peak Trillion Controls')}
                right={
                  <span className="mono text-[11px] text-muted">
                    Gemini AI: {todayData.aiConfigured ? 'CONFIGURED' : 'KEY MISSING'}
                  </span>
                }
              >
                <div className="space-y-2.5 p-4 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={adminBusy}
                      onClick={() => void handleAdminGenerate('today', true)}
                      className="btn text-xs"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${adminBusy ? 'animate-spin' : ''}`} />
                      <span>
                        {pick(
                          uiLang,
                          'Reset & Generate Ulang Hari Ini',
                          'Reset & Regenerate Today'
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={adminBusy}
                      onClick={() => void handleAdminGenerate('tomorrow', false)}
                      className="btn-ghost text-xs"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-gold" />
                      <span>{pick(uiLang, 'Siapkan Teka-teki Besok', 'Pre-Generate Tomorrow')}</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-subtle">
                    {pick(
                      uiLang,
                      'Reset & Generate Ulang Hari Ini menghapus sesi/rahasia lama hari ini agar teka-teki AI baru bersih tanpa sisa percobaan lama.',
                      'Reset & Regenerate Today clears today’s stale runs & secrets so the fresh AI puzzle starts cleanly.'
                    )}
                  </p>
                  {adminMsg && <p className="text-gold">{adminMsg}</p>}
                </div>
              </Panel>
            )}
          </div>

          {/* Right Sidebar: Today's Spoiler-Free Leaderboard */}
          <aside className="space-y-4 lg:col-span-4">
            <Panel
              title={
                <span className="inline-flex items-center gap-1.5">
                  <Trophy className="h-3.5 w-3.5 text-gold" />
                  <span>{pick(uiLang, 'Papan Brankas Hari Ini', 'Today’s Vault Board')}</span>
                </span>
              }
              right={<span className="mono text-[11px] text-subtle">{todayData.today}</span>}
            >
              {todayData.leaderboard.length === 0 ? (
                <EmptyState>
                  {pick(
                    uiLang,
                    'Jadilah yang pertama menyelesaikan tantangan hari ini.',
                    'Be the first to complete today’s treasury run.'
                  )}
                </EmptyState>
              ) : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="w-9">#</th>
                      <th>{t(uiLang, 'col_user')}</th>
                      <th className="text-right">Vault</th>
                    </tr>
                  </thead>
                  <tbody>
                    {todayData.leaderboard.map((row, idx) => (
                      <tr key={row.user_id}>
                        <td
                          className={`mono tabular-nums text-xs ${
                            idx < 3 ? 'font-bold text-gold' : 'text-subtle'
                          }`}
                        >
                          {idx + 1}
                        </td>
                        <td>
                          <HandleBadge handle={row.handle} rating={row.rating} />
                        </td>
                        <td className="mono tabular-nums text-right text-xs font-bold text-gold">
                          ${row.total_score}M
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>

            <Panel title={pick(uiLang, 'Aturan Singkat', 'Quick Rules')}>
              <ul className="space-y-2 p-4 text-xs leading-relaxed text-muted">
                <li>
                  •{' '}
                  {pick(
                    uiLang,
                    'Jawab dalam Bahasa Indonesia atau English — salah ketik ringan tetap diterima.',
                    'Answer in English or Bahasa Indonesia — minor typos are accepted.'
                  )}
                </li>
                <li>
                  •{' '}
                  {pick(
                    uiLang,
                    'Hindari jawaban pasaran (+10) dan jebakan "Sok Pintar" (+15) untuk mengincar +100.',
                    'Dodge obvious (+10) picks and "Too Clever" (+15) traps to hunt +100 gems.'
                  )}
                </li>
                <li>
                  •{' '}
                  {pick(
                    uiLang,
                    'Setelah 7 ronde selesai, daftar lengkap seluruh jawaban valid per tingkat kelangkaan langsung terbuka.',
                    'Once all 7 rounds finish, the complete valid answer list grouped by rarity tier unlocks.'
                  )}
                </li>
              </ul>
            </Panel>
          </aside>
        </div>
      )}

      {/* ══════════════════════ ACTIVE GAMEPLAY (PREVIEW / ANSWERING / REVEALING / REVEALED) ══════════════════════ */}
      {(phase === 'preview' ||
        phase === 'answering' ||
        phase === 'revealing' ||
        phase === 'revealed') &&
        currentPrompt && (
          <div className="mx-auto max-w-3xl space-y-5">
            <VaultProgressMeter
              score={totalScore}
              rounds={rounds}
              currentRound={roundIdx}
              uiLang={uiLang}
            />

            <section
              className={`card overflow-hidden p-6 ${
                phase === 'revealed' && lastReveal?.tier === 100
                  ? 'pkc-trillion-burst border-[#F4C444]/70'
                  : phase === 'revealed' && lastReveal?.tier === 15
                    ? 'pkc-too-clever-wobble border-gold/60'
                    : ''
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="mono font-bold uppercase tracking-wider text-gold">
                  {pick(
                    uiLang,
                    `RONDE ${roundIdx + 1} DARI ${DAILY_ROUNDS_COUNT}`,
                    `PROMPT ${roundIdx + 1} OF ${DAILY_ROUNDS_COUNT}`
                  )}
                </span>
                <span className="rounded border border-line bg-panel-alt px-2 py-0.5 text-[11px] text-muted">
                  {domainLabel(uiLang, currentPrompt.domain)}
                </span>
              </div>

              <h2 className="mt-3 font-serif text-xl font-bold leading-snug text-fg sm:text-2xl">
                {uiLang === 'id' ? currentPrompt.promptId : currentPrompt.promptEn}
              </h2>
              <p className="mt-1.5 text-xs text-muted">
                {uiLang === 'id' ? currentPrompt.hintId : currentPrompt.hintEn}
              </p>

              {/* ── PREVIEW PHASE (3-2-1 Beat) ── */}
              {phase === 'preview' && (
                <div className="mt-6 flex flex-col items-center justify-center rounded-md border border-line bg-panel-alt/50 py-8 text-center">
                  <div className="text-[11px] font-semibold uppercase tracking-widest text-subtle">
                    {pick(uiLang, 'Baca Kategori · Bersiap', 'Read Category · Get Ready')}
                  </div>
                  <div className="mono tabular-nums mt-2 text-5xl font-black text-gold">
                    {previewSec}
                  </div>
                </div>
              )}

              {/* ── ANSWERING PHASE (25s Clock) ── */}
              {phase === 'answering' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!answerInput.trim()) return;
                    void submitRound(answerInput, false);
                  }}
                  className="mt-5 space-y-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 text-muted">
                        <Clock className="h-3.5 w-3.5" />
                        <span>{pick(uiLang, 'Sisa waktu', 'Time left')}</span>
                      </span>
                      <span
                        className={`mono tabular-nums text-sm font-bold ${
                          timerUrgency === 'critical'
                            ? 'animate-pulse text-wa'
                            : timerUrgency === 'amber'
                              ? 'text-gold'
                              : 'text-fg'
                        }`}
                      >
                        {secDisplay}s
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-canvas">
                      <div
                        className={`h-full transition-[width] duration-100 ${
                          timerUrgency === 'critical'
                            ? 'bg-wa'
                            : timerUrgency === 'amber'
                              ? 'bg-gold'
                              : 'bg-[#4E9236]'
                        }`}
                        style={{ width: `${timerPct}%` }}
                      />
                    </div>
                  </div>

                  {submitErr && <ErrorNote message={submitErr} />}

                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <input
                      ref={inputRef}
                      type="text"
                      maxLength={120}
                      autoComplete="off"
                      value={answerInput}
                      onChange={(e) => setAnswerInput(e.target.value)}
                      placeholder={pick(
                        uiLang,
                        'Ketik satu jawaban langka (ID atau EN)…',
                        'Type one rare valid answer (EN or ID)…'
                      )}
                      className="input flex-1 py-2.5 text-base"
                    />
                    <button
                      type="submit"
                      disabled={!answerInput.trim()}
                      className="btn-gold px-5 py-2.5 text-sm"
                    >
                      <span>{pick(uiLang, 'Kunci Jawaban', 'Mint / Lock In')}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* ── REVEALING PHASE (350ms Dramatic Stamp) ── */}
              {phase === 'revealing' && (
                <div className="mt-6 flex flex-col items-center justify-center rounded-md border border-gold/35 bg-panel-alt/50 py-8 text-center">
                  <GoldCoinSvg size={52} sparkles className="animate-pulse" />
                  <div className="mono mt-3 text-xs font-semibold uppercase tracking-widest text-gold">
                    {pick(uiLang, 'Memeriksa Brankas…', 'Verifying in the Vault…')}
                  </div>
                </div>
              )}

              {/* ── REVEALED PHASE ── */}
              {phase === 'revealed' && lastReveal && (
                <div className="pkc-vault-stamp mt-5 space-y-4 rounded-md border border-line-strong bg-panel-alt/60 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                      {lastReveal.tier === 100 ? (
                        <GoldCoinSvg size={56} sparkles />
                      ) : lastReveal.tier >= 30 ? (
                        <CashStackSvg
                          layers={lastReveal.tier >= 85 ? 4 : lastReveal.tier >= 60 ? 3 : 2}
                          width={64}
                        />
                      ) : (
                        <div className="flex h-12 w-12 items-center justify-center rounded-full border border-line-strong bg-panel text-2xl">
                          {DAILY_TIER_META[lastReveal.tier].emoji}
                        </div>
                      )}

                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded border px-2 py-0.5 text-xs font-bold ${
                              lastReveal.tier === 100
                                ? 'border-[#F4C444] bg-[#F4C444]/15 text-[#F4C444]'
                                : lastReveal.tier >= 60
                                  ? 'border-[#4E9236]/70 bg-[#4E9236]/15 text-[#72B649]'
                                  : lastReveal.tier === 15
                                    ? 'border-gold/60 bg-gold/15 text-gold'
                                    : lastReveal.tier > 0
                                      ? 'border-line-strong bg-panel text-fg'
                                      : 'border-wa/50 bg-wa/10 text-wa'
                            }`}
                          >
                            {DAILY_TIER_META[lastReveal.tier].emoji}{' '}
                            {uiLang === 'id'
                              ? DAILY_TIER_META[lastReveal.tier].labelId
                              : DAILY_TIER_META[lastReveal.tier].labelEn}
                          </span>
                          {lastReveal.arbiterUsed && (
                            <span className="mono rounded border border-line bg-panel px-1.5 py-0.5 text-[10px] text-muted">
                              AI Verified
                            </span>
                          )}
                        </div>

                        <div className="mt-1 font-serif text-base font-bold text-fg">
                          {lastReveal.matchedCanonical ||
                            (lastReveal.answerText
                              ? `"${lastReveal.answerText}"`
                              : pick(uiLang, 'Waktu Habis', 'Time Expired'))}
                        </div>
                      </div>
                    </div>

                    <div className="mono tabular-nums text-right">
                      <div
                        className={`text-2xl font-black ${
                          lastReveal.points === 100
                            ? 'text-[#F4C444]'
                            : lastReveal.points > 0
                              ? 'text-[#72B649]'
                              : 'text-wa'
                        }`}
                      >
                        +{lastReveal.points}
                      </div>
                      <div className="text-[11px] text-muted">
                        {lastReveal.points > 0 ? `+$${lastReveal.points}M` : '$0'}
                      </div>
                    </div>
                  </div>

                  <p className="text-xs leading-relaxed text-fg/90">
                    {uiLang === 'id' ? lastReveal.noteId : lastReveal.noteEn}
                  </p>
                  <p className="text-[11px] text-muted">
                    {uiLang === 'id'
                      ? DAILY_TIER_META[lastReveal.tier].taglineId
                      : DAILY_TIER_META[lastReveal.tier].taglineEn}
                  </p>

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={handleAdvance}
                      className="btn-gold text-xs"
                    >
                      <span>
                        {roundIdx + 1 >= DAILY_ROUNDS_COUNT
                          ? pick(uiLang, 'Buka Ringkasan & Semua Jawaban', 'Open Vault & All Answers')
                          : pick(uiLang, 'Ronde Berikutnya', 'Next Prompt')}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}

      {/* ══════════════════════ END-OF-RUN VAULT SUMMARY + FULL ANSWER EXPLORER ══════════════════════ */}
      {phase === 'summary' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-8">
            <section className="card p-6">
              <div className="flex flex-col items-center justify-between gap-5 sm:flex-row">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-gold">
                    {gameMode === 'practice'
                      ? pick(uiLang, 'Ringkasan Latihan AI', 'AI Practice Summary')
                      : pick(uiLang, 'Valuasi Brankas Harian Selesai', 'Daily Treasury Vault Complete')}
                  </div>
                  <div className="mono tabular-nums mt-1 flex items-baseline gap-2.5">
                    <span className="text-3xl font-black text-gold sm:text-4xl">
                      ${totalScore}M
                    </span>
                    <span className="text-sm font-semibold text-muted">
                      ({totalScore} / {DAILY_MAX_SCORE})
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted">{activeTheme}</p>

                  <div className="mt-4 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyShare()}
                      className="btn-gold text-xs"
                    >
                      {copiedShare ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>{pick(uiLang, 'Tersalin!', 'Copied!')}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>{pick(uiLang, 'Salin Kartu Skor', 'Copy Share Grid')}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={practiceGenerating}
                      onClick={() => {
                        if (todayData.archivePuzzles.length > 0 && !todayData.aiConfigured) {
                          const idx = Math.floor(Math.random() * todayData.archivePuzzles.length);
                          startArchivePracticeRun(todayData.archivePuzzles[idx]);
                        } else if (status === 'authed' && todayData.aiConfigured) {
                          void startOnDemandAiPractice();
                        } else if (todayData.archivePuzzles.length > 0) {
                          const idx = Math.floor(Math.random() * todayData.archivePuzzles.length);
                          startArchivePracticeRun(todayData.archivePuzzles[idx]);
                        } else {
                          setGameMode('daily');
                          setPhase('lobby');
                        }
                      }}
                      className="btn-ghost text-xs"
                    >
                      <RotateCcw className={`h-3.5 w-3.5 ${practiceGenerating ? 'animate-spin' : ''}`} />
                      <span>
                        {practiceGenerating
                          ? pick(uiLang, 'Membuat Latihan AI…', 'Generating AI Practice…')
                          : pick(uiLang, 'Main Latihan AI Baru', 'Play Fresh AI Practice')}
                      </span>
                    </button>

                    {status !== 'authed' && gameMode === 'daily' && (
                      <Link href="/login" className="btn text-xs">
                        {pick(uiLang, 'Masuk untuk Simpan Streak', 'Sign in to Save Streak')}
                      </Link>
                    )}
                  </div>
                  {practiceErr && (
                    <div className="mt-2.5">
                      <ErrorNote message={practiceErr} />
                    </div>
                  )}
                </div>

                <TreasuryHeroIllustration compact />
              </div>

              {/* Full Post-Run Answer Explorer (Unlocked Strictly After Completing Round 7) */}
              <PostRunAnswerExplorer
                prompts={activePrompts}
                rounds={rounds}
                answerBankByRound={fullAnswerBankByRound}
                sampleTopByRound={sampleTopByRound}
                uiLang={uiLang}
              />
            </section>
          </div>

          <aside className="space-y-4 lg:col-span-4">
            <Panel
              title={
                <span className="inline-flex items-center gap-1.5">
                  <Trophy className="h-3.5 w-3.5 text-gold" />
                  <span>{pick(uiLang, 'Papan Brankas Hari Ini', 'Today’s Vault Board')}</span>
                </span>
              }
            >
              {todayData.leaderboard.length === 0 ? (
                <EmptyState>
                  {pick(uiLang, 'Belum ada skor tercatat hari ini.', 'No recorded scores today yet.')}
                </EmptyState>
              ) : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="w-9">#</th>
                      <th>{t(uiLang, 'col_user')}</th>
                      <th className="text-right">Vault</th>
                    </tr>
                  </thead>
                  <tbody>
                    {todayData.leaderboard.map((row, idx) => (
                      <tr key={row.user_id}>
                        <td
                          className={`mono tabular-nums text-xs ${
                            idx < 3 ? 'font-bold text-gold' : 'text-subtle'
                          }`}
                        >
                          {idx + 1}
                        </td>
                        <td>
                          <HandleBadge handle={row.handle} rating={row.rating} />
                        </td>
                        <td className="mono tabular-nums text-right text-xs font-bold text-gold">
                          ${row.total_score}M
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          </aside>
        </div>
      )}
    </Container>
  );
}
