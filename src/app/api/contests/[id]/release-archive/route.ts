import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseEnv } from '@/lib/supabase/env';

interface ReleaseArchiveBody {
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
    body = (await request.json()) as ReleaseArchiveBody;
  } catch {
    body = {};
  }

  const forceEarly = body.forceEarlyRelease === true;
  const confirmSlug = typeof body.confirmSlug === 'string' ? body.confirmSlug.trim() : '';

  const { data: contestRow, error: contestErr } = await supabase
    .from('contests')
    .select('id, slug, ends_at, problems_released')
    .eq('id', id.trim())
    .maybeSingle();

  if (contestErr || !contestRow) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const endsMs = new Date(contestRow.ends_at).getTime();
  const isBeforeEnd = Number.isFinite(endsMs) && Date.now() < endsMs;

  if (isBeforeEnd) {
    if (!forceEarly || confirmSlug !== contestRow.slug) {
      return NextResponse.json(
        {
          error: 'EARLY_RELEASE_BLOCKED',
          message:
            'Contest has not ended yet. To override early release, pass forceEarlyRelease: true and confirmSlug matching the contest slug.',
          endsAt: contestRow.ends_at,
          slug: contestRow.slug,
        },
        { status: 409 }
      );
    }
  }

  let rpcRes = await supabase.rpc('release_contest_problems', {
    p_contest_id: contestRow.id,
    p_force_early: forceEarly,
    p_confirm_slug: confirmSlug || null,
  });

  // Pre-migration-027 fallback if RPC only accepts 1 arg (only safe when already verified above!)
  if (rpcRes.error && /Could not find the function|p_force_early/i.test(rpcRes.error.message)) {
    rpcRes = await supabase.rpc('release_contest_problems', {
      p_contest_id: contestRow.id,
    });
  }

  if (rpcRes.error) {
    const msg = rpcRes.error.message || 'Failed to release contest questions.';
    if (/EARLY_RELEASE_BLOCKED/i.test(msg)) {
      return NextResponse.json(
        {
          error: 'EARLY_RELEASE_BLOCKED',
          message: msg,
          endsAt: contestRow.ends_at,
          slug: contestRow.slug,
        },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  try {
    revalidatePath('/problems');
    revalidatePath('/');
    revalidatePath(`/contests/${contestRow.slug}`);
    revalidatePath('/sitemap.xml');
  } catch {
    // Non-fatal in non-RSC runtimes
  }

  const payload = (rpcRes.data ?? {}) as { released_count?: number };
  return NextResponse.json(
    {
      released: true,
      releasedCount: Number(payload.released_count ?? 0),
      slug: contestRow.slug,
    },
    { status: 200 }
  );
}
