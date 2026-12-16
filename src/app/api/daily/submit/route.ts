import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { verifyAnswerWithAiArbiter } from '@/lib/daily-ai-generator';
import { CURATED_DAILY_PACKS, selectCuratedFallbackPack } from '@/lib/daily-fallback-puzzles';
import {
  DAILY_ROUNDS_COUNT,
  DAILY_SERVER_GRACE_SECONDS,
  getJakartaDateString,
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

interface SubmitRoundBody {
  mode?: 'daily' | 'practice';
  puzzleId?: string;
  practicePackKey?: string;
  roundIndex?: number;
  answerText?: string;
  timedOut?: boolean;
  timeMs?: number;
}

async function gradeSinglePrompt(params: {
  prompt: DailyPromptPublic;
  promptBank: DailyAnswerBankPrompt;
  rawAnswer: string;
  timedOut: boolean;
  timeMs: number;
}): Promise<{ result: DailyRoundResult; newVerifiedEntry: DailyAnswerEntry | null }> {
  const cleaned = params.rawAnswer.trim().slice(0, 120);

  if (params.timedOut || !cleaned) {
    return {
      result: {
        index: params.prompt.index,
        answerText: cleaned,
        matchedCanonical: null,
        tier: 0,
        points: 0,
        noteEn: params.timedOut
          ? 'Time expired — vault door closed for this round.'
          : 'No answer entered.',
        noteId: params.timedOut
          ? 'Waktu habis — pintu brankas tertutup untuk ronde ini.'
          : 'Tidak ada jawaban yang dikirim.',
        timeMs: params.timeMs,
        timedOut: params.timedOut,
      },
      newVerifiedEntry: null,
    };
  }

  // 1. Deterministic normalized + bounded Levenshtein dictionary match
  const matched = matchDailyAnswer(cleaned, params.promptBank);
  if (matched.matched && matched.entry) {
    return {
      result: {
        index: params.prompt.index,
        answerText: cleaned,
        matchedCanonical: matched.entry.canonical,
        tier: matched.entry.tier,
        points: matched.entry.tier,
        noteEn: matched.entry.noteEn,
        noteId: matched.entry.noteId,
        timeMs: params.timeMs,
      },
      newVerifiedEntry: null,
    };
  }

  // 2. Smart AI Arbiter fallback for valid unlisted answers (>= 3 chars)
  if (cleaned.length >= 3) {
    const verdict = await verifyAnswerWithAiArbiter({
      prompt: params.prompt,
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
        result: {
          index: params.prompt.index,
          answerText: cleaned,
          matchedCanonical: entry.canonical,
          tier: entry.tier,
          points: entry.tier,
          noteEn: entry.noteEn,
          noteId: entry.noteId,
          timeMs: params.timeMs,
          arbiterUsed: true,
        },
        newVerifiedEntry: entry,
      };
    }
  }

  return {
    result: {
      index: params.prompt.index,
      answerText: cleaned,
      matchedCanonical: null,
      tier: 0,
      points: 0,
      noteEn: 'Not recognized as a valid answer for this economics category.',
      noteId: 'Tidak dikenali sebagai jawaban valid untuk kategori ekonomi ini.',
      timeMs: params.timeMs,
    },
    newVerifiedEntry: null,
  };
}

export async function POST(request: NextRequest) {
  let body: SubmitRoundBody;
  try {
    body = (await request.json()) as SubmitRoundBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const mode = body.mode === 'practice' ? 'practice' : 'daily';
  const roundIndex = typeof body.roundIndex === 'number' ? body.roundIndex : -1;
  if (roundIndex < 0 || roundIndex >= DAILY_ROUNDS_COUNT) {
    return NextResponse.json({ error: 'Invalid roundIndex.' }, { status: 400 });
  }

  const rawAnswer = typeof body.answerText === 'string' ? body.answerText.slice(0, 120) : '';
  const clientTimedOut = Boolean(body.timedOut);
  const clientTimeMs = Math.max(0, Math.min(30_000, Math.round(body.timeMs ?? 0)));

  // ── UNLIMITED PRACTICE MODE (Unranked, zero DB streak/leaderboard mutation) ──
  if (mode === 'practice') {
    const pack =
      CURATED_DAILY_PACKS.find((p) => p.packKey === body.practicePackKey) ??
      CURATED_DAILY_PACKS[0];
    const prompt = pack.prompts[roundIndex];
    const promptBank = pack.answerBank[roundIndex];

    const { result } = await gradeSinglePrompt({
      prompt,
      promptBank,
      rawAnswer,
      timedOut: clientTimedOut,
      timeMs: clientTimeMs,
    });

    return NextResponse.json({
      mode: 'practice',
      roundResult: result,
      sampleTopAnswersByRound:
        roundIndex === DAILY_ROUNDS_COUNT - 1
          ? pack.answerBank.map((b) => b.sampleTopAnswers)
          : null,
    });
  }

  // ── OFFICIAL DAILY RUN (Server-verified timer + secret answer bank) ──
  const today = getJakartaDateString();
  const envConfigured = getSupabaseEnv().isConfigured;
  const service = envConfigured ? getServiceClient() : null;

  // Fallback grading when DB migration 006 is not active yet
  if (!service || !body.puzzleId || body.puzzleId.startsWith('fallback:')) {
    const pack = selectCuratedFallbackPack(today);
    const { result } = await gradeSinglePrompt({
      prompt: pack.prompts[roundIndex],
      promptBank: pack.answerBank[roundIndex],
      rawAnswer,
      timedOut: clientTimedOut,
      timeMs: clientTimeMs,
    });

    return NextResponse.json({
      mode: 'daily',
      guest: true,
      roundResult: result,
      sampleTopAnswersByRound:
        roundIndex === DAILY_ROUNDS_COUNT - 1
          ? pack.answerBank.map((b) => b.sampleTopAnswers)
          : null,
    });
  }

  // Load puzzle & secret bank via service_role ONLY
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

  // Identify signed-in player (if any)
  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  const user = authData.user;

  // Guest daily play: server grades cleanly without leaking secrets, no leaderboard write
  if (!user) {
    const { result, newVerifiedEntry } = await gradeSinglePrompt({
      prompt,
      promptBank,
      rawAnswer,
      timedOut: clientTimedOut,
      timeMs: clientTimeMs,
    });

    if (newVerifiedEntry) {
      const updatedBank = answerBank.map((b) =>
        b.index === roundIndex ? { ...b, answers: [...b.answers, newVerifiedEntry] } : b
      );
      void service
        .from('daily_puzzle_secrets')
        .update({ answer_bank: updatedBank })
        .eq('puzzle_id', puzzleRow.id);
    }

    return NextResponse.json({
      mode: 'daily',
      guest: true,
      roundResult: result,
      sampleTopAnswersByRound:
        roundIndex === DAILY_ROUNDS_COUNT - 1
          ? answerBank.map((b) => b.sampleTopAnswers)
          : null,
    });
  }

  // Signed-in official run: enforce round sequence & server-side timer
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
      return NextResponse.json({ error: createErr?.message || 'Failed to create run.' }, { status: 500 });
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

  // Server-side timer anti-cheat verification (25s + 4s network grace = 29s)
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

  const { result, newVerifiedEntry } = await gradeSinglePrompt({
    prompt,
    promptBank,
    rawAnswer,
    timedOut: serverTimedOut,
    timeMs: Math.min(elapsedMs, 30_000),
  });

  // Cache newly AI-verified answers into `daily_puzzle_secrets` for future players
  if (newVerifiedEntry) {
    const updatedBank = answerBank.map((b) =>
      b.index === roundIndex ? { ...b, answers: [...b.answers, newVerifiedEntry] } : b
    );
    await service
      .from('daily_puzzle_secrets')
      .update({ answer_bank: updatedBank })
      .eq('puzzle_id', puzzleRow.id);
  }

  const nextRounds = [...(typedRun.rounds_data ?? []), result];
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
    .eq('current_round', roundIndex) // Optimistic concurrency guard against parallel double-submits
    .select('*')
    .maybeSingle();

  if (saveErr || !savedRun) {
    return NextResponse.json(
      { error: saveErr?.message || 'Round already submitted.' },
      { status: 409 }
    );
  }

  // Update daily streak atomically upon completing round 7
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

  return NextResponse.json({
    mode: 'daily',
    guest: false,
    roundResult: result,
    run: savedRun as DailyRunRow,
    streak: streakPayload,
    leaderboard,
    sampleTopAnswersByRound: isCompleted ? answerBank.map((b) => b.sampleTopAnswers) : null,
  });
}
