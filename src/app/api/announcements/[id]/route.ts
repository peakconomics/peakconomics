import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { ANNOUNCEMENT_COLUMNS } from '@/lib/supabase/columns';
import {
  announcementPatchSchema,
  getAnnouncementValidationMessages,
  isValidUuid,
} from '@/lib/announcement-utils';
import {
  fetchAnnouncementAuthors,
  normalizeAnnouncementRow,
  requireAdminActor,
  type RawAnnouncementRow,
} from '@/lib/announcements-server';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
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

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json(
      {
        error: 'INVALID_ID',
        message_en: 'Invalid announcement ID.',
        message_id: 'ID pengumuman tidak valid.',
      },
      { status: 400 }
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

  const parsed = announcementPatchSchema.safeParse(rawBody);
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

  const { data: existing, error: fetchErr } = await actor.service
    .from('announcements')
    .select(ANNOUNCEMENT_COLUMNS)
    .eq('id', id)
    .maybeSingle();

  if (fetchErr) {
    return NextResponse.json(
      {
        error: 'FETCH_FAILED',
        message_en: fetchErr.message,
        message_id: fetchErr.message,
      },
      { status: 500 }
    );
  }

  if (!existing) {
    return NextResponse.json(
      {
        error: 'NOT_FOUND',
        message_en: 'Announcement not found.',
        message_id: 'Pengumuman tidak ditemukan.',
      },
      { status: 404 }
    );
  }

  const patch = parsed.data;
  const existingRow = existing as RawAnnouncementRow;

  // Verify merged CTA pairing across partial updates
  const mergedCtaLabel =
    patch.cta_label !== undefined ? patch.cta_label : (existingRow.cta_label ?? null);
  const mergedCtaUrl =
    patch.cta_url !== undefined ? patch.cta_url : (existingRow.cta_url ?? null);

  if (Boolean(mergedCtaLabel) !== Boolean(mergedCtaUrl)) {
    const msgs = getAnnouncementValidationMessages('CTA_PAIR_REQUIRED');
    return NextResponse.json(
      {
        error: 'CTA_PAIR_REQUIRED',
        ...msgs,
      },
      { status: 400 }
    );
  }

  const updateFields: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (patch.title !== undefined) updateFields.title = patch.title;
  if (patch.body !== undefined) updateFields.body = patch.body;
  if (patch.title_id !== undefined) updateFields.title_id = patch.title_id;
  if (patch.body_id !== undefined) updateFields.body_id = patch.body_id;
  if (patch.category !== undefined) updateFields.category = patch.category;
  if (patch.accent_tone !== undefined) updateFields.accent_tone = patch.accent_tone;
  if (patch.is_pinned !== undefined) {
    updateFields.is_pinned = patch.is_pinned;
    updateFields.pinned = patch.is_pinned;
  }
  if (patch.cta_label !== undefined) updateFields.cta_label = patch.cta_label;
  if (patch.cta_url !== undefined) updateFields.cta_url = patch.cta_url;
  if (patch.expires_at !== undefined) updateFields.expires_at = patch.expires_at;

  const { data: updated, error: updErr } = await actor.service
    .from('announcements')
    .update(updateFields)
    .eq('id', id)
    .select(ANNOUNCEMENT_COLUMNS)
    .single();

  if (updErr || !updated) {
    return NextResponse.json(
      {
        error: 'UPDATE_FAILED',
        message_en: updErr?.message ?? 'Failed to update announcement.',
        message_id: updErr?.message ?? 'Gagal memperbarui pengumuman.',
      },
      { status: 500 }
    );
  }

  const row = updated as RawAnnouncementRow;
  const authors = await fetchAnnouncementAuthors(actor.service, [row.author_id]);
  const item = normalizeAnnouncementRow(row, authors);

  return NextResponse.json(
    { item },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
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

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json(
      {
        error: 'INVALID_ID',
        message_en: 'Invalid announcement ID.',
        message_id: 'ID pengumuman tidak valid.',
      },
      { status: 400 }
    );
  }

  const { data: deleted, error: delErr } = await actor.service
    .from('announcements')
    .delete()
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (delErr) {
    return NextResponse.json(
      {
        error: 'DELETE_FAILED',
        message_en: delErr.message,
        message_id: delErr.message,
      },
      { status: 500 }
    );
  }

  if (!deleted) {
    return NextResponse.json(
      {
        error: 'NOT_FOUND',
        message_en: 'Announcement not found.',
        message_id: 'Pengumuman tidak ditemukan.',
      },
      { status: 404 }
    );
  }

  return NextResponse.json(
    { deletedId: id },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
