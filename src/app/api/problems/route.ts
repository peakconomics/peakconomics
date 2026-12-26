import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { DAILY_COMMUNITY_AUTHOR_LIMIT, getNextUtcMidnightIso } from '@/lib/constants';
import { normalizeStatementsMap } from '@/lib/i18n/localized';
import { isMissingOrCodePlaceholder, sanitizeProblemTitlePair } from '@/lib/localize';
import type { DailyAuthorQuota } from '@/lib/types';

export const dynamic = 'force-dynamic';

function dailyLimitReachedResponse(used = DAILY_COMMUNITY_AUTHOR_LIMIT, resetsAtUtc = getNextUtcMidnightIso()) {
  return NextResponse.json(
    {
      error: 'DAILY_AUTHOR_LIMIT_REACHED',
      limit: DAILY_COMMUNITY_AUTHOR_LIMIT,
      used,
      resetsAtUtc,
      message_en:
        'Daily limit reached: you can publish up to 3 new community problems per day. Resets at 00:00 UTC.',
      message_id:
        'Batas harian tercapai: maksimal 3 soal komunitas baru per hari. Kuota diperbarui pukul 00:00 UTC.',
    },
    { status: 429 }
  );
}

async function computeAuthorQuota(
  service: NonNullable<ReturnType<typeof getServiceClient>>,
  userId: string,
  isAdmin: boolean
): Promise<DailyAuthorQuota> {
  const resetsAtUtc = getNextUtcMidnightIso();
  if (isAdmin) {
    return {
      used: 0,
      limit: DAILY_COMMUNITY_AUTHOR_LIMIT,
      remaining: DAILY_COMMUNITY_AUTHOR_LIMIT,
      is_exempt: true,
      resets_at_utc: resetsAtUtc,
    };
  }

  const rpcRes = await service.rpc('get_daily_author_quota', { p_user_id: userId });
  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    const d = rpcRes.data as Partial<DailyAuthorQuota>;
    return {
      used: typeof d.used === 'number' ? d.used : 0,
      limit: typeof d.limit === 'number' ? d.limit : DAILY_COMMUNITY_AUTHOR_LIMIT,
      remaining:
        typeof d.remaining === 'number'
          ? d.remaining
          : Math.max(0, DAILY_COMMUNITY_AUTHOR_LIMIT - (d.used ?? 0)),
      is_exempt: Boolean(d.is_exempt),
      resets_at_utc: typeof d.resets_at_utc === 'string' ? d.resets_at_utc : resetsAtUtc,
    };
  }

  // Fallback count if migration 018 has not been applied yet
  const now = new Date();
  const dayStartIso = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
  ).toISOString();

  const { count } = await service
    .from('problems')
    .select('id', { count: 'exact', head: true })
    .eq('author_id', userId)
    .eq('status', 'published')
    .eq('problem_source', 'community')
    .eq('visibility', 'public')
    .gte('created_at', dayStartIso);

  const used = count ?? 0;
  return {
    used,
    limit: DAILY_COMMUNITY_AUTHOR_LIMIT,
    remaining: Math.max(0, DAILY_COMMUNITY_AUTHOR_LIMIT - used),
    is_exempt: false,
    resets_at_utc: resetsAtUtc,
  };
}

/**
 * `GET /api/problems`: Returns the signed-in user's daily community authoring quota.
 */
export async function GET() {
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
    return NextResponse.json({ error: 'Service unavailable.' }, { status: 503 });
  }

  const { data: prof } = await service
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  const isAdmin = prof?.role === 'admin';
  const quota = await computeAuthorQuota(service, user.id, isAdmin);
  return NextResponse.json({ quota }, { status: 200 });
}

interface CreateProblemBody {
  problem?: Record<string, unknown>;
  answerKey?: unknown;
  editorial?: {
    editorialId?: string;
    editorialEn?: string;
    diagramConfig?: unknown;
    modelAnswerId?: string | null;
    modelAnswerEn?: string | null;
    essayPartKeys?: unknown;
  };
}

/**
 * `POST /api/problems`: Creates a new problem (draft, published community/official, or contest-only)
 * while enforcing the strict 3-problems/day Community author creation cap for non-admins.
 */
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
    return NextResponse.json({ error: 'Service unavailable.' }, { status: 503 });
  }

  let body: CreateProblemBody;
  try {
    body = (await request.json()) as CreateProblemBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const rawProb = body.problem && typeof body.problem === 'object' ? body.problem : null;
  if (!rawProb) {
    return NextResponse.json({ error: 'Missing problem payload.' }, { status: 400 });
  }

  const { data: prof } = await service
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  const isAdmin = prof?.role === 'admin';

  const requestedOfficial =
    rawProb.is_official === true || rawProb.problem_source === 'official';
  const requestedVisibility =
    rawProb.visibility === 'contest_only' ? 'contest_only' : 'public';
  const requestedStatus = rawProb.status === 'published' ? 'published' : 'draft';

  if (requestedOfficial && !isAdmin && requestedVisibility !== 'contest_only') {
    return NextResponse.json(
      { error: 'Only admins can create official PKO problems.' },
      { status: 403 }
    );
  }

  const effectiveIsOfficial = Boolean(isAdmin && requestedOfficial);
  const effectiveSource =
    effectiveIsOfficial || (requestedVisibility === 'contest_only' && isAdmin)
      ? 'official'
      : 'community';

  // Enforce 3-problems/day Community author creation limit for non-admins publishing public community problems
  const isPublicCommunityPublish =
    !isAdmin &&
    !effectiveIsOfficial &&
    effectiveSource === 'community' &&
    requestedVisibility === 'public' &&
    requestedStatus === 'published';

  if (isPublicCommunityPublish) {
    const quota = await computeAuthorQuota(service, user.id, false);
    if (quota.used >= DAILY_COMMUNITY_AUTHOR_LIMIT) {
      return dailyLimitReachedResponse(quota.used, quota.resets_at_utc);
    }
  }

  // Sanitize bilingual statement titles: never store problem code as a placeholder title,
  // and require a real ID or EN title whenever publishing or creating contest questions.
  const rawCode = typeof rawProb.code === 'string' ? rawProb.code.trim() : '';
  const stmtsNorm = normalizeStatementsMap(
    rawProb.statements as Parameters<typeof normalizeStatementsMap>[0]
  );
  const titleCheck = sanitizeProblemTitlePair(stmtsNorm.id.title, stmtsNorm.en.title, rawCode);
  if ((requestedStatus === 'published' || requestedVisibility === 'contest_only') && !titleCheck.valid) {
    return NextResponse.json(
      {
        error: titleCheck.error,
        message_en: titleCheck.message_en,
        message_id: titleCheck.message_id,
      },
      { status: 400 }
    );
  }
  const sanitizedStatements = {
    ...stmtsNorm,
    id: {
      ...stmtsNorm.id,
      title: isMissingOrCodePlaceholder(stmtsNorm.id.title, rawCode)
        ? ''
        : stmtsNorm.id.title.trim(),
    },
    en: {
      ...stmtsNorm.en,
      title: isMissingOrCodePlaceholder(stmtsNorm.en.title, rawCode)
        ? ''
        : stmtsNorm.en.title.trim(),
    },
  };

  const insertPayload: Record<string, unknown> = {
    ...rawProb,
    statements: sanitizedStatements,
    author_id: user.id,
    is_official: effectiveIsOfficial,
    problem_source: effectiveSource,
    visibility: requestedVisibility,
    status: requestedStatus,
  };

  let { data: created, error: insErr } = await service
    .from('problems')
    .insert(insertPayload)
    .select('id, code, status')
    .single();

  if (insErr && /DAILY_AUTHOR_LIMIT_REACHED/i.test(insErr.message)) {
    return dailyLimitReachedResponse();
  }

  if (insErr && /(is_official|essay_parts|question_format|format_payload)/i.test(insErr.message)) {
    const {
      is_official: _io,
      essay_parts: _ep,
      question_format: _qf,
      format_payload: _fp,
      ...legacyPayload
    } = insertPayload;
    const retry = await service
      .from('problems')
      .insert(legacyPayload)
      .select('id, code, status')
      .single();
    created = retry.data;
    insErr = retry.error;
  }

  if (insErr && /DAILY_AUTHOR_LIMIT_REACHED/i.test(insErr.message)) {
    return dailyLimitReachedResponse();
  }

  if (insErr || !created) {
    return NextResponse.json(
      { error: insErr?.message || 'Failed to create problem.' },
      { status: 400 }
    );
  }

  if (body.answerKey) {
    const { error: keyErr } = await service
      .from('problem_keys')
      .upsert({ problem_id: created.id, answer_key: body.answerKey }, { onConflict: 'problem_id' });
    if (keyErr) {
      return NextResponse.json({ error: keyErr.message }, { status: 400 });
    }
  }

  if (body.editorial) {
    const { error: secretErr } = await service.from('problem_secrets').upsert(
      {
        problem_id: created.id,
        editorial_id: body.editorial.editorialId ?? '',
        editorial_en: body.editorial.editorialEn ?? '',
        diagram_config: body.editorial.diagramConfig ?? null,
        model_answer_id: body.editorial.modelAnswerId ?? '',
        model_answer_en: body.editorial.modelAnswerEn ?? '',
        essay_part_keys: body.editorial.essayPartKeys ?? null,
      },
      { onConflict: 'problem_id' }
    );
    if (secretErr && !/essay_part_keys/i.test(secretErr.message)) {
      return NextResponse.json({ error: secretErr.message }, { status: 400 });
    }
  }

  return NextResponse.json({ id: created.id, code: created.code, status: created.status }, { status: 201 });
}
