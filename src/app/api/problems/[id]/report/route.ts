import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import {
  createProblemReportSchema,
  REPORT_RATE_LIMIT_PER_HOUR,
  UUID_RE,
} from '@/lib/problem-reports';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      {
        error: 'UNAUTHENTICATED',
        message_en: 'Sign in with Google to report a problem.',
        message_id: 'Masuk dengan Google untuk melaporkan soal.',
      },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  if (!id || !UUID_RE.test(id)) {
    return NextResponse.json(
      {
        error: 'INVALID_INPUT',
        message_en: 'Invalid problem identifier.',
        message_id: 'ID soal tidak valid.',
      },
      { status: 400 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: 'INVALID_INPUT',
        message_en: 'Invalid JSON request body.',
        message_id: 'Format permintaan JSON tidak valid.',
      },
      { status: 400 }
    );
  }

  const parsed = createProblemReportSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'INVALID_INPUT',
        message_en: 'Select a valid category and enter between 10 and 500 characters.',
        message_id: 'Pilih kategori yang valid dan tulis detail antara 10 hingga 500 karakter.',
      },
      { status: 400 }
    );
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'Report service is unavailable.' }, { status: 503 });
  }

  // Verify target problem exists using slim column projection ONLY
  const [{ data: problem, error: probErr }, { data: profile }] = await Promise.all([
    service
      .from('problems')
      .select('id, visibility, status, contest_id')
      .eq('id', id)
      .maybeSingle(),
    service.from('profiles').select('role').eq('id', user.id).maybeSingle(),
  ]);

  if (probErr) {
    return NextResponse.json({ error: 'Unable to load problem.' }, { status: 500 });
  }
  if (!problem) {
    return NextResponse.json(
      {
        error: 'NOT_FOUND',
        message_en: 'Problem not found.',
        message_id: 'Soal tidak ditemukan.',
      },
      { status: 404 }
    );
  }

  const isAdmin = profile?.role === 'admin';

  // Contest-only visibility guard: non-admins may report only after finishing a contest containing this problem
  if (problem.visibility === 'contest_only' && !isAdmin) {
    const { data: cSubs } = await service
      .from('contest_submissions')
      .select('contest_id')
      .eq('problem_id', id)
      .eq('user_id', user.id)
      .limit(20);

    const candidateContestIds = Array.from(
      new Set(
        [
          ...(Array.isArray(cSubs)
            ? cSubs.map((r) => (r as { contest_id?: string }).contest_id).filter((x): x is string => Boolean(x))
            : []),
          ...(typeof problem.contest_id === 'string' && problem.contest_id ? [problem.contest_id] : []),
        ]
      )
    );

    let hasFinishedAttempt = false;
    if (candidateContestIds.length > 0) {
      const { data: finishedParts } = await service
        .from('contest_participants')
        .select('contest_id')
        .eq('user_id', user.id)
        .in('contest_id', candidateContestIds)
        .not('finished_at', 'is', null)
        .limit(1);
      hasFinishedAttempt = Boolean(finishedParts && finishedParts.length > 0);
    }

    if (!hasFinishedAttempt) {
      return NextResponse.json(
        {
          error: 'FORBIDDEN',
          message_en: 'You can only report private contest problems after finishing the contest.',
          message_id: 'Anda hanya dapat melaporkan soal kontes pribadi setelah menyelesaikan kontes.',
        },
        { status: 403 }
      );
    }
  }

  // Server-side hourly rate limit: max 5 reports per user per rolling hour
  const oneHourAgoIso = new Date(Date.now() - 3_600_000).toISOString();
  const { data: recentReports, error: rateErr } = await service
    .from('problem_reports')
    .select('created_at')
    .eq('reporter_id', user.id)
    .gte('created_at', oneHourAgoIso)
    .order('created_at', { ascending: true });

  if (rateErr) {
    return NextResponse.json({ error: 'Unable to check report limit.' }, { status: 500 });
  }

  if (Array.isArray(recentReports) && recentReports.length >= REPORT_RATE_LIMIT_PER_HOUR) {
    const oldestCreatedAt = recentReports[0]?.created_at;
    const oldestMs = oldestCreatedAt ? new Date(oldestCreatedAt).getTime() : Date.now();
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldestMs + 3_600_000 - Date.now()) / 1000)
    );
    return NextResponse.json(
      {
        error: 'REPORT_RATE_LIMITED',
        retryAfterSeconds,
        message_en:
          'Report limit reached (5 per hour). Please wait before submitting another report.',
        message_id:
          'Batas laporan tercapai (5 per jam). Tunggu sebelum mengirim laporan lagi.',
      },
      {
        status: 429,
        headers: {
          'Retry-After': String(retryAfterSeconds),
        },
      }
    );
  }

  // Insert report cleanly (unique partial index guarantees max 1 open report per user per problem)
  const { data: inserted, error: insErr } = await service
    .from('problem_reports')
    .insert({
      problem_id: id,
      reporter_id: user.id,
      category: parsed.data.category,
      details: parsed.data.details,
    })
    .select('id, status')
    .single();

  if (insErr) {
    if (
      insErr.code === '23505' ||
      /idx_problem_reports_one_open_per_user|duplicate key/i.test(insErr.message)
    ) {
      return NextResponse.json(
        {
          error: 'REPORT_ALREADY_OPEN',
          message_en: 'You already have an open report on this problem.',
          message_id: 'Anda sudah memiliki laporan terbuka untuk soal ini.',
        },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: insErr.message }, { status: 400 });
  }

  return NextResponse.json(
    {
      id: inserted.id,
      status: inserted.status ?? 'open',
    },
    { status: 201 }
  );
}
