import { revalidatePath, revalidateTag } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { getPublicSupabaseClient } from '@/lib/supabase/public';
import { getServiceClient } from '@/lib/supabase/service';
import {
  READABLE_DETAIL_COLUMNS,
  READABLE_LIST_COLUMNS,
} from '@/lib/supabase/columns';
import {
  estimateReadingMinutes,
  getReadableValidationMessages,
  readableCreateSchema,
} from '@/lib/readables';
import {
  detectReadableAdminSilently,
  normalizeReadableDetailRow,
  normalizeReadableListRow,
  requireReadableAdmin,
  verifyPublicProblemCodes,
} from '@/lib/readables-server';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const featuredOnly = request.nextUrl.searchParams.get('featured') === '1';

  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json(featuredOnly ? { item: null } : { items: [] }, { status: 200 });
  }

  const hasBust = Boolean(request.nextUrl.searchParams.get('bust'));
  const isAdmin = featuredOnly ? false : await detectReadableAdminSilently();
  const readClient = getServiceClient() ?? getPublicSupabaseClient();

  if (!readClient) {
    return NextResponse.json(featuredOnly ? { item: null } : { items: [] }, { status: 200 });
  }

  if (featuredOnly) {
    const { data, error } = await readClient
      .from('readables')
      .select(READABLE_LIST_COLUMNS)
      .eq('is_published', true)
      .order('is_featured', { ascending: false })
      .order('published_at', { ascending: false })
      .limit(1);

    if (error) {
      // Gracefully handle pre-migration state without breaking Homepage
      if (/relation.*readables.*does not exist|schema cache/i.test(error.message)) {
        return NextResponse.json({ item: null }, { status: 200 });
      }
      return NextResponse.json(
        { error: 'FETCH_FAILED', message_en: error.message, message_id: error.message },
        { status: 500 }
      );
    }

    const first = Array.isArray(data) && data.length > 0
      ? normalizeReadableListRow(data[0] as Record<string, unknown>)
      : null;

    return NextResponse.json(
      { item: first },
      {
        status: 200,
        headers: {
          'Cache-Control': hasBust
            ? 'no-store'
            : 'public, s-maxage=300, stale-while-revalidate=3600',
        },
      }
    );
  }

  let query = readClient
    .from('readables')
    .select(READABLE_LIST_COLUMNS)
    .order('is_featured', { ascending: false })
    .order('published_at', { ascending: false })
    .limit(200);

  if (!isAdmin) {
    query = query.eq('is_published', true);
  }

  const { data, error } = await query;

  if (error) {
    if (/relation.*readables.*does not exist|schema cache/i.test(error.message)) {
      return NextResponse.json({ items: [] }, { status: 200 });
    }
    return NextResponse.json(
      { error: 'FETCH_FAILED', message_en: error.message, message_id: error.message },
      { status: 500 }
    );
  }

  const items = ((data ?? []) as Array<Record<string, unknown>>).map(normalizeReadableListRow);
  const cacheHeader =
    !isAdmin && !hasBust
      ? 'public, s-maxage=300, stale-while-revalidate=3600'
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

  const parsed = readableCreateSchema.safeParse(rawBody);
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

  const payload = parsed.data;

  // Verify related_problem_codes strictly against public, published, non-CNT- problems
  const codeCheck = await verifyPublicProblemCodes(
    actor.service,
    payload.related_problem_codes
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

  const computedMinutes =
    payload.reading_minutes ??
    (payload.content_type === 'pdf'
      ? 5
      : estimateReadingMinutes(payload.body_en || payload.body_id));

  // If featuring this readable, clear previous featured flag first
  if (payload.is_featured) {
    await actor.service
      .from('readables')
      .update({ is_featured: false })
      .eq('is_featured', true);
  }

  const nowIso = new Date().toISOString();
  const { data: inserted, error: insErr } = await actor.service
    .from('readables')
    .insert({
      slug: payload.slug,
      content_type: payload.content_type,
      title_id: payload.title_id,
      title_en: payload.title_en,
      excerpt_id: payload.excerpt_id,
      excerpt_en: payload.excerpt_en,
      body_id: payload.body_id,
      body_en: payload.body_en,
      domain: payload.domain,
      reading_minutes: computedMinutes,
      external_url: payload.external_url,
      source_label: payload.source_label,
      file_meta: payload.file_meta,
      diagram_config: payload.diagram_config,
      related_problem_codes: codeCheck.normalizedCodes,
      author_id: actor.userId,
      author_display: payload.author_display,
      is_featured: payload.is_featured,
      is_published: payload.is_published,
      published_at: nowIso,
      updated_at: nowIso,
    })
    .select(READABLE_DETAIL_COLUMNS)
    .single();

  if (insErr || !inserted) {
    const pgCode = (insErr as { code?: string } | null)?.code;
    if (pgCode === '23505' || /duplicate key|unique constraint/i.test(insErr?.message ?? '')) {
      return NextResponse.json(
        {
          error: 'SLUG_CONFLICT',
          message_en: `A readable with slug "${payload.slug}" already exists.`,
          message_id: `Bacaan dengan slug "${payload.slug}" sudah ada.`,
        },
        { status: 409 }
      );
    }

    return NextResponse.json(
      {
        error: 'INSERT_FAILED',
        message_en: insErr?.message ?? 'Failed to create readable.',
        message_id: insErr?.message ?? 'Gagal membuat bacaan.',
      },
      { status: 500 }
    );
  }

  const item = normalizeReadableDetailRow(inserted as Record<string, unknown>);

  try {
    revalidateTag('readables-catalog');
    revalidateTag('readables');
    revalidateTag(`readable:${item.slug}`);
    revalidatePath('/journal');
    revalidatePath(`/journal/${item.slug}`);
    revalidatePath('/');
  } catch {
    // Ignore revalidation errors in unit-test environments without Next request context
  }

  return NextResponse.json(
    { item },
    {
      status: 201,
      headers: { 'Cache-Control': 'no-store' },
    }
  );
}
