import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseEnv } from '@/lib/supabase/env';
import type { ContestProblemSlot, OsnLevel } from '@/lib/types';

interface CreateContestBody {
  slug?: string;
  title_id?: string;
  title_en?: string;
  description_id?: string;
  description_en?: string;
  osn_level?: OsnLevel;
  starts_at?: string;
  duration_minutes?: number;
  problems?: ContestProblemSlot[];
}

const VALID_LEVELS: OsnLevel[] = ['OSN-K', 'OSN-P', 'OSN-N', 'IEO'];

/**
 * Server-side guarded formal contest creation endpoint.
 * Strictly requires an authenticated user with `public.profiles.role === 'admin'`.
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

  const { data: profile, error: profErr } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (profErr || profile?.role !== 'admin') {
    return NextResponse.json(
      { error: 'Forbidden: only administrators can create formal contests.' },
      { status: 403 }
    );
  }

  let body: CreateContestBody;
  try {
    body = (await request.json()) as CreateContestBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const slug = (body.slug ?? '').trim().toLowerCase();
  if (!/^[a-z0-9-]{3,60}$/.test(slug)) {
    return NextResponse.json(
      { error: 'Slug must be 3–60 lowercase letters, digits, or hyphens.' },
      { status: 400 }
    );
  }

  const titleId = (body.title_id || body.title_en || '').trim();
  const titleEn = (body.title_en || body.title_id || '').trim();
  if (!titleId) {
    return NextResponse.json({ error: 'Contest title is required.' }, { status: 400 });
  }

  const level = body.osn_level && VALID_LEVELS.includes(body.osn_level) ? body.osn_level : 'OSN-P';
  const duration = Number(body.duration_minutes);
  if (!Number.isFinite(duration) || duration < 10 || duration > 600) {
    return NextResponse.json({ error: 'Duration must be between 10 and 600 minutes.' }, { status: 400 });
  }

  const startDate = body.starts_at ? new Date(body.starts_at) : null;
  if (!startDate || Number.isNaN(startDate.getTime())) {
    return NextResponse.json({ error: 'Valid start time is required.' }, { status: 400 });
  }

  const slots = Array.isArray(body.problems) ? body.problems : [];
  if (slots.length === 0) {
    return NextResponse.json({ error: 'At least one published problem is required.' }, { status: 400 });
  }

  const endDate = new Date(startDate.getTime() + duration * 60000);

  const { data: created, error: insErr } = await supabase
    .from('contests')
    .insert({
      slug,
      title_id: titleId,
      title_en: titleEn,
      description_id: (body.description_id ?? '').trim(),
      description_en: (body.description_en ?? '').trim(),
      osn_level: level,
      starts_at: startDate.toISOString(),
      duration_minutes: duration,
      ends_at: endDate.toISOString(),
      is_formal: true,
      problems: slots,
      created_by: user.id,
    })
    .select('*')
    .single();

  if (insErr) {
    return NextResponse.json({ error: insErr.message }, { status: 400 });
  }

  return NextResponse.json({ contest: created }, { status: 201 });
}
