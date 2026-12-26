import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { CONTEST_LIST_COLUMNS } from '@/lib/supabase/columns';
import { contestSlotLabel } from '@/lib/contest-json-import';
import type { ContestProblemSlot, ContestScheduleMode, OsnLevel } from '@/lib/types';

interface CreateContestBody {
  slug?: string;
  title_id?: string;
  title_en?: string;
  description_id?: string;
  description_en?: string;
  osn_level?: OsnLevel;
  starts_at?: string;
  ends_at?: string;
  duration_minutes?: number;
  schedule_mode?: ContestScheduleMode;
  tab_lock_enabled?: boolean;
  max_tab_violations?: number;
  show_results_after_finish?: boolean;
  rated?: boolean;
  is_formal?: boolean;
  problems?: ContestProblemSlot[];
}

const VALID_LEVELS: OsnLevel[] = ['OSN-K', 'OSN-P', 'OSN-N', 'IEO'];
const SLUG_RE = /^[a-z0-9-]{3,60}$/;

/**
 * Server-guarded Formal Contest creation endpoint.
 * Verifies `profiles.role === 'admin'`, validates scheduling modes (`synchronized` vs `open_window`),
 * tab-lock proctoring settings, and links any attached `contest_only` problems to the new contest.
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
    .select('id, role')
    .eq('id', user.id)
    .maybeSingle();

  if (profErr || !profile || profile.role !== 'admin') {
    return NextResponse.json(
      { error: 'Forbidden: Only administrators can create formal contests.' },
      { status: 403 }
    );
  }

  let body: CreateContestBody;
  try {
    body = (await request.json()) as CreateContestBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const slug = (body.slug ?? '').trim().toLowerCase();
  const titleId = (body.title_id ?? '').trim();
  const titleEn = (body.title_en ?? '').trim();
  const osnLevel: OsnLevel = body.osn_level && VALID_LEVELS.includes(body.osn_level) ? body.osn_level : 'OSN-P';
  const scheduleMode: ContestScheduleMode =
    body.schedule_mode === 'open_window' ? 'open_window' : 'synchronized';
  const durationMinutes = Number(body.duration_minutes ?? 90);
  const startsAt = body.starts_at ? new Date(body.starts_at) : null;
  const tabLockEnabled = body.tab_lock_enabled !== false;
  const maxTabViolations = Math.max(1, Math.min(10, Math.round(Number(body.max_tab_violations ?? 3))));
  const showResultsAfterFinish = body.show_results_after_finish !== false;

  if (!SLUG_RE.test(slug)) {
    return NextResponse.json(
      { error: 'Slug must be 3–60 lowercase alphanumeric characters or hyphens.' },
      { status: 400 }
    );
  }
  if (!titleId && !titleEn) {
    return NextResponse.json(
      { error: 'Contest title (ID or EN) is required.' },
      { status: 400 }
    );
  }
  if (!startsAt || Number.isNaN(startsAt.getTime())) {
    return NextResponse.json({ error: 'Valid start timestamp is required.' }, { status: 400 });
  }
  if (!Number.isFinite(durationMinutes) || durationMinutes < 5 || durationMinutes > 600) {
    return NextResponse.json(
      { error: 'Duration must be between 5 and 600 minutes.' },
      { status: 400 }
    );
  }

  let endsAt: Date;
  if (scheduleMode === 'open_window') {
    const parsedEnd = body.ends_at ? new Date(body.ends_at) : null;
    if (!parsedEnd || Number.isNaN(parsedEnd.getTime())) {
      return NextResponse.json(
        { error: 'Valid window closing timestamp is required for Open Window mode.' },
        { status: 400 }
      );
    }
    if (parsedEnd.getTime() <= startsAt.getTime()) {
      return NextResponse.json(
        { error: 'Window closing time must be later than window opening time.' },
        { status: 400 }
      );
    }
    endsAt = parsedEnd;
  } else {
    endsAt = new Date(startsAt.getTime() + Math.round(durationMinutes) * 60_000);
  }

  const slots = Array.isArray(body.problems)
    ? body.problems
        .filter((s) => s && typeof s.problem_code === 'string' && s.problem_code.trim().length > 0)
        .map((s, idx) => ({
          label: (s.label || contestSlotLabel(idx)).trim(),
          problem_code: s.problem_code.trim(),
          ...(typeof s.problem_id === 'string' && s.problem_id.trim()
            ? { problem_id: s.problem_id.trim() }
            : {}),
          points: Math.max(1, Math.round(Number(s.points) || 100)),
        }))
    : [];

  if (slots.length === 0) {
    return NextResponse.json(
      { error: 'Select or create at least one problem for the contest.' },
      { status: 400 }
    );
  }

  const insertPayload = {
    slug,
    title_id: titleId || titleEn,
    title_en: titleEn || titleId,
    description_id: (body.description_id ?? '').trim(),
    description_en: (body.description_en ?? '').trim(),
    osn_level: osnLevel,
    starts_at: startsAt.toISOString(),
    ends_at: endsAt.toISOString(),
    duration_minutes: Math.round(durationMinutes),
    schedule_mode: scheduleMode,
    tab_lock_enabled: tabLockEnabled,
    max_tab_violations: maxTabViolations,
    show_results_after_finish: showResultsAfterFinish,
    problems_released: false,
    rated: body.rated !== false,
    is_formal: body.is_formal !== false,
    problems: slots,
    created_by: user.id,
  };

  let { data, error } = await supabase
    .from('contests')
    .insert(insertPayload)
    .select(CONTEST_LIST_COLUMNS)
    .single();

  // Graceful fallback if migration 012 columns aren't applied yet
  if (error && /schedule_mode|tab_lock_enabled|max_tab_violations|show_results_after_finish/i.test(error.message)) {
    const fallbackPayload = {
      slug: insertPayload.slug,
      title_id: insertPayload.title_id,
      title_en: insertPayload.title_en,
      description_id: insertPayload.description_id,
      description_en: insertPayload.description_en,
      osn_level: insertPayload.osn_level,
      starts_at: insertPayload.starts_at,
      ends_at: insertPayload.ends_at,
      duration_minutes: insertPayload.duration_minutes,
      rated: insertPayload.rated,
      is_formal: insertPayload.is_formal,
      problems: insertPayload.problems,
      created_by: insertPayload.created_by,
    };
    const retry = await supabase
      .from('contests')
      .insert(fallbackPayload)
      .select('id, slug, title_id, title_en, description_id, description_en, osn_level, starts_at, ends_at, duration_minutes, rated, finalized, problems, created_by, created_at')
      .single();
    data = retry.data as typeof data;
    error = retry.error;
  }

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // Link attached `contest_only` problems to this contest and mark them published (hidden by RLS until contest starts)
  if (data?.id) {
    const db = getServiceClient() ?? supabase;
    const codes = slots.map((s) => s.problem_code);
    const ids = slots.map((s) => s.problem_id).filter((id): id is string => Boolean(id));

    if (ids.length > 0) {
      await db
        .from('problems')
        .update({ contest_id: data.id, status: 'published', is_contest_only: true, is_official: false })
        .in('id', ids)
        .eq('visibility', 'contest_only');
    } else if (codes.length > 0) {
      await db
        .from('problems')
        .update({ contest_id: data.id, status: 'published', is_contest_only: true, is_official: false })
        .in('code', codes)
        .eq('visibility', 'contest_only');
    }
  }

  return NextResponse.json({ contest: data }, { status: 201 });
}
