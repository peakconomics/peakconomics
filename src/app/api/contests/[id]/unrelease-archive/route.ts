import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';

export async function POST(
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

  const { data: contestRow, error: contestErr } = await supabase
    .from('contests')
    .select('id, slug')
    .eq('id', id.trim())
    .maybeSingle();

  if (contestErr || !contestRow) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const rpcRes = await supabase.rpc('unrelease_contest_problems', {
    p_contest_id: contestRow.id,
  });

  let unreleasedCount = 0;

  if (rpcRes.error) {
    // Graceful pre-migration-027 fallback if RPC isn't installed yet
    if (/Could not find the function|unrelease_contest_problems/i.test(rpcRes.error.message)) {
      const db = getServiceClient() ?? supabase;
      await db
        .from('contests')
        .update({ problems_released: false })
        .eq('id', contestRow.id);
      const { data: updatedRows } = await db
        .from('problems')
        .update({ visibility: 'contest_only', is_official: false })
        .eq('contest_id', contestRow.id)
        .select('id');
      unreleasedCount = Array.isArray(updatedRows) ? updatedRows.length : 0;
    } else {
      return NextResponse.json(
        { error: rpcRes.error.message || 'Failed to withdraw questions from archive.' },
        { status: 400 }
      );
    }
  } else {
    const payload = (rpcRes.data ?? {}) as { unreleased_count?: number };
    unreleasedCount = Number(payload.unreleased_count ?? 0);
  }

  try {
    revalidatePath('/problems');
    revalidatePath('/');
    revalidatePath(`/contests/${contestRow.slug}`);
    revalidatePath('/sitemap.xml');
  } catch {
    // Non-fatal
  }

  return NextResponse.json(
    {
      unreleased: true,
      unreleasedCount,
      slug: contestRow.slug,
    },
    { status: 200 }
  );
}
