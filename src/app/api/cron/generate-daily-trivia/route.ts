import { NextResponse, type NextRequest } from 'next/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { ensureDailyPuzzle } from '@/lib/daily-ai-generator';
import { getJakartaDateString, shiftDateString } from '@/lib/daily-matcher';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Scheduled nightly Vercel Cron route to pre-generate tomorrow's Peak Trillion puzzle
 * (in Asia/Jakarta UTC+7 calendar time). Secured with `CRON_SECRET`.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { error: 'CRON_SECRET is not configured on the server.' },
      { status: 503 }
    );
  }
  const authHeader = request.headers.get('authorization');
  if (authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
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
    // Generate sequentially so tomorrow's prompt includes today's theme in the 14-day dedup list
    const todayRes = await ensureDailyPuzzle(service, today);
    const tomorrowRes = await ensureDailyPuzzle(service, tomorrow);

    return NextResponse.json({
      ok: true,
      today: {
        date: today,
        theme: todayRes.puzzle.theme_en,
        source: todayRes.puzzle.source,
        modelUsed: todayRes.modelUsed ?? null,
        generatedNow: todayRes.generatedNow,
      },
      tomorrow: {
        date: tomorrow,
        theme: tomorrowRes.puzzle.theme_en,
        source: tomorrowRes.puzzle.source,
        modelUsed: tomorrowRes.modelUsed ?? null,
        generatedNow: tomorrowRes.generatedNow,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Cron generation failed.' },
      { status: 500 }
    );
  }
}
