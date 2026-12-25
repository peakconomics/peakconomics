import { revalidatePath, revalidateTag } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { getPublicSupabaseClient } from '@/lib/supabase/public';
import { getServiceClient } from '@/lib/supabase/service';
import { READABLE_DETAIL_COLUMNS } from '@/lib/supabase/columns';
import {
  getReadableValidationMessages,
  isValidReadableSlug,
  readablePatchSchema,
} from '@/lib/readables';
import {
  detectReadableAdminSilently,
  normalizeReadableDetailRow,
  requireReadableAdmin,
  verifyPublicProblemCodes,
} from '@/lib/readables-server';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  }

  const { slug: rawSlug } = await context.params;
  const slug = rawSlug.trim().toLowerCase();
  if (!isValidReadableSlug(slug)) {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  }

  const hasBust = Boolean(request.nextUrl.searchParams.get('bust'));
  const isAdmin = await detectReadableAdminSilently();
  const readClient = getServiceClient() ?? getPublicSupabaseClient();
  if (!readClient) {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  }

  let query = readClient
    .from('readables')
    .select(READABLE_DETAIL_COLUMNS)
    .eq('slug', slug);

  if (!isAdmin) {
    query = query.eq('is_published', true);
  }

  const { data, error } = await query.maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: 'FETCH_FAILED', message_en: error.message, message_id: error.message },
      { status: 500 }
    );
  }

  if (!data) {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  }

  const item = normalizeReadableDetailRow(data as Record<string, unknown>);
  const cacheHeader =
    !isAdmin && !hasBust && item.is_published
      ? 'public, s-maxage=300, stale-while-revalidate=3600'
      : 'no-store';

  return NextResponse.json(
    { item },
    {
      status: 200,
      headers: { 'Cache-Control': cacheHeader },
    }
  );
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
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

  const actor = await requireReadableAdmin();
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

  const { slug: rawSlug } = await context.params;
  const oldSlug = rawSlug.trim().toLowerCase();
  if (!isValidReadableSlug(oldSlug)) {
    return NextResponse.json(
      {
        error: 'INVALID_SLUG',
        ...getReadableValidationMessages('SLUG_FORMAT'),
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

  const parsed = readablePatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const code = firstIssue?.message ?? 'INVALID_PAYLOAD';
    return NextResponse.json(
      {
        error: code,
        ...getReadableValidationMessages(code),
      },
      { status: 400 }
    );
  }

  const { data: existing, error: fetchErr } = await actor.service
    .from('readables')
    .select(READABLE_DETAIL_COLUMNS)
    .eq('slug', oldSlug)
    .maybeSingle();

  if (fetchErr) {
    return NextResponse.json(
      { error: 'FETCH_FAILED', message_en: fetchErr.message, message_id: fetchErr.message },
      { status: 500 }
    );
  }

  if (!existing) {
    return NextResponse.json(
      {
        error: 'NOT_FOUND',
        message_en: 'Readable not found.',
        message_id: 'Bacaan tidak ditemukan.',
      },
      { status: 404 }
    );
  }

  const patch = parsed.data;
  const existingRow = existing as Record<string, unknown>;

  const mergedContentType = patch.content_type ?? existingRow.content_type;
  const mergedExternalUrl =
    patch.external_url !== undefined ? patch.external_url : existingRow.external_url;

  if (mergedContentType === 'pdf' && !mergedExternalUrl) {
    return NextResponse.json(
      {
        error: 'PDF_URL_REQUIRED',
        ...getReadableValidationMessages('PDF_URL_REQUIRED'),
      },
      { status: 400 }
    );
  }

  let verifiedCodes: string[] | undefined;
  if (patch.related_problem_codes !== undefined) {
    const codeCheck = await verifyPublicProblemCodes(
      actor.service,
      patch.related_problem_codes
    );
    if (!codeCheck.valid) {
      const list = codeCheck.invalidCodes.join(', ');
      return NextResponse.json(
        {
          error: 'INVALID_RELATED_PROBLEM_CODES',
          invalidCodes: codeCheck.invalidCodes,
          message_en: `Related problem codes must be published public problems (invalid or private: ${list}).`,
          message_id: `Kode soal terkait harus berupa soal publik yang terbit (tidak valid atau privat: ${list}).`,
        },
        { status: 400 }
      );
    }
    verifiedCodes = codeCheck.normalizedCodes;
  }

  if (patch.is_featured === true) {
    await actor.service
      .from('readables')
      .update({ is_featured: false })
      .eq('is_featured', true)
      .neq('id', String(existingRow.id));
  }

  const updateFields: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (patch.slug !== undefined) updateFields.slug = patch.slug;
  if (patch.content_type !== undefined) updateFields.content_type = patch.content_type;
  if (patch.title_id !== undefined) updateFields.title_id = patch.title_id;
  if (patch.title_en !== undefined) updateFields.title_en = patch.title_en;
  if (patch.excerpt_id !== undefined) updateFields.excerpt_id = patch.excerpt_id;
  if (patch.excerpt_en !== undefined) updateFields.excerpt_en = patch.excerpt_en;
  if (patch.body_id !== undefined) updateFields.body_id = patch.body_id;
  if (patch.body_en !== undefined) updateFields.body_en = patch.body_en;
  if (patch.domain !== undefined) updateFields.domain = patch.domain;
  if (patch.reading_minutes !== undefined) updateFields.reading_minutes = patch.reading_minutes;
  if (patch.external_url !== undefined) updateFields.external_url = patch.external_url;
  if (patch.source_label !== undefined) updateFields.source_label = patch.source_label;
  if (patch.file_meta !== undefined) updateFields.file_meta = patch.file_meta;
  if (patch.diagram_config !== undefined) updateFields.diagram_config = patch.diagram_config;
  if (verifiedCodes !== undefined) updateFields.related_problem_codes = verifiedCodes;
  if (patch.author_display !== undefined) updateFields.author_display = patch.author_display;
  if (patch.is_featured !== undefined) updateFields.is_featured = patch.is_featured;
  if (patch.is_published !== undefined) updateFields.is_published = patch.is_published;

  const { data: updated, error: updErr } = await actor.service
    .from('readables')
    .update(updateFields)
    .eq('id', String(existingRow.id))
    .select(READABLE_DETAIL_COLUMNS)
    .single();

  if (updErr || !updated) {
    const pgCode = (updErr as { code?: string } | null)?.code;
    if (pgCode === '23505' || /duplicate key|unique constraint/i.test(updErr?.message ?? '')) {
      return NextResponse.json(
        {
          error: 'SLUG_CONFLICT',
          message_en: `A readable with slug "${patch.slug ?? oldSlug}" already exists.`,
          message_id: `Bacaan dengan slug "${patch.slug ?? oldSlug}" sudah ada.`,
        },
        { status: 409 }
      );
    }

    return NextResponse.json(
      {
        error: 'UPDATE_FAILED',
        message_en: updErr?.message ?? 'Failed to update readable.',
        message_id: updErr?.message ?? 'Gagal memperbarui bacaan.',
      },
      { status: 500 }
    );
  }

  const item = normalizeReadableDetailRow(updated as Record<string, unknown>);

  try {
    revalidateTag('readables-catalog');
    revalidateTag('readables');
    revalidateTag(`readable:${oldSlug}`);
    if (item.slug !== oldSlug) {
      revalidateTag(`readable:${item.slug}`);
    }
    revalidatePath('/journal');
    revalidatePath(`/journal/${oldSlug}`);
    if (item.slug !== oldSlug) {
      revalidatePath(`/journal/${item.slug}`);
    }
    revalidatePath('/');
  } catch {
    // Ignore revalidation errors outside Next request context
  }

  return NextResponse.json(
    { item },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    }
  );
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ slug: string }> }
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

  const actor = await requireReadableAdmin();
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

  const { slug: rawSlug } = await context.params;
  const slug = rawSlug.trim().toLowerCase();
  if (!isValidReadableSlug(slug)) {
    return NextResponse.json(
      {
        error: 'INVALID_SLUG',
        ...getReadableValidationMessages('SLUG_FORMAT'),
      },
      { status: 400 }
    );
  }

  const { data: deleted, error: delErr } = await actor.service
    .from('readables')
    .delete()
    .eq('slug', slug)
    .select('slug')
    .maybeSingle();

  if (delErr) {
    return NextResponse.json(
      { error: 'DELETE_FAILED', message_en: delErr.message, message_id: delErr.message },
      { status: 500 }
    );
  }

  if (!deleted) {
    return NextResponse.json(
      {
        error: 'NOT_FOUND',
        message_en: 'Readable not found.',
        message_id: 'Bacaan tidak ditemukan.',
      },
      { status: 404 }
    );
  }

  try {
    revalidateTag('readables-catalog');
    revalidateTag('readables');
    revalidateTag(`readable:${slug}`);
    revalidatePath('/journal');
    revalidatePath(`/journal/${slug}`);
    revalidatePath('/');
  } catch {
    // Ignore revalidation errors outside Next request context
  }

  return NextResponse.json(
    { deletedSlug: slug },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    }
  );
}
