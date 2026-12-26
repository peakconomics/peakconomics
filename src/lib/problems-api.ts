import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  EconomicsDomain,
  Problem,
  ProblemFormat,
  ProblemStakesInfo,
  PublicSpec,
  UiLanguage,
  UnlockedEditorialPayload,
} from '@/lib/types';
import {
  EditorialsInput,
  normalizeEditorialsMap,
  normalizeStatementsMap,
  StatementsInput,
} from '@/lib/i18n/localized';
import { normalizePublicDomain } from '@/lib/domains';
import { LOCKED_EDITORIAL_PAYLOAD } from '@/lib/editorial-access';
import { normalizeQuestionFormat } from '@/lib/osn-formats';
import {
  normalizeEssayPartKeys,
  normalizeEssayParts,
  type EssaySubQuestionKey,
} from '@/lib/essay-types';

/**
 * Explicit safe column list for client queries against `problems_public` / `problems`.
 * Strictly excludes `editorials`, `diagram_config`, and never touches `problem_keys`.
 */
export const SAFE_PROBLEM_COLUMNS =
  'id, code, author_id, domain, tags, format, question_format, format_payload, essay_parts, osn_level, rating, points, suggested_minutes, source, statements, public_spec, status, is_official, is_contest_only, is_released, is_released_to_archive, released_from_contest_id, released_at, released_tier, problem_source, visibility, contest_id, statement_diagram_config, hint_id, hint_en, like_count, dislike_count, removed_reason, created_at, updated_at';

/** Pre-migration 015/016/027 fallback select list when newer columns have not been added yet. */
export const SAFE_PROBLEM_COLUMNS_LEGACY =
  'id, code, author_id, domain, tags, format, question_format, format_payload, osn_level, rating, points, suggested_minutes, source, statements, public_spec, status, problem_source, visibility, contest_id, statement_diagram_config, hint_id, hint_en, like_count, dislike_count, removed_reason, created_at, updated_at';

function normalizePublicSpec(format: ProblemFormat, rawSpec: unknown): PublicSpec {
  const spec = rawSpec && typeof rawSpec === 'object' ? (rawSpec as Record<string, unknown>) : {};
  const effectiveFormat = (typeof spec.format === 'string' ? spec.format : format) as ProblemFormat;

  switch (effectiveFormat) {
    case 'MCQ': {
      const rawOptions = Array.isArray(spec.options) ? spec.options : [];
      const options = rawOptions
        .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
        .map((o, idx) => {
          const nestedLabel =
            o.label && typeof o.label === 'object'
              ? (o.label as { id?: unknown; en?: unknown })
              : null;
          const plainLabel = typeof o.label === 'string' ? o.label : '';
          return {
            id: typeof o.id === 'string' && o.id ? o.id : String.fromCharCode(65 + idx),
            labelId:
              typeof o.labelId === 'string'
                ? o.labelId
                : typeof nestedLabel?.id === 'string'
                  ? nestedLabel.id
                  : plainLabel,
            labelEn:
              typeof o.labelEn === 'string'
                ? o.labelEn
                : typeof nestedLabel?.en === 'string'
                  ? nestedLabel.en
                  : plainLabel,
          };
        });
      return {
        format: 'MCQ',
        multiSelect: Boolean(spec.multiSelect),
        options,
      };
    }
    case 'NUMERIC':
      return {
        format: 'NUMERIC',
        unit: typeof spec.unit === 'string' ? spec.unit : '',
        tolerance: typeof spec.tolerance === 'number' && Number.isFinite(spec.tolerance) ? spec.tolerance : 0.01,
        toleranceMode: spec.toleranceMode === 'percent' ? 'percent' : 'absolute',
      };
    case 'JOURNAL':
      return {
        format: 'JOURNAL',
        orderIndependent: spec.orderIndependent !== false,
      };
    case 'ESSAY': {
      const rawCriteria = Array.isArray(spec.criteria) ? spec.criteria : [];
      const criteria = rawCriteria
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c, idx) => {
          const nestedTitle =
            c.title && typeof c.title === 'object'
              ? (c.title as { id?: unknown; en?: unknown })
              : null;
          const plainTitle = typeof c.title === 'string' ? c.title : '';
          const nestedGuidance =
            c.guidance && typeof c.guidance === 'object'
              ? (c.guidance as { id?: unknown; en?: unknown })
              : null;
          const plainGuidance = typeof c.guidance === 'string' ? c.guidance : '';
          return {
            id: typeof c.id === 'string' && c.id ? c.id : `c${idx + 1}`,
            titleId:
              typeof c.titleId === 'string'
                ? c.titleId
                : typeof nestedTitle?.id === 'string'
                  ? nestedTitle.id
                  : plainTitle,
            titleEn:
              typeof c.titleEn === 'string'
                ? c.titleEn
                : typeof nestedTitle?.en === 'string'
                  ? nestedTitle.en
                  : plainTitle,
            maxPoints: typeof c.maxPoints === 'number' && Number.isFinite(c.maxPoints) ? c.maxPoints : 10,
            guidanceId:
              typeof c.guidanceId === 'string'
                ? c.guidanceId
                : typeof nestedGuidance?.id === 'string'
                  ? nestedGuidance.id
                  : plainGuidance,
            guidanceEn:
              typeof c.guidanceEn === 'string'
                ? c.guidanceEn
                : typeof nestedGuidance?.en === 'string'
                  ? nestedGuidance.en
                  : plainGuidance,
            partId:
              typeof c.partId === 'string' && c.partId.trim()
                ? c.partId.trim()
                : typeof c.part_id === 'string' && c.part_id.trim()
                  ? c.part_id.trim()
                  : null,
            part_id:
              typeof c.part_id === 'string' && c.part_id.trim()
                ? c.part_id.trim()
                : typeof c.partId === 'string' && c.partId.trim()
                  ? c.partId.trim()
                  : null,
          };
        });
      return {
        format: 'ESSAY',
        criteria,
        modelAnswerId: typeof spec.modelAnswerId === 'string' ? spec.modelAnswerId : '',
        modelAnswerEn: typeof spec.modelAnswerEn === 'string' ? spec.modelAnswerEn : '',
      };
    }
    default:
      return {
        format: 'NUMERIC',
        unit: '',
        tolerance: 0.01,
        toleranceMode: 'absolute',
      };
  }
}

/**
 * Canonical predicate determining whether a problem belongs to Official Problems (`PKO-`)
 * vs Community Problems (`PKC-`). Prefers explicit boolean `is_official`, falling back
 * to `problem_source === 'official'` for pre-migration-016 rows.
 */
export function isOfficialProblem(
  problem:
    | {
        is_official?: boolean | null;
        is_contest_only?: boolean | null;
        visibility?: string | null;
        problem_source?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!problem) return false;
  if (problem.is_contest_only === true || problem.visibility === 'contest_only') return false;
  if (typeof problem.is_official === 'boolean') return problem.is_official;
  return problem.problem_source === 'official';
}

/**
 * Normalizes a raw row from `problems_public` or `problems` so missing optional fields
 * (such as `editorials`, which `problems_public` strips for anti-cheat, or null `tags`/`statements`)
 * never trigger runtime TypeErrors when mapping or rendering.
 */
export function normalizeProblemRow(raw: unknown): Problem {
  const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const format = (
    row.format === 'MCQ' || row.format === 'NUMERIC' || row.format === 'JOURNAL' || row.format === 'ESSAY'
      ? row.format
      : 'NUMERIC'
  ) as ProblemFormat;

  const isReleasedToArchive = row.is_released_to_archive === true;

  const isContestOnly = isReleasedToArchive
    ? false
    : typeof row.is_contest_only === 'boolean'
      ? row.is_contest_only
      : row.visibility === 'contest_only' ||
        (typeof row.code === 'string' && /^(?:(?:PKC|PKO)-)?CNT-/i.test(row.code.trim()));

  const isReleased =
    isReleasedToArchive ||
    (typeof row.is_released === 'boolean'
      ? row.is_released
      : !isContestOnly && row.visibility !== 'contest_only');

  const isOfficial = isContestOnly
    ? false
    : typeof row.is_official === 'boolean'
      ? row.is_official
      : row.problem_source === 'official';

  const statements = normalizeStatementsMap(row.statements as StatementsInput);
  // If a legacy/partial row carries a top-level `title` string or `{id, en}` without statement titles, lift it safely.
  if (!statements.id.title && !statements.en.title && row.title) {
    if (typeof row.title === 'string') {
      statements.id.title = row.title;
      statements.en.title = row.title;
    } else if (typeof row.title === 'object') {
      const tObj = row.title as { id?: unknown; en?: unknown };
      if (typeof tObj.id === 'string') statements.id.title = tObj.id;
      if (typeof tObj.en === 'string') statements.en.title = tObj.en;
    }
  }

  return {
    id: typeof row.id === 'string' ? row.id : '',
    code: typeof row.code === 'string' ? row.code : '',
    author_id: typeof row.author_id === 'string' ? row.author_id : '',
    domain: normalizePublicDomain(typeof row.domain === 'string' ? row.domain : null),
    tags: Array.isArray(row.tags)
      ? row.tags.filter((tg): tg is string => typeof tg === 'string' && tg.trim().length > 0)
      : [],
    format,
    question_format: normalizeQuestionFormat(row.question_format, format),
    format_payload: row.format_payload ?? null,
    essay_parts: format === 'ESSAY' ? normalizeEssayParts(row.essay_parts) : null,
    osn_level:
      row.osn_level === 'OSN-K' || row.osn_level === 'OSN-P' || row.osn_level === 'OSN-N' || row.osn_level === 'IEO'
        ? row.osn_level
        : 'OSN-P',
    rating: typeof row.rating === 'number' && Number.isFinite(row.rating) ? row.rating : 1200,
    rated_attempt_count:
      typeof row.rated_attempt_count === 'number' && Number.isFinite(row.rated_attempt_count)
        ? Math.max(0, Math.round(row.rated_attempt_count))
        : 0,
    points: typeof row.points === 'number' && Number.isFinite(row.points) ? row.points : 100,
    suggested_minutes:
      typeof row.suggested_minutes === 'number' && Number.isFinite(row.suggested_minutes)
        ? row.suggested_minutes
        : 5,
    source: typeof row.source === 'string' ? row.source : null,
    statements,
    editorials: normalizeEditorialsMap(row.editorials as EditorialsInput),
    public_spec: normalizePublicSpec(format, row.public_spec),
    status:
      row.status === 'draft' ||
      row.status === 'published' ||
      row.status === 'removed' ||
      row.status === 'in_review' ||
      row.status === 'revision_requested'
        ? row.status
        : 'draft',
    is_official: isOfficial,
    is_contest_only: isContestOnly,
    is_released: isReleased,
    is_released_to_archive: isReleasedToArchive,
    released_from_contest_id:
      typeof row.released_from_contest_id === 'string' ? row.released_from_contest_id : null,
    released_at: typeof row.released_at === 'string' ? row.released_at : null,
    released_tier:
      row.released_tier === 'official' || row.released_tier === 'community'
        ? row.released_tier
        : null,
    problem_source: isOfficial ? 'official' : 'community',
    visibility: row.visibility === 'contest_only' || (isContestOnly && !isReleased) ? 'contest_only' : 'public',
    contest_id: typeof row.contest_id === 'string' ? row.contest_id : null,
    diagram_config: row.diagram_config ?? null,
    statement_diagram_config: row.statement_diagram_config ?? null,
    hint_id: typeof row.hint_id === 'string' ? row.hint_id : null,
    hint_en: typeof row.hint_en === 'string' ? row.hint_en : null,
    numeric_tolerance:
      typeof row.numeric_tolerance === 'number' && Number.isFinite(row.numeric_tolerance)
        ? row.numeric_tolerance
        : null,
    like_count:
      typeof row.like_count === 'number' && Number.isFinite(row.like_count)
        ? Math.max(0, Math.round(row.like_count))
        : 0,
    dislike_count:
      typeof row.dislike_count === 'number' && Number.isFinite(row.dislike_count)
        ? Math.max(0, Math.round(row.dislike_count))
        : 0,
    removed_reason: typeof row.removed_reason === 'string' ? row.removed_reason : null,
    created_at: typeof row.created_at === 'string' ? row.created_at : '',
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : '',
  };
}

export function normalizeProblemRows(rows: unknown[] | null | undefined): Problem[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => normalizeProblemRow(row));
}

/** Fetches editorial + diagram_config strictly via the server-gated `get_problem_editorial` RPC. */
export async function fetchProblemEditorial(
  supabase: SupabaseClient,
  problemId: string
): Promise<UnlockedEditorialPayload> {
  const { data, error } = await supabase.rpc('get_problem_editorial', {
    p_problem_id: problemId,
  });

  if (error || !data || typeof data !== 'object') {
    return LOCKED_EDITORIAL_PAYLOAD;
  }

  const raw = data as Partial<UnlockedEditorialPayload>;
  if (raw.locked === true || !raw.unlocked) {
    return LOCKED_EDITORIAL_PAYLOAD;
  }

  const edId =
    typeof raw.editorial_id === 'string'
      ? raw.editorial_id
      : typeof raw.editorials?.id === 'string'
        ? raw.editorials.id
        : '';
  const edEn =
    typeof raw.editorial_en === 'string'
      ? raw.editorial_en
      : typeof raw.editorials?.en === 'string'
        ? raw.editorials.en
        : '';

  return {
    locked: false,
    unlocked: true,
    has_attempted: Boolean(raw.has_attempted),
    is_author_or_admin_preview: Boolean(raw.is_author_or_admin_preview),
    access_reason: raw.access_reason ?? null,
    editorial_id: edId,
    editorial_en: edEn,
    editorials: { id: edId, en: edEn },
    diagram_config: raw.diagram_config ?? null,
    model_answer_id: raw.model_answer_id ?? null,
    model_answer_en: raw.model_answer_en ?? null,
    essay_part_keys: Array.isArray(raw.essay_part_keys)
      ? normalizeEssayPartKeys(raw.essay_part_keys)
      : null,
  };
}

/**
 * Persists editorial text, editorial diagram config, optional ESSAY model answers,
 * and private per-part `essay_part_keys` strictly into `public.problem_secrets`
 * via the author/admin-gated `save_problem_editorial` RPC.
 */
export async function saveProblemEditorial(
  supabase: SupabaseClient,
  input: {
    problemId: string;
    editorialId: string;
    editorialEn: string;
    diagramConfig: unknown;
    modelAnswerId?: string | null;
    modelAnswerEn?: string | null;
    essayPartKeys?: EssaySubQuestionKey[] | null;
  }
): Promise<{ ok: true } | { ok: false; missingRpc: boolean; error: string }> {
  const baseParams: Record<string, unknown> = {
    p_problem_id: input.problemId,
    p_editorial_id: input.editorialId,
    p_editorial_en: input.editorialEn,
    p_diagram_config: input.diagramConfig ?? null,
    p_model_answer_id: input.modelAnswerId ?? null,
    p_model_answer_en: input.modelAnswerEn ?? null,
  };

  const rpcParams =
    input.essayPartKeys !== undefined
      ? { ...baseParams, p_essay_part_keys: input.essayPartKeys }
      : baseParams;

  let { error } = await supabase.rpc('save_problem_editorial', rpcParams);

  // Backward-compatible retry against 6-arg RPC if migration 015 has not been applied yet
  if (
    error &&
    input.essayPartKeys !== undefined &&
    /p_essay_part_keys|Could not find the function/i.test(error.message)
  ) {
    const retry = await supabase.rpc('save_problem_editorial', baseParams);
    error = retry.error;
  }

  if (error) {
    const missingRpc = /save_problem_editorial|does not exist|schema cache/i.test(error.message);
    return { ok: false, missingRpc, error: error.message };
  }

  return { ok: true };
}

/** Fetches the server-computed pre-submit stakes preview without leaking keys or editorials. */
export async function fetchProblemStakes(
  supabase: SupabaseClient,
  problemId: string
): Promise<ProblemStakesInfo | null> {
  const { data, error } = await supabase.rpc('get_problem_stakes', {
    p_problem_id: problemId,
  });
  if (error || !data || typeof data !== 'object') return null;
  const obj = data as Partial<ProblemStakesInfo>;
  if (!obj.authenticated) return null;
  return obj as ProblemStakesInfo;
}

/** Translates structured Postgres anti-cheat errors into calm, bilingual user messages. */
export function formatAntiCheatError(rawMessage: string, uiLang: UiLanguage): string {
  const answerCooldownMatch = rawMessage.match(/ANSWER_COOLDOWN:(\d+)/);
  if (answerCooldownMatch) {
    const secs = Number(answerCooldownMatch[1]) || 15;
    return uiLang === 'id'
      ? `Tunggu ${secs} detik sebelum menjawab soal ini lagi.`
      : `Wait ${secs} second${secs === 1 ? '' : 's'} before submitting another answer to this problem.`;
  }

  const cooldownMatch = rawMessage.match(/submission_cooldown:(\d+)/);
  if (cooldownMatch) {
    const secs = Number(cooldownMatch[1]) || 15;
    return uiLang === 'id'
      ? `Tunggu ${secs} detik sebelum menjawab soal ini lagi.`
      : `Wait ${secs} second${secs === 1 ? '' : 's'} before submitting another answer to this problem.`;
  }

  if (rawMessage.includes('DAILY_AUTHOR_LIMIT_REACHED')) {
    return uiLang === 'id'
      ? 'Batas harian tercapai: maksimal 3 soal komunitas baru per hari. Kuota diperbarui pukul 00:00 UTC.'
      : 'Daily limit reached: you can publish up to 3 new community problems per day. Resets at 00:00 UTC.';
  }

  if (rawMessage.includes('PROBLEM_LOCKED_HAS_SUBMISSIONS')) {
    return uiLang === 'id'
      ? 'Soal ini terkunci karena sudah memiliki kiriman jawaban. Hanya admin yang dapat mengubahnya.'
      : 'This problem is locked because submissions already exist. Only admins can edit it.';
  }

  const regionMatch = rawMessage.match(/region_cooldown_active:([^\s]+)/);
  if (regionMatch) {
    const dt = new Date(regionMatch[1]);
    const formatted = Number.isNaN(dt.getTime())
      ? regionMatch[1]
      : dt.toLocaleDateString(uiLang === 'id' ? 'id-ID' : 'en-US', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
    return uiLang === 'id'
      ? `Sekolah dan provinsi terkunci hingga ${formatted} (jeda anti-manipulasi 30 hari).`
      : `School and province edits are locked until ${formatted} (30-day fair-play cooldown).`;
  }

  if (rawMessage.includes('protected_profile_column') || rawMessage.includes('protected_profile_role')) {
    return uiLang === 'id'
      ? 'Kolom peringkat dan peran hanya dapat diperbarui oleh server.'
      : 'Rating and role fields can only be updated by the server.';
  }

  if (rawMessage.includes('opponent_still_connected')) {
    return uiLang === 'id'
      ? 'Lawan masih terhubung. Klaim forfeit hanya tersedia setelah lawan terputus selama 45 detik.'
      : 'Opponent is still connected. Forfeit claims unlock after 45 seconds of inactivity.';
  }

  return rawMessage;
}
