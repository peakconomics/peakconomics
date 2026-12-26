import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { extractProblemMediaPaths } from '@/lib/image-upload';
import { CONTEST_LIST_COLUMNS } from '@/lib/supabase/columns';
import { contestSlotLabel } from '@/lib/contest-json-import';
import type { ContestProblemSlot } from '@/lib/types';

const UpdateContestSchema = z.object({
  title_id: z.string().max(240).nullable().optional(),
  title_en: z.string().max(240).nullable().optional(),
  description_id: z.string().max(4000).nullable().optional(),
  description_en: z.string().max(4000).nullable().optional(),
  short_description_id: z.string().max(4000).nullable().optional(),
  short_description_en: z.string().max(4000).nullable().optional(),
  starts_at: z.string().optional(),
  ends_at: z.string().optional(),
  duration_minutes: z.number().int().min(1).max(600).optional(),
  schedule_mode: z.enum(['synchronized', 'open_window']).optional(),
  tab_lock_enabled: z.boolean().optional(),
  max_tab_violations: z.number().int().min(0).max(20).optional(),
  tab_lock_max_violations: z.number().int().min(0).max(20).optional(),
  show_results_after_finish: z.boolean().optional(),
  show_breakdown_after_finish: z.boolean().optional(),
  rated: z.boolean().optional(),
  is_rated: z.boolean().optional(),
  confirmRatedChange: z.boolean().optional(),
  problems: z
    .array(
      z.object({
        label: z.string().optional(),
        problem_code: z.string(),
        problem_id: z.string().optional(),
        points: z.number().optional(),
      })
    )
    .optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'Contest ID is required.' }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || profile.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden: admin access required.' }, { status: 403 });
  }

  let rawJson: unknown;
  try {
    rawJson = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const parsed = UpdateContestSchema.safeParse(rawJson);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid contest settings payload.' },
      { status: 400 }
    );
  }
  const body = parsed.data;

  const db = getServiceClient() ?? supabase;
  const { data: existingContest, error: existErr } = await db
    .from('contests')
    .select('id, slug, title_id, title_en, starts_at, ends_at, rated')
    .eq('id', id)
    .maybeSingle();

  if (existErr || !existingContest) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const patch: Record<string, unknown> = {};
  if (body.title_id !== undefined || body.title_en !== undefined) {
    const nextTitleId =
      body.title_id !== undefined ? (body.title_id ?? '').trim() : existingContest.title_id;
    const nextTitleEn =
      body.title_en !== undefined ? (body.title_en ?? '').trim() : existingContest.title_en;
    if (!nextTitleId && !nextTitleEn) {
      return NextResponse.json(
        { error: 'At least one contest title (ID or EN) is required.' },
        { status: 400 }
      );
    }
    if (body.title_id !== undefined) patch.title_id = nextTitleId;
    if (body.title_en !== undefined) patch.title_en = nextTitleEn;
  }

  const descId = body.short_description_id !== undefined ? body.short_description_id : body.description_id;
  const descEn = body.short_description_en !== undefined ? body.short_description_en : body.description_en;
  if (descId !== undefined) patch.description_id = (descId ?? '').trim();
  if (descEn !== undefined) patch.description_en = (descEn ?? '').trim();

  if (body.schedule_mode) {
    patch.schedule_mode = body.schedule_mode;
  }
  if (typeof body.tab_lock_enabled === 'boolean') {
    patch.tab_lock_enabled = body.tab_lock_enabled;
  }
  const maxViol =
    body.tab_lock_max_violations !== undefined
      ? body.tab_lock_max_violations
      : body.max_tab_violations;
  if (typeof maxViol === 'number') {
    patch.max_tab_violations = Math.max(0, Math.min(20, Math.round(maxViol)));
    if (maxViol === 0 && body.tab_lock_enabled === undefined) {
      patch.tab_lock_enabled = false;
    } else if (maxViol > 0 && body.tab_lock_enabled === undefined && body.tab_lock_max_violations !== undefined) {
      patch.tab_lock_enabled = true;
    }
  }

  const showBreakdown =
    body.show_breakdown_after_finish !== undefined
      ? body.show_breakdown_after_finish
      : body.show_results_after_finish;
  if (typeof showBreakdown === 'boolean') {
    patch.show_results_after_finish = showBreakdown;
  }

  const nextRated = body.is_rated !== undefined ? body.is_rated : body.rated;
  if (typeof nextRated === 'boolean') {
    if (nextRated !== Boolean(existingContest.rated)) {
      const { data: finRows } = await db
        .from('contest_participants')
        .select('user_id')
        .eq('contest_id', id)
        .not('elo_finalized_at', 'is', null)
        .limit(1);
      const hasFinalized = Array.isArray(finRows) && finRows.length > 0;
      if (hasFinalized && body.confirmRatedChange !== true) {
        return NextResponse.json(
          {
            code: 'RATED_CHANGE_CONFIRMATION_REQUIRED',
            error:
              'This contest already has finalized Elo records. Pass confirmRatedChange: true to confirm.',
          },
          { status: 409 }
        );
      }
    }
    patch.rated = nextRated;
  }

  if (typeof body.duration_minutes === 'number') {
    patch.duration_minutes = Math.round(body.duration_minutes);
  }

  const effectiveStartsAt = body.starts_at ? new Date(body.starts_at) : new Date(existingContest.starts_at);
  const effectiveEndsAt = body.ends_at ? new Date(body.ends_at) : new Date(existingContest.ends_at);
  if (body.starts_at && Number.isNaN(effectiveStartsAt.getTime())) {
    return NextResponse.json({ error: 'Invalid starts_at timestamp.' }, { status: 400 });
  }
  if (body.ends_at && Number.isNaN(effectiveEndsAt.getTime())) {
    return NextResponse.json({ error: 'Invalid ends_at timestamp.' }, { status: 400 });
  }
  if ((body.starts_at || body.ends_at) && effectiveEndsAt.getTime() <= effectiveStartsAt.getTime()) {
    return NextResponse.json(
      { error: 'End time must be strictly after start time.' },
      { status: 400 }
    );
  }
  if (body.starts_at) patch.starts_at = effectiveStartsAt.toISOString();
  if (body.ends_at) patch.ends_at = effectiveEndsAt.toISOString();

  let slots: ContestProblemSlot[] | null = null;
  if (Array.isArray(body.problems)) {
    slots = body.problems
      .filter((s) => s && typeof s.problem_code === 'string' && s.problem_code.trim().length > 0)
      .map((s, idx) => ({
        label: (s.label || contestSlotLabel(idx)).trim(),
        problem_code: s.problem_code.trim(),
        ...(typeof s.problem_id === 'string' && s.problem_id.trim()
          ? { problem_id: s.problem_id.trim() }
          : {}),
        points: Math.max(1, Math.round(Number(s.points) || 100)),
      }));
    patch.problems = slots;
  }

  const { data, error } = await supabase
    .from('contests')
    .update(patch)
    .eq('id', id)
    .select(CONTEST_LIST_COLUMNS)
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // `problems_released` is intentionally excluded from PATCH — archive release/unrelease
  // must go through the guarded `/api/contests/[id]/release-archive` and `/unrelease-archive` routes.
  if (slots && slots.length > 0) {
    const ids = slots.map((s) => s.problem_id).filter((v): v is string => Boolean(v));
    const codes = slots.map((s) => s.problem_code);
    if (ids.length > 0) {
      const upd = await db
        .from('problems')
        .update({
          contest_id: id,
          status: 'published',
          is_contest_only: true,
          is_official: false,
        })
        .in('id', ids)
        .eq('visibility', 'contest_only');
      if (upd.error && /is_contest_only/i.test(upd.error.message)) {
        await db
          .from('problems')
          .update({ contest_id: id, status: 'published', is_official: false })
          .in('id', ids)
          .eq('visibility', 'contest_only');
      }
    } else if (codes.length > 0) {
      const upd = await db
        .from('problems')
        .update({
          contest_id: id,
          status: 'published',
          is_contest_only: true,
          is_official: false,
        })
        .in('code', codes)
        .eq('visibility', 'contest_only');
      if (upd.error && /is_contest_only/i.test(upd.error.message)) {
        await db
          .from('problems')
          .update({ contest_id: id, status: 'published', is_official: false })
          .in('code', codes)
          .eq('visibility', 'contest_only');
      }
    }
  }

  try {
    revalidatePath(`/contests/${existingContest.slug}`);
    revalidatePath('/contests');
  } catch {
    // Non-fatal
  }

  return NextResponse.json({ contest: data }, { status: 200 });
}

interface AdminDeleteContestRpcResult {
  deleted_contest_id?: string;
  deleted_slug?: string;
  deleted_private_problem_count?: number;
  private_media_texts?: string[];
}

export async function DELETE(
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
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || profile.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden: admin access required.' }, { status: 403 });
  }

  const service = getServiceClient();
  const db = service ?? supabase;
  const { data, error } = await db.rpc('admin_delete_contest', {
    p_contest_id: id.trim(),
  });

  if (error) {
    const msg = error.message ?? '';
    if (/CONTEST_NOT_FOUND/i.test(msg) || error.code === 'P0002') {
      return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
    }
    if (/ADMIN_REQUIRED/i.test(msg) || error.code === '42501') {
      return NextResponse.json({ error: 'Forbidden: admin access required.' }, { status: 403 });
    }
    return NextResponse.json({ error: msg || 'Failed to delete contest.' }, { status: 500 });
  }

  const rpcPayload = (data ?? {}) as AdminDeleteContestRpcResult;
  const deletedId = rpcPayload.deleted_contest_id ?? id.trim();
  const slug = rpcPayload.deleted_slug ?? '';
  const deletedPrivateProblemCount = Number(rpcPayload.deleted_private_problem_count ?? 0);
  const mediaTexts = Array.isArray(rpcPayload.private_media_texts)
    ? rpcPayload.private_media_texts
    : [];

  let removedMediaCount = 0;
  let storageCleanupWarning: string | undefined;

  const candidateMediaPaths = extractProblemMediaPaths(mediaTexts);
  if (candidateMediaPaths.length > 0 && service) {
    try {
      const { data: unrefData, error: unrefErr } = await service.rpc(
        'find_unreferenced_problem_media',
        { p_paths: candidateMediaPaths }
      );
      if (unrefErr) {
        storageCleanupWarning = `DB deleted cleanly, but media reference check reported: ${unrefErr.message}`;
      } else {
        const unreferenced = Array.isArray(unrefData)
          ? unrefData.filter((p): p is string => typeof p === 'string' && p.length > 0)
          : [];
        if (unreferenced.length > 0) {
          const { error: rmErr } = await service.storage
            .from('problem-media')
            .remove(unreferenced);
          if (rmErr) {
            storageCleanupWarning = `DB deleted cleanly, but storage cleanup reported: ${rmErr.message}`;
          } else {
            removedMediaCount = unreferenced.length;
          }
        }
      }
    } catch (err) {
      storageCleanupWarning = `DB deleted cleanly, but storage cleanup threw: ${
        err instanceof Error ? err.message : 'unknown error'
      }`;
    }
  }

  return NextResponse.json(
    {
      deletedId,
      slug,
      deletedPrivateProblemCount,
      removedMediaCount,
      ...(storageCleanupWarning ? { storageCleanupWarning } : {}),
    },
    { status: 200 }
  );
}
