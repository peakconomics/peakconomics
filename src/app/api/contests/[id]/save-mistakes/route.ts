import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import {
  canViewFullContestReview,
  deriveContestLobbyState,
  deriveSessionFromParticipant,
} from '@/lib/contest-state';
import { normalizePublicDomain } from '@/lib/domains';
import { normalizeStatementsMap, type StatementsInput } from '@/lib/i18n/localized';
import type { Contest, ContestParticipant } from '@/lib/types';

interface SaveMistakesBody {
  problemIds?: string[];
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { id: contestId } = await context.params;
  if (!contestId || !contestId.trim()) {
    return NextResponse.json({ error: 'Contest ID is required.' }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: SaveMistakesBody = {};
  try {
    body = (await request.json()) as SaveMistakesBody;
  } catch {
    body = {};
  }

  const requestedIds = Array.isArray(body.problemIds)
    ? Array.from(
        new Set(
          body.problemIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        )
      )
    : [];

  if (requestedIds.length === 0) {
    return NextResponse.json({ savedCount: 0, problemIds: [] }, { status: 200 });
  }

  const db = getServiceClient() ?? supabase;

  const [{ data: contestRow }, { data: participantRow }, { data: profileRow }] = await Promise.all([
    db
      .from('contests')
      .select('id, slug, title_id, title_en, starts_at, ends_at, duration_minutes, schedule_mode, show_results_after_finish, created_by, problems')
      .eq('id', contestId.trim())
      .maybeSingle(),
    db
      .from('contest_participants')
      .select('contest_id, user_id, started_at, finished_at, finish_reason')
      .eq('contest_id', contestId.trim())
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase.from('profiles').select('id, role').eq('id', user.id).maybeSingle(),
  ]);

  if (!contestRow) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const contest = contestRow as Pick<
    Contest,
    | 'id'
    | 'slug'
    | 'title_id'
    | 'title_en'
    | 'starts_at'
    | 'ends_at'
    | 'duration_minutes'
    | 'schedule_mode'
    | 'show_results_after_finish'
    | 'created_by'
    | 'problems'
  >;

  const isHostOrAdmin = Boolean(
    profileRow?.role === 'admin' || contest.created_by === user.id
  );

  const lobbyState = deriveContestLobbyState({
    contest,
    session: deriveSessionFromParticipant(participantRow as ContestParticipant | null),
    now: Date.now(),
  });

  const reviewAccess = canViewFullContestReview({
    contest,
    lobbyState,
    now: Date.now(),
    isHostOrAdmin,
  });

  if (lobbyState !== 'COMPLETED' || !reviewAccess.allowed) {
    return NextResponse.json(
      {
        error: 'REVIEW_LOCKED',
        message: 'Mistake notebook saving is available only after your contest review unlocks.',
      },
      { status: 403 }
    );
  }

  // Strictly restrict problemIds to problems actually attached to this contest
  const validContestProblemIds = new Set(
    (contest.problems ?? [])
      .map((s) => s.problem_id)
      .filter((v): v is string => Boolean(v))
  );
  const filteredIds = requestedIds.filter(
    (pid) => validContestProblemIds.size === 0 || validContestProblemIds.has(pid)
  );

  if (filteredIds.length === 0) {
    return NextResponse.json({ savedCount: 0, problemIds: [] }, { status: 200 });
  }

  const { data: problemRows } = await db
    .from('problems')
    .select('id, code, domain, rating, statements, is_contest_only, visibility')
    .in('id', filteredIds);

  const contestTitle = (contest.title_id || contest.title_en || contest.slug).trim();
  const upsertRows = ((problemRows ?? []) as Array<Record<string, unknown>>).map((row) => {
    const statements = normalizeStatementsMap(row.statements as StatementsInput);
    const isContestOnly =
      row.is_contest_only === true || row.visibility === 'contest_only';
    return {
      user_id: user.id,
      problem_id: String(row.id),
      problem_code: typeof row.code === 'string' && row.code.trim() ? row.code.trim() : 'CNT',
      title_id: statements.id.title || '',
      title_en: statements.en.title || '',
      domain: normalizePublicDomain(typeof row.domain === 'string' ? row.domain : null),
      rating: typeof row.rating === 'number' && Number.isFinite(row.rating) ? row.rating : 1200,
      source_contest_id: contest.id,
      source_contest_slug: contest.slug,
      source_contest_title: contestTitle,
      is_contest_only: isContestOnly,
    };
  });

  if (upsertRows.length === 0) {
    return NextResponse.json({ savedCount: 0, problemIds: [] }, { status: 200 });
  }

  const { error: upsertErr } = await supabase
    .from('user_mistake_notebook')
    .upsert(upsertRows, { onConflict: 'user_id,problem_id' });

  if (upsertErr) {
    return NextResponse.json(
      {
        error: upsertErr.message || 'Failed to save mistakes to notebook.',
      },
      { status: 500 }
    );
  }

  return NextResponse.json(
    {
      savedCount: upsertRows.length,
      problemIds: upsertRows.map((r) => r.problem_id),
    },
    { status: 200 }
  );
}
