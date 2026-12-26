import type { LocalizedStatement, UiLanguage } from '@/lib/types';
import { isMissingOrCodePlaceholder, resolveLocalizedTitle } from '@/lib/localize';

export type LocalizedTextInput =
  | string
  | {
      id?: string | null;
      en?: string | null;
    }
  | null
  | undefined;

export type StatementsInput =
  | string
  | {
      id?: Partial<LocalizedStatement> | string | null;
      en?: Partial<LocalizedStatement> | string | null;
    }
  | null
  | undefined;

export type EditorialsInput = LocalizedTextInput;

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Safely resolves any bilingual text field that may be:
 * - an object `{ en?: string | null; id?: string | null }`
 * - a plain `string`
 * - `null` or `undefined`
 *
 * Never throws `Cannot read properties of undefined (reading 'en')`.
 */
export function resolveLocalizedText(
  value: LocalizedTextInput,
  lang: UiLanguage = 'en',
  fallback = ''
): string {
  if (typeof value === 'string') {
    return value.length > 0 ? value : fallback;
  }
  if (!value || typeof value !== 'object') {
    return fallback;
  }

  const preferred = value[lang];
  if (typeof preferred === 'string' && preferred.trim().length > 0) return preferred;

  const otherLang: UiLanguage = lang === 'id' ? 'en' : 'id';
  const secondary = value[otherLang];
  if (typeof secondary === 'string' && secondary.trim().length > 0) return secondary;

  // Preserve non-empty whitespace or fall back cleanly
  if (typeof preferred === 'string' && preferred.length > 0) return preferred;
  if (typeof secondary === 'string' && secondary.length > 0) return secondary;
  if (typeof value.en === 'string' && value.en.length > 0) return value.en;
  if (typeof value.id === 'string' && value.id.length > 0) return value.id;

  return fallback;
}

/**
 * Resolves a bilingual pair stored as separate fields (e.g., `labelId`/`labelEn` or `titleId`/`titleEn`)
 * or a nested `{ id, en }` / string object.
 */
export function resolveBilingualPair(
  idValue: unknown,
  enValue: unknown,
  lang: UiLanguage = 'en',
  fallback = ''
): string {
  return resolveLocalizedText(
    {
      id: typeof idValue === 'string' ? idValue : null,
      en: typeof enValue === 'string' ? enValue : null,
    },
    lang,
    fallback
  );
}

/**
 * Normalizes a single-language statement entry (object, plain string, or nullish)
 * into a guaranteed `LocalizedStatement` shape.
 */
export function normalizeSingleStatement(
  raw: Partial<LocalizedStatement> | string | null | undefined
): LocalizedStatement {
  if (typeof raw === 'string') {
    return { title: '', body: raw };
  }
  if (!raw || typeof raw !== 'object') {
    return { title: '', body: '' };
  }
  const stmt: LocalizedStatement = {
    title: cleanString(raw.title),
    body: cleanString(raw.body),
  };
  if (typeof raw.promptNotes === 'string' && raw.promptNotes.length > 0) {
    stmt.promptNotes = raw.promptNotes;
  }
  if (Array.isArray(raw.subQuestions)) {
    stmt.subQuestions = raw.subQuestions
      .filter((sq): sq is { id: string; label: string; prompt: string } => Boolean(sq && typeof sq === 'object'))
      .map((sq, idx) => ({
        id: cleanString(sq.id) || `q${idx + 1}`,
        label: cleanString(sq.label),
        prompt: cleanString(sq.prompt),
      }));
  }
  return stmt;
}

/**
 * Normalizes a `statements` payload from Supabase (which may be missing, partial,
 * or a plain string) into a canonical `{ id: LocalizedStatement; en: LocalizedStatement }` map.
 */
export function normalizeStatementsMap(
  raw: StatementsInput
): { id: LocalizedStatement; en: LocalizedStatement } {
  if (typeof raw === 'string') {
    const stmt = { title: '', body: raw };
    return { id: { ...stmt }, en: { ...stmt } };
  }
  if (!raw || typeof raw !== 'object') {
    return { id: { title: '', body: '' }, en: { title: '', body: '' } };
  }
  return {
    id: normalizeSingleStatement(raw.id),
    en: normalizeSingleStatement(raw.en),
  };
}

/**
 * Normalizes an `editorials` payload from Supabase (which is `undefined` on `problems_public`,
 * or may be a plain string or partial `{ id?, en? }`) into `{ id: string; en: string }`.
 */
export function normalizeEditorialsMap(raw: EditorialsInput): { id: string; en: string } {
  if (typeof raw === 'string') {
    return { id: raw, en: raw };
  }
  if (!raw || typeof raw !== 'object') {
    return { id: '', en: '' };
  }
  return {
    id: cleanString(raw.id),
    en: cleanString(raw.en),
  };
}

export interface ProblemTitleCarrier {
  code?: string | null;
  title?: LocalizedTextInput;
  statements?: StatementsInput;
}

/**
 * Safely resolves a problem's display title in the requested language with graceful
 * fallback to the other language, top-level `title`, `problem.code`, or `fallback`.
 */
export function resolveProblemTitle(
  problem: ProblemTitleCarrier | null | undefined,
  lang: UiLanguage = 'en',
  fallback = ''
): string {
  if (!problem || typeof problem !== 'object') return fallback;

  const code = typeof problem.code === 'string' ? problem.code.trim() : '';
  const stmts = normalizeStatementsMap(problem.statements);
  if (code) {
    const resolvedFromStatements = resolveLocalizedTitle(
      { title_id: stmts.id.title, title_en: stmts.en.title, code },
      lang
    );
    if (!isMissingOrCodePlaceholder(resolvedFromStatements.text, code)) {
      return resolvedFromStatements.text;
    }
  } else {
    const fromStatements = resolveLocalizedText(
      { id: stmts.id.title, en: stmts.en.title },
      lang,
      ''
    );
    if (fromStatements.trim()) return fromStatements;
  }

  const fromTopLevel = resolveLocalizedText(problem.title, lang, '');
  if (!isMissingOrCodePlaceholder(fromTopLevel, code)) {
    return fromTopLevel.trim();
  }

  if (code) {
    return code;
  }
  return fallback;
}
