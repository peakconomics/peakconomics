import type { SupabaseClient } from '@supabase/supabase-js';
import type { ProblemStakesInfo, UiLanguage, UnlockedEditorialPayload } from '@/lib/types';

/**
 * Explicit safe column list for client queries against `problems_public` / `problems`.
 * Strictly excludes `editorials`, `diagram_config`, and never touches `problem_keys`.
 */
export const SAFE_PROBLEM_COLUMNS =
  'id, code, author_id, domain, tags, format, osn_level, rating, points, suggested_minutes, source, statements, public_spec, status, problem_source, created_at, updated_at';

/** Fetches editorial + diagram_config strictly via the server-gated `get_problem_editorial` RPC. */
export async function fetchProblemEditorial(
  supabase: SupabaseClient,
  problemId: string
): Promise<UnlockedEditorialPayload> {
  const { data, error } = await supabase.rpc('get_problem_editorial', {
    p_problem_id: problemId,
  });

  if (error || !data || typeof data !== 'object') {
    return {
      unlocked: false,
      editorials: null,
      diagram_config: null,
      model_answer_id: null,
      model_answer_en: null,
    };
  }

  const raw = data as Partial<UnlockedEditorialPayload>;
  return {
    unlocked: Boolean(raw.unlocked),
    editorials: raw.editorials ?? null,
    diagram_config: raw.diagram_config ?? null,
    model_answer_id: raw.model_answer_id ?? null,
    model_answer_en: raw.model_answer_en ?? null,
  };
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
  const cooldownMatch = rawMessage.match(/submission_cooldown:(\d+)/);
  if (cooldownMatch) {
    const secs = Number(cooldownMatch[1]) || 5;
    return uiLang === 'id'
      ? `Mohon tunggu ${secs} detik sebelum mengirim jawaban kembali.`
      : `Please wait ${secs} second${secs === 1 ? '' : 's'} before submitting again.`;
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
