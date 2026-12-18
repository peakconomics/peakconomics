import { NextResponse, type NextRequest } from 'next/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { ensureDailyPuzzle } from '@/lib/daily-ai-generator';
import { getJakartaDateString, shiftDateString } from '@/lib/daily-matcher';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/**
 * Scheduled Vercel Cron route (`0 16 * * *` UTC = 23:00 WIB / 00:00 WITA).
 * Guarantees both today's and tomorrow's Peak Trillion editions are generated and saved
 * automatically with zero admin intervention.
 */
export async function GET(request: NextRequest) {
  const authCheck = verifyCronAuthorization(
    request.headers.get('authorization'),
    process.env.CRON_SECRET
  );
  if (!authCheck.authorized) {
    return NextResponse.json({ error: authCheck.error ?? 'Unauthorized' }, { status: 401 });
  }

  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'SUPABASE_SERVICE_ROLE_KEY required.' }, { status: 503 });
  }

  const today = getJakartaDateString();
  const tomorrow = shiftDateString(today, 1);

  try {
    // Generate sequentially so tomorrow's Stage 1 blueprint sees today's theme & prompts in its 30-day dedup window
    const todayRes = await ensureDailyPuzzle(service, today);
    const tomorrowRes = await ensureDailyPuzzle(service, tomorrow);

    const todayCounts = todayRes.answerBank.map((round) => round.answers.length);
    const tomorrowCounts = tomorrowRes.answerBank.map((round) => round.answers.length);

    return NextResponse.json({
      ok: true,
      todayDate: today,
      tomorrowDate: tomorrow,
      todayStatus: todayRes.generatedNow ? 'generated' : 'already_exists',
      tomorrowStatus: tomorrowRes.generatedNow ? 'generated' : 'already_exists',
      todayTheme: todayRes.puzzle.theme_en,
      tomorrowTheme: tomorrowRes.puzzle.theme_en,
      totalAnswersPerRound: {
        today: todayCounts,
        tomorrow: tomorrowCounts,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Cron generation failed.' },
      { status: 500 }
    );
  }
}
