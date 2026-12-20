import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { CONTEST_SOLVE_COLUMNS, SUBMISSION_DETAIL_COLUMNS } from '@/lib/supabase/columns';
import { ANSWER_COOLDOWN_SECONDS } from '@/lib/constants';
import { evaluateSubmission } from '@/lib/grading/engine';
import { computeContestTfPoints } from '@/lib/tf-grading';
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

function cooldownResponse(retryAfterSeconds: number) {
  const wait = Math.max(1, Math.ceil(retryAfterSeconds));
  return NextResponse.json(
    {
      error: 'ANSWER_COOLDOWN',
      errorCode: 'ANSWER_COOLDOWN',
      retryAfterSeconds: wait,
      message_en: `Wait ${wait}s before submitting another answer to this problem.`,
      message_id: `Tunggu ${wait} detik sebelum menjawab soal ini lagi.`,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(wait),
      },
    }
  );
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

  // Strict 15-second PER-QUESTION cooldown check BEFORE grading writes (practice only; never contests)
  if (!body.contestId) {
    const { data: latestSub } = await service
      .from('submissions')
      .select('created_at')
      .eq('user_id', user.id)
      .eq('problem_id', problem.id)
      .is('contest_id', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (latestSub?.created_at) {
      const elapsedMs = Date.now() - new Date(latestSub.created_at).getTime();
      const cooldownMs = ANSWER_COOLDOWN_SECONDS * 1000;
      if (Number.isFinite(elapsedMs) && elapsedMs < cooldownMs) {
        const remaining = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
        return cooldownResponse(remaining);
      }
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

  // Record submission + enforce per-question cooldown, 1st-attempt Elo, proportional T/F scoring,
  // and problem difficulty calibration atomically inside PostgreSQL.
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

  const baseRpcArgs = {
    p_user_id: user.id,
    p_problem_id: problem.id,
    p_verdict: result.verdict,
    p_score: result.score,
    p_max_score: result.maxScore,
    p_diagnostic: result.diagnostic,
    p_payload: body.payload,
    p_contest_id: body.contestId || null,
    p_room_code: body.roomCode ? body.roomCode.toUpperCase() : null,
  };

  let { data: atomicData, error: rpcErr } = await service.rpc('record_graded_submission', {
    ...baseRpcArgs,
    p_correct_count: result.correctCount ?? null,
    p_total_count: result.totalCount ?? null,
    p_score_ratio: result.scoreRatio ?? null,
    p_statement_results: result.statementResults ?? null,
    p_status_override: result.status ?? null,
  });

  // Backwards-compatible retry if migration 018 (14-arg overload) has not yet been applied
  if (
    rpcErr &&
    /Could not find the function|p_correct_count|p_score_ratio/i.test(rpcErr.message)
  ) {
    const legacyCall = await service.rpc('record_graded_submission', baseRpcArgs);
    atomicData = legacyCall.data;
    rpcErr = legacyCall.error;
  }

  if (rpcErr) {
    const cooldownMatch = rpcErr.message.match(/(?:ANSWER_COOLDOWN|submission_cooldown):(\d+)/);
    if (cooldownMatch) {
      return cooldownResponse(Number(cooldownMatch[1]) || ANSWER_COOLDOWN_SECONDS);
    }

    // Graceful pre-migration fallback if record_graded_submission doesn't exist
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
      if (typeof result.correctCount === 'number') insertRow.correct_count = result.correctCount;
      if (typeof result.totalCount === 'number') insertRow.total_count = result.totalCount;
      if (typeof result.scoreRatio === 'number') insertRow.score_ratio = result.scoreRatio;
      if (Array.isArray(result.statementResults)) insertRow.statement_results = result.statementResults;
      if (result.status) insertRow.status = result.status;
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

      if (insErr && /(ANSWER_COOLDOWN|submission_cooldown):(\d+)/.test(insErr.message)) {
        const m = insErr.message.match(/(?:ANSWER_COOLDOWN|submission_cooldown):(\d+)/);
        return cooldownResponse(Number(m?.[1]) || ANSWER_COOLDOWN_SECONDS);
      }

      if (insErr && /essay_answers|correct_count|score_ratio|statement_results/i.test(insErr.message)) {
        delete insertRow.essay_answers;
        delete insertRow.correct_count;
        delete insertRow.total_count;
        delete insertRow.score_ratio;
        delete insertRow.statement_results;
        delete insertRow.status;
        const retry = await service
          .from('submissions')
          .insert(insertRow)
          .select(
            'id, user_id, problem_id, format, verdict, score, max_score, diagnostic, payload, contest_id, room_code, created_at'
          )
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
              ? ((secretRow as { essay_part_keys?: UnlockedEditorialPayload['essay_part_keys'] })
                  .essay_part_keys ?? null)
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
          const earnedPoints =
            typeof result.scoreRatio === 'number'
              ? computeContestTfPoints(slot.points, result.scoreRatio)
              : solved
                ? slot.points
                : 0;

          await service.from('contest_solves').upsert(
            {
              contest_id: contest.id,
              user_id: user.id,
              label: slot.label,
              solved,
              attempts,
              score: Math.max(existing?.score ?? 0, earnedPoints),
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
        statementResults: undefined,
      }
    : result;

  return NextResponse.json(
    {
      result: responseResult,
      submission,
      ratingUpdate,
      editorial: body.contestId ? null : editorial,
    },
    { status: 200 }
  );
}
