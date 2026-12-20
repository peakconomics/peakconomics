import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { parseProfileCustomizationPayload } from '@/lib/profile-validation';
import { PROFILE_DOSSIER_COLUMNS } from '@/lib/supabase/columns';

export const dynamic = 'force-dynamic';

export async function PATCH(request: NextRequest) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json(
      {
        error: 'CONFIG_ERROR',
        message_en: 'Supabase is not configured.',
        message_id: 'Supabase belum dikonfigurasi.',
      },
      { status: 503 }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      {
        error: 'UNAUTHENTICATED',
        message_en: 'Sign in with Google to customize your profile.',
        message_id: 'Masuk dengan Google untuk mengkustomisasi profil Anda.',
      },
      { status: 401 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: 'INVALID_INPUT',
        field: 'payload',
        message_en: 'Invalid JSON request body.',
        message_id: 'Format permintaan JSON tidak valid.',
      },
      { status: 400 }
    );
  }

  const parsed = parseProfileCustomizationPayload(rawBody);
  if (!parsed.ok) {
    return NextResponse.json(
      {
        error: parsed.error.code,
        field: parsed.error.field,
        message_en: parsed.error.message_en,
        message_id: parsed.error.message_id,
      },
      { status: 400 }
    );
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json(
      {
        error: 'SERVICE_UNAVAILABLE',
        message_en: 'Profile service is unavailable.',
        message_id: 'Layanan profil sedang tidak tersedia.',
      },
      { status: 503 }
    );
  }

  const payload = parsed.data;

  // Verify every pinned problem & contest against Supabase before writing
  const problemPinIds = payload.pinned_items
    .filter((item): item is { type: 'problem'; id: string; note: string } => item.type === 'problem')
    .map((item) => item.id);

  if (problemPinIds.length > 0) {
    const [probsRes, subsRes] = await Promise.all([
      service
        .from('problems')
        .select('id, code, author_id, visibility, status')
        .in('id', problemPinIds),
      service
        .from('submissions')
        .select('problem_id')
        .eq('user_id', user.id)
        .in('problem_id', problemPinIds),
    ]);

    if (probsRes.error || subsRes.error) {
      return NextResponse.json(
        {
          error: 'PIN_VERIFY_FAILED',
          message_en: 'Unable to verify pinned problems.',
          message_id: 'Gagal memverifikasi soal sematan.',
        },
        { status: 500 }
      );
    }

    const probMap = new Map<
      string,
      { id: string; code: string; author_id: string; visibility: string | null; status: string }
    >();
    for (const p of (probsRes.data ?? []) as Array<{
      id: string;
      code: string;
      author_id: string;
      visibility: string | null;
      status: string;
    }>) {
      probMap.set(p.id, p);
    }

    const submittedProblemIds = new Set<string>(
      ((subsRes.data ?? []) as Array<{ problem_id: string }>).map((r) => r.problem_id)
    );

    for (const pid of problemPinIds) {
      const prob = probMap.get(pid);
      const isPublicPublished =
        prob &&
        (prob.visibility ?? 'public') === 'public' &&
        prob.status === 'published' &&
        !prob.code.trim().toUpperCase().startsWith('CNT-');
      const isOwnedOrAttempted =
        prob && (prob.author_id === user.id || submittedProblemIds.has(pid));

      if (!isPublicPublished || !isOwnedOrAttempted) {
        return NextResponse.json(
          {
            error: 'PIN_FORBIDDEN',
            field: 'pinned_items',
            message_en:
              'You can only pin published public problems that you authored or attempted.',
            message_id:
              'Anda hanya dapat menyematkan soal publik terbit yang Anda buat atau kerjakan.',
          },
          { status: 403 }
        );
      }
    }
  }

  const contestPin = payload.pinned_items.find(
    (item): item is { type: 'contest_result'; contest_id: string; note: string } =>
      item.type === 'contest_result'
  );

  if (contestPin) {
    const [contestRes, partRes] = await Promise.all([
      service
        .from('contests')
        .select('id, ends_at')
        .eq('id', contestPin.contest_id)
        .maybeSingle(),
      service
        .from('contest_participants')
        .select('contest_id, finished_at')
        .eq('contest_id', contestPin.contest_id)
        .eq('user_id', user.id)
        .maybeSingle(),
    ]);

    if (contestRes.error || partRes.error) {
      return NextResponse.json(
        {
          error: 'PIN_VERIFY_FAILED',
          message_en: 'Unable to verify pinned contest.',
          message_id: 'Gagal memverifikasi hasil kontes sematan.',
        },
        { status: 500 }
      );
    }

    const contest = contestRes.data as { id: string; ends_at: string } | null;
    const part = partRes.data as { contest_id: string; finished_at: string | null } | null;
    const ended = contest ? new Date(contest.ends_at).getTime() < Date.now() : false;
    const completed = Boolean(contest && part && (ended || part.finished_at !== null));

    if (!completed) {
      return NextResponse.json(
        {
          error: 'PIN_FORBIDDEN',
          field: 'pinned_items',
          message_en: 'You can only pin results from completed contests you participated in.',
          message_id: 'Anda hanya dapat menyematkan hasil dari kontes selesai yang Anda ikuti.',
        },
        { status: 403 }
      );
    }
  }

  // Strictly update ONLY dossier customization columns (never touches `school` / `province` / 30-day cooldown)
  const { data: updated, error: updErr } = await service
    .from('profiles')
    .update({
      track: payload.track,
      track_goal: payload.track_goal,
      school_of_thought: payload.school_of_thought,
      favorite_quote: payload.favorite_quote,
      quote_author: payload.quote_author,
      accent_ink: payload.accent_ink,
      social_links: payload.social_links,
      pinned_items: payload.pinned_items,
      show_activity_grid: payload.show_activity_grid,
    })
    .eq('id', user.id)
    .select(`id, ${PROFILE_DOSSIER_COLUMNS}`)
    .single();

  if (updErr) {
    if (/PIN_FORBIDDEN/i.test(updErr.message)) {
      return NextResponse.json(
        {
          error: 'PIN_FORBIDDEN',
          field: 'pinned_items',
          message_en: 'One or more pinned items are no longer eligible to pin.',
          message_id: 'Satu atau lebih item sematan tidak memenuhi syarat untuk disematkan.',
        },
        { status: 403 }
      );
    }
    if (/track|accent_ink|pinned_items|social_links|show_activity_grid/i.test(updErr.message)) {
      return NextResponse.json(
        {
          error: 'MIGRATION_REQUIRED',
          message_en: 'Please run SQL migration 020 in Supabase before saving dossier settings.',
          message_id: 'Jalankan migrasi SQL 020 di Supabase sebelum menyimpan pengaturan profil ini.',
        },
        { status: 500 }
      );
    }
    return NextResponse.json(
      {
        error: 'UPDATE_FAILED',
        message_en: updErr.message,
        message_id: updErr.message,
      },
      { status: 400 }
    );
  }

  return NextResponse.json({ profile: updated }, { status: 200 });
}
