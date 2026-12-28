/**
 * Avatar high-resolution URL normalization & editorial epigraph quote sanitization.
 */

const GOOGLE_AVATAR_HOST_RE = /(?:^|\.)googleusercontent\.com$/i;
const GOOGLE_SIZE_SUFFIX_RE = /=s(\d+)-c(?=$|\?)/i;

/**
 * Upgrades low-resolution Google OAuth avatar URLs (`=s64-c`, `=s96-c`, or any `< targetSize`)
 * to `=s256-c` while preserving non-Google URLs unchanged.
 */
export function getHighResAvatarUrl(
  url: string | null | undefined,
  targetSize = 256
): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (!GOOGLE_AVATAR_HOST_RE.test(parsed.hostname)) {
      return trimmed;
    }
  } catch {
    return trimmed;
  }

  return trimmed.replace(GOOGLE_SIZE_SUFFIX_RE, (full, sizeStr: string) => {
    const currentSize = Number.parseInt(sizeStr, 10);
    if (Number.isFinite(currentSize) && currentSize >= targetSize) {
      return full;
    }
    return `=s${targetSize}-c`;
  });
}

const OUTER_QUOTES_RE = /^[\s"'“”‘’]+|[\s"'“”‘’]+$/g;

/**
 * Iteratively strips redundant leading and trailing straight/curly quotation marks
 * from a user's `favorite_quote` so it can be wrapped cleanly once inside editorial quotes.
 */
export function sanitizeEpigraphQuote(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  let current = raw.trim();
  if (!current) return null;

  let prev = '';
  while (current !== prev) {
    prev = current;
    current = current.replace(OUTER_QUOTES_RE, '').trim();
  }

  return current.length > 0 ? current : null;
}
