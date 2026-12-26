import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseEnv } from '@/lib/supabase/env';
import type { ContestProblemSlot } from '@/lib/types';

export async function GET(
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

  const sinceRaw = request.nextUrl.searchParams.get('since');
  const sinceDate = sinceRaw ? new Date(sinceRaw) : null;
  const validSince = sinceDate && !Number.isNaN(sinceDate.getTime()) ? sinceDate.toISOString() : null;

  const { data: contestRow, error: cErr } = await supabase
    .from('contests')
    .select('id, problems')
    .eq('id', contestId.trim())
    .maybeSingle();

  if (cErr || !contestRow) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const slots = ((contestRow.problems ?? []) as ContestProblemSlot[]) ?? [];
  const labelToNumber = new Map<string, number>();
  slots.forEach((slot, idx) => {
    if (slot.label) labelToNumber.set(slot.label.toUpperCase(), idx + 1);
  });

  let query = supabase
    .from('contest_clarifications')
    .select('id, problem_label, question, answer, answered_at, created_at')
    .eq('contest_id', contestId.trim())
    .not('answer', 'is', null)
    .order('answered_at', { ascending: true })
    .limit(20);

  if (validSince) {
    query = query.gt('answered_at', validSince);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const items = ((data ?? []) as Array<{
    id: string;
    problem_label: string;
    question: string;
    answer: string | null;
    answered_at: string | null;
    created_at: string;
  }>)
    .filter((row) => typeof row.answer === 'string' && row.answer.trim().length > 0)
    .map((row) => {
      const lbl = (row.problem_label || '').trim().toUpperCase();
      const qNum =
        lbl && lbl !== 'GENERAL' && lbl !== 'UMUM'
          ? (labelToNumber.get(lbl) ?? (Number.isInteger(Number(lbl)) ? Number(lbl) : null))
          : null;
      return {
        id: row.id,
        question_number: qNum,
        problem_label: row.problem_label,
        question: row.question,
        message: row.answer!.trim(),
        created_at: row.answered_at ?? row.created_at,
      };
    });

  return NextResponse.json(
    {
      items,
      serverNow: new Date().toISOString(),
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store' },
    }
  );
}
