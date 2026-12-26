import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import {
  canViewFullContestReview,
  deriveSessionFromParticipant,
  resolveContestLobbyStatus,
} from '@/lib/contest-state';
import type { Contest, ContestParticipant, ContestScheduleMode } from '@/lib/types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
};

const PARTICIPANT_STATUS_COLUMNS =
  'contest_id, user_id, registered_at, started_at, finished_at, finish_reason, tab_switch_count, total_score, penalty_minutes, normalized_score, correct_count, wrong_count, partial_count, unanswered_count, duration_seconds, elo_before, elo_after, elo_delta, elo_status, elo_finalized_at, flagged_question_ids';

export async function GET(
  _request: NextRequest,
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

  const db = getServiceClient() ?? supabase;

  const [contestRes, profileRes, partRes, solvesRes] = await Promise.all([
    db
      .from('contests')
      .select(
        'id, slug, starts_at, ends_at, duration_minutes, schedule_mode, show_results_after_finish, rated, created_by'
      )
      .eq('id', id.trim())
      .maybeSingle(),
    supabase.from('profiles').select('id, role').eq('id', user.id).maybeSingle(),
    db
      .from('contest_participants')
      .select(PARTICIPANT_STATUS_COLUMNS)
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
    | 'id'
    | 'slug'
    | 'starts_at'
    | 'ends_at'
    | 'duration_minutes'
    | 'schedule_mode'
    | 'show_results_after_finish'
    | 'rated'
    | 'created_by'
  >;
  const isHostOrAdmin = Boolean(
    profileRes.data?.role === 'admin' || contest.created_by === user.id
  );

  let participant = (partRes.data ?? null) as ContestParticipant | null;
  const hasStandingsEntry = Boolean(
    (participant && participant.finished_at != null) ||
      (!solvesRes.error && Array.isArray(solvesRes.data) && solvesRes.data.length > 0)
  );

  const nowMs = Date.now();
  let resolution = resolveContestLobbyStatus({
    contest,
    attempt: deriveSessionFromParticipant(participant),
    hasStandingsEntry,
    now: nowMs,
  });

  // Idempotent server auto-submit when an in-progress attempt's deadline has passed
  if (resolution.expiredInProgress) {
    await supabase.rpc('finish_contest_attempt', {
      p_contest_id: contest.id,
      p_reason: 'timeout',
    });
    const refreshed = await db
      .from('contest_participants')
      .select(PARTICIPANT_STATUS_COLUMNS)
      .eq('contest_id', contest.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (!refreshed.error && refreshed.data) {
      participant = refreshed.data as ContestParticipant;
    }
    resolution = resolveContestLobbyStatus({
      contest,
      attempt: deriveSessionFromParticipant(participant),
      hasStandingsEntry: true,
      now: Date.now(),
    });
  }

  const reviewAccess = canViewFullContestReview({
    contest,
    lobbyState: resolution.state,
    now: Date.now(),
    isHostOrAdmin,
  });

  const contestMode: ContestScheduleMode =
    contest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';

  const attemptSummary = participant
    ? {
        started_at: participant.started_at,
        finished_at: participant.finished_at,
        finish_reason: participant.finish_reason,
        normalized_score: participant.normalized_score ?? null,
        total_score: participant.total_score,
        correct_count: participant.correct_count ?? 0,
        wrong_count: participant.wrong_count ?? 0,
        partial_count: participant.partial_count ?? 0,
        unanswered_count: participant.unanswered_count ?? 0,
        duration_seconds: participant.duration_seconds ?? null,
        tab_switch_count: participant.tab_switch_count ?? 0,
        elo_before: participant.elo_before ?? null,
        elo_after: participant.elo_after ?? null,
        elo_delta: participant.elo_delta ?? null,
        elo_status: participant.elo_status ?? null,
        elo_finalized_at: participant.elo_finalized_at ?? null,
      }
    : null;

  return NextResponse.json(
    {
      state: resolution.state,
      contestMode,
      endsAt: contest.ends_at,
      showBreakdownAfterFinish: contest.show_results_after_finish !== false,
      reviewUnlocked: reviewAccess.allowed,
      reviewLockedReason: reviewAccess.reason,
      reviewUnlocksAt: reviewAccess.unlocksAt,
      remainingSeconds: resolution.remainingSeconds,
      attemptSummary,
      hasStandingsEntry,
      serverNow: new Date().toISOString(),
    },
    {
      status: 200,
      headers: NO_STORE_HEADERS,
    }
  );
}
