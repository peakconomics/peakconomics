import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { getPublicSupabaseClient } from '@/lib/supabase/public';
import { getServiceClient } from '@/lib/supabase/service';
import {
  ANNOUNCEMENT_COLUMNS,
  ANNOUNCEMENT_LEGACY_COLUMNS,
} from '@/lib/supabase/columns';
import {
  announcementPayloadSchema,
  getAnnouncementValidationMessages,
} from '@/lib/announcement-utils';
import {
  detectIsAdminSilently,
  fetchAnnouncementAuthors,
  normalizeAnnouncementRow,
  requireAdminActor,
  type RawAnnouncementRow,
} from '@/lib/announcements-server';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ items: [] }, { status: 200 });
  }

  const hasBust = Boolean(request.nextUrl.searchParams.get('bust'));
  const isAdmin = await detectIsAdminSilently();
  const readClient = getServiceClient() ?? getPublicSupabaseClient();

  if (!readClient) {
    return NextResponse.json({ items: [] }, { status: 200 });
  }

  const nowIso = new Date().toISOString();

  let query = readClient
    .from('announcements')
    .select(ANNOUNCEMENT_COLUMNS)
    .order('is_pinned', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(10);

  if (!isAdmin) {
    query = query.or(`expires_at.is.null,expires_at.gt.${nowIso}`);
  }

  let { data, error } = await query;

  // Graceful fallback if migration 022 columns are not yet applied in the database
  if (error && /category|accent_tone|is_pinned|cta_label|expires_at|title_id|body_id|updated_at/i.test(error.message)) {
    const legacy = await readClient
      .from('announcements')
      .select(ANNOUNCEMENT_LEGACY_COLUMNS)
      .order('pinned', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(10);
    data = legacy.data as typeof data;
    error = legacy.error;
  }

  if (error) {
    return NextResponse.json(
      {
        error: 'FETCH_FAILED',
        message_en: error.message,
        message_id: error.message,
      },
      { status: 500 }
    );
  }

  const rawRows = (data ?? []) as RawAnnouncementRow[];
  const authors = await fetchAnnouncementAuthors(
    readClient,
    rawRows.map((row) => row.author_id)
  );
  const items = rawRows.map((row) => normalizeAnnouncementRow(row, authors));

  const cacheHeader =
    !isAdmin && !hasBust
      ? 'public, s-maxage=60, stale-while-revalidate=300'
      : 'no-store';

  return NextResponse.json(
    { items },
    {
      status: 200,
      headers: {
        'Cache-Control': cacheHeader,
      },
    }
  );
}

export async function POST(request: NextRequest) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json(
      {
        error: 'NOT_CONFIGURED',
        message_en: 'Supabase is not configured.',
        message_id: 'Supabase belum dikonfigurasi.',
      },
      { status: 503 }
    );
  }

  const actor = await requireAdminActor();
  if (!actor.ok) {
    return NextResponse.json(
      {
        error: actor.error,
        message_en: actor.message_en,
        message_id: actor.message_id,
      },
      { status: actor.status }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: 'INVALID_JSON',
        message_en: 'Invalid JSON request body.',
        message_id: 'Format JSON permintaan tidak valid.',
      },
      { status: 400 }
    );
  }

  const parsed = announcementPayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const code = firstIssue?.message ?? 'INVALID_PAYLOAD';
    const msgs = getAnnouncementValidationMessages(code);
    return NextResponse.json(
      {
        error: code,
        ...msgs,
      },
      { status: 400 }
    );
  }

  const nowIso = new Date().toISOString();
  const payload = parsed.data;

  // Author is strictly enforced server-side from the authenticated admin user.
  const { data: inserted, error: insErr } = await actor.service
    .from('announcements')
    .insert({
      author_id: actor.userId,
      title: payload.title,
      body: payload.body,
      title_id: payload.title_id,
      body_id: payload.body_id,
      category: payload.category,
      accent_tone: payload.accent_tone,
      is_pinned: payload.is_pinned,
      pinned: payload.is_pinned,
      cta_label: payload.cta_label,
      cta_url: payload.cta_url,
      expires_at: payload.expires_at,
      updated_at: nowIso,
    })
    .select(ANNOUNCEMENT_COLUMNS)
    .single();

  if (insErr || !inserted) {
    return NextResponse.json(
      {
        error: 'INSERT_FAILED',
        message_en: insErr?.message ?? 'Failed to create announcement.',
        message_id: insErr?.message ?? 'Gagal membuat pengumuman.',
      },
      { status: 500 }
    );
  }

  const row = inserted as RawAnnouncementRow;
  const authors = await fetchAnnouncementAuthors(actor.service, [row.author_id]);
  const item = normalizeAnnouncementRow(row, authors);

  return NextResponse.json(
    { item },
    {
      status: 201,
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
