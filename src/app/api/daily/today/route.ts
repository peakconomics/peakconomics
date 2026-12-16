import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { ensureDailyPuzzle } from '@/lib/daily-ai-generator';
import { selectCuratedFallbackPack } from '@/lib/daily-fallback-puzzles';
import { getJakartaDateString } from '@/lib/daily-matcher';
import type {
  DailyLeaderboardEntry,
  DailyPuzzlePublic,
  DailyRunRow,
} from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  const today = getJakartaDateString();
  const envConfigured = getSupabaseEnv().isConfigured;
  const service = envConfigured ? getServiceClient() : null;

  let userId: string | null = null;
  let isAdmin = false;
  let streakInfo = { daily_streak: 0, best_daily_streak: 0, last_daily_date: null as string | null };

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

  // Primary Supabase-backed path
  if (service) {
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

      const sampleTopAnswersByRound = run?.completed
        ? answerBank.map((p) => p.sampleTopAnswers)
        : null;

      return NextResponse.json({
        storageMode: 'supabase',
        today,
        puzzle,
        run,
        streak: streakInfo,
        isAdmin,
        aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
        leaderboard: (lbRows ?? []) as DailyLeaderboardEntry[],
        sampleTopAnswersByRound,
      });
    } catch {
      // Fall through cleanly if migration 006 hasn't been applied yet
    }
  }

  // Zero-failure curated fallback payload (NEVER includes answer_bank)
  const pack = selectCuratedFallbackPack(today);
  const fallbackPuzzle: DailyPuzzlePublic = {
    id: `fallback:${today}:${pack.packKey}`,
    puzzle_date: today,
    puzzle_number: 1,
    theme_en: pack.themeEn,
    theme_id: pack.themeId,
    subtitle_en: pack.subtitleEn,
    subtitle_id: pack.subtitleId,
    prompts: pack.prompts,
    source: 'curated',
  };

  return NextResponse.json({
    storageMode: 'fallback',
    today,
    puzzle: fallbackPuzzle,
    run: null,
    streak: streakInfo,
    isAdmin,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    leaderboard: [],
    sampleTopAnswersByRound: null,
  });
}
