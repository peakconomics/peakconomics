import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import {
  buildArchiveUnreleasePatch,
  shouldUnreleaseRow,
  type ContestProblemOriginRow,
} from '@/lib/contest-release';
import type { Contest } from '@/lib/types';

export async function POST(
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
  const { data: contestRow, error: contestErr } = await db
    .from('contests')
    .select('id, slug, problems')
    .eq('id', id.trim())
    .maybeSingle();

  if (contestErr || !contestRow) {
    return NextResponse.json({ error: 'Contest not found.' }, { status: 404 });
  }

  const contest = contestRow as Pick<Contest, 'id' | 'slug' | 'problems'>;
  const rpcRes = await supabase.rpc('unrelease_contest_problems', {
    p_contest_id: contest.id,
  });

  let unreleasedCount = 0;

  if (rpcRes.error) {
    if (/Could not find the function|unrelease_contest_problems/i.test(rpcRes.error.message)) {
      const slots = contest.problems ?? [];
      const ids = slots.map((s) => s.problem_id).filter((v): v is string => Boolean(v));
      const codes = slots.map((s) => s.problem_code);
      const qRes =
        ids.length > 0
          ? await db
              .from('problems')
              .select('id, code, is_contest_only, visibility')
              .in('id', ids)
          : codes.length > 0
            ? await db
                .from('problems')
                .select('id, code, is_contest_only, visibility')
                .in('code', codes)
            : { data: [], error: null };

      const revertRows = ((qRes.data ?? []) as ContestProblemOriginRow[]).filter((row) =>
        shouldUnreleaseRow(row, contest.id)
      );
      const patch = buildArchiveUnreleasePatch();
      for (const row of revertRows) {
        const upd = await db
          .from('problems')
          .update({
            is_contest_only: patch.is_contest_only,
            is_official: patch.is_official,
            problem_source: patch.problem_source,
            is_released: patch.is_released,
            visibility: patch.visibility,
          })
          .eq('id', row.id);
        if (!upd.error) unreleasedCount += 1;
      }
      await db.from('contests').update({ problems_released: false }).eq('id', contest.id);
    } else {
      return NextResponse.json(
        { error: rpcRes.error.message || 'Failed to withdraw questions from archive.' },
        { status: 400 }
      );
    }
  } else {
    const payload = (rpcRes.data ?? {}) as { unreleased_count?: number };
    unreleasedCount = Number(payload.unreleased_count ?? 0);
  }

  try {
    revalidatePath('/problems');
    revalidatePath('/');
    revalidatePath(`/contests/${contest.slug}`);
    revalidatePath('/sitemap.xml');
  } catch {
    // Non-fatal
  }

  return NextResponse.json(
    {
      unreleased: true,
      unreleasedCount,
      slug: contest.slug,
    },
    { status: 200 }
  );
}
