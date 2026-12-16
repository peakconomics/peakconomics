import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { DailyAiGenerationError, ensureDailyPuzzle } from '@/lib/daily-ai-generator';
import { getCompletedAnswerExplorer, getJakartaDateString } from '@/lib/daily-matcher';
import type {
  DailyLeaderboardEntry,
  DailyPuzzlePublic,
  DailyRunRow,
} from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  const today = getJakartaDateString();
  const envConfigured = getSupabaseEnv().isConfigured;
  const service = envConfigured ? getServiceClient() : null;
  const aiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());

  let userId: string | null = null;
  let isAdmin = false;
  let streakInfo = {
    daily_streak: 0,
    best_daily_streak: 0,
    last_daily_date: null as string | null,
  };

  if (envConfigured) {
    try {
      const supabase = await createClient();
      const { data: userRes } = await supabase.auth.getUser();
      userId = userRes.user?.id ?? null;

      if (userId && service) {
        const { data: prof } = await service
          .from('profiles')
          .select('role, daily_streak, best_daily_streak, last_daily_date')
          .eq('id', userId)
          .maybeSingle();
        if (prof) {
          isAdmin = prof.role === 'admin';
          streakInfo = {
            daily_streak: typeof prof.daily_streak === 'number' ? prof.daily_streak : 0,
            best_daily_streak: typeof prof.best_daily_streak === 'number' ? prof.best_daily_streak : 0,
            last_daily_date: (prof.last_daily_date as string | null) ?? null,
          };
        }
      }
    } catch {
      // Treat as guest on auth lookup failure
    }
  }

  if (!service) {
    return NextResponse.json(
      {
        errorCode: 'SUPABASE_UNCONFIGURED',
        error: 'Supabase service credentials are not configured on the server.',
        today,
        streak: streakInfo,
        isAdmin,
        aiConfigured,
        archivePuzzles: [],
      },
      { status: 503 }
    );
  }

  // Load past AI-generated daily puzzles (strictly before today — never leaks today's unplayed prompts)
  const { data: archiveRows } = await service
    .from('daily_puzzles')
    .select('id, puzzle_date, puzzle_number, theme_en, theme_id, subtitle_en, subtitle_id, prompts, source')
    .lt('puzzle_date', today)
    .eq('source', 'ai')
    .order('puzzle_date', { ascending: false })
    .limit(10);

  const archivePuzzles = (archiveRows ?? []) as DailyPuzzlePublic[];

  try {
    const { puzzle, answerBank } = await ensureDailyPuzzle(service, today);

    let run: DailyRunRow | null = null;
    if (userId) {
      const { data: runRow } = await service
        .from('daily_runs')
        .select('*')
        .eq('puzzle_id', puzzle.id)
        .eq('user_id', userId)
        .maybeSingle();
      if (runRow) run = runRow as DailyRunRow;
    }

    const { data: lbRows } = await service
      .from('daily_leaderboard')
      .select('*')
      .eq('puzzle_id', puzzle.id)
      .order('total_score', { ascending: false })
      .order('completed_at', { ascending: true })
      .limit(15);

    const isCompleted = Boolean(run?.completed);
    const fullAnswerBankByRound = getCompletedAnswerExplorer(answerBank, isCompleted);
    const sampleTopAnswersByRound = fullAnswerBankByRound
      ? fullAnswerBankByRound.map((p) => p.sampleTopAnswers)
      : null;

    return NextResponse.json({
      today,
      puzzle,
      run,
      streak: streakInfo,
      isAdmin,
      aiConfigured,
      leaderboard: (lbRows ?? []) as DailyLeaderboardEntry[],
      archivePuzzles,
      sampleTopAnswersByRound,
      fullAnswerBankByRound,
    });
  } catch (err) {
    const isAiErr = err instanceof DailyAiGenerationError;
    const message =
      err instanceof Error ? err.message : 'Unable to generate today’s AI Peak Trillion puzzle.';

    console.error('[PeakTrillion][/api/daily/today] Failed to prepare today puzzle:', message);

    return NextResponse.json(
      {
        errorCode: isAiErr ? err.code : 'DAILY_LOAD_FAILED',
        error:
          isAiErr && err.code === 'AI_KEY_MISSING'
            ? 'GEMINI_API_KEY is not configured. Configure Gemini AI to generate daily puzzles.'
            : 'Unable to generate today’s AI Peak Trillion run right now. Please retry in a moment.',
        diagnostic: isAdmin ? message : undefined,
        today,
        streak: streakInfo,
        isAdmin,
        aiConfigured,
        archivePuzzles,
      },
      { status: 503 }
    );
  }
}
