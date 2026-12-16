import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { ensureDailyPuzzle } from '@/lib/daily-ai-generator';
import { getJakartaDateString, shiftDateString } from '@/lib/daily-matcher';

/**
 * Admin-only endpoint to trigger a fresh Peak Trillion AI generation for today or tomorrow.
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
  try {
    const body = (await request.json()) as { target?: string };
    if (body.target === 'today') target = 'today';
  } catch {
    // default tomorrow
  }

  const today = getJakartaDateString();
  const targetDate = target === 'today' ? today : shiftDateString(today, 1);

  try {
    const res = await ensureDailyPuzzle(service, targetDate, {
      forceRegenerate: true,
      sourceOverride: 'admin',
    });

    return NextResponse.json({
      ok: true,
      target,
      puzzleDate: targetDate,
      puzzle: res.puzzle,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Generation failed.' },
      { status: 500 }
    );
  }
}
