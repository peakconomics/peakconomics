/**
 * Canonical cross-language title & content fallback helpers for Peakconomics.
 *
 * Treats null, empty/whitespace, AND exact case-insensitive matches to a problem's
 * code (including alphanumeric codes like `PKO-AXEL` and decimal codes like
 * `PKO-0.0000034`) as missing title placeholders so real titles in the opposite
 * language always surface cleanly.
 */

export type AppLocale = 'id' | 'en';

export interface LocalizedFieldResult {
  text: string;
  isFallback: boolean;
  sourceLang: AppLocale | null;
}

/**
 * Returns `true` when `value` is null/undefined, empty/whitespace, OR an exact
 * case-insensitive match to `code` (e.g. `PKO-5740`, `PKO-AXEL`, `PKO-0.0000034`).
 */
export function isMissingOrCodePlaceholder(
  value: string | null | undefined,
  code?: string | null
): boolean {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (trimmed.length === 0) return true;
  if (typeof code === 'string') {
    const cleanCode = code.trim();
    if (cleanCode.length > 0 && trimmed.toUpperCase() === cleanCode.toUpperCase()) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves a localized field with deterministic cross-language fallback:
 * 1. Returns `primary` if valid (`isFallback: false`, `sourceLang: primaryLang`).
 * 2. Else returns `fallback` if valid (`isFallback: true`, `sourceLang: otherLang`).
 * 3. Else returns `emergencyFallback` (`isFallback: false`, `sourceLang: null`).
 *
 * Pass `options.code` ONLY for title fields (never compare full body prose against `code`).
 */
export function resolveLocalizedField(
  primary: string | null | undefined,
  fallback: string | null | undefined,
  emergencyFallback: string,
  options?: { primaryLang?: AppLocale; code?: string | null }
): LocalizedFieldResult {
  const primaryLang: AppLocale = options?.primaryLang ?? 'id';
  const fallbackLang: AppLocale = primaryLang === 'id' ? 'en' : 'id';
  const code = options?.code ?? null;

  if (!isMissingOrCodePlaceholder(primary, code)) {
    return {
      text: primary!.trim(),
      isFallback: false,
      sourceLang: primaryLang,
    };
  }

  if (!isMissingOrCodePlaceholder(fallback, code)) {
    return {
      text: fallback!.trim(),
      isFallback: true,
      sourceLang: fallbackLang,
    };
  }

  return {
    text: emergencyFallback,
    isFallback: false,
    sourceLang: null,
  };
}

/**
 * Convenience wrapper for problem titles (`{ title_id, title_en, code }`).
 */
export function resolveLocalizedTitle(
  row: { title_id?: string | null; title_en?: string | null; code: string },
  locale: AppLocale
): LocalizedFieldResult {
  const primary = locale === 'id' ? row.title_id : row.title_en;
  const fallback = locale === 'id' ? row.title_en : row.title_id;
  return resolveLocalizedField(primary, fallback, row.code, {
    primaryLang: locale,
    code: row.code,
  });
}

/**
 * Convenience wrapper for rows whose titles live inside `statements.{id,en}.title`.
 */
export function resolveProblemRowTitle(
  row: {
    code: string;
    title_id?: string | null;
    title_en?: string | null;
    statements?: {
      id?: { title?: string | null } | null;
      en?: { title?: string | null } | null;
    } | null;
  },
  locale: AppLocale
): LocalizedFieldResult {
  const titleId = row.title_id ?? row.statements?.id?.title ?? null;
  const titleEn = row.title_en ?? row.statements?.en?.title ?? null;
  return resolveLocalizedTitle({ title_id: titleId, title_en: titleEn, code: row.code }, locale);
}

/**
 * Locale-independent bilingual problem search:
 * matches normalized query against `code`, `title_id`, and `title_en` simultaneously.
 */
export function matchesBilingualProblemSearch(
  row: {
    code?: string | null;
    title_id?: string | null;
    title_en?: string | null;
    statements?: {
      id?: { title?: string | null } | null;
      en?: { title?: string | null } | null;
    } | null;
  },
  rawQuery: string
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  const code = (row.code ?? '').toLowerCase();
  const titleId = (row.title_id ?? row.statements?.id?.title ?? '').toLowerCase();
  const titleEn = (row.title_en ?? row.statements?.en?.title ?? '').toLowerCase();

  return code.includes(q) || titleId.includes(q) || titleEn.includes(q);
}

/**
 * Sanitizes Setter / API problem title pair prior to saving:
 * - Trims `title_id` and `title_en`.
 * - Coerces blank strings or exact case-insensitive matches to `code` into `null`
 *   (NEVER writes `code` into a blank language slot and NEVER copies EN into ID or vice versa).
 * - Requires at least one real non-code title.
 */
export function sanitizeProblemTitlePair(
  rawTitleId: string | null | undefined,
  rawTitleEn: string | null | undefined,
  code: string | null | undefined
):
  | { valid: true; title_id: string | null; title_en: string | null }
  | { valid: false; error: 'TITLE_REQUIRED'; message_en: string; message_id: string } {
  const cleanId = isMissingOrCodePlaceholder(rawTitleId, code) ? null : rawTitleId!.trim();
  const cleanEn = isMissingOrCodePlaceholder(rawTitleEn, code) ? null : rawTitleEn!.trim();

  if (!cleanId && !cleanEn) {
    return {
      valid: false,
      error: 'TITLE_REQUIRED',
      message_en: 'Enter a real title in English or Indonesian (not the problem code).',
      message_id: 'Masukkan judul asli dalam Bahasa Indonesia atau Bahasa Inggris (bukan kode soal).',
    };
  }

  return { valid: true, title_id: cleanId, title_en: cleanEn };
}

/**
 * Returns `true` when a code has the legacy double-prefix defect (`PKC-CNT-...` or `PKO-CNT-...`).
 */
export function isDoublePrefixedCntCode(code: string | null | undefined): boolean {
  if (typeof code !== 'string') return false;
  return /^(?:PKC|PKO)-CNT-/i.test(code.trim());
}

/**
 * Formats a problem code across the 3 mutually exclusive tiers:
 *   1. Official Public Archive (`isOfficial = true, isContestOnly = false`): `PKO-`
 *   2. Community Public Archive (`isOfficial = false, isContestOnly = false`): `PKC-`
 *   3. Private Contest-Only (`isContestOnly = true, isOfficial = false`): `CNT-`
 *
 * - Trims and uppercases `code`.
 * - Strips any legacy `PKC-CNT-` / `PKO-CNT-` display artifact back to `CNT-` as defense in depth.
 * - If it already starts with `CNT-`, `PKO-`, or `PKC-`, returns it unchanged.
 * - NEVER prepends `PKO-` or `PKC-` onto a `CNT-` code or when `isContestOnly === true`.
 */
export function formatProblemCode(
  code: string | null | undefined,
  isOfficial?: boolean | null,
  isContestOnly?: boolean | null
): string {
  if (typeof code !== 'string') return '';
  const clean = code.trim().toUpperCase();
  if (!clean) return '';

  // Strip accidental legacy double prefix like `PKC-CNT-0001`, `PKO-CNT-0001`, or `PKC-PKC-0007` cleanly
  const strippedDouble = clean.replace(/^(?:PKC-|PKO-)+(?=(?:CNT|PKO|PKC)-)/, '');
  if (/^(?:CNT|PKO|PKC)-/.test(strippedDouble)) {
    return strippedDouble;
  }

  if (isContestOnly === true) {
    return `CNT-${strippedDouble}`;
  }

  if (typeof isOfficial === 'boolean') {
    return `${isOfficial ? 'PKO' : 'PKC'}-${strippedDouble}`;
  }
  return strippedDouble;
}

/**
 * Canonical public-archive visibility predicate matching migration 027 RLS:
 * a problem is publicly visible ONLY when published AND either not contest-only
 * (`visibility = 'public'`) OR explicitly released (`is_released = true`).
 */
export function isProblemPubliclyVisible(row: {
  status?: string | null;
  visibility?: string | null;
  is_contest_only?: boolean | null;
  is_released?: boolean | null;
  is_released_to_archive?: boolean | null;
  code?: string | null;
}): boolean {
  if (!row) return false;
  if (row.status && row.status !== 'published') return false;
  if (isDoublePrefixedCntCode(row.code)) return false;

  if (row.is_released_to_archive === true) {
    return true;
  }

  const isContestOnly =
    row.is_contest_only === true ||
    row.visibility === 'contest_only' ||
    (typeof row.code === 'string' && row.code.trim().toUpperCase().startsWith('CNT-'));

  if (isContestOnly) {
    return row.is_released === true;
  }

  return (row.visibility ?? 'public') === 'public';
}
