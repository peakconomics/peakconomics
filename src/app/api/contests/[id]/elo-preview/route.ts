import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import type { Contest, ContestScheduleMode } from '@/lib/types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
};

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

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || profile.role !== 'admin') {
    return NextResponse.json(
      { error: 'Forbidden: admin access required.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const db = getServiceClient() ?? supabase;
  const [contestRes, partsRes, subsRes] = await Promise.all([
    db
      .from('contests')
      .select('id, slug, schedule_mode, rated, finalized, ends_at, problems')
      .eq('id', id.trim())
      .maybeSingle(),
    db
      .from('contest_participants')
      .select('user_id, finished_at, elo_status, elo_finalized_at')
      .eq('contest_id', id.trim())
      .not('finished_at', 'is', null),
    db
      .from('contest_submissions')
      .select('id, user_id, problem_id, answer_text, essay_answers, ai_review, ai_reviewed_at')
      .eq('contest_id', id.trim()),
  ]);

  if (contestRes.error || !contestRes.data) {
    return NextResponse.json(
      { error: 'Contest not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const contest = contestRes.data as Pick<
    Contest,
    'id' | 'slug' | 'schedule_mode' | 'rated' | 'finalized' | 'ends_at' | 'problems'
  >;

  const finishedParts = (partsRes.data ?? []) as Array<{
    user_id: string;
    finished_at: string | null;
    elo_status: string | null;
    elo_finalized_at: string | null;
  }>;

  const finishedUserSet = new Set(finishedParts.map((p) => p.user_id));
  const totalParticipants = finishedParts.length;
  const unfinalizedParticipants = finishedParts.filter((p) => p.elo_finalized_at == null).length;

  // Identify ESSAY problems attached to this contest to count ungraded pending essay submissions
  const slotIds = (contest.problems ?? [])
    .map((s) => s.problem_id)
    .filter((v): v is string => Boolean(v));
  const slotCodes = (contest.problems ?? []).map((s) => s.problem_code);

  const probFormatsRes =
    slotIds.length > 0
      ? await db.from('problems').select('id, format').in('id', slotIds)
      : slotCodes.length > 0
        ? await db.from('problems').select('id, format').in('code', slotCodes)
        : { data: [], error: null };

  const essayProblemIds = new Set(
    ((probFormatsRes.data ?? []) as Array<{ id: string; format: string }>)
      .filter((p) => p.format === 'ESSAY')
      .map((p) => p.id)
  );

  let pendingUngradedEssays = 0;
  for (const sub of (subsRes.data ?? []) as Array<{
    user_id: string;
    problem_id: string;
    answer_text: string | null;
    essay_answers: Record<string, string> | null;
    ai_review: unknown;
    ai_reviewed_at: string | null;
  }>) {
    if (!finishedUserSet.has(sub.user_id)) continue;
    if (!essayProblemIds.has(sub.problem_id)) continue;
    const hasEssayBody = Boolean(
      (sub.answer_text && sub.answer_text.trim().length > 0) ||
        (sub.essay_answers &&
          Object.values(sub.essay_answers).some(
            (v) => typeof v === 'string' && v.trim().length > 0
          ))
    );
    if (hasEssayBody && sub.ai_review == null && sub.ai_reviewed_at == null) {
      pendingUngradedEssays += 1;
    }
  }

  const contestMode: ContestScheduleMode =
    contest.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';
  const endsMs = new Date(contest.ends_at).getTime();
  const isActiveWindow = Number.isFinite(endsMs) && Date.now() < endsMs;
  const isRated = Boolean(contest.rated);

  let blockReason: 'unrated' | 'pending_essays' | 'no_unfinalized' | null = null;
  if (!isRated) blockReason = 'unrated';
  else if (pendingUngradedEssays > 0) blockReason = 'pending_essays';
  else if (unfinalizedParticipants === 0) blockReason = 'no_unfinalized';

  return NextResponse.json(
    {
      contestMode,
      isRated,
      finalized: Boolean(contest.finalized),
      endsAt: contest.ends_at,
      isActiveWindow,
      totalParticipants,
      unfinalizedParticipants,
      pendingUngradedEssays,
      canFinalize: blockReason === null,
      blockReason,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
