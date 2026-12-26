import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { DAILY_COMMUNITY_AUTHOR_LIMIT, getNextUtcMidnightIso } from '@/lib/constants';
import { normalizeStatementsMap } from '@/lib/i18n/localized';
import { isMissingOrCodePlaceholder, sanitizeProblemTitlePair } from '@/lib/localize';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dailyLimitReachedResponse(
  used = DAILY_COMMUNITY_AUTHOR_LIMIT,
  resetsAtUtc = getNextUtcMidnightIso()
) {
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

function lockedNonAdminResponse() {
  return NextResponse.json(
    {
      error: 'PROBLEM_LOCKED_HAS_SUBMISSIONS',
      message_en:
        'This problem is locked because submissions already exist. Only admins can edit it.',
      message_id:
        'Soal ini terkunci karena sudah memiliki kiriman jawaban. Hanya admin yang dapat mengubahnya.',
    },
    { status: 403 }
  );
}

function lockedAdminConfirmationResponse() {
  return NextResponse.json(
    {
      error: 'PROBLEM_LOCKED_HAS_SUBMISSIONS',
      requiresAdminConfirmation: true,
      message_en:
        'This problem already has submissions. Confirm the admin override checkbox and provide a reason (at least 5 characters) to save.',
      message_id:
        'Soal ini sudah memiliki kiriman jawaban. Centang konfirmasi admin dan tulis alasan perubahan (minimal 5 karakter) untuk menyimpan.',
    },
    { status: 409 }
  );
}

async function checkProblemHasSubmissions(
  service: NonNullable<ReturnType<typeof getServiceClient>>,
  problemId: string
): Promise<boolean> {
  const rpcRes = await service.rpc('problem_has_submissions', { p_problem_id: problemId });
  if (!rpcRes.error && typeof rpcRes.data === 'boolean') {
    return rpcRes.data;
  }

  const [subRes, contestSubRes] = await Promise.all([
    service
      .from('submissions')
      .select('id', { count: 'exact', head: true })
      .eq('problem_id', problemId),
    service
      .from('contest_submissions')
      .select('id', { count: 'exact', head: true })
      .eq('problem_id', problemId),
  ]);

  return (subRes.count ?? 0) > 0 || (contestSubRes.count ?? 0) > 0;
}

/**
 * `GET /api/problems/[id]`: Returns lock metadata (`is_locked` / `has_submissions`) for author or admin.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id || !UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Invalid problem ID.' }, { status: 400 });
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

  const [{ data: existing }, { data: prof }] = await Promise.all([
    service.from('problems').select('id, author_id, status').eq('id', id).maybeSingle(),
    service.from('profiles').select('role').eq('id', user.id).maybeSingle(),
  ]);

  if (!existing) {
    return NextResponse.json({ error: 'Problem not found.' }, { status: 404 });
  }

  const isAdmin = prof?.role === 'admin';
  if (existing.author_id !== user.id && !isAdmin) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  }

  const hasSubmissions = await checkProblemHasSubmissions(service, id);
  return NextResponse.json(
    { id, is_locked: hasSubmissions, has_submissions: hasSubmissions, is_admin: isAdmin },
    { status: 200 }
  );
}

interface PatchProblemBody {
  problem?: Record<string, unknown>;
  answerKey?: unknown;
  editorial?: {
    editorialId?: string;
    editorialEn?: string;
    diagramConfig?: unknown;
    hasEditorialDiagram?: boolean;
    modelAnswerId?: string | null;
    modelAnswerEn?: string | null;
    essayPartKeys?: unknown;
    hasEssayPartKeys?: boolean;
  };
  confirmLockedEdit?: boolean;
  auditReason?: string;
}

/**
 * `PATCH /api/problems/[id]`:
 * - Enforces Post-Submission Edit Lock (`403` for non-admins, `409` for unconfirmed admins, audited RPC for confirmed admins).
 * - Enforces 3-problems/day Community Author Limit when transitioning `draft -> published` for non-admins (`429`).
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id || !UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Invalid problem ID.' }, { status: 400 });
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

  let body: PatchProblemBody;
  try {
    body = (await request.json()) as PatchProblemBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const [{ data: existing, error: existingErr }, { data: prof }] = await Promise.all([
    service
      .from('problems')
      .select('id, code, author_id, status, is_official, problem_source, visibility')
      .eq('id', id)
      .maybeSingle(),
    service.from('profiles').select('role').eq('id', user.id).maybeSingle(),
  ]);

  if (existingErr || !existing) {
    return NextResponse.json({ error: 'Problem not found.' }, { status: 404 });
  }

  const isAdmin = prof?.role === 'admin';
  if (existing.author_id !== user.id && !isAdmin) {
    return NextResponse.json(
      { error: 'Forbidden: only the problem author or an admin can edit this problem.' },
      { status: 403 }
    );
  }

  if (existing.status === 'removed' && !isAdmin) {
    return NextResponse.json(
      { error: 'Removed problems cannot be edited by non-admins.' },
      { status: 403 }
    );
  }

  // Prevent non-admins from elevating a community problem into official PKO
  const rawPatch =
    body.problem && typeof body.problem === 'object' ? { ...body.problem } : {};
  if (!isAdmin) {
    if (rawPatch.is_official === true || rawPatch.problem_source === 'official') {
      if ((existing.visibility ?? 'public') !== 'contest_only') {
        rawPatch.is_official = false;
        rawPatch.problem_source = 'community';
      }
    }
  }

  // Sanitize bilingual statement titles: strip code-placeholders and require a real title when publishing
  if (rawPatch.statements !== undefined) {
    const patchCode =
      typeof rawPatch.code === 'string' && rawPatch.code.trim()
        ? rawPatch.code.trim()
        : typeof existing.code === 'string'
          ? existing.code.trim()
          : '';
    const stmtsNorm = normalizeStatementsMap(
      rawPatch.statements as Parameters<typeof normalizeStatementsMap>[0]
    );
    const nextStatus =
      typeof rawPatch.status === 'string' ? rawPatch.status : existing.status;
    const nextVis =
      typeof rawPatch.visibility === 'string'
        ? rawPatch.visibility
        : existing.visibility ?? 'public';
    const titleCheck = sanitizeProblemTitlePair(
      stmtsNorm.id.title,
      stmtsNorm.en.title,
      patchCode
    );
    if ((nextStatus === 'published' || nextVis === 'contest_only') && !titleCheck.valid) {
      return NextResponse.json(
        {
          error: titleCheck.error,
          message_en: titleCheck.message_en,
          message_id: titleCheck.message_id,
        },
        { status: 400 }
      );
    }
    rawPatch.statements = {
      ...stmtsNorm,
      id: {
        ...stmtsNorm.id,
        title: isMissingOrCodePlaceholder(stmtsNorm.id.title, patchCode)
          ? ''
          : stmtsNorm.id.title.trim(),
      },
      en: {
        ...stmtsNorm.en,
        title: isMissingOrCodePlaceholder(stmtsNorm.en.title, patchCode)
          ? ''
          : stmtsNorm.en.title.trim(),
      },
    };
  }

  // 1. Check Post-Submission Edit Lock
  const hasSubmissions = await checkProblemHasSubmissions(service, id);
  if (hasSubmissions) {
    if (!isAdmin) {
      return lockedNonAdminResponse();
    }

    const cleanReason = typeof body.auditReason === 'string' ? body.auditReason.trim() : '';
    if (body.confirmLockedEdit !== true || cleanReason.length < 5) {
      return lockedAdminConfirmationResponse();
    }

    // Audited Admin Override via atomic SECURITY DEFINER RPC
    const { data: adminRes, error: adminErr } = await service.rpc(
      'admin_update_locked_problem',
      {
        p_problem_id: id,
        p_admin_id: user.id,
        p_reason: cleanReason,
        p_problem_patch: rawPatch,
        p_answer_key: body.answerKey ?? null,
        p_editorial_id: body.editorial?.editorialId ?? null,
        p_editorial_en: body.editorial?.editorialEn ?? null,
        p_editorial_diagram: body.editorial?.diagramConfig ?? null,
        p_has_editorial_diagram: Boolean(body.editorial?.hasEditorialDiagram),
        p_model_answer_id: body.editorial?.modelAnswerId ?? null,
        p_model_answer_en: body.editorial?.modelAnswerEn ?? null,
        p_essay_part_keys: body.editorial?.essayPartKeys ?? null,
        p_has_essay_part_keys: Boolean(body.editorial?.hasEssayPartKeys),
      }
    );

    if (adminErr) {
      if (/PROBLEM_LOCKED_HAS_SUBMISSIONS/i.test(adminErr.message)) {
        return lockedAdminConfirmationResponse();
      }
      if (/AUDIT_REASON_REQUIRED/i.test(adminErr.message)) {
        return lockedAdminConfirmationResponse();
      }
      if (/ADMIN_REQUIRED/i.test(adminErr.message)) {
        return lockedNonAdminResponse();
      }
      return NextResponse.json({ error: adminErr.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, lockedOverride: true, result: adminRes }, { status: 200 });
  }

  // 2. Enforce 3-problems/day Community Author Limit on `draft -> published` transitions for non-admins
  const targetStatus =
    typeof rawPatch.status === 'string' ? rawPatch.status : existing.status;
  const targetVisibility =
    typeof rawPatch.visibility === 'string'
      ? rawPatch.visibility
      : existing.visibility ?? 'public';
  const targetIsOfficial =
    typeof rawPatch.is_official === 'boolean'
      ? rawPatch.is_official
      : Boolean(existing.is_official) || existing.problem_source === 'official';

  const isPublishingCommunity =
    !isAdmin &&
    existing.status !== 'published' &&
    targetStatus === 'published' &&
    targetVisibility === 'public' &&
    !targetIsOfficial;

  if (isPublishingCommunity) {
    const quotaRes = await service.rpc('get_daily_author_quota', { p_user_id: user.id });
    if (!quotaRes.error && quotaRes.data && typeof quotaRes.data === 'object') {
      const q = quotaRes.data as { used?: number; resets_at_utc?: string };
      if ((q.used ?? 0) >= DAILY_COMMUNITY_AUTHOR_LIMIT) {
        return dailyLimitReachedResponse(q.used, q.resets_at_utc);
      }
    } else {
      const now = new Date();
      const dayStartIso = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
      ).toISOString();
      const { count } = await service
        .from('problems')
        .select('id', { count: 'exact', head: true })
        .eq('author_id', user.id)
        .eq('status', 'published')
        .eq('problem_source', 'community')
        .eq('visibility', 'public')
        .gte('created_at', dayStartIso)
        .neq('id', id);
      if ((count ?? 0) >= DAILY_COMMUNITY_AUTHOR_LIMIT) {
        return dailyLimitReachedResponse(count ?? DAILY_COMMUNITY_AUTHOR_LIMIT);
      }
    }
  }

  // 3. Persist Unlocked Problem Update (Keys -> Secrets -> Problem Row)
  if (body.answerKey) {
    const { error: keyErr } = await service
      .from('problem_keys')
      .upsert({ problem_id: id, answer_key: body.answerKey }, { onConflict: 'problem_id' });
    if (keyErr) {
      if (/PROBLEM_LOCKED_HAS_SUBMISSIONS/i.test(keyErr.message)) {
        return isAdmin ? lockedAdminConfirmationResponse() : lockedNonAdminResponse();
      }
      return NextResponse.json({ error: keyErr.message }, { status: 400 });
    }
  }

  if (body.editorial) {
    const secretPayload: Record<string, unknown> = {
      problem_id: id,
      editorial_id: body.editorial.editorialId ?? '',
      editorial_en: body.editorial.editorialEn ?? '',
      diagram_config: body.editorial.diagramConfig ?? null,
    };
    if (body.editorial.modelAnswerId !== undefined && body.editorial.modelAnswerId !== null) {
      secretPayload.model_answer_id = body.editorial.modelAnswerId;
    }
    if (body.editorial.modelAnswerEn !== undefined && body.editorial.modelAnswerEn !== null) {
      secretPayload.model_answer_en = body.editorial.modelAnswerEn;
    }
    if (body.editorial.hasEssayPartKeys) {
      secretPayload.essay_part_keys = body.editorial.essayPartKeys ?? null;
    }

    let { error: secErr } = await service
      .from('problem_secrets')
      .upsert(secretPayload, { onConflict: 'problem_id' });

    if (secErr && /essay_part_keys/i.test(secErr.message)) {
      delete secretPayload.essay_part_keys;
      const retry = await service
        .from('problem_secrets')
        .upsert(secretPayload, { onConflict: 'problem_id' });
      secErr = retry.error;
    }

    if (secErr) {
      if (/PROBLEM_LOCKED_HAS_SUBMISSIONS/i.test(secErr.message)) {
        return isAdmin ? lockedAdminConfirmationResponse() : lockedNonAdminResponse();
      }
      return NextResponse.json({ error: secErr.message }, { status: 400 });
    }
  }

  if (Object.keys(rawPatch).length > 0) {
    // Strip protected server-owned fields from client patch
    delete rawPatch.id;
    delete rawPatch.author_id;
    delete rawPatch.like_count;
    delete rawPatch.dislike_count;
    delete rawPatch.rated_attempt_count;

    let { error: updErr } = await service
      .from('problems')
      .update(rawPatch)
      .eq('id', id);

    if (updErr && /(is_official|essay_parts|question_format|format_payload)/i.test(updErr.message)) {
      const {
        is_official: _io,
        essay_parts: _ep,
        question_format: _qf,
        format_payload: _fp,
        ...legacyPatch
      } = rawPatch;
      const retry = await service.from('problems').update(legacyPatch).eq('id', id);
      updErr = retry.error;
    }

    if (updErr) {
      if (/DAILY_AUTHOR_LIMIT_REACHED/i.test(updErr.message)) {
        return dailyLimitReachedResponse();
      }
      if (/PROBLEM_LOCKED_HAS_SUBMISSIONS/i.test(updErr.message)) {
        return isAdmin ? lockedAdminConfirmationResponse() : lockedNonAdminResponse();
      }
      return NextResponse.json({ error: updErr.message }, { status: 400 });
    }
  }

  return NextResponse.json({ ok: true, id }, { status: 200 });
}
