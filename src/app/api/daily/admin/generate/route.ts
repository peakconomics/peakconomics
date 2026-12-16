import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import {
  clearDailyPuzzleForDate,
  DailyAiGenerationError,
  ensureDailyPuzzle,
} from '@/lib/daily-ai-generator';
import { getJakartaDateString, shiftDateString } from '@/lib/daily-matcher';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Admin-only endpoint to reset and/or regenerate Peak Trillion AI puzzles.
 *
 * Body options:
 * - `target`: `'today' | 'tomorrow'` (default `'tomorrow'`)
 * - `date`: optional explicit `YYYY-MM-DD` override (e.g. `'2026-12-16'`)
 * - `clearRuns`: when `true` (default `true` for `'today'`), clears stale runs, secrets,
 *   and same-day streak stamps before inserting the brand-new AI puzzle (`source = 'ai'`)
 * - `clearOnly`: when `true`, deletes stale puzzle/runs/secrets for `targetDate` without
 *   immediately calling Gemini (next `/daily` load will trigger fresh AI generation)
 */
export async function POST(request: NextRequest) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  const user = authData.user;
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'SUPABASE_SERVICE_ROLE_KEY required.' }, { status: 503 });
  }

  const { data: prof } = await service
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!prof || prof.role !== 'admin') {
    return NextResponse.json({ error: 'Administrator privileges required.' }, { status: 403 });
  }

  let target: 'today' | 'tomorrow' = 'tomorrow';
  let explicitDate: string | null = null;
  let clearRuns: boolean | undefined;
  let clearOnly = false;

  try {
    const body = (await request.json()) as {
      target?: string;
      date?: string;
      clearRuns?: boolean;
      clearOnly?: boolean;
    };
    if (body.target === 'today') target = 'today';
    if (typeof body.date === 'string' && DATE_RE.test(body.date.trim())) {
      explicitDate = body.date.trim();
    }
    if (typeof body.clearRuns === 'boolean') clearRuns = body.clearRuns;
    if (body.clearOnly === true) clearOnly = true;
  } catch {
    // default tomorrow
  }

  const today = getJakartaDateString();
  const targetDate = explicitDate ?? (target === 'today' ? today : shiftDateString(today, 1));
  const shouldClearRuns = clearRuns ?? (target === 'today' || Boolean(explicitDate));

  try {
    if (clearOnly) {
      const cleared = await clearDailyPuzzleForDate(service, targetDate);
      return NextResponse.json({
        ok: true,
        clearedOnly: true,
        target,
        puzzleDate: targetDate,
        deletedPuzzleId: cleared.deletedPuzzleId,
        clearedStaleRuns: cleared.clearedRuns,
        aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      });
    }

    const res = await ensureDailyPuzzle(service, targetDate, {
      forceRegenerate: true,
      clearRuns: shouldClearRuns,
    });

    return NextResponse.json({
      ok: true,
      target,
      puzzleDate: targetDate,
      puzzle: res.puzzle,
      modelUsed: res.modelUsed ?? null,
      clearedStaleRuns: res.clearedStaleRuns ?? 0,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  } catch (err) {
    const isAiErr = err instanceof DailyAiGenerationError;
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Generation failed.',
        errorCode: isAiErr ? err.code : 'ADMIN_GENERATE_FAILED',
      },
      { status: isAiErr ? 503 : 500 }
    );
  }
}
