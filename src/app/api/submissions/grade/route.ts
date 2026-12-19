import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { CONTEST_SOLVE_COLUMNS, SUBMISSION_DETAIL_COLUMNS } from '@/lib/supabase/columns';
import { evaluateSubmission } from '@/lib/grading/engine';
import type {
  AnswerKey,
  ContestProblemSlot,
  SubmissionPayload,
  SubmissionRow,
  UnlockedEditorialPayload,
} from '@/lib/types';

interface GradeRequestBody {
  problemId?: string;
  payload?: SubmissionPayload;
  contestId?: string | null;
  roomCode?: string | null;
}

interface AtomicSubmissionRpcPayload {
  submission: SubmissionRow;
  is_correct: boolean;
  attempt_number: number;
  is_rated: boolean;
  rating_track: 'competitive' | 'casual' | 'unrated';
  rating_before: number | null;
  rating_after: number | null;
  rating_delta: number;
  unrated_reason: string | null;
  editorial: UnlockedEditorialPayload;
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

  // Load problem + secret answer key via service role (never exposed to browser)
  const { data: problem, error: probErr } = await service
    .from('problems')
    .select('id, code, format, points, status, author_id')
    .eq('id', body.problemId)
    .maybeSingle();

  if (probErr || !problem) {
    return NextResponse.json({ error: 'Problem not found.' }, { status: 404 });
  }

  // Only published problems can be submitted publicly (authors/admins can preview drafts)
  if (problem.status !== 'published' && problem.author_id !== user.id) {
    const { data: prof } = await service.from('profiles').select('role').eq('id', user.id).maybeSingle();
    if (!prof || prof.role !== 'admin') {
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

  // Record submission + enforce advisory lock, 5s cooldown, 1st-attempt Elo, author preview,
  // and community per-author daily cap atomically inside PostgreSQL.
  let submission: SubmissionRow | null = null;
  let ratingUpdate: {
    attempt_number: number;
    is_rated: boolean;
    rating_track: 'competitive' | 'casual' | 'unrated';
    rating_before: number | null;
    rating_after: number | null;
    rating_delta: number;
    unrated_reason: string | null;
  } | null = null;
  let editorial: UnlockedEditorialPayload | null = null;

  const { data: atomicData, error: rpcErr } = await service.rpc('record_graded_submission', {
    p_user_id: user.id,
    p_problem_id: problem.id,
    p_verdict: result.verdict,
    p_score: result.score,
    p_max_score: result.maxScore,
    p_diagnostic: result.diagnostic,
    p_payload: body.payload,
    p_contest_id: body.contestId || null,
    p_room_code: body.roomCode ? body.roomCode.toUpperCase() : null,
  });

  if (rpcErr) {
    const cooldownMatch = rpcErr.message.match(/submission_cooldown:(\d+)/);
    if (cooldownMatch) {
      const waitSec = Number(cooldownMatch[1]) || 5;
      return NextResponse.json(
        {
          errorCode: 'submission_cooldown',
          retryAfterSeconds: waitSec,
          error: `submission_cooldown:${waitSec}`,
        },
        { status: 429 }
      );
    }

    // Graceful pre-migration fallback if migration 005 hasn't been executed yet
    if (/record_graded_submission/i.test(rpcErr.message)) {
      const insertRow: Record<string, unknown> = {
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
      };
      if (problem.format === 'ESSAY' && body.payload.format === 'ESSAY') {
        insertRow.essay_answers = body.payload.responses;
      }

      const legacyPrimary = await service
        .from('submissions')
        .insert(insertRow)
        .select(SUBMISSION_DETAIL_COLUMNS)
        .single();

      let legacySub: unknown = legacyPrimary.data;
      let insErr = legacyPrimary.error;

      if (insErr && /essay_answers/i.test(insErr.message)) {
        delete insertRow.essay_answers;
        const retry = await service
          .from('submissions')
          .insert(insertRow)
          .select('id, user_id, problem_id, format, verdict, score, max_score, diagnostic, payload, contest_id, room_code, created_at')
          .single();
        legacySub = retry.data;
        insErr = retry.error;
      }

      if (insErr || !legacySub) {
        return NextResponse.json(
          { error: insErr?.message || 'Failed to record submission.' },
          { status: 500 }
        );
      }
      submission = legacySub as SubmissionRow;

      // Unlock editorial strictly AFTER the submission row has been recorded
      const { data: secretRow } = await service
        .from('problem_secrets')
        .select('editorial_id, editorial_en, diagram_config, model_answer_id, model_answer_en, essay_part_keys')
        .eq('problem_id', problem.id)
        .maybeSingle();

      if (secretRow) {
        editorial = {
          locked: false,
          unlocked: true,
          has_attempted: true,
          is_author_or_admin_preview: false,
          access_reason: 'attempted',
          editorial_id: secretRow.editorial_id ?? '',
          editorial_en: secretRow.editorial_en ?? '',
          editorials: {
            id: secretRow.editorial_id ?? '',
            en: secretRow.editorial_en ?? '',
          },
          diagram_config: secretRow.diagram_config ?? null,
          model_answer_id: problem.format === 'ESSAY' ? (secretRow.model_answer_id ?? null) : null,
          model_answer_en: problem.format === 'ESSAY' ? (secretRow.model_answer_en ?? null) : null,
          essay_part_keys:
            problem.format === 'ESSAY'
              ? ((secretRow as { essay_part_keys?: UnlockedEditorialPayload['essay_part_keys'] }).essay_part_keys ?? null)
              : null,
        };
      }
    } else {
      return NextResponse.json({ error: rpcErr.message }, { status: 400 });
    }
  } else if (atomicData) {
    const parsed = atomicData as AtomicSubmissionRpcPayload;
    submission = parsed.submission;
    ratingUpdate = {
      attempt_number: parsed.attempt_number,
      is_rated: parsed.is_rated,
      rating_track: parsed.rating_track,
      rating_before: parsed.rating_before,
      rating_after: parsed.rating_after,
      rating_delta: parsed.rating_delta,
      unrated_reason: parsed.unrated_reason,
    };
    editorial = parsed.editorial ?? null;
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
          .select(CONTEST_SOLVE_COLUMNS)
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
        .select('room_id, label, problem_id, points, locked_by, locked_at')
        .eq('room_id', room.id)
        .eq('problem_id', problem.id)
        .maybeSingle();

      const { data: prof } = await service.from('profiles').select('handle').eq('id', user.id).maybeSingle();
      const handle = prof?.handle || 'player';

      if (slot) {
        if (result.verdict === 'AC') {
          if (room.mode === 'lockout') {
            if (!slot.locked_by) {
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
                  .upsert(
                    { room_id: room.id, user_id: user.id, label: slot.label },
                    { onConflict: 'room_id,user_id,label' }
                  );

                await service.from('arena_events').insert({
                  room_id: room.id,
                  user_id: user.id,
                  kind: 'lock',
                  message_id: `@${handle} mengunci Soal ${slot.label} (+${slot.points} poin).`,
                  message_en: `@${handle} locked Problem ${slot.label} (+${slot.points} pts).`,
                });

                // Finish & settle Casual Elo automatically if every slot is locked
                const { count } = await service
                  .from('arena_slots')
                  .select('label', { count: 'exact', head: true })
                  .eq('room_id', room.id)
                  .is('locked_by', null);
                if (count === 0) {
                  const { error: finErr } = await service.rpc('finalize_arena_match', {
                    p_room_id: room.id,
                    p_forfeiter_id: null,
                  });
                  if (finErr) {
                    await service.from('arena_rooms').update({ status: 'finished' }).eq('id', room.id);
                  }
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

  // Defense-in-depth: never expose expected answer keys during a live contest call
  const responseResult = body.contestId
    ? {
        ...result,
        correctOptionIds: undefined,
        bsExpectedSequence: undefined,
        bsRowMatches: undefined,
      }
    : result;

  return NextResponse.json(
    { result: responseResult, submission, ratingUpdate, editorial: body.contestId ? null : editorial },
    { status: 200 }
  );
}
