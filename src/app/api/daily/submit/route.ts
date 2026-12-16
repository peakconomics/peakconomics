import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { verifyAnswerWithAiArbiter } from '@/lib/daily-ai-generator';
import {
  DAILY_ANSWER_SECONDS,
  DAILY_MAX_WRONG_ATTEMPTS_PER_ROUND,
  DAILY_ROUNDS_COUNT,
  DAILY_SERVER_GRACE_SECONDS,
  getCompletedAnswerExplorer,
  matchDailyAnswer,
  shiftDateString,
} from '@/lib/daily-matcher';
import type {
  DailyAnswerBankPrompt,
  DailyAnswerEntry,
  DailyLeaderboardEntry,
  DailyPromptPublic,
  DailyRoundResult,
  DailyRunRow,
} from '@/lib/types';

export const dynamic = 'force-dynamic';

interface SubmitRoundBody {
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
  // Periodic lazy cleanup for entries older than 5 minutes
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

interface ActiveEvaluation {
  accepted: boolean;
  result?: DailyRoundResult;
  newVerifiedEntry?: DailyAnswerEntry | null;
}

/**
 * Evaluates an active guess against the 40–50+ answer bank via server-side Damerau-Levenshtein
 * autocorrect, falling back to the fast 2,000ms AI Arbiter for valid unlisted answers.
 * Returns `{ accepted: false }` on unrecognized answers so the player can keep retrying!
 */
async function evaluateActiveGuess(params: {
  prompt: DailyPromptPublic;
  promptBank: DailyAnswerBankPrompt;
  cleaned: string;
  timeMs: number;
  wrongAttempts: number;
}): Promise<ActiveEvaluation> {
  const { prompt, promptBank, cleaned, timeMs, wrongAttempts } = params;
  if (!cleaned) {
    return { accepted: false };
  }

  // 1. Instant (<20ms) server-side Damerau-Levenshtein autocorrect & exact matcher
  const matched = matchDailyAnswer(cleaned, promptBank);
  if (matched.matched && matched.entry) {
    return {
      accepted: true,
      result: {
        index: prompt.index,
        answerText: cleaned,
        matchedCanonical: matched.entry.canonical,
        wasAutocorrected: matched.wasAutocorrected,
        tier: matched.entry.tier,
        points: matched.entry.tier,
        noteEn: matched.entry.noteEn,
        noteId: matched.entry.noteId,
        timeMs,
        wrongAttempts,
      },
      newVerifiedEntry: null,
    };
  }

  // 2. Fast 2,000ms AI Arbiter check for valid unlisted answers (>= 3 chars)
  if (cleaned.length >= 3) {
    const verdict = await verifyAnswerWithAiArbiter({
      prompt,
      answerText: cleaned,
    });
    if (verdict?.valid && verdict.tier) {
      const entry: DailyAnswerEntry = {
        canonical: verdict.canonical,
        aliases:
          cleaned.toLowerCase() !== verdict.canonical.toLowerCase() ? [cleaned] : [],
        tier: verdict.tier,
        noteEn: verdict.noteEn,
        noteId: verdict.noteId,
      };
      return {
        accepted: true,
        result: {
          index: prompt.index,
          answerText: cleaned,
          matchedCanonical: entry.canonical,
          wasAutocorrected: false,
          tier: entry.tier,
          points: entry.tier,
          noteEn: entry.noteEn,
          noteId: entry.noteId,
          timeMs,
          wrongAttempts,
          arbiterUsed: true,
        },
        newVerifiedEntry: entry,
      };
    }
  }

  return { accepted: false };
}

function buildMissRoundResult(params: {
  roundIndex: number;
  timedOut: boolean;
  skipped: boolean;
  timeMs: number;
  wrongAttempts: number;
}): DailyRoundResult {
  return {
    index: params.roundIndex,
    answerText: '',
    matchedCanonical: null,
    wasAutocorrected: false,
    tier: 0,
    points: 0,
    noteEn: params.skipped
      ? 'Skipped — moved on to the next prompt.'
      : 'Time expired — vault door closed for this round.',
    noteId: params.skipped
      ? 'Dilewati — lanjut ke kategori berikutnya.'
      : 'Waktu habis — pintu brankas tertutup untuk ronde ini.',
    timeMs: params.timeMs,
    wrongAttempts: params.wrongAttempts,
    timedOut: params.timedOut,
    skipped: params.skipped,
  };
}

export async function POST(request: NextRequest) {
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

  const [{ data: puzzleRow }, { data: secretRow }] = await Promise.all([
    service.from('daily_puzzles').select('*').eq('id', body.puzzleId).maybeSingle(),
    service
      .from('daily_puzzle_secrets')
      .select('answer_bank')
      .eq('puzzle_id', body.puzzleId)
      .maybeSingle(),
  ]);

  if (!puzzleRow || !secretRow?.answer_bank) {
    return NextResponse.json({ error: 'Daily puzzle not found.' }, { status: 404 });
  }

  const prompts = puzzleRow.prompts as DailyPromptPublic[];
  const answerBank = secretRow.answer_bank as DailyAnswerBankPrompt[];
  const prompt = prompts[roundIndex];
  const promptBank = answerBank[roundIndex];

  if (!prompt || !promptBank) {
    return NextResponse.json({ error: 'Prompt not found.' }, { status: 404 });
  }

  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  const user = authData.user;

  // ── GUEST PLAY (Server-side grading + Try Again loop, no DB leaderboard write) ──
  if (!user) {
    const guestIp =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'guest';
    const trackerKey = `guest:${guestIp}:${puzzleRow.id}:${roundIndex}`;
    const trackedWrong = Math.max(getTrackedWrongAttempts(trackerKey), clientWrongAttempts);
    const remainingMs = Math.max(0, DAILY_ANSWER_SECONDS * 1000 - clientTimeMs);

    // Timeout or Skip -> finalize round as 0-pt Miss
    if (clientTimedOut || clientSkipped) {
      clearWrongAttempts(trackerKey);
      const missResult = buildMissRoundResult({
        roundIndex,
        timedOut: clientTimedOut,
        skipped: clientSkipped && !clientTimedOut,
        timeMs: clientTimeMs,
        wrongAttempts: trackedWrong,
      });
      const guestCompleted = roundIndex === DAILY_ROUNDS_COUNT - 1;
      const fullAnswerBankByRound = getCompletedAnswerExplorer(answerBank, guestCompleted);
      return NextResponse.json({
        accepted: true,
        finalized: true,
        guest: true,
        roundResult: missResult,
        sampleTopAnswersByRound: fullAnswerBankByRound
          ? fullAnswerBankByRound.map((b) => b.sampleTopAnswers)
          : null,
        fullAnswerBankByRound,
      });
    }

    if (trackedWrong >= DAILY_MAX_WRONG_ATTEMPTS_PER_ROUND) {
      return NextResponse.json(
        {
          accepted: false,
          canRetry: false,
          rateLimited: true,
          remainingMs,
          wrongAttempts: trackedWrong,
          messageEn: 'Max attempts reached for this round — skip or wait for the clock.',
          messageId: 'Batas percobaan ronde tercapai — lewati atau tunggu waktu habis.',
        },
        { status: 429 }
      );
    }

    const evaluation = await evaluateActiveGuess({
      prompt,
      promptBank,
      cleaned,
      timeMs: clientTimeMs,
      wrongAttempts: trackedWrong,
    });

    if (!evaluation.accepted || !evaluation.result) {
      const nextWrong = incrementWrongAttempts(trackerKey);
      return NextResponse.json({
        accepted: false,
        canRetry: nextWrong < DAILY_MAX_WRONG_ATTEMPTS_PER_ROUND,
        remainingMs,
        wrongAttempts: nextWrong,
        messageEn: 'Not accepted. Try another answer.',
        messageId: 'Belum cocok. Coba jawaban lain.',
      });
    }

    clearWrongAttempts(trackerKey);

    let finalBank = answerBank;
    if (evaluation.newVerifiedEntry) {
      finalBank = answerBank.map((b) =>
        b.index === roundIndex
          ? { ...b, answers: [...b.answers, evaluation.newVerifiedEntry!] }
          : b
      );
      void service
        .from('daily_puzzle_secrets')
        .update({ answer_bank: finalBank })
        .eq('puzzle_id', puzzleRow.id);
    }

    const guestCompleted = roundIndex === DAILY_ROUNDS_COUNT - 1;
    const fullAnswerBankByRound = getCompletedAnswerExplorer(finalBank, guestCompleted);

    return NextResponse.json({
      accepted: true,
      finalized: true,
      guest: true,
      roundResult: evaluation.result,
      sampleTopAnswersByRound: fullAnswerBankByRound
        ? fullAnswerBankByRound.map((b) => b.sampleTopAnswers)
        : null,
      fullAnswerBankByRound,
    });
  }

  // ── SIGNED-IN OFFICIAL RUN (Server-verified timer + Krillion Try Again loop) ──
  let { data: run } = await service
    .from('daily_runs')
    .select('*')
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
      .select('*')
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

  // Server-side timer check (25s active clock + 3s network grace = 28s).
  // NEVER reset `round_started_at` on wrong guesses!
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
  const remainingMs = Math.max(0, DAILY_ANSWER_SECONDS * 1000 - elapsedMs);
  const trackerKey = `${typedRun.id}:${roundIndex}`;
  const trackedWrong = Math.max(getTrackedWrongAttempts(trackerKey), clientWrongAttempts);

  let finalResult: DailyRoundResult;
  let finalBank = answerBank;

  if (serverTimedOut || clientSkipped) {
    clearWrongAttempts(trackerKey);
    finalResult = buildMissRoundResult({
      roundIndex,
      timedOut: serverTimedOut,
      skipped: clientSkipped && !serverTimedOut,
      timeMs: Math.min(elapsedMs, 30_000),
      wrongAttempts: trackedWrong,
    });
  } else {
    // Anti-spam guard: cap rejected guesses at 15 per active round
    if (trackedWrong >= DAILY_MAX_WRONG_ATTEMPTS_PER_ROUND) {
      return NextResponse.json(
        {
          accepted: false,
          canRetry: false,
          rateLimited: true,
          remainingMs,
          wrongAttempts: trackedWrong,
          messageEn: 'Max attempts reached for this round — skip or wait for the clock.',
          messageId: 'Batas percobaan ronde tercapai — lewati atau tunggu waktu habis.',
        },
        { status: 429 }
      );
    }

    const evaluation = await evaluateActiveGuess({
      prompt,
      promptBank,
      cleaned,
      timeMs: Math.min(elapsedMs, 30_000),
      wrongAttempts: trackedWrong,
    });

    if (!evaluation.accepted || !evaluation.result) {
      const nextWrong = incrementWrongAttempts(trackerKey);
      // Do NOT advance current_round, do NOT write rounds_data, do NOT reset round_started_at!
      return NextResponse.json({
        accepted: false,
        canRetry: nextWrong < DAILY_MAX_WRONG_ATTEMPTS_PER_ROUND,
        remainingMs,
        wrongAttempts: nextWrong,
        messageEn: 'Not accepted. Try another answer.',
        messageId: 'Belum cocok. Coba jawaban lain.',
      });
    }

    clearWrongAttempts(trackerKey);
    finalResult = evaluation.result;

    // Cache newly AI-verified answers into `daily_puzzle_secrets` for future players
    if (evaluation.newVerifiedEntry) {
      finalBank = answerBank.map((b) =>
        b.index === roundIndex
          ? { ...b, answers: [...b.answers, evaluation.newVerifiedEntry!] }
          : b
      );
      await service
        .from('daily_puzzle_secrets')
        .update({ answer_bank: finalBank })
        .eq('puzzle_id', puzzleRow.id);
    }
  }

  // Finalize round & advance `current_round`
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
    .select('*')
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

    await service
      .from('profiles')
      .update({
        daily_streak: nextStreak,
        best_daily_streak: nextBest,
        last_daily_date: puzzleDateStr,
      })
      .eq('id', user.id);

    streakPayload = {
      daily_streak: nextStreak,
      best_daily_streak: nextBest,
      last_daily_date: puzzleDateStr,
    };

    const { data: lbRows } = await service
      .from('daily_leaderboard')
      .select('*')
      .eq('puzzle_id', puzzleRow.id)
      .order('total_score', { ascending: false })
      .order('completed_at', { ascending: true })
      .limit(15);
    leaderboard = (lbRows ?? []) as DailyLeaderboardEntry[];
  }

  const fullAnswerBankByRound = getCompletedAnswerExplorer(finalBank, isCompleted);

  return NextResponse.json({
    accepted: true,
    finalized: true,
    guest: false,
    roundResult: finalResult,
    run: savedRun as DailyRunRow,
    streak: streakPayload,
    leaderboard,
    sampleTopAnswersByRound: fullAnswerBankByRound
      ? fullAnswerBankByRound.map((b) => b.sampleTopAnswers)
      : null,
    fullAnswerBankByRound,
  });
}
