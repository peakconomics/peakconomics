import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { ANNOUNCEMENT_AUTHOR_COLUMNS } from '@/lib/supabase/columns';
import {
  normalizeAccentInkNullable,
  normalizeAnnouncementCategory,
  normalizeAnnouncementTone,
} from '@/lib/announcement-utils';
import type { Announcement, AnnouncementAuthorSummary } from '@/lib/types';

export interface RawAnnouncementRow {
  id: string;
  author_id?: string | null;
  title: string;
  body?: string | null;
  title_id?: string | null;
  body_id?: string | null;
  category?: string | null;
  accent_tone?: string | null;
  is_pinned?: boolean | null;
  pinned?: boolean | null;
  cta_label?: string | null;
  cta_url?: string | null;
  expires_at?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export async function requireAdminActor(): Promise<
  | { ok: true; userId: string; service: SupabaseClient }
  | { ok: false; status: 401 | 403 | 503; error: string; message_en: string; message_id: string }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      ok: false,
      status: 401,
      error: 'UNAUTHENTICATED',
      message_en: 'You must be signed in to manage announcements.',
      message_id: 'Anda harus masuk untuk mengelola pengumuman.',
    };
  }

  const service = getServiceClient();
  if (!service) {
    return {
      ok: false,
      status: 503,
      error: 'SERVICE_UNAVAILABLE',
      message_en: 'Service client is not configured.',
      message_id: 'Layanan server belum dikonfigurasi.',
    };
  }

  const { data: prof } = await service
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!prof || prof.role !== 'admin') {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message_en: 'Admin privileges are required for this action.',
      message_id: 'Hak akses admin diperlukan untuk tindakan ini.',
    };
  }

  return { ok: true, userId: user.id, service };
}

export async function detectIsAdminSilently(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return false;

    const service = getServiceClient();
    if (service) {
      const { data: prof } = await service
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();
      return prof?.role === 'admin';
    }

    const { data: ownProf } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    return ownProf?.role === 'admin';
  } catch {
    return false;
  }
}

export async function fetchAnnouncementAuthors(
  client: SupabaseClient,
  authorIds: Array<string | null | undefined>
): Promise<Map<string, AnnouncementAuthorSummary>> {
  const map = new Map<string, AnnouncementAuthorSummary>();
  const uniq = Array.from(
    new Set(authorIds.filter((id): id is string => typeof id === 'string' && id.length > 0))
  );
  if (uniq.length === 0) return map;

  const { data } = await client
    .from('public_profiles')
    .select(ANNOUNCEMENT_AUTHOR_COLUMNS)
    .in('id', uniq);

  for (const row of (data ?? []) as Array<{
    id: string;
    handle?: string | null;
    display_name?: string | null;
    avatar_url?: string | null;
    accent_ink?: string | null;
  }>) {
    map.set(row.id, {
      id: row.id,
      handle: row.handle ?? null,
      display_name: row.display_name ?? null,
      avatar_url: row.avatar_url ?? null,
      accent_ink: normalizeAccentInkNullable(row.accent_ink),
    });
  }

  return map;
}

export function normalizeAnnouncementRow(
  row: RawAnnouncementRow,
  authors: Map<string, AnnouncementAuthorSummary>
): Announcement {
  const isPinned =
    typeof row.is_pinned === 'boolean' ? row.is_pinned : Boolean(row.pinned);
  const authorId = row.author_id ?? null;

  return {
    id: row.id,
    author_id: authorId,
    title: row.title,
    body: row.body && row.body.trim().length > 0 ? row.body : null,
    title_id: row.title_id && row.title_id.trim().length > 0 ? row.title_id : null,
    body_id: row.body_id && row.body_id.trim().length > 0 ? row.body_id : null,
    category: normalizeAnnouncementCategory(row.category),
    accent_tone: normalizeAnnouncementTone(row.accent_tone),
    is_pinned: isPinned,
    pinned: isPinned,
    cta_label: row.cta_label ?? null,
    cta_url: row.cta_url ?? null,
    expires_at: row.expires_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at ?? row.created_at,
    author: authorId ? authors.get(authorId) ?? null : null,
  };
}
