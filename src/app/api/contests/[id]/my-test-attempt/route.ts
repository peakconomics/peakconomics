import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
};

/**
 * Admin-only self-reset endpoint (`Reset Tes Saya (Admin)`).
 * Strictly scopes ALL deletes to `auth.uid()` from the authenticated server session —
 * ignores any `user_id` supplied in request body or query params.
 * Returns HTTP 409 Conflict if `elo_finalized_at IS NOT NULL`.
 */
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
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || profile.role !== 'admin') {
    return NextResponse.json(
      { error: 'Forbidden: admin access required.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json(
      { error: 'Service client unavailable.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const contestId = id.trim();
  // Strictly bind target user to authenticated session `user.id` (never request input)
  const targetUserId = user.id;

  const [contestRes, partRes] = await Promise.all([
    service.from('contests').select('id, slug').eq('id', contestId).maybeSingle(),
    service
      .from('contest_participants')
      .select('contest_id, user_id, elo_finalized_at')
      .eq('contest_id', contestId)
      .eq('user_id', targetUserId)
      .maybeSingle(),
  ]);

  if (contestRes.error || !contestRes.data) {
    return NextResponse.json(
      { error: 'Contest not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  if (partRes.data && partRes.data.elo_finalized_at != null) {
    return NextResponse.json(
      {
        code: 'ELO_ALREADY_FINALIZED',
        error: 'Cannot reset an attempt whose Competitive Elo has already been finalized.',
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  // Delete ONLY rows belonging strictly to `(contest_id = contestId, user_id = targetUserId)`
  await Promise.all([
    service
      .from('contest_submissions')
      .delete()
      .eq('contest_id', contestId)
      .eq('user_id', targetUserId),
    service
      .from('contest_proctor_logs')
      .delete()
      .eq('contest_id', contestId)
      .eq('user_id', targetUserId),
    service
      .from('contest_solves')
      .delete()
      .eq('contest_id', contestId)
      .eq('user_id', targetUserId),
    service
      .from('contest_participants')
      .delete()
      .eq('contest_id', contestId)
      .eq('user_id', targetUserId),
  ]);

  try {
    revalidatePath(`/contests/${contestRes.data.slug}`);
    revalidatePath('/contests');
  } catch {
    // Non-fatal
  }

  return NextResponse.json(
    {
      reset: true,
      contestId,
      slug: contestRes.data.slug,
      state: 'NOT_STARTED',
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
