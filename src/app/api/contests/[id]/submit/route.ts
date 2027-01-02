import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { sanitizeQuestionTimings } from '@/lib/contest-qol';
import type { Contest } from '@/lib/types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
};

interface SubmitContestBody {
  reason?: 'manual' | 'timeout' | 'tab_violation';
  flaggedQuestionIds?: string[];
  questionTimings?: Record<string, number>;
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

  let body: SubmitContestBody = {};
  try {
    const raw = await request.text();
    if (raw.trim()) body = JSON.parse(raw) as SubmitContestBody;
  } catch {
    body = {};
  }

  const reason =
    body.reason === 'timeout' || body.reason === 'tab_violation' ? body.reason : 'manual';
  const flaggedIds = Array.isArray(body.flaggedQuestionIds)
    ? body.flaggedQuestionIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : [];

  const service = getServiceClient();
  const db = service ?? supabase;
  const { data: contestRow, error: cErr } = await db
    .from('contests')
    .select('id, slug, duration_minutes, problems')
    .eq('id', id.trim())
    .maybeSingle();

  if (cErr || !contestRow) {
    return NextResponse.json(
      { error: 'Contest not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const contest = contestRow as Pick<Contest, 'id' | 'slug' | 'duration_minutes' | 'problems'>;
  const validIds = new Set<string>();
  const codesWithoutIds: string[] = [];
  for (const slot of contest.problems ?? []) {
    if (slot.problem_id) validIds.add(slot.problem_id);
    else if (slot.problem_code) codesWithoutIds.push(slot.problem_code);
  }
  if (service && codesWithoutIds.length > 0) {
    const { data: extraProbs } = await service
      .from('problems')
      .select('id')
      .in('code', codesWithoutIds);
    for (const r of (extraProbs ?? []) as Array<{ id: string }>) {
      validIds.add(r.id);
    }
  }

  const sanitizedTimings = sanitizeQuestionTimings(
    body.questionTimings,
    validIds,
    contest.duration_minutes
  );

  // Persist via upgraded 4-arg RPC (with clean 3-arg fallback if migration 028 is pending)
  let rpcRes = await supabase.rpc('finish_contest_attempt', {
    p_contest_id: contest.id,
    p_reason: reason,
    p_flagged_question_ids: flaggedIds,
    p_question_timings: sanitizedTimings,
  });

  if (rpcRes.error && /p_question_timings|Could not find the function/i.test(rpcRes.error.message)) {
    rpcRes = await supabase.rpc('finish_contest_attempt', {
      p_contest_id: contest.id,
      p_reason: reason,
      p_flagged_question_ids: flaggedIds,
    });
  }

  if (rpcRes.error && !/already_finished/i.test(rpcRes.error.message)) {
    return NextResponse.json(
      { error: rpcRes.error.message || 'Failed to submit contest attempt.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    revalidatePath(`/contests/${contest.slug}`);
    revalidatePath('/contests');
  } catch {
    // Non-fatal
  }

  return NextResponse.json(
    {
      finished: true,
      result: rpcRes.data ?? {},
      questionTimingsSaved: sanitizedTimings !== null,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
