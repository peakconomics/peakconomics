import { NextResponse, type NextRequest } from 'next/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { DailyAiGenerationError, ensureDailyPuzzle } from '@/lib/daily-ai-generator';
import { DAILY_LEADERBOARD_COLUMNS } from '@/lib/daily-guess-handler';
import { getJakartaDateString } from '@/lib/daily-matcher';
import type { DailyLeaderboardEntry } from '@/lib/types';

export const maxDuration = 60;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Cookie-free, Vercel Edge-cached public Peak Trillion edition endpoint.
 * Strictly returns ONLY prompts, round counts, theme metadata, and spoiler-free
 * leaderboard — NEVER exposes unrevealed answer banks.
 */
export async function GET(request: NextRequest) {
  const today = getJakartaDateString();
  const rawDate = request.nextUrl.searchParams.get('date')?.trim() ?? '';
  const editionDate = rawDate && DATE_RE.test(rawDate) ? rawDate : today;

  // Prevent peeking at future editions
  if (editionDate > today) {
    return NextResponse.json(
      { errorCode: 'EDITION_NOT_AVAILABLE', error: 'Future edition is not available.' },
      { status: 404 }
    );
  }

  const envConfigured = getSupabaseEnv().isConfigured;
  const service = envConfigured ? getServiceClient() : null;
  const aiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());

  if (!service) {
    return NextResponse.json(
      {
        errorCode: 'SUPABASE_UNCONFIGURED',
        error: 'Supabase service credentials are not configured on the server.',
        today,
        editionDate,
        aiConfigured,
      },
      { status: 503 }
    );
  }

  try {
    const { puzzle, answerBank, generatedNow } = await ensureDailyPuzzle(service, editionDate);

    const { data: lbRows } = await service
      .from('daily_leaderboard')
      .select(DAILY_LEADERBOARD_COLUMNS)
      .eq('puzzle_id', puzzle.id)
      .order('total_score', { ascending: false })
      .order('completed_at', { ascending: true })
      .limit(15);

    const totalByRound = new Map<number, number>();
    for (const roundBank of answerBank) {
      totalByRound.set(roundBank.index, roundBank.answers.length);
    }

    const rounds = puzzle.prompts.map((pr) => ({
      roundIndex: pr.index,
      prompt_id: pr.promptId,
      prompt_en: pr.promptEn,
      isFiniteSet: Boolean(pr.isFiniteSet),
      totalAnswers: totalByRound.get(pr.index) ?? 0,
    }));

    const cacheControl = generatedNow
      ? 'public, s-maxage=60, stale-while-revalidate=300'
      : 'public, s-maxage=600, stale-while-revalidate=3600';

    return NextResponse.json(
      {
        today,
        editionDate: puzzle.puzzle_date,
        theme: {
          en: puzzle.theme_en,
          id: puzzle.theme_id,
          subtitleEn: puzzle.subtitle_en,
          subtitleId: puzzle.subtitle_id,
        },
        pillar: puzzle.theme_en,
        puzzle,
        rounds,
        aiConfigured,
        leaderboard: (lbRows ?? []) as DailyLeaderboardEntry[],
      },
      {
        status: 200,
        headers: {
          'Cache-Control': cacheControl,
        },
      }
    );
  } catch (err) {
    const isAiErr = err instanceof DailyAiGenerationError;
    const message =
      err instanceof Error ? err.message : 'Unable to generate today’s AI Peak Trillion puzzle.';

    console.error('[PeakTrillion][/api/daily/today] Failed to prepare edition:', message);

    return NextResponse.json(
      {
        errorCode: isAiErr ? err.code : 'DAILY_LOAD_FAILED',
        error:
          isAiErr && err.code === 'AI_KEY_MISSING'
            ? 'Daily edition generation is not configured on the server.'
            : 'Unable to prepare today’s Peak Trillion edition right now. Please retry shortly.',
        today,
        editionDate,
        aiConfigured,
      },
      { status: 503 }
    );
  }
}
