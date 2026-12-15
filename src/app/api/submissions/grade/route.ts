import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { evaluateSubmission } from '@/lib/grading/engine';
import type { AnswerKey, ContestProblemSlot, SubmissionPayload } from '@/lib/types';

interface GradeRequestBody {
  problemId?: string;
  payload?: SubmissionPayload;
  contestId?: string | null;
  roomCode?: string | null;
}

export async function POST(request: NextRequest) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json(
      { error: 'SUPABASE_SERVICE_ROLE_KEY is required on the server to grade submissions.' },
      { status: 503 }
    );
  }

  let body: GradeRequestBody;
  try {
    body = (await request.json()) as GradeRequestBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (!body.problemId || !body.payload) {
    return NextResponse.json({ error: 'Missing problemId or payload.' }, { status: 400 });
  }

  // Load problem + secret answer key via service role
  const { data: problem, error: probErr } = await service
    .from('problems')
    .select('id, code, format, points, status, author_id')
    .eq('id', body.problemId)
    .maybeSingle();

  if (probErr || !problem) {
    return NextResponse.json({ error: 'Problem not found.' }, { status: 404 });
  }

  // Only published problems can be submitted publicly (authors/reviewers can submit drafts via preview)
  if (problem.status !== 'published' && problem.author_id !== user.id) {
    const { data: prof } = await service.from('profiles').select('role').eq('id', user.id).maybeSingle();
    if (!prof || (prof.role !== 'admin' && prof.role !== 'reviewer')) {
      return NextResponse.json({ error: 'Problem is not published.' }, { status: 403 });
    }
  }

  const { data: keyRow, error: keyErr } = await service
    .from('problem_keys')
    .select('answer_key')
    .eq('problem_id', problem.id)
    .maybeSingle();

  if (keyErr || !keyRow) {
    return NextResponse.json({ error: 'Answer key not configured for this problem.' }, { status: 500 });
  }

  let result;
  try {
    result = evaluateSubmission(keyRow.answer_key as AnswerKey, problem.points, body.payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Grading error.' },
      { status: 400 }
    );
  }

  if (result.validationError) {
    return NextResponse.json({ result, submission: null }, { status: 200 });
  }

  const { data: submission, error: insErr } = await service
    .from('submissions')
    .insert({
      problem_id: problem.id,
      user_id: user.id,
      format: problem.format,
      verdict: result.verdict,
      score: result.score,
      max_score: result.maxScore,
      diagnostic: result.diagnostic,
      payload: body.payload,
      contest_id: body.contestId || null,
      room_code: body.roomCode ? body.roomCode.toUpperCase() : null,
    })
    .select('*')
    .single();

  if (insErr || !submission) {
    return NextResponse.json({ error: insErr?.message || 'Failed to record submission.' }, { status: 500 });
  }

  // Update Contest standings if submitted inside an active contest
  if (body.contestId) {
    const { data: contest } = await service
      .from('contests')
      .select('id, starts_at, ends_at, problems')
      .eq('id', body.contestId)
      .maybeSingle();

    if (contest) {
      const now = Date.now();
      const startMs = new Date(contest.starts_at).getTime();
      const endMs = new Date(contest.ends_at).getTime();
      const slots = (contest.problems ?? []) as ContestProblemSlot[];
      const slot = slots.find((s) => s.problem_code === problem.code);

      if (slot && now >= startMs && now <= endMs) {
        const { data: existing } = await service
          .from('contest_solves')
          .select('*')
          .eq('contest_id', contest.id)
          .eq('user_id', user.id)
          .eq('label', slot.label)
          .maybeSingle();

        if (!existing?.solved) {
          const attempts = (existing?.attempts ?? 0) + 1;
          const solved = result.verdict === 'AC';
          const solvedMinute = solved ? Math.max(1, Math.round((now - startMs) / 60000)) : null;

          await service.from('contest_solves').upsert(
            {
              contest_id: contest.id,
              user_id: user.id,
              label: slot.label,
              solved,
              attempts,
              score: solved ? slot.points : 0,
              solved_minute: solvedMinute,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'contest_id,user_id,label' }
          );
        }
      }
    }
  }

  // Update Arena room state if submitted inside an active room
  if (body.roomCode) {
    const code = body.roomCode.toUpperCase();
    const { data: room } = await service
      .from('arena_rooms')
      .select('id, code, mode, status')
      .eq('code', code)
      .maybeSingle();

    if (room && room.status === 'in_progress') {
      const { data: slot } = await service
        .from('arena_slots')
        .select('*')
        .eq('room_id', room.id)
        .eq('problem_id', problem.id)
        .maybeSingle();

      const { data: prof } = await service.from('profiles').select('handle').eq('id', user.id).maybeSingle();
      const handle = prof?.handle || 'player';

      if (slot) {
        if (result.verdict === 'AC') {
          if (room.mode === 'lockout') {
            if (!slot.locked_by) {
              // Atomic conditional lock: only succeed if still unlocked
              const { data: locked } = await service
                .from('arena_slots')
                .update({ locked_by: user.id, locked_at: new Date().toISOString() })
                .eq('room_id', room.id)
                .eq('label', slot.label)
                .is('locked_by', null)
                .select('label')
                .maybeSingle();

              if (locked) {
                await service
                  .from('arena_solves')
                  .upsert({ room_id: room.id, user_id: user.id, label: slot.label }, { onConflict: 'room_id,user_id,label' });

                await service.from('arena_events').insert({
                  room_id: room.id,
                  user_id: user.id,
                  kind: 'lock',
                  message_id: `@${handle} mengunci Soal ${slot.label} (+${slot.points} poin).`,
                  message_en: `@${handle} locked Problem ${slot.label} (+${slot.points} pts).`,
                });

                // Finish match automatically if every slot is locked
                const { count } = await service
                  .from('arena_slots')
                  .select('*', { count: 'exact', head: true })
                  .eq('room_id', room.id)
                  .is('locked_by', null);
                if (count === 0) {
                  await service.from('arena_rooms').update({ status: 'finished' }).eq('id', room.id);
                }
              }
            }
          } else {
            // Speed race
            const { error: solveErr } = await service
              .from('arena_solves')
              .insert({ room_id: room.id, user_id: user.id, label: slot.label });
            if (!solveErr) {
              await service.from('arena_events').insert({
                room_id: room.id,
                user_id: user.id,
                kind: 'solve',
                message_id: `@${handle} menyelesaikan Soal ${slot.label} (+${slot.points} poin).`,
                message_en: `@${handle} solved Problem ${slot.label} (+${slot.points} pts).`,
              });
            }
          }
        } else if (result.verdict === 'WA') {
          await service.from('arena_events').insert({
            room_id: room.id,
            user_id: user.id,
            kind: 'wa',
            message_id: `@${handle} WA pada Soal ${slot.label}.`,
            message_en: `@${handle} got WA on Problem ${slot.label}.`,
          });
        }
      }
    }
  }

  return NextResponse.json({ result, submission }, { status: 200 });
}
