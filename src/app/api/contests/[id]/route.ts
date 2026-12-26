import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { extractProblemMediaPaths } from '@/lib/image-upload';
import { CONTEST_LIST_COLUMNS } from '@/lib/supabase/columns';
import { contestSlotLabel } from '@/lib/contest-json-import';
import type { ContestProblemSlot, ContestScheduleMode } from '@/lib/types';

interface UpdateContestBody {
  title_id?: string;
  title_en?: string;
  description_id?: string;
  description_en?: string;
  starts_at?: string;
  ends_at?: string;
  duration_minutes?: number;
  schedule_mode?: ContestScheduleMode;
  tab_lock_enabled?: boolean;
  max_tab_violations?: number;
  show_results_after_finish?: boolean;
  rated?: boolean;
  problems?: ContestProblemSlot[];
}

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

  let body: UpdateContestBody;
  try {
    body = (await request.json()) as UpdateContestBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const patch: Record<string, unknown> = {};
  if (typeof body.title_id === 'string') patch.title_id = body.title_id.trim();
  if (typeof body.title_en === 'string') patch.title_en = body.title_en.trim();
  if (typeof body.description_id === 'string') patch.description_id = body.description_id.trim();
  if (typeof body.description_en === 'string') patch.description_en = body.description_en.trim();
  if (body.schedule_mode === 'synchronized' || body.schedule_mode === 'open_window') {
    patch.schedule_mode = body.schedule_mode;
  }
  if (typeof body.tab_lock_enabled === 'boolean') patch.tab_lock_enabled = body.tab_lock_enabled;
  if (typeof body.max_tab_violations === 'number') {
    patch.max_tab_violations = Math.max(1, Math.min(10, Math.round(body.max_tab_violations)));
  }
  if (typeof body.show_results_after_finish === 'boolean') {
    patch.show_results_after_finish = body.show_results_after_finish;
  }
  if (typeof body.rated === 'boolean') patch.rated = body.rated;

  if (typeof body.duration_minutes === 'number') {
    if (body.duration_minutes < 5 || body.duration_minutes > 600) {
      return NextResponse.json({ error: 'Duration must be between 5 and 600 minutes.' }, { status: 400 });
    }
    patch.duration_minutes = Math.round(body.duration_minutes);
  }
  if (body.starts_at) {
    const s = new Date(body.starts_at);
    if (Number.isNaN(s.getTime())) {
      return NextResponse.json({ error: 'Invalid starts_at timestamp.' }, { status: 400 });
    }
    patch.starts_at = s.toISOString();
  }
  if (body.ends_at) {
    const e = new Date(body.ends_at);
    if (Number.isNaN(e.getTime())) {
      return NextResponse.json({ error: 'Invalid ends_at timestamp.' }, { status: 400 });
    }
    patch.ends_at = e.toISOString();
  }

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
    const db = getServiceClient() ?? supabase;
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
