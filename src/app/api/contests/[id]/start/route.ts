import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { computeContestDeadlineMs } from '@/lib/contest-engine';
import {
  deriveSessionFromParticipant,
  isAttemptCompleted,
  resolveContestLobbyStatus,
} from '@/lib/contest-state';
import type { Contest, ContestParticipant, ContestScheduleMode } from '@/lib/types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
};

interface StartContestBody {
  resume?: boolean;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id || !id.trim()) {
    return NextResponse.json({ error: 'Contest ID is required.' }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  let body: StartContestBody = {};
  try {
    const raw = await request.text();
    if (raw.trim()) body = JSON.parse(raw) as StartContestBody;
  } catch {
    body = {};
  }

  const db = getServiceClient() ?? supabase;

  const [contestRes, partRes, solvesRes] = await Promise.all([
    db
      .from('contests')
      .select('id, slug, starts_at, ends_at, duration_minutes, schedule_mode')
      .eq('id', id.trim())
      .maybeSingle(),
    db
      .from('contest_participants')
      .select('contest_id, user_id, started_at, finished_at, finish_reason')
      .eq('contest_id', id.trim())
      .eq('user_id', user.id)
      .maybeSingle(),
    db
      .from('contest_solves')
      .select('contest_id')
      .eq('contest_id', id.trim())
      .eq('user_id', user.id)
      .limit(1),
  ]);

  if (contestRes.error || !contestRes.data) {
    return NextResponse.json(
      { error: 'Contest not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const contest = contestRes.data as Pick<
    Contest,
    'id' | 'slug' | 'starts_at' | 'ends_at' | 'duration_minutes' | 'schedule_mode'
  >;
  const participant = (partRes.data ?? null) as ContestParticipant | null;
  const hasStandingsEntry = Boolean(
    (participant && participant.finished_at != null) ||
      (!solvesRes.error && Array.isArray(solvesRes.data) && solvesRes.data.length > 0)
  );

  const attempt = deriveSessionFromParticipant(participant);
  const nowMs = Date.now();
  const resolution = resolveContestLobbyStatus({
    contest,
    attempt,
    hasStandingsEntry,
    now: nowMs,
  });

  // 1. Completed attempt (including standings-row fallback or expired deadline): HTTP 409 ALREADY_COMPLETED
  if (isAttemptCompleted(attempt, hasStandingsEntry) || resolution.state === 'COMPLETED') {
    if (resolution.expiredInProgress) {
      await supabase.rpc('finish_contest_attempt', {
        p_contest_id: contest.id,
        p_reason: 'timeout',
      });
    }
    return NextResponse.json(
      {
        code: 'ALREADY_COMPLETED',
        state: 'COMPLETED',
        error: 'You have already completed this contest.',
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  // 2. Existing active in-progress session when caller clicked fresh Start (not Resume): HTTP 409 ALREADY_IN_PROGRESS
  if (resolution.state === 'IN_PROGRESS' && body.resume !== true) {
    const mode: ContestScheduleMode =
      contest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';
    const dlMs = computeContestDeadlineMs({
      scheduleMode: mode,
      endsAt: contest.ends_at,
      durationMinutes: contest.duration_minutes,
      startedAt: participant?.started_at,
    });
    return NextResponse.json(
      {
        code: 'ALREADY_IN_PROGRESS',
        state: 'IN_PROGRESS',
        server_now: new Date(nowMs).toISOString(),
        deadline_at: dlMs ? new Date(dlMs).toISOString() : contest.ends_at,
        error: 'An active exam session is already in progress.',
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  // 3. Start or Resume via authoritative Postgres RPC
  const { data: rpcData, error: rpcErr } = await supabase.rpc('start_contest_attempt', {
    p_contest_id: contest.id,
  });

  if (rpcErr) {
    const msg = rpcErr.message || 'Failed to start contest attempt.';
    if (/contest_not_started/i.test(msg)) {
      return NextResponse.json(
        { code: 'CONTEST_NOT_STARTED', error: msg },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    if (/contest_ended/i.test(msg)) {
      return NextResponse.json(
        { code: 'CONTEST_ENDED', error: msg },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json({ error: msg }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const payload = (rpcData ?? {}) as {
    server_now?: string;
    deadline_at?: string;
    finished_at?: string | null;
  };

  if (payload.finished_at) {
    return NextResponse.json(
      {
        code: 'ALREADY_COMPLETED',
        state: 'COMPLETED',
        error: 'Contest attempt already finished.',
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      started: true,
      state: 'IN_PROGRESS',
      server_now: payload.server_now ?? new Date().toISOString(),
      deadline_at: payload.deadline_at ?? contest.ends_at,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
