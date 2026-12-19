import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { matchCompiledRound } from '@/lib/daily-autocorrect';
import { getOrLoadCompiledEditionById } from '@/lib/daily-edition-cache';
import {
  DAILY_ANSWER_SECONDS,
  DAILY_MAX_WRONG_ATTEMPTS_PER_ROUND,
  DAILY_ROUNDS_COUNT,
  DAILY_SERVER_GRACE_SECONDS,
  shiftDateString,
} from '@/lib/daily-matcher';
import type {
  DailyLeaderboardEntry,
  DailyRoundResult,
  DailyRunRow,
} from '@/lib/types';

export const DAILY_LEADERBOARD_COLUMNS =
  'puzzle_id, puzzle_date, puzzle_number, user_id, handle, avatar_url, rating, daily_streak, total_score, completed_at';

export const DAILY_RUN_COLUMNS =
  'id, puzzle_id, user_id, current_round, round_started_at, rounds_data, total_score, completed, completed_at';

export interface SubmitRoundBody {
  puzzleId?: string;
  roundIndex?: number;
  answerText?: string;
  timedOut?: boolean;
  skipped?: boolean;
  timeMs?: number;
  wrongAttempts?: number;
}

// Lightweight per-instance anti-spam tracker (max 15 rejected guesses per active round)
const wrongAttemptTracker = new Map<string, { count: number; updatedAt: number }>();

function getTrackedWrongAttempts(key: string): number {
  const now = Date.now();
  if (wrongAttemptTracker.size > 500) {
    for (const [k, v] of wrongAttemptTracker.entries()) {
      if (now - v.updatedAt > 5 * 60_000) wrongAttemptTracker.delete(k);
    }
  }
  const existing = wrongAttemptTracker.get(key);
  if (!existing || now - existing.updatedAt > 5 * 60_000) return 0;
  return existing.count;
}

function incrementWrongAttempts(key: string): number {
  const next = getTrackedWrongAttempts(key) + 1;
  wrongAttemptTracker.set(key, { count: next, updatedAt: Date.now() });
  return next;
}

function clearWrongAttempts(key: string): void {
  wrongAttemptTracker.delete(key);
}

function buildMissRoundResult(params: {
  roundIndex: number;
  timedOut: boolean;
  skipped: boolean;
  timeMs: number;
  wrongAttempts: number;
  oneInATrillionAnswer: string | null;
}): DailyRoundResult {
  return {
    index: params.roundIndex,
    answerText: '',
    matchedCanonical: null,
    wasAutocorrected: false,
    tier: 0,
    points: 0,
    oneInATrillionAnswer: params.oneInATrillionAnswer,
    timeMs: params.timeMs,
    wrongAttempts: params.wrongAttempts,
    timedOut: params.timedOut,
    skipped: params.skipped,
  };
}

/**
 * Deterministic, zero-LLM, zero-miss-write Peak Trillion guess handler shared by
 * `POST /api/daily/guess` and `POST /api/daily/submit`.
 *
 * Security & Cost Guarantees:
 * - Zero Gemini calls during active gameplay.
 * - Zero Supabase reads/writes on rejected ("Try Again") guesses once edition is warm in RAM.
 * - NEVER returns unguessed answers or the full answer bank; full answer exploration is
 *   served strictly on demand from Edge-cached `GET /api/daily/answers?date=YYYY-MM-DD`.
 */
export async function handleDailyGuessPost(request: NextRequest) {
  let body: SubmitRoundBody;
  try {
    body = (await request.json()) as SubmitRoundBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const roundIndex = typeof body.roundIndex === 'number' ? body.roundIndex : -1;
  if (roundIndex < 0 || roundIndex >= DAILY_ROUNDS_COUNT) {
    return NextResponse.json({ error: 'Invalid roundIndex.' }, { status: 400 });
  }

  const envConfigured = getSupabaseEnv().isConfigured;
  const service = envConfigured ? getServiceClient() : null;
  if (!service || !body.puzzleId) {
    return NextResponse.json(
      { error: 'Daily puzzle service is unavailable.' },
      { status: 503 }
    );
  }

  const rawAnswer = typeof body.answerText === 'string' ? body.answerText.slice(0, 120) : '';
  const cleaned = rawAnswer.trim();
  const clientTimedOut = Boolean(body.timedOut);
  const clientSkipped = Boolean(body.skipped);
  const clientTimeMs = Math.max(0, Math.min(30_000, Math.round(body.timeMs ?? 0)));
  const clientWrongAttempts = Math.max(0, Math.min(50, Math.round(body.wrongAttempts ?? 0)));

  // 1. Load pre-compiled edition from module-level RAM cache (<5ms hit; 1 DB read only on cold boot)
  const compiled = await getOrLoadCompiledEditionById(service, body.puzzleId);
  if (!compiled) {
    return NextResponse.json({ error: 'Daily puzzle not found.' }, { status: 404 });
  }

  const { puzzle: puzzleRow, roundIndexes, oneInATrillionByRound } = compiled;
  const prompt = puzzleRow.prompts[roundIndex];
  const roundIndexCompiled = roundIndexes[roundIndex];
  const soleTrillion = oneInATrillionByRound[roundIndex] ?? null;

  if (!prompt || !roundIndexCompiled) {
    return NextResponse.json({ error: 'Prompt not found.' }, { status: 404 });
  }

  const clientIp =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'anon';
  const fastTrackerKey = `${clientIp}:${puzzleRow.id}:${roundIndex}`;
  const fastTrackedWrong = Math.max(getTrackedWrongAttempts(fastTrackerKey), clientWrongAttempts);
  const clientRemainingMs = Math.max(0, DAILY_ANSWER_SECONDS * 1000 - clientTimeMs);

  // 2. SUB-5ms FAST PATH FOR ACTIVE GUESSES (ZERO LLM calls, ZERO DB/Auth round-trips on misses!)
  let matchedResult: DailyRoundResult | null = null;
  if (!clientTimedOut && !clientSkipped) {
    if (fastTrackedWrong >= DAILY_MAX_WRONG_ATTEMPTS_PER_ROUND) {
      return NextResponse.json(
        {
          accepted: false,
          matched: false,
          canRetry: false,
          rateLimited: true,
          remainingMs: clientRemainingMs,
          wrongAttempts: fastTrackedWrong,
          messageEn: 'Max attempts reached for this round — skip or wait for the clock.',
          messageId: 'Batas percobaan ronde tercapai — lewati atau tunggu waktu habis.',
        },
        { status: 429 }
      );
    }

    const matchOutcome = cleaned
      ? matchCompiledRound(cleaned, roundIndexCompiled)
      : {
          matched: false,
          entry: null,
          matchKind: 'none' as const,
          wasAutocorrected: false,
          distance: Infinity,
        };

    if (!matchOutcome.matched || !matchOutcome.entry) {
      const nextWrong = incrementWrongAttempts(fastTrackerKey);
      return NextResponse.json({
        accepted: false,
        matched: false,
        canRetry: nextWrong < DAILY_MAX_WRONG_ATTEMPTS_PER_ROUND,
        remainingMs: clientRemainingMs,
        wrongAttempts: nextWrong,
        messageEn: 'Not accepted. Try another answer.',
        messageId: 'Belum cocok. Coba jawaban lain.',
      });
    }

    matchedResult = {
      index: prompt.index,
      answerText: cleaned,
      matchedCanonical: matchOutcome.entry.canonical,
      wasAutocorrected: matchOutcome.wasAutocorrected,
      tier: matchOutcome.entry.tier,
      points: matchOutcome.entry.tier,
      oneInATrillionAnswer: soleTrillion,
      timeMs: clientTimeMs,
      wrongAttempts: fastTrackedWrong,
    };
  }

  // Round is finalizing (valid match OR timeout/skip) -> clear wrong-attempt tracker
  clearWrongAttempts(fastTrackerKey);

  // 3. Authenticate ONCE strictly for finalizing/persisting a valid match, timeout, or skip
  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  const user = authData.user;

  // ── GUEST FINALIZATION (Zero DB writes, zero leaked answer bank) ──
  if (!user) {
    const guestResult =
      matchedResult ??
      buildMissRoundResult({
        roundIndex,
        timedOut: clientTimedOut,
        skipped: clientSkipped && !clientTimedOut,
        timeMs: clientTimeMs,
        wrongAttempts: fastTrackedWrong,
        oneInATrillionAnswer: soleTrillion,
      });

    return NextResponse.json({
      accepted: true,
      matched: guestResult.tier > 0,
      canonical: guestResult.matchedCanonical,
      tier: guestResult.tier,
      points: guestResult.points,
      oneInATrillion: soleTrillion,
      finalized: true,
      guest: true,
      roundResult: guestResult,
    });
  }

  // ── SIGNED-IN OFFICIAL RUN (Lightweight persistence + server timer enforcement) ──
  let { data: run } = await service
    .from('daily_runs')
    .select(DAILY_RUN_COLUMNS)
    .eq('puzzle_id', puzzleRow.id)
    .eq('user_id', user.id)
    .maybeSingle();

  if (!run) {
    if (roundIndex !== 0) {
      return NextResponse.json({ error: 'Run has not started.' }, { status: 409 });
    }
    const { data: created, error: createErr } = await service
      .from('daily_runs')
      .insert({
        puzzle_id: puzzleRow.id,
        user_id: user.id,
        current_round: 0,
        round_started_at: new Date().toISOString(),
        rounds_data: [],
        total_score: 0,
        completed: false,
      })
      .select(DAILY_RUN_COLUMNS)
      .single();
    if (createErr || !created) {
      return NextResponse.json(
        { error: createErr?.message || 'Failed to create run.' },
        { status: 500 }
      );
    }
    run = created;
  }

  const typedRun = run as DailyRunRow;
  if (typedRun.completed) {
    return NextResponse.json({ error: 'Daily run already completed.' }, { status: 409 });
  }
  if (typedRun.current_round !== roundIndex) {
    return NextResponse.json(
      { error: 'Round sequence mismatch.', run: typedRun },
      { status: 409 }
    );
  }

  let serverTimedOut = clientTimedOut;
  let elapsedMs = clientTimeMs;
  if (typedRun.round_started_at) {
    const startMs = new Date(typedRun.round_started_at).getTime();
    if (Number.isFinite(startMs)) {
      elapsedMs = Math.max(0, Date.now() - startMs);
      if (elapsedMs > DAILY_SERVER_GRACE_SECONDS * 1000) {
        serverTimedOut = true;
      }
    }
  }

  const finalResult: DailyRoundResult =
    serverTimedOut || clientSkipped || !matchedResult
      ? buildMissRoundResult({
          roundIndex,
          timedOut: serverTimedOut,
          skipped: clientSkipped && !serverTimedOut,
          timeMs: Math.min(elapsedMs, 30_000),
          wrongAttempts: fastTrackedWrong,
          oneInATrillionAnswer: soleTrillion,
        })
      : {
          ...matchedResult,
          timeMs: Math.min(elapsedMs, 30_000),
        };

  const nextRounds = [...(typedRun.rounds_data ?? []), finalResult];
  const nextTotal = nextRounds.reduce((sum, r) => sum + r.points, 0);
  const nextRoundIdx = roundIndex + 1;
  const isCompleted = nextRoundIdx >= DAILY_ROUNDS_COUNT;
  const completedAt = isCompleted ? new Date().toISOString() : null;

  const { data: savedRun, error: saveErr } = await service
    .from('daily_runs')
    .update({
      current_round: nextRoundIdx,
      round_started_at: null,
      rounds_data: nextRounds,
      total_score: nextTotal,
      completed: isCompleted,
      completed_at: completedAt,
    })
    .eq('id', typedRun.id)
    .eq('current_round', roundIndex)
    .select(DAILY_RUN_COLUMNS)
    .maybeSingle();

  if (saveErr || !savedRun) {
    return NextResponse.json(
      { error: saveErr?.message || 'Round already submitted.' },
      { status: 409 }
    );
  }

  let streakPayload: {
    daily_streak: number;
    best_daily_streak: number;
    last_daily_date: string | null;
  } | null = null;
  let leaderboard: DailyLeaderboardEntry[] | null = null;

  // Streak + Leaderboard queries run ONLY once, on Round 7 completion
  if (isCompleted) {
    const puzzleDateStr = puzzleRow.puzzle_date as string;
    const yesterdayStr = shiftDateString(puzzleDateStr, -1);

    const { data: prof } = await service
      .from('profiles')
      .select('daily_streak, best_daily_streak, last_daily_date')
      .eq('id', user.id)
      .maybeSingle();

    const prevStreak = typeof prof?.daily_streak === 'number' ? prof.daily_streak : 0;
    const prevBest = typeof prof?.best_daily_streak === 'number' ? prof.best_daily_streak : 0;
    const prevDate = (prof?.last_daily_date as string | null) ?? null;

    let nextStreak = prevStreak;
    if (prevDate !== puzzleDateStr) {
      nextStreak = prevDate === yesterdayStr ? prevStreak + 1 : 1;
    }
    const nextBest = Math.max(prevBest, nextStreak);

    const [, { data: lbRows }] = await Promise.all([
      service
        .from('profiles')
        .update({
          daily_streak: nextStreak,
          best_daily_streak: nextBest,
          last_daily_date: puzzleDateStr,
        })
        .eq('id', user.id),
      service
        .from('daily_leaderboard')
        .select(DAILY_LEADERBOARD_COLUMNS)
        .eq('puzzle_id', puzzleRow.id)
        .order('total_score', { ascending: false })
        .order('completed_at', { ascending: true })
        .limit(15),
    ]);

    streakPayload = {
      daily_streak: nextStreak,
      best_daily_streak: nextBest,
      last_daily_date: puzzleDateStr,
    };
    leaderboard = (lbRows ?? []) as DailyLeaderboardEntry[];
  }

  return NextResponse.json({
    accepted: true,
    matched: finalResult.tier > 0,
    canonical: finalResult.matchedCanonical,
    tier: finalResult.tier,
    points: finalResult.points,
    oneInATrillion: soleTrillion,
    finalized: true,
    guest: false,
    roundResult: finalResult,
    run: savedRun as DailyRunRow,
    streak: streakPayload,
    leaderboard,
  });
}
