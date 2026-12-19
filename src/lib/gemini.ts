/**
 * Centralized Gemini model routing, endpoint construction, and calibrated
 * output-token budgets split by reasoning complexity.
 */

export const DEFAULT_ESSAY_GEMINI_MODEL = 'gemini-2.5-flash';
export const DEFAULT_TRILLION_GEMINI_MODEL = 'gemini-2.5-flash-lite';

export const ESSAY_FALLBACK_MODELS = [
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
] as const;

export const TRILLION_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
] as const;

export const GEMINI_TOKEN_BUDGETS = {
  TRILLION_BLUEPRINT: 1500,
  TRILLION_ROUND_BANK: 8192,
  TRILLION_EXPANSION: 4096,
  ESSAY_MIN: 1200,
  ESSAY_MAX: 4096,
  ESSAY_TEMPERATURE: 0.2,
} as const;

export type GeminiEnvLike = Record<string, string | undefined>;

/**
 * Strips accidental `models/`, `/v1beta/models/`, URLs, or `:generateContent` suffixes
 * without rejecting valid configured model slugs.
 */
export function sanitizeGeminiModelSlug(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/[^/]+\/v1(?:beta)?\/models\//i, '')
    .replace(/^\/?v1(?:beta)?\/models\//i, '')
    .replace(/^models\//i, '')
    .replace(/:generateContent$/i, '')
    .trim();

  if (!cleaned || !/^[a-z0-9._-]+$/i.test(cleaned)) return null;
  return cleaned;
}

/**
 * Constructs the v1beta REST endpoint cleanly with zero duplicate `models/` segments.
 * API key must always be sent via `x-goog-api-key` header (never in URL).
 */
export function buildGeminiEndpointUrl(modelSlug: string): string {
  const clean = sanitizeGeminiModelSlug(modelSlug) ?? DEFAULT_TRILLION_GEMINI_MODEL;
  return `https://generativelanguage.googleapis.com/v1beta/models/${clean}:generateContent`;
}

/**
 * Primary model for Essay grading (multi-step economics derivations & algebraic checks).
 * Honors `GEMINI_ESSAY_MODEL` -> `GEMINI_MODEL` -> `'gemini-2.5-flash'`.
 */
export function getEssayGeminiModel(env: GeminiEnvLike = process.env): string {
  return (
    sanitizeGeminiModelSlug(env.GEMINI_ESSAY_MODEL) ??
    sanitizeGeminiModelSlug(env.GEMINI_MODEL) ??
    DEFAULT_ESSAY_GEMINI_MODEL
  );
}

/**
 * Ordered fallback chain for Essay grading: tries configured primary first,
 * recovering automatically on 404/503/429 via modern Flash fallbacks.
 */
export function getEssayGeminiModelChain(env: GeminiEnvLike = process.env): string[] {
  const chain: string[] = [getEssayGeminiModel(env)];
  for (const fallback of ESSAY_FALLBACK_MODELS) {
    if (!chain.includes(fallback)) chain.push(fallback);
  }
  return chain;
}

/**
 * Primary model for Daily Peak Trillion list generation (lowest cost).
 * Honors `GEMINI_TRILLION_MODEL` -> `GEMINI_DAILY_MODEL` -> `GEMINI_MODEL` -> `'gemini-2.5-flash-lite'`.
 */
export function getTrillionGeminiModel(env: GeminiEnvLike = process.env): string {
  return (
    sanitizeGeminiModelSlug(env.GEMINI_TRILLION_MODEL) ??
    sanitizeGeminiModelSlug(env.GEMINI_DAILY_MODEL) ??
    sanitizeGeminiModelSlug(env.GEMINI_MODEL) ??
    DEFAULT_TRILLION_GEMINI_MODEL
  );
}

/**
 * Ordered fallback chain for Daily Peak Trillion generation: tries configured primary first,
 * recovering automatically on 404/503/429 via modern Flash-Lite / Flash fallbacks.
 */
export function getTrillionGeminiModelChain(env: GeminiEnvLike = process.env): string[] {
  const chain: string[] = [getTrillionGeminiModel(env)];
  for (const fallback of TRILLION_FALLBACK_MODELS) {
    if (!chain.includes(fallback)) chain.push(fallback);
  }
  return chain;
}

/**
 * Dynamic output token budget for Essay Review (`/api/essays/review`).
 * Calibrated from active non-blank parts and rubric criteria count to prevent
 * runaway spend while avoiding mid-JSON truncation:
 *   `Math.min(4096, Math.max(1200, 500 + nonBlankPartCount * 300 + rubricCount * 120))`
 */
export function computeEssayMaxOutputTokens(
  nonBlankPartCount: number,
  rubricCount: number
): number {
  const safeParts = Math.max(0, Math.floor(Number.isFinite(nonBlankPartCount) ? nonBlankPartCount : 0));
  const safeRubrics = Math.max(0, Math.floor(Number.isFinite(rubricCount) ? rubricCount : 0));
  return Math.min(
    GEMINI_TOKEN_BUDGETS.ESSAY_MAX,
    Math.max(GEMINI_TOKEN_BUDGETS.ESSAY_MIN, 500 + safeParts * 300 + safeRubrics * 120)
  );
}
