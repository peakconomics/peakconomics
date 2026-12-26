import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';

interface FinalizeEloBody {
  forceRecalculate?: boolean;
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

  let body: FinalizeEloBody = {};
  try {
    const text = await request.text();
    if (text.trim()) {
      body = JSON.parse(text) as FinalizeEloBody;
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const forceRecalculate = Boolean(body.forceRecalculate);
  const service = getServiceClient();
  const db = service ?? supabase;

  const { data: contestMeta } = await db
    .from('contests')
    .select('id, slug')
    .eq('id', id.trim())
    .maybeSingle();

  if (!contestMeta) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const { data, error } = await db.rpc('apply_contest_elo_finalization', {
    p_contest_id: id.trim(),
    p_user_id: null,
    p_force_recalculate: forceRecalculate,
  });

  if (error) {
    const msg = error.message ?? 'Failed to finalize contest Elo.';
    if (/contest_not_found/i.test(msg) || error.code === 'P0002') {
      return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
    }
    if (/Forbidden/i.test(msg) || error.code === '42501') {
      return NextResponse.json({ error: 'Forbidden: admin access required.' }, { status: 403 });
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  revalidatePath('/contests');
  revalidatePath('/ranking');
  if (contestMeta.slug) {
    revalidatePath(`/contests/${contestMeta.slug}`);
  }

  return NextResponse.json(
    {
      ok: true,
      recalculated: forceRecalculate,
      result: data ?? {},
    },
    { status: 200 }
  );
}
