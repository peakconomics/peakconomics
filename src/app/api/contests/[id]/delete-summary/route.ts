import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';

export interface ContestDeleteSummary {
  id: string;
  slug: string;
  title_id: string;
  title_en: string;
  participant_count: number;
  submission_count: number;
  private_question_count: number;
  linked_public_question_count: number;
  has_finalized_ratings: boolean;
}

export async function GET(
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

  const db = getServiceClient() ?? supabase;
  const { data, error } = await db.rpc('admin_get_contest_delete_summary', {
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
    return NextResponse.json({ error: msg || 'Failed to load contest deletion summary.' }, { status: 500 });
  }

  return NextResponse.json(data as ContestDeleteSummary, { status: 200 });
}
