import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';

export const dynamic = 'force-dynamic';

const MAX_PATHS_PER_REQUEST = 50;

function sanitizeRelativeStoragePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/^\/+/, '');
  if (!trimmed || trimmed.includes('..') || !trimmed.includes('/') || trimmed.length > 300) {
    return null;
  }
  if (!/^[a-zA-Z0-9/_.-]+$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Server-verified orphan `problem-media` storage asset cleanup route.
 * - Requires authenticated session (`401`).
 * - Verifies every requested path starts with `${user.id}/` OR caller is Admin (`403`).
 * - Verifies via database scan (`find_unreferenced_problem_media`) that NO remaining
 *   row in `public.problems` or `public.problem_secrets` still references a path before deleting it.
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
    return NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401 });
  }

  let body: { paths?: unknown };
  try {
    body = (await request.json()) as { paths?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (!Array.isArray(body.paths)) {
    return NextResponse.json({ error: 'paths must be an array.' }, { status: 400 });
  }

  const uniquePaths = Array.from(
    new Set(
      body.paths
        .slice(0, MAX_PATHS_PER_REQUEST)
        .map(sanitizeRelativeStoragePath)
        .filter((p): p is string => Boolean(p))
    )
  );

  if (uniquePaths.length === 0) {
    return NextResponse.json({ removed: [], skipped: [] }, { status: 200 });
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'Storage service unavailable.' }, { status: 503 });
  }

  const { data: prof } = await service
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  const isAdmin = prof?.role === 'admin';

  // Enforce strict ownership boundary: non-admins may ONLY clean up paths under `${user.id}/`
  const ownerPrefix = `${user.id}/`;
  const unauthorized = uniquePaths.some((p) => !isAdmin && !p.startsWith(ownerPrefix));
  if (unauthorized) {
    return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
  }

  // Verify no remaining `problems` or `problem_secrets` row still references any candidate path
  let safePaths: string[] = [];
  const { data: unrefData, error: rpcErr } = await service.rpc('find_unreferenced_problem_media', {
    p_paths: uniquePaths,
  });

  if (!rpcErr && Array.isArray(unrefData)) {
    safePaths = unrefData.filter((p): p is string => typeof p === 'string');
  } else {
    // Fallback check when migration 017 hasn't been applied yet
    const [probsRes, secretsRes] = await Promise.all([
      service.from('problems').select('statements, editorials, essay_parts, format_payload'),
      service.from('problem_secrets').select('editorial_id, editorial_en, model_answer_id, model_answer_en, essay_part_keys'),
    ]);
    const haystack = [
      JSON.stringify(probsRes.data ?? []),
      JSON.stringify(secretsRes.data ?? []),
    ].join('\n');
    safePaths = uniquePaths.filter((p) => !haystack.includes(p));
  }

  const skipped = uniquePaths.filter((p) => !safePaths.includes(p));

  if (safePaths.length > 0) {
    const { error: remErr } = await service.storage.from('problem-media').remove(safePaths);
    if (remErr) {
      console.warn('[StorageCleanup] Remove warning:', remErr.message);
      return NextResponse.json(
        { removed: [], skipped: uniquePaths, warning: remErr.message },
        { status: 200 }
      );
    }
  }

  return NextResponse.json({ removed: safePaths, skipped }, { status: 200 });
}
