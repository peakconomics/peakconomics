import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import {
  getCachedEditionById,
  getOrLoadCompiledEditionById,
} from '@/lib/daily-edition-cache';

interface StartRoundBody {
  puzzleId?: string;
  roundIndex?: number;
}

/**
 * Stamps `round_started_at = now()` on the server right when the 3s preview ends
 * and the 25s answer clock begins, enabling anti-cheat server-side timer enforcement.
 */
export async function POST(request: NextRequest) {
  let body: StartRoundBody;
  try {
    body = (await request.json()) as StartRoundBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const roundIndex = typeof body.roundIndex === 'number' ? body.roundIndex : 0;
  if (roundIndex < 0 || roundIndex > 6) {
    return NextResponse.json({ error: 'Invalid roundIndex.' }, { status: 400 });
  }

  if (!getSupabaseEnv().isConfigured || !body.puzzleId || body.puzzleId.startsWith('fallback:')) {
    return NextResponse.json({
      guest: true,
      currentRound: roundIndex,
      roundStartedAt: new Date().toISOString(),
    });
  }

  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  const user = authData.user;
  const service = getServiceClient();

  // Pre-warm the compiled edition RAM cache during the 3s->25s transition so the first guess hits memory (<1ms)
  if (service && !getCachedEditionById(body.puzzleId)) {
    void getOrLoadCompiledEditionById(service, body.puzzleId).catch(() => {});
  }

  if (!user || !service) {
    return NextResponse.json({
      guest: true,
      currentRound: roundIndex,
      roundStartedAt: new Date().toISOString(),
    });
  }

  const nowIso = new Date().toISOString();

  const { data: existing, error: findErr } = await service
    .from('daily_runs')
    .select('id, current_round, round_started_at, completed')
    .eq('puzzle_id', body.puzzleId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (findErr) {
    return NextResponse.json({
      guest: true,
      currentRound: roundIndex,
      roundStartedAt: nowIso,
    });
  }

  if (!existing) {
    if (roundIndex !== 0) {
      return NextResponse.json({ error: 'Must start from round 0.' }, { status: 409 });
    }
    const { data: created, error: insErr } = await service
      .from('daily_runs')
      .insert({
        puzzle_id: body.puzzleId,
        user_id: user.id,
        current_round: 0,
        round_started_at: nowIso,
        rounds_data: [],
        total_score: 0,
        completed: false,
      })
      .select('id, current_round, round_started_at')
      .single();

    if (insErr || !created) {
      return NextResponse.json({ error: insErr?.message || 'Failed to start run.' }, { status: 500 });
    }
    return NextResponse.json({
      guest: false,
      runId: created.id,
      currentRound: created.current_round,
      roundStartedAt: created.round_started_at,
    });
  }

  if (existing.completed) {
    return NextResponse.json({ error: 'Today’s run is already completed.' }, { status: 409 });
  }

  if (existing.current_round !== roundIndex) {
    return NextResponse.json(
      {
        error: 'Round sequence mismatch.',
        currentRound: existing.current_round,
        roundStartedAt: existing.round_started_at,
      },
      { status: 409 }
    );
  }

  // Never reset an already-running clock for the same round (anti-refresh timer reset exploit!)
  if (existing.round_started_at) {
    return NextResponse.json({
      guest: false,
      runId: existing.id,
      currentRound: existing.current_round,
      roundStartedAt: existing.round_started_at,
    });
  }

  const { data: updated, error: updErr } = await service
    .from('daily_runs')
    .update({ round_started_at: nowIso })
    .eq('id', existing.id)
    .select('id, current_round, round_started_at')
    .single();

  if (updErr || !updated) {
    return NextResponse.json({ error: updErr?.message || 'Failed to stamp round start.' }, { status: 500 });
  }

  return NextResponse.json({
    guest: false,
    runId: updated.id,
    currentRound: updated.current_round,
    roundStartedAt: updated.round_started_at,
  });
}
