import { revalidatePath } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseEnv } from '@/lib/supabase/env';
import {
  mapNormalizedToDbRecord,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_QUESTIONS,
  preprocessContestJsonInput,
  validateContestImportBatch,
} from '@/lib/contest-json-import';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ImportRequestPayload {
  rawJson?: string;
  questions?: unknown[];
  contestId?: string | null;
  autoGenerateCodes?: boolean;
  overwriteCodes?: boolean;
  importValidOnly?: boolean;
}

interface RpcBulkImportResponse {
  inserted_count?: number;
  contest_id?: string | null;
  batch_ids?: string[];
  questions?: Array<{
    id: string;
    code: string;
    titleId: string;
    titleEn: string;
    format: 'MCQ' | 'ESSAY';
    questionFormat: string;
    domain: string;
    rating: number;
    points: number;
    visibility: 'contest_only';
  }>;
}

/**
 * `POST /api/contests/import-questions`
 * Strictly Admin-only bulk contest-only (`CNT-`) question importer.
 * Re-validates and sanitizes every item server-side, then delegates atomic
 * code allocation and DB persistence to `public.bulk_import_contest_questions`.
 */
export async function POST(request: NextRequest) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  // Enforce strict 1 MB request size limit before parsing
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_IMPORT_BYTES) {
      return NextResponse.json(
        {
          error: 'PAYLOAD_TOO_LARGE',
          message_en: 'Payload exceeds the 1 MB maximum size limit.',
          message_id: 'Ukuran data melebihi batas maksimal 1 MB.',
        },
        { status: 413 }
      );
    }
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

  let rawBodyText: string;
  try {
    rawBodyText = await request.text();
  } catch {
    return NextResponse.json(
      {
        error: 'INVALID_BODY',
        message_en: 'Failed to read request body.',
        message_id: 'Gagal membaca isi permintaan.',
      },
      { status: 400 }
    );
  }

  if (Buffer.byteLength(rawBodyText, 'utf8') > MAX_IMPORT_BYTES) {
    return NextResponse.json(
      {
        error: 'PAYLOAD_TOO_LARGE',
        message_en: 'Payload exceeds the 1 MB maximum size limit.',
        message_id: 'Ukuran data melebihi batas maksimal 1 MB.',
      },
      { status: 413 }
    );
  }

  let body: ImportRequestPayload;
  try {
    body = JSON.parse(rawBodyText) as ImportRequestPayload;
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

  const autoGenerateCodes = body.autoGenerateCodes !== false;
  const overwriteCodes = Boolean(body.overwriteCodes);
  const importValidOnly = Boolean(body.importValidOnly);

  let rawQuestions: unknown[];
  if (typeof body.rawJson === 'string') {
    const pre = preprocessContestJsonInput(body.rawJson);
    if (!pre.ok) {
      return NextResponse.json(
        {
          error: pre.rootError?.code || 'SYNTAX_ERROR',
          message_en: pre.syntaxError?.message_en || pre.rootError?.message_en || 'Invalid JSON.',
          message_id: pre.syntaxError?.message_id || pre.rootError?.message_id || 'JSON tidak valid.',
          items: [],
        },
        { status: 400 }
      );
    }
    rawQuestions = pre.rawQuestions;
  } else if (Array.isArray(body.questions)) {
    rawQuestions = body.questions;
  } else {
    return NextResponse.json(
      {
        error: 'MISSING_QUESTIONS',
        message_en: 'Request must include a "questions" array or "rawJson" string.',
        message_id: 'Permintaan harus menyertakan array "questions" atau string "rawJson".',
        items: [],
      },
      { status: 400 }
    );
  }

  if (rawQuestions.length === 0) {
    return NextResponse.json(
      {
        error: 'EMPTY_BATCH',
        message_en: 'At least 1 question is required.',
        message_id: 'Minimal 1 soal diperlukan.',
        items: [],
      },
      { status: 400 }
    );
  }

  if (rawQuestions.length > MAX_IMPORT_QUESTIONS) {
    return NextResponse.json(
      {
        error: 'BATCH_LIMIT_EXCEEDED',
        message_en: `Maximum ${MAX_IMPORT_QUESTIONS} questions per import batch.`,
        message_id: `Maksimal ${MAX_IMPORT_QUESTIONS} soal per batch impor.`,
        items: [],
      },
      { status: 400 }
    );
  }

  // Server-side re-validation & sanitization (never trust client validation)
  const validatedRows = validateContestImportBatch(rawQuestions, {
    autoGenerateCodes,
    overwriteCodes,
  });

  const invalidRows = validatedRows.filter((r) => !r.isValid);
  const validRows = validatedRows.filter((r) => r.isValid && r.normalized !== null);

  if (!importValidOnly && invalidRows.length > 0) {
    return NextResponse.json(
      {
        error: 'VALIDATION_FAILED',
        message_en: `${invalidRows.length} question(s) failed validation.`,
        message_id: `${invalidRows.length} soal gagal validasi.`,
        items: invalidRows.flatMap((row) =>
          row.errors.map((err) => ({
            index: row.index,
            field: err.field,
            message_en: err.message_en,
            message_id: err.message_id,
          }))
        ),
      },
      { status: 400 }
    );
  }

  if (validRows.length === 0) {
    return NextResponse.json(
      {
        error: 'NO_VALID_QUESTIONS',
        message_en: 'No valid questions available to import.',
        message_id: 'Tidak ada soal valid yang dapat diimpor.',
        items: invalidRows.flatMap((row) =>
          row.errors.map((err) => ({
            index: row.index,
            field: err.field,
            message_en: err.message_en,
            message_id: err.message_id,
          }))
        ),
      },
      { status: 400 }
    );
  }

  // Map normalized items to exact live DB shape (stripping all privilege flags)
  const mappedItems = validRows.map((row) =>
    mapNormalizedToDbRecord(
      row.normalized!,
      autoGenerateCodes && (overwriteCodes || !row.normalized!.code) ? null : row.normalized!.code
    )
  );

  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'bulk_import_contest_questions',
    {
      p_items: mappedItems,
      p_contest_id: contestId,
      p_auto_generate_codes: autoGenerateCodes,
      p_overwrite_codes: overwriteCodes,
    }
  );

  if (rpcError) {
    const msg = rpcError.message ?? '';
    const code = rpcError.code ?? '';

    if (code === '42501' || /FORBIDDEN/i.test(msg)) {
      return NextResponse.json(
        {
          error: 'FORBIDDEN',
          message_en: 'Forbidden: admin access required.',
          message_id: 'Akses ditolak: khusus admin.',
          items: [],
        },
        { status: 403 }
      );
    }

    if (code === 'P0002' || /CONTEST_NOT_FOUND/i.test(msg)) {
      return NextResponse.json(
        {
          error: 'CONTEST_NOT_FOUND',
          message_en: 'Target contest was not found.',
          message_id: 'Kontes tujuan tidak ditemukan.',
          items: [],
        },
        { status: 404 }
      );
    }

    if (code === '23505' || /CODE_CONFLICT/i.test(msg)) {
      const m = msg.match(/CODE_CONFLICT:(\d+):([^\s]+)/);
      const conflictIdx = m ? Number.parseInt(m[1], 10) : 0;
      const conflictCode = m ? m[2] : '';
      return NextResponse.json(
        {
          error: 'CODE_CONFLICT',
          message_en: conflictCode
            ? `Code "${conflictCode}" already exists. Enable auto-generate or choose a different CNT- code.`
            : 'One or more contest codes already exist in the database.',
          message_id: conflictCode
            ? `Kode "${conflictCode}" sudah terdaftar. Aktifkan pembuatan kode otomatis atau gunakan kode CNT- lain.`
            : 'Satu atau lebih kode kontes sudah terdaftar di database.',
          items: [
            {
              index: Number.isFinite(conflictIdx) ? conflictIdx : 0,
              field: 'code',
              message_en: conflictCode
                ? `Code "${conflictCode}" already exists.`
                : 'Duplicate contest code.',
              message_id: conflictCode
                ? `Kode "${conflictCode}" sudah digunakan.`
                : 'Kode kontes duplikat.',
            },
          ],
        },
        { status: 409 }
      );
    }

    if (code === '23514' || /INVALID_CODE_PREFIX|TITLE_REQUIRED|INVALID_/i.test(msg)) {
      const m = msg.match(/([A-Z_]+):(\d+)/);
      const errIdx = m ? Number.parseInt(m[2], 10) : 0;
      return NextResponse.json(
        {
          error: m ? m[1] : 'CONSTRAINT_VIOLATION',
          message_en: msg || 'Validation constraint failed.',
          message_id: msg || 'Validasi data gagal di server.',
          items: [
            {
              index: Number.isFinite(errIdx) ? errIdx : 0,
              field: /CODE/i.test(msg) ? 'code' : /TITLE/i.test(msg) ? 'title' : 'root',
              message_en: msg || 'Constraint check failed.',
              message_id: msg || 'Pemeriksaan data gagal.',
            },
          ],
        },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        error: 'IMPORT_FAILED',
        message_en: msg || 'Failed to import contest questions.',
        message_id: msg || 'Gagal mengimpor soal kontes.',
        items: [],
      },
      { status: 500 }
    );
  }

  const payload = (rpcData ?? {}) as RpcBulkImportResponse;
  const questions = Array.isArray(payload.questions) ? payload.questions : [];
  const batchIds = Array.isArray(payload.batch_ids) ? payload.batch_ids : questions.map((q) => q.id);

  if (contestId) {
    revalidatePath('/contests');
  }

  return NextResponse.json(
    {
      insertedCount: payload.inserted_count ?? questions.length,
      contestId: payload.contest_id ?? contestId,
      batchIds,
      questions,
    },
    { status: 201 }
  );
}
