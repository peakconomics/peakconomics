import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { findLeakedSecretKeys, stripProblemSecrets } from '@/lib/contest-sanitizer';
import { resolveQuestionWeight } from '@/lib/contest-scoring';
import { isMissingOrCodePlaceholder } from '@/lib/localize';
import { normalizeQuestionFormat, parseKompleksBsPayload } from '@/lib/osn-formats';
import { SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { CONTEST_DETAIL_COLUMNS } from '@/lib/supabase/columns';
import type { EssaySubQuestionPublic } from '@/lib/essay-types';
import type { Contest } from '@/lib/types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
};

export interface HealthCheckIssue {
  questionNumber: number | null;
  questionId: string | null;
  code: string | null;
  isContestOnly: boolean;
  message_id: string;
  message_en: string;
}

export interface HealthCheckItem {
  id:
    | 'question_count_and_weights'
    | 'localized_content'
    | 'keys_and_structure'
    | 'schedule_validity'
    | 'non_admin_serialization_dry_run';
  passed: boolean;
  title_id: string;
  title_en: string;
  summary_id: string;
  summary_en: string;
  issues: HealthCheckIssue[];
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json(
      { code: 'SUPABASE_NOT_CONFIGURED', error: 'Supabase is not configured.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const { id } = await context.params;
  const contestId = (id ?? '').trim();
  if (!contestId) {
    return NextResponse.json(
      { code: 'MISSING_CONTEST_ID', error: 'Contest ID is required.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { code: 'UNAUTHORIZED', error: 'Authentication required.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || profile.role !== 'admin') {
    return NextResponse.json(
      { code: 'FORBIDDEN', error: 'Forbidden: admin access required.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const db = getServiceClient() ?? supabase;
  const { data: contestRow, error: cErr } = await db
    .from('contests')
    .select(CONTEST_DETAIL_COLUMNS)
    .eq('id', contestId)
    .maybeSingle();

  if (cErr || !contestRow) {
    return NextResponse.json(
      { code: 'CONTEST_NOT_FOUND', error: 'Contest not found.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const contest = contestRow as Contest;
  const slots = contest.problems ?? [];
  const ids = slots.map((s) => s.problem_id).filter((v): v is string => Boolean(v));
  const codes = slots.map((s) => s.problem_code).filter(Boolean);

  const probRes =
    ids.length > 0
      ? await db.from('problems').select(SAFE_PROBLEM_COLUMNS).in('id', ids)
      : codes.length > 0
        ? await db.from('problems').select(SAFE_PROBLEM_COLUMNS).in('code', codes)
        : { data: [], error: null };

  const rawRows = (Array.isArray(probRes.data) ? probRes.data : []) as Array<Record<string, unknown>>;
  const byId = new Map(rawRows.map((r) => [String(r.id ?? ''), r]));
  const byCode = new Map(rawRows.map((r) => [String(r.code ?? '').toUpperCase(), r]));

  const resolvedIds = Array.from(
    new Set(
      slots
        .map((s) => {
          const hit = (s.problem_id ? byId.get(s.problem_id) : undefined) ?? byCode.get(s.problem_code.toUpperCase());
          return hit ? String(hit.id ?? '') : '';
        })
        .filter(Boolean)
    )
  );

  const [keysRes, secretsRes] = await Promise.all([
    resolvedIds.length > 0
      ? db.from('problem_keys').select('problem_id, answer_key').in('problem_id', resolvedIds)
      : Promise.resolve({ data: [], error: null }),
    resolvedIds.length > 0
      ? db.from('problem_secrets').select('problem_id, correct_option').in('problem_id', resolvedIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const keyById = new Map<string, Record<string, unknown>>();
  for (const r of (keysRes.data ?? []) as Array<{ problem_id: string; answer_key: unknown }>) {
    if (r.answer_key && typeof r.answer_key === 'object') {
      keyById.set(r.problem_id, r.answer_key as Record<string, unknown>);
    }
  }
  const secretOptById = new Map<string, string>();
  for (const r of (secretsRes.data ?? []) as Array<{ problem_id: string; correct_option: string | null }>) {
    if (r.correct_option) secretOptById.set(r.problem_id, r.correct_option.trim().toUpperCase());
  }

  // Check 1: Question Count & Weight Normalization
  const weightIssues: HealthCheckIssue[] = [];
  let totalWeight = 0;
  if (slots.length === 0) {
    weightIssues.push({
      questionNumber: null,
      questionId: null,
      code: null,
      isContestOnly: false,
      message_id: 'Belum ada soal yang dilampirkan pada kontes ini.',
      message_en: 'No questions are attached to this contest yet.',
    });
  }
  slots.forEach((slot, idx) => {
    const row = (slot.problem_id ? byId.get(slot.problem_id) : undefined) ?? byCode.get(slot.problem_code.toUpperCase());
    if (!row) {
      weightIssues.push({
        questionNumber: idx + 1,
        questionId: slot.problem_id ?? null,
        code: slot.problem_code,
        isContestOnly: /^CNT-/i.test(slot.problem_code),
        message_id: `Soal #${idx + 1} (${slot.problem_code}): Referensi soal tidak ditemukan di database.`,
        message_en: `Q#${idx + 1} (${slot.problem_code}): Referenced problem row not found in database.`,
      });
      return;
    }
    const w = resolveQuestionWeight({ points: slot.points ?? (typeof row.points === 'number' ? row.points : undefined) });
    totalWeight += w;
  });

  // Check 2: Localized Title & Statement Completeness
  const contentIssues: HealthCheckIssue[] = [];
  // Check 3: Answer Keys & Structure
  const keyIssues: HealthCheckIssue[] = [];
  // Check 5: Non-Admin Serialization Dry Run
  const serializedQuestions: unknown[] = [];

  slots.forEach((slot, idx) => {
    const qNum = idx + 1;
    const row = (slot.problem_id ? byId.get(slot.problem_id) : undefined) ?? byCode.get(slot.problem_code.toUpperCase());
    if (!row) return;

    const pid = String(row.id ?? '');
    const code = String(row.code ?? slot.problem_code);
    const isContestOnly = Boolean(row.is_contest_only === true || row.visibility === 'contest_only' || /^CNT-/i.test(code));

    const stmts = (row.statements ?? {}) as Record<string, { title?: string; body?: string }>;
    const titleId = (stmts.id?.title ?? '').trim();
    const titleEn = (stmts.en?.title ?? '').trim();
    const bodyId = (stmts.id?.body ?? '').trim();
    const bodyEn = (stmts.en?.body ?? '').trim();

    const hasValidTitle =
      (titleId.length > 0 && !isMissingOrCodePlaceholder(titleId, code)) ||
      (titleEn.length > 0 && !isMissingOrCodePlaceholder(titleEn, code));
    const hasBody = bodyId.length > 0 || bodyEn.length > 0;
    const hasFp = Boolean(row.format_payload && typeof row.format_payload === 'object' && Object.keys(row.format_payload as object).length > 0);

    if (!hasValidTitle || (!hasBody && !hasFp)) {
      contentIssues.push({
        questionNumber: qNum,
        questionId: pid,
        code,
        isContestOnly,
        message_id: `Soal #${qNum}: ${!hasValidTitle ? 'Judul kosong atau placeholder kode' : 'Isi pernyataan soal kosong'}.`,
        message_en: `Q#${qNum}: ${!hasValidTitle ? 'Missing localized title (or raw code placeholder)' : 'Missing statement body/context'}.`,
      });
    }

    const fmt = String(row.format ?? 'MCQ');
    const qf = normalizeQuestionFormat(row.question_format, fmt as 'MCQ' | 'ESSAY');
    const keyObj = keyById.get(pid) ?? {};
    const secOpt = secretOptById.get(pid) ?? '';

    if (fmt === 'MCQ') {
      if (qf === 'kompleks_bs') {
        const bsPayload = parseKompleksBsPayload(row.format_payload);
        const rowCount = bsPayload.statements.length;
        const seq = String(
          typeof keyObj.bsSequence === 'string'
            ? keyObj.bsSequence
            : Array.isArray(keyObj.correctOptionIds)
              ? keyObj.correctOptionIds[0] ?? ''
              : secOpt
        )
          .trim()
          .toUpperCase();
        if (rowCount < 3 || rowCount > 5) {
          keyIssues.push({
            questionNumber: qNum,
            questionId: pid,
            code,
            isContestOnly,
            message_id: `Soal #${qNum}: Benar-Salah harus memiliki 3–5 pernyataan (saat ini ${rowCount}).`,
            message_en: `Q#${qNum}: True/False must have 3–5 statements (found ${rowCount}).`,
          });
        } else if (!new RegExp(`^[TF]{${rowCount}}$`).test(seq)) {
          keyIssues.push({
            questionNumber: qNum,
            questionId: pid,
            code,
            isContestOnly,
            message_id: `Soal #${qNum}: Kunci Benar-Salah tidak valid atau panjang tidak cocok (${seq || 'kosong'}).`,
            message_en: `Q#${qNum}: Invalid or missing True/False answer key (${seq || 'empty'}).`,
          });
        }
      } else {
        const spec = (row.public_spec ?? {}) as { options?: Array<{ id?: string }> };
        const opts = Array.isArray(spec.options) ? spec.options : [];
        const optIds = new Set(
          qf === 'sebab_akibat' || qf === 'kompleks_1234'
            ? ['A', 'B', 'C', 'D', 'E']
            : opts.map((o) => String(o.id ?? '').trim().toUpperCase()).filter(Boolean)
        );
        const rawIds = Array.isArray(keyObj.correctOptionIds)
          ? (keyObj.correctOptionIds as unknown[]).map((v) => String(v).trim().toUpperCase()).filter(Boolean)
          : secOpt
            ? [secOpt]
            : typeof keyObj.correctOption === 'string' && keyObj.correctOption.trim()
              ? [keyObj.correctOption.trim().toUpperCase()]
              : [];
        if (rawIds.length === 0) {
          keyIssues.push({
            questionNumber: qNum,
            questionId: pid,
            code,
            isContestOnly,
            message_id: `Soal #${qNum}: Kunci jawaban kosong.`,
            message_en: `Q#${qNum}: Missing answer key.`,
          });
        } else if (optIds.size > 0 && rawIds.some((k) => !optIds.has(k))) {
          keyIssues.push({
            questionNumber: qNum,
            questionId: pid,
            code,
            isContestOnly,
            message_id: `Soal #${qNum}: Kunci jawaban (${rawIds.join(',')}) tidak cocok dengan opsi tersedia.`,
            message_en: `Q#${qNum}: Answer key (${rawIds.join(',')}) does not match available options.`,
          });
        }
      }
    } else if (fmt === 'ESSAY') {
      const parts = Array.isArray(row.essay_parts) ? (row.essay_parts as EssaySubQuestionPublic[]) : [];
      if (parts.length > 0) {
        const badPart = parts.find(
          (p) => (!p.prompt_id?.trim() && !p.prompt_en?.trim()) || !(Number(p.max_points) > 0)
        );
        if (badPart) {
          keyIssues.push({
            questionNumber: qNum,
            questionId: pid,
            code,
            isContestOnly,
            message_id: `Soal #${qNum}: Bagian esai (${badPart.label || '?'}) memiliki pertanyaan atau poin tidak valid.`,
            message_en: `Q#${qNum}: Essay part (${badPart.label || '?'}) has invalid prompt or max points.`,
          });
        }
      }
    }

    try {
      serializedQuestions.push(stripProblemSecrets(row));
    } catch {
      // counted via serializedCount < slots.length
    }
  });

  // Check 4: Schedule Validity
  const scheduleIssues: HealthCheckIssue[] = [];
  const startMs = new Date(contest.starts_at).getTime();
  const endMs = new Date(contest.ends_at).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
    scheduleIssues.push({
      questionNumber: null,
      questionId: null,
      code: null,
      isContestOnly: false,
      message_id: 'Waktu mulai kontes harus lebih awal daripada waktu selesai.',
      message_en: 'Contest start time must be earlier than end time.',
    });
  }
  if (!(contest.duration_minutes > 0)) {
    scheduleIssues.push({
      questionNumber: null,
      questionId: null,
      code: null,
      isContestOnly: false,
      message_id: 'Durasi ujian harus lebih dari 0 menit.',
      message_en: 'Contest duration must be greater than 0 minutes.',
    });
  }

  // Check 5: Non-Admin Serialization Dry Run
  const leakedPaths = findLeakedSecretKeys(serializedQuestions);
  const dryRunIssues: HealthCheckIssue[] = [];
  if (serializedQuestions.length !== slots.length) {
    dryRunIssues.push({
      questionNumber: null,
      questionId: null,
      code: null,
      isContestOnly: false,
      message_id: `Hanya ${serializedQuestions.length} dari ${slots.length} soal berhasil diserialisasi.`,
      message_en: `Only ${serializedQuestions.length} of ${slots.length} questions serialized successfully.`,
    });
  }
  if (leakedPaths.length > 0) {
    dryRunIssues.push({
      questionNumber: null,
      questionId: null,
      code: null,
      isContestOnly: false,
      message_id: `Terdeteksi ${leakedPaths.length} field rahasia pada output ujian.`,
      message_en: `Detected ${leakedPaths.length} leaked secret field(s): ${leakedPaths.slice(0, 3).join(', ')}.`,
    });
  }

  const checks: HealthCheckItem[] = [
    {
      id: 'question_count_and_weights',
      passed: slots.length >= 1 && totalWeight > 0 && weightIssues.length === 0,
      title_id: 'Jumlah Soal & Normalisasi Bobot 100 Poin',
      title_en: 'Question Count & 100-Point Weight Normalization',
      summary_id: `${slots.length} soal, total bobot ${totalWeight}.`,
      summary_en: `${slots.length} question(s), total weight ${totalWeight}.`,
      issues: weightIssues,
    },
    {
      id: 'localized_content',
      passed: contentIssues.length === 0,
      title_id: 'Kelengkapan Judul & Pernyataan (ID/EN)',
      title_en: 'Localized Title & Statement Completeness',
      summary_id:
        contentIssues.length === 0
          ? `Semua ${slots.length} soal memiliki judul dan teks valid.`
          : `${contentIssues.length} soal perlu dilengkapi.`,
      summary_en:
        contentIssues.length === 0
          ? `All ${slots.length} question(s) have valid titles and content.`
          : `${contentIssues.length} question(s) missing title or body.`,
      issues: contentIssues,
    },
    {
      id: 'keys_and_structure',
      passed: keyIssues.length === 0,
      title_id: 'Kunci Jawaban & Struktur Sub-Soal',
      title_en: 'Answer Keys & Sub-Question Structure',
      summary_id:
        keyIssues.length === 0
          ? 'Seluruh kunci jawaban dan struktur valid.'
          : `${keyIssues.length} masalah kunci/struktur ditemukan.`,
      summary_en:
        keyIssues.length === 0
          ? 'All answer keys and structures are valid.'
          : `${keyIssues.length} key or structure issue(s) found.`,
      issues: keyIssues,
    },
    {
      id: 'schedule_validity',
      passed: scheduleIssues.length === 0,
      title_id: 'Validitas Jadwal & Durasi',
      title_en: 'Schedule & Duration Validity',
      summary_id:
        scheduleIssues.length === 0
          ? `Durasi ${contest.duration_minutes} menit, rentang waktu valid.`
          : 'Jadwal atau durasi tidak valid.',
      summary_en:
        scheduleIssues.length === 0
          ? `${contest.duration_minutes} min duration with valid schedule range.`
          : 'Invalid schedule or duration.',
      issues: scheduleIssues,
    },
    {
      id: 'non_admin_serialization_dry_run',
      passed: dryRunIssues.length === 0 && serializedQuestions.length === slots.length && slots.length > 0,
      title_id: 'Uji Coba Serialisasi Non-Admin & Anti-Bocor Kunci',
      title_en: 'Non-Admin Serialization Dry Run & Secret Guard',
      summary_id:
        dryRunIssues.length === 0
          ? `${serializedQuestions.length}/${slots.length} soal aman, 0 field rahasia bocor.`
          : `${dryRunIssues.length} kegagalan serialisasi atau kebocoran terdeteksi.`,
      summary_en:
        dryRunIssues.length === 0
          ? `${serializedQuestions.length}/${slots.length} serialized safely, 0 secret fields leaked.`
          : `${dryRunIssues.length} serialization or leak issue(s) detected.`,
      issues: dryRunIssues,
    },
  ];

  return NextResponse.json(
    {
      ok: checks.every((c) => c.passed),
      checkedAt: new Date().toISOString(),
      questionCount: slots.length,
      totalWeight,
      checks,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
