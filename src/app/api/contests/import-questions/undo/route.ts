import { revalidatePath } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { MAX_IMPORT_QUESTIONS } from '@/lib/contest-json-import';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface UndoImportBody {
  problemIds?: unknown;
  contestId?: string | null;
}

/**
 * `DELETE /api/contests/import-questions/undo`
 * Strictly Admin-only guarded undo for the just-imported contest batch.
 * Refuses with HTTP 409 Conflict if ANY target row is not a `CNT-` contest-only question
 * or already has submissions (practice or contest).
 */
export async function DELETE(request: NextRequest) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      {
        error: 'UNAUTHORIZED',
        message_en: 'Authentication required.',
        message_id: 'Autentikasi diperlukan.',
      },
      { status: 401 }
    );
  }

  const { data: profile, error: profErr } = await supabase
    .from('profiles')
    .select('id, role')
    .eq('id', user.id)
    .maybeSingle();

  if (profErr || !profile || profile.role !== 'admin') {
    return NextResponse.json(
      {
        error: 'FORBIDDEN',
        message_en: 'Forbidden: admin access required.',
        message_id: 'Akses ditolak: khusus admin.',
      },
      { status: 403 }
    );
  }

  let body: UndoImportBody;
  try {
    body = (await request.json()) as UndoImportBody;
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

  if (!Array.isArray(body.problemIds) || body.problemIds.length === 0 || body.problemIds.length > MAX_IMPORT_QUESTIONS) {
    return NextResponse.json(
      {
        error: 'INVALID_PROBLEM_IDS',
        message_en: `Provide between 1 and ${MAX_IMPORT_QUESTIONS} valid problem UUIDs.`,
        message_id: `Berikan antara 1 sampai ${MAX_IMPORT_QUESTIONS} UUID soal yang valid.`,
      },
      { status: 400 }
    );
  }

  const problemIds: string[] = [];
  const seen = new Set<string>();
  for (const rawId of body.problemIds) {
    if (typeof rawId !== 'string' || !UUID_RE.test(rawId.trim())) {
      return NextResponse.json(
        {
          error: 'INVALID_PROBLEM_IDS',
          message_en: 'Every problemId must be a valid UUID.',
          message_id: 'Setiap problemId harus berupa UUID yang valid.',
        },
        { status: 400 }
      );
    }
    const clean = rawId.trim();
    if (!seen.has(clean)) {
      seen.add(clean);
      problemIds.push(clean);
    }
  }

  const contestIdRaw = typeof body.contestId === 'string' ? body.contestId.trim() : '';
  let contestId: string | null = null;
  if (contestIdRaw) {
    if (!UUID_RE.test(contestIdRaw)) {
      return NextResponse.json(
        {
          error: 'INVALID_CONTEST_ID',
          message_en: 'Invalid contest ID.',
          message_id: 'ID kontes tidak valid.',
        },
        { status: 400 }
      );
    }
    contestId = contestIdRaw;
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('undo_contest_json_import', {
    p_problem_ids: problemIds,
    p_contest_id: contestId,
  });

  if (rpcError) {
    const msg = rpcError.message ?? '';
    const code = rpcError.code ?? '';

    if (code === '42501' || /FORBIDDEN/i.test(msg)) {
      return NextResponse.json(
        {
          error: 'FORBIDDEN',
          message_en: 'Forbidden: admin access required.',
          message_id: 'Akses ditolak: khusus admin.',
        },
        { status: 403 }
      );
    }

    if (/UNDO_CONFLICT/i.test(msg)) {
      return NextResponse.json(
        {
          error: 'UNDO_CONFLICT',
          message_en:
            'Cannot undo this batch: one or more questions already have submissions or are no longer contest-only CNT- questions.',
          message_id:
            'Tidak dapat membatalkan batch ini: satu atau lebih soal sudah memiliki kiriman jawaban atau bukan lagi soal CNT- khusus kontes.',
        },
        { status: 409 }
      );
    }

    return NextResponse.json(
      {
        error: 'UNDO_FAILED',
        message_en: msg || 'Failed to undo imported questions.',
        message_id: msg || 'Gagal membatalkan impor soal.',
      },
      { status: 500 }
    );
  }

  const payload = (rpcData ?? {}) as { deleted_ids?: string[] };
  const deletedIds = Array.isArray(payload.deleted_ids) ? payload.deleted_ids : problemIds;

  if (contestId) {
    revalidatePath('/contests');
  }

  return NextResponse.json({ deletedIds }, { status: 200 });
}
