import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseEnv } from '@/lib/supabase/env';

interface AnswerUpdateItem {
  problemId: string;
  answer: string;
  updatedAt: number;
}

interface SyncAnswersBody {
  updates?: AnswerUpdateItem[];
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

  let body: SyncAnswersBody;
  try {
    body = (await request.json()) as SyncAnswersBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const updates = Array.isArray(body.updates)
    ? body.updates.filter(
        (u): u is AnswerUpdateItem =>
          Boolean(
            u &&
              typeof u.problemId === 'string' &&
              u.problemId.trim().length > 0 &&
              typeof u.answer === 'string' &&
              typeof u.updatedAt === 'number'
          )
      )
    : [];

  if (updates.length === 0) {
    return NextResponse.json(
      { acknowledged: [], failed: [], expired: false, serverNow: new Date().toISOString() },
      { status: 200 }
    );
  }

  // Deduplicate by problemId keeping the newest `updatedAt`
  const deduped = new Map<string, AnswerUpdateItem>();
  for (const u of updates) {
    const prev = deduped.get(u.problemId);
    if (!prev || u.updatedAt >= prev.updatedAt) {
      deduped.set(u.problemId, u);
    }
  }

  const acknowledged: Array<{ problemId: string; updatedAt: number }> = [];
  const failed: Array<{ problemId: string; error: string }> = [];
  let expired = false;

  await Promise.all(
    Array.from(deduped.values()).map(async (item) => {
      const cleaned = item.answer.trim();
      const res = cleaned
        ? await supabase.rpc('submit_contest_answer', {
            p_contest_id: contestId.trim(),
            p_problem_id: item.problemId.trim(),
            p_answer: cleaned,
          })
        : await supabase.rpc('clear_contest_answer', {
            p_contest_id: contestId.trim(),
            p_problem_id: item.problemId.trim(),
          });

      if (res.error) {
        if (/contest_time_expired|attempt_already_finished/i.test(res.error.message)) {
          expired = true;
        }
        failed.push({ problemId: item.problemId, error: res.error.message });
      } else {
        acknowledged.push({ problemId: item.problemId, updatedAt: item.updatedAt });
      }
    })
  );

  return NextResponse.json(
    {
      acknowledged,
      failed,
      expired,
      serverNow: new Date().toISOString(),
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    }
  );
}
