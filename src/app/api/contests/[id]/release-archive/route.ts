import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import {
  buildArchiveReleasePatch,
  evaluateEarlyReleaseGuard,
  isContestOriginProblem,
  type ArchiveReleaseTier,
  type ContestProblemOriginRow,
} from '@/lib/contest-release';
import type { Contest } from '@/lib/types';

interface ReleaseArchiveBody {
  tier?: ArchiveReleaseTier;
  confirmEarlyRelease?: boolean;
  forceEarlyRelease?: boolean;
  confirmSlug?: string;
}

export async function POST(
  request: NextRequest,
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

  let body: ReleaseArchiveBody = {};
  try {
    const raw = await request.text();
    if (raw.trim()) body = JSON.parse(raw) as ReleaseArchiveBody;
  } catch {
    body = {};
  }

  const tier: ArchiveReleaseTier = body.tier === 'community' ? 'community' : 'official';
  const confirmEarly =
    body.confirmEarlyRelease === true || body.forceEarlyRelease === true;

  const db = getServiceClient() ?? supabase;
  const { data: contestRow, error: contestErr } = await db
    .from('contests')
    .select('id, slug, ends_at, problems_released, problems')
    .eq('id', id.trim())
    .maybeSingle();

  if (contestErr || !contestRow) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const contest = contestRow as Pick<
    Contest,
    'id' | 'slug' | 'ends_at' | 'problems_released' | 'problems'
  >;

  const earlyCheck = evaluateEarlyReleaseGuard({
    endsAt: contest.ends_at,
    now: Date.now(),
    confirmEarlyRelease: confirmEarly,
  });

  if (!earlyCheck.allowed) {
    return NextResponse.json(
      {
        code: 'EARLY_RELEASE_BLOCKED',
        error: 'EARLY_RELEASE_BLOCKED',
        message:
          'Contest is still active. Confirm early release explicitly to publish contest questions before the contest ends.',
        endsAt: contest.ends_at,
        slug: contest.slug,
      },
      { status: 409 }
    );
  }

  // Primary atomic RPC (migration 028)
  const rpcRes = await supabase.rpc('release_contest_problems', {
    p_contest_id: contest.id,
    p_tier: tier,
    p_force_early: confirmEarly,
  });

  let releasedCount = 0;

  if (rpcRes.error) {
    const msg = rpcRes.error.message || '';
    if (/EARLY_RELEASE_BLOCKED/i.test(msg)) {
      return NextResponse.json(
        {
          code: 'EARLY_RELEASE_BLOCKED',
          error: 'EARLY_RELEASE_BLOCKED',
          endsAt: contest.ends_at,
          slug: contest.slug,
        },
        { status: 409 }
      );
    }

    // Safe fallback if migration 028 RPC signature is not applied yet
    if (/Could not find the function|p_tier/i.test(msg)) {
      const slots = contest.problems ?? [];
      const ids = slots.map((s) => s.problem_id).filter((v): v is string => Boolean(v));
      const codes = slots.map((s) => s.problem_code);
      const qRes =
        ids.length > 0
          ? await db
              .from('problems')
              .select('id, code, is_contest_only, is_official, visibility')
              .in('id', ids)
          : codes.length > 0
            ? await db
                .from('problems')
                .select('id, code, is_contest_only, is_official, visibility')
                .in('code', codes)
            : { data: [], error: null };

      const candidates = ((qRes.data ?? []) as ContestProblemOriginRow[]).filter((row) =>
        isContestOriginProblem(row, contest.id)
      );
      const nowIso = new Date().toISOString();
      for (const row of candidates) {
        const patch = buildArchiveReleasePatch({
          code: row.code,
          contestId: contest.id,
          tier,
          nowIso,
        });
        const upd = await db
          .from('problems')
          .update({
            is_contest_only: patch.is_contest_only,
            is_official: patch.is_official,
            problem_source: patch.problem_source,
            is_released: patch.is_released,
            visibility: patch.visibility,
            status: patch.status,
          })
          .eq('id', row.id);
        if (!upd.error) releasedCount += 1;
      }
      await db.from('contests').update({ problems_released: true }).eq('id', contest.id);
    } else {
      return NextResponse.json(
        { error: msg || 'Failed to release contest questions.' },
        { status: 400 }
      );
    }
  } else {
    const payload = (rpcRes.data ?? {}) as { released_count?: number };
    releasedCount = Number(payload.released_count ?? 0);
  }

  try {
    revalidatePath('/problems');
    revalidatePath('/');
    revalidatePath(`/contests/${contest.slug}`);
    revalidatePath('/sitemap.xml');
  } catch {
    // Non-fatal
  }

  return NextResponse.json(
    {
      released: true,
      releasedCount,
      tier,
      slug: contest.slug,
    },
    { status: 200 }
  );
}
