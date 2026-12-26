import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { computeContestDeadlineMs } from '@/lib/contest-engine';
import {
  buildExamBlueprint,
  canViewFullContestReview,
  deriveSessionFromParticipant,
  maskContestSlotsForLobby,
  resolveContestLobbyStatus,
  stripPreExamProblemMetadata,
} from '@/lib/contest-state';
import { countContestReleaseOrigins } from '@/lib/contest-release';
import {
  CONTEST_CLARIFICATION_COLUMNS,
  CONTEST_DETAIL_COLUMNS,
  CONTEST_SOLVE_COLUMNS,
  PROFILE_BASE_COLUMNS,
} from '@/lib/supabase/columns';
import type {
  Contest,
  ContestScheduleMode,
  ContestSolve,
  ContestStateResponse,
  Profile,
} from '@/lib/types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { id: idOrSlug } = await context.params;
  const lookup = decodeURIComponent(idOrSlug || '').trim();
  if (!lookup) {
    return NextResponse.json({ error: 'Contest identifier is required.' }, { status: 400 });
  }

  const supabase = await createClient();
  const service = getServiceClient();
  const db = service ?? supabase;

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let isAdmin = false;
  if (user) {
    const { data: prof } = await supabase
      .from('profiles')
      .select('id, role')
      .eq('id', user.id)
      .maybeSingle();
    isAdmin = prof?.role === 'admin';
  }

  const contestQuery = db
    .from('contests')
    .select(CONTEST_DETAIL_COLUMNS);
  const { data: contestRow, error: cErr } = UUID_RE.test(lookup)
    ? await contestQuery.eq('id', lookup).maybeSingle()
    : await contestQuery.eq('slug', lookup).maybeSingle();

  if (cErr) {
    return NextResponse.json({ error: cErr.message }, { status: 500 });
  }
  if (!contestRow) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const contest = contestRow as Contest;
  const isHostOrAdmin = Boolean(isAdmin || (user && contest.created_by === user.id));

  // Fetch authoritative server state (user-scoped RPC), registrations, solves, clarifications, and slim blueprint metadata in parallel
  const slotIds = (contest.problems ?? [])
    .map((s) => s.problem_id)
    .filter((v): v is string => Boolean(v));
  const slotCodes = (contest.problems ?? []).map((s) => s.problem_code);

  const metaQuery =
    slotIds.length > 0
      ? db
          .from('problems')
          .select('id, code, domain, format, question_format, points, is_contest_only, is_official, visibility')
          .in('id', slotIds)
      : slotCodes.length > 0
        ? db
            .from('problems')
            .select('id, code, domain, format, question_format, points, is_contest_only, is_official, visibility')
            .in('code', slotCodes)
        : Promise.resolve({ data: [], error: null });

  const [stateResInit, regsRes, solvesRes, clarsRes, metaRes, finalizedEloRes] = await Promise.all([
    supabase.rpc('get_contest_state', { p_contest_id: contest.id }),
    db.from('contest_registrations').select('user_id').eq('contest_id', contest.id),
    db.from('contest_solves').select(CONTEST_SOLVE_COLUMNS).eq('contest_id', contest.id),
    db
      .from('contest_clarifications')
      .select(CONTEST_CLARIFICATION_COLUMNS)
      .eq('contest_id', contest.id)
      .order('created_at', { ascending: false }),
    metaQuery,
    isAdmin
      ? db
          .from('contest_participants')
          .select('user_id')
          .eq('contest_id', contest.id)
          .not('elo_finalized_at', 'is', null)
          .limit(1)
      : Promise.resolve({ data: [], error: null }),
  ]);

  let stateData: ContestStateResponse | null =
    !stateResInit.error && stateResInit.data && typeof stateResInit.data === 'object'
      ? (stateResInit.data as ContestStateResponse)
      : null;

  let serverNowIso = stateData?.server_now ?? new Date().toISOString();
  let serverNowMs = new Date(serverNowIso).getTime();
  if (!Number.isFinite(serverNowMs)) {
    serverNowMs = Date.now();
    serverNowIso = new Date(serverNowMs).toISOString();
  }

  // Idempotent server-side auto-finalize if the user's in-progress session already expired
  const initialParticipant = stateData?.participant ?? null;
  if (user && initialParticipant?.started_at && !initialParticipant?.finished_at) {
    const mode: ContestScheduleMode =
      contest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';
    const personalDeadlineMs = stateData?.deadline_at
      ? new Date(stateData.deadline_at).getTime()
      : computeContestDeadlineMs({
          scheduleMode: mode,
          endsAt: contest.ends_at,
          durationMinutes: contest.duration_minutes,
          startedAt: initialParticipant.started_at,
        });

    if (personalDeadlineMs && serverNowMs >= personalDeadlineMs) {
      await supabase.rpc('finish_contest_attempt', {
        p_contest_id: contest.id,
        p_reason: 'timeout',
      });
      const retryState = await supabase.rpc('get_contest_state', { p_contest_id: contest.id });
      if (!retryState.error && retryState.data && typeof retryState.data === 'object') {
        stateData = retryState.data as ContestStateResponse;
        if (stateData.server_now) {
          serverNowIso = stateData.server_now;
          const parsed = new Date(serverNowIso).getTime();
          if (Number.isFinite(parsed)) serverNowMs = parsed;
        }
      }
    }
  }

  const participant = stateData?.participant ?? null;
  const solves = (solvesRes.data ?? []) as ContestSolve[];
  const hasStandingsEntry = Boolean(
    user &&
      ((participant && participant.finished_at != null) ||
        solves.some((s) => s.user_id === user.id) ||
        (stateData?.standings ?? []).some((row) => row.user_id === user.id))
  );

  const sessionInput = deriveSessionFromParticipant(participant);
  const lobbyResolution = resolveContestLobbyStatus({
    contest,
    attempt: sessionInput,
    hasStandingsEntry,
    now: serverNowMs,
  });
  const lobbyState = lobbyResolution.state;

  const reviewAccess = canViewFullContestReview({
    contest,
    lobbyState,
    now: serverNowMs,
    isHostOrAdmin,
  });

  // Build strictly masked pre-exam schedule rows (ZERO title/code/statement/key leakage)
  const rawMetaRows = (Array.isArray(metaRes.data) ? metaRes.data : []) as Array<{
    id: string;
    code: string;
    domain: string | null;
    format: string | null;
    question_format: string | null;
    points: number | null;
    is_contest_only?: boolean | null;
    is_official?: boolean | null;
    visibility?: string | null;
  }>;
  const metaById = new Map(rawMetaRows.map((r) => [r.id, r]));
  const metaByCode = new Map(rawMetaRows.map((r) => [r.code.toUpperCase(), r]));

  const orderedMetaForOrigins = (contest.problems ?? []).map((slot) => {
    const m =
      (slot.problem_id ? metaById.get(slot.problem_id) : undefined) ??
      metaByCode.get(slot.problem_code.toUpperCase());
    return {
      id: m?.id ?? slot.problem_id ?? slot.problem_code,
      code: m?.code ?? slot.problem_code,
      is_contest_only: m?.is_contest_only ?? null,
      is_official: m?.is_official ?? null,
      visibility: m?.visibility ?? null,
    };
  });
  const releaseOriginCounts = countContestReleaseOrigins(orderedMetaForOrigins, contest.id);

  const orderedRawForMasking = (contest.problems ?? []).map((slot) => {
    const m =
      (slot.problem_id ? metaById.get(slot.problem_id) : undefined) ??
      metaByCode.get(slot.problem_code.toUpperCase());
    return {
      domain: m?.domain ?? 'microeconomics',
      format: m?.format ?? 'MCQ',
      question_format: m?.question_format ?? 'standard',
      points: slot.points ?? m?.points ?? 100,
    };
  });

  const maskedQuestions = stripPreExamProblemMetadata(orderedRawForMasking);
  const blueprint = buildExamBlueprint(maskedQuestions);

  // Strip full review payload if access is not allowed (strict server-side anti-spoiler lock)
  const sanitizedReview = reviewAccess.allowed ? (stateData?.review ?? []) : [];
  const reviewLockedReason = reviewAccess.allowed
    ? null
    : (stateData?.review_locked_reason ?? reviewAccess.reason);

  // Fetch already-saved mistake IDs for completed participants so UI initializes cleanly
  let savedMistakeIds: string[] = [];
  if (user && lobbyState === 'COMPLETED' && reviewAccess.allowed) {
    const mRes = await supabase
      .from('user_mistake_notebook')
      .select('problem_id')
      .eq('user_id', user.id)
      .eq('source_contest_id', contest.id);
    if (!mRes.error && Array.isArray(mRes.data)) {
      savedMistakeIds = (mRes.data as Array<{ problem_id: string }>).map((r) => r.problem_id);
    }
  }

  const regIds = ((regsRes.data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id);
  const clarifications = (clarsRes.data ?? []) as Array<{
    id: string;
    user_id: string;
    problem_label: string;
    question: string;
    answer: string | null;
    created_at: string;
  }>;
  const proctorUserIds = (stateData?.host_proctor_summary ?? []).map((p) => p.user_id);

  const profileIds = Array.from(
    new Set([
      ...regIds,
      ...solves.map((s) => s.user_id),
      ...clarifications.map((c) => c.user_id),
      ...proctorUserIds,
    ])
  ).filter(Boolean);

  const profilesMap: Record<string, Profile> = {};
  if (profileIds.length > 0) {
    const { data: profRows } = await db
      .from('profiles')
      .select(PROFILE_BASE_COLUMNS)
      .in('id', profileIds);
    for (const p of (profRows ?? []) as Profile[]) {
      profilesMap[p.id] = p;
    }
  }

  // Mask `contest.problems` codes/IDs for non-admins when pre-exam or spoiler-locked
  const shouldMaskContestSlots =
    !isAdmin &&
    (lobbyState === 'UPCOMING' ||
      lobbyState === 'NOT_STARTED' ||
      lobbyState === 'IN_PROGRESS' ||
      (lobbyState === 'COMPLETED' && !reviewAccess.allowed));

  const safeContest = maskContestSlotsForLobby(contest, shouldMaskContestSlots);

  const safeState: ContestStateResponse | null = stateData
    ? {
        ...stateData,
        review: sanitizedReview,
        review_locked_reason: reviewLockedReason,
        // Never leak host proctor details to non-hosts
        host_proctor_summary: isHostOrAdmin ? stateData.host_proctor_summary : [],
      }
    : null;

  const hasFinalizedElo = Boolean(
    isAdmin && !finalizedEloRes.error && Array.isArray(finalizedEloRes.data) && finalizedEloRes.data.length > 0
  );

  return NextResponse.json(
    {
      contest: safeContest,
      serverNow: serverNowIso,
      lobbyState,
      remainingSeconds: lobbyResolution.remainingSeconds,
      hasStandingsEntry,
      blueprint,
      maskedQuestions,
      releaseOriginCounts: isAdmin ? releaseOriginCounts : null,
      hasFinalizedElo,
      reviewAllowed: reviewAccess.allowed,
      reviewLockedReason,
      reviewUnlocksAt: reviewAccess.unlocksAt,
      state: safeState,
      registered: Boolean(user && regIds.includes(user.id)),
      registrationCount: regIds.length,
      solves,
      clarifications,
      profiles: profilesMap,
      savedMistakeIds,
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
    }
  );
}
