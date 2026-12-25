import { z } from 'zod';
import type { AccentInk, AnnouncementCategory, AnnouncementTone } from '@/lib/types';

export const ANNOUNCEMENT_CATEGORIES: readonly AnnouncementCategory[] = [
  'general',
  'update',
  'contest',
  'maintenance',
  'community',
] as const;

export const ANNOUNCEMENT_TONES: readonly AnnouncementTone[] = [
  'default',
  'olive',
  'brass',
  'oxblood',
] as const;

export const ANNOUNCEMENT_MAX_TITLE_LEN = 90;
export const ANNOUNCEMENT_MAX_BODY_LEN = 1000;
export const ANNOUNCEMENT_MAX_CTA_LABEL_LEN = 32;
export const ANNOUNCEMENT_MAX_CTA_URL_LEN = 200;

export const ANNOUNCEMENT_HOME_CACHE_KEY = 'announcements:home';
export const ANNOUNCEMENT_ADMIN_CACHE_KEY = 'announcements:home:admin';
export const ANNOUNCEMENT_CACHE_TTL_MS = 120_000;

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

/**
 * Strictly validates announcement CTA and inline Markdown URLs.
 * Allows ONLY:
 *   - Single-leading-slash relative internal paths (`/` or `/contests`, rejecting `//evil.com`)
 *   - `https://` URLs with a dotted hostname and zero whitespace
 * Rejects `http://`, `//`, `javascript:`, `data:`, credentials, and malformed strings.
 */
export function validateAnnouncementUrl(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > ANNOUNCEMENT_MAX_CTA_URL_LEN) return null;
  if (/\s/.test(trimmed)) return null;

  if (trimmed.startsWith('/')) {
    if (/^\/(?!\/)[^\s]*$/.test(trimmed)) {
      return trimmed;
    }
    return null;
  }

  if (!trimmed.startsWith('https://')) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname;
    if (!host || !host.includes('.') || host.startsWith('.') || host.endsWith('.')) {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

export function isExternalUrl(url: string): boolean {
  return url.startsWith('https://');
}

export type AnnouncementInlineToken =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'link'; label: string; href: string; external: boolean }
  | { type: 'break' };

export type AnnouncementBlock =
  | { type: 'paragraph'; tokens: AnnouncementInlineToken[] }
  | { type: 'list'; items: AnnouncementInlineToken[][] };

const INLINE_TOKEN_PATTERN =
  /\[([^\]\n]+)\]\(([^)\n]+)\)|\*\*([^*\n]+?)\*\*|\*([^*\n]+?)\*/g;

function parseInlineTokens(line: string): AnnouncementInlineToken[] {
  const tokens: AnnouncementInlineToken[] = [];
  if (!line) return tokens;

  const pushText = (value: string) => {
    if (!value) return;
    const last = tokens[tokens.length - 1];
    if (last && last.type === 'text') {
      last.value += value;
    } else {
      tokens.push({ type: 'text', value });
    }
  };

  let lastIndex = 0;
  INLINE_TOKEN_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = INLINE_TOKEN_PATTERN.exec(line)) !== null) {
    if (match.index > lastIndex) {
      pushText(line.slice(lastIndex, match.index));
    }

    const [full, linkLabel, linkRawUrl, boldText, italicText] = match;

    if (linkLabel !== undefined && linkRawUrl !== undefined) {
      const safeUrl = validateAnnouncementUrl(linkRawUrl);
      if (safeUrl) {
        tokens.push({
          type: 'link',
          label: linkLabel,
          href: safeUrl,
          external: isExternalUrl(safeUrl),
        });
      } else {
        // Invalid or unsafe scheme (e.g. javascript:, http://, //) stays inert plain text.
        pushText(full);
      }
    } else if (boldText !== undefined) {
      tokens.push({ type: 'bold', value: boldText });
    } else if (italicText !== undefined) {
      tokens.push({ type: 'italic', value: italicText });
    } else {
      pushText(full);
    }

    lastIndex = match.index + full.length;
  }

  if (lastIndex < line.length) {
    pushText(line.slice(lastIndex));
  }

  return tokens;
}

/**
 * Pure, XSS-safe tokenizer converting announcement body text into structured blocks
 * (paragraphs and `- ` bullet lists) with inline bold, italic, and validated links.
 * Never produces raw HTML; any HTML tags remain inert plain text.
 */
export function parseAnnouncementBody(text: string): AnnouncementBlock[] {
  if (typeof text !== 'string' || !text.trim()) return [];

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: AnnouncementBlock[] = [];

  let paragraphLines: string[] = [];
  let listItems: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const tokens: AnnouncementInlineToken[] = [];
    paragraphLines.forEach((line, idx) => {
      if (idx > 0) {
        tokens.push({ type: 'break' });
      }
      tokens.push(...parseInlineTokens(line));
    });
    if (tokens.length > 0) {
      blocks.push({ type: 'paragraph', tokens });
    }
    paragraphLines = [];
  };

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push({
      type: 'list',
      items: listItems.map((item) => parseInlineTokens(item)),
    });
    listItems = [];
  };

  for (const rawLine of lines) {
    const bulletMatch = rawLine.match(/^\s*-\s+(.*)$/);
    if (bulletMatch) {
      flushParagraph();
      const content = bulletMatch[1].trim();
      if (content) {
        listItems.push(content);
      }
      continue;
    }

    if (rawLine.trim() === '') {
      flushParagraph();
      flushList();
      continue;
    }

    flushList();
    paragraphLines.push(rawLine);
  }

  flushParagraph();
  flushList();

  return blocks;
}

function normalizeOptionalString(val: unknown): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (typeof val !== 'string') return val as unknown as string;
  const trimmed = val.trim();
  return trimmed.length === 0 ? null : trimmed;
}

const optionalNullableText = (maxLen: number) =>
  z.preprocess(
    normalizeOptionalString,
    z.string().max(maxLen).nullable().optional()
  );

const optionalExpiresAt = z.preprocess(
  normalizeOptionalString,
  z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), {
      message: 'INVALID_EXPIRES_AT',
    })
    .transform((v) => new Date(v).toISOString())
    .nullable()
    .optional()
);

export const announcementPayloadSchema = z
  .object({
    title: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1, { message: 'TITLE_REQUIRED' })
      .refine((v) => v.length <= ANNOUNCEMENT_MAX_TITLE_LEN, {
        message: 'TITLE_TOO_LONG',
      }),
    body: optionalNullableText(ANNOUNCEMENT_MAX_BODY_LEN).transform((v) => v ?? null),
    title_id: optionalNullableText(ANNOUNCEMENT_MAX_TITLE_LEN).transform((v) => v ?? null),
    body_id: optionalNullableText(ANNOUNCEMENT_MAX_BODY_LEN).transform((v) => v ?? null),
    category: z.enum(['general', 'update', 'contest', 'maintenance', 'community']).default('general'),
    accent_tone: z.enum(['default', 'olive', 'brass', 'oxblood']).default('default'),
    is_pinned: z.boolean().default(false),
    cta_label: optionalNullableText(ANNOUNCEMENT_MAX_CTA_LABEL_LEN).transform((v) => v ?? null),
    cta_url: optionalNullableText(ANNOUNCEMENT_MAX_CTA_URL_LEN).transform((v) => v ?? null),
    expires_at: optionalExpiresAt.transform((v) => v ?? null),
  })
  .superRefine((data, ctx) => {
    const hasLabel = Boolean(data.cta_label);
    const hasUrl = Boolean(data.cta_url);
    if (hasLabel !== hasUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasLabel ? 'cta_url' : 'cta_label'],
        message: 'CTA_PAIR_REQUIRED',
      });
    }
    if (data.cta_url && !validateAnnouncementUrl(data.cta_url)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cta_url'],
        message: 'CTA_URL_INVALID',
      });
    }
  });

export type AnnouncementPayload = z.infer<typeof announcementPayloadSchema>;

export const announcementPatchSchema = z
  .object({
    title: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1, { message: 'TITLE_REQUIRED' })
      .refine((v) => v.length <= ANNOUNCEMENT_MAX_TITLE_LEN, {
        message: 'TITLE_TOO_LONG',
      })
      .optional(),
    body: optionalNullableText(ANNOUNCEMENT_MAX_BODY_LEN),
    title_id: optionalNullableText(ANNOUNCEMENT_MAX_TITLE_LEN),
    body_id: optionalNullableText(ANNOUNCEMENT_MAX_BODY_LEN),
    category: z.enum(['general', 'update', 'contest', 'maintenance', 'community']).optional(),
    accent_tone: z.enum(['default', 'olive', 'brass', 'oxblood']).optional(),
    is_pinned: z.boolean().optional(),
    cta_label: optionalNullableText(ANNOUNCEMENT_MAX_CTA_LABEL_LEN),
    cta_url: optionalNullableText(ANNOUNCEMENT_MAX_CTA_URL_LEN),
    expires_at: optionalExpiresAt,
  })
  .superRefine((data, ctx) => {
    if (data.cta_url && !validateAnnouncementUrl(data.cta_url)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cta_url'],
        message: 'CTA_URL_INVALID',
      });
    }
    const labelProvided = data.cta_label !== undefined;
    const urlProvided = data.cta_url !== undefined;
    if (labelProvided && urlProvided) {
      if (Boolean(data.cta_label) !== Boolean(data.cta_url)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [data.cta_label ? 'cta_url' : 'cta_label'],
          message: 'CTA_PAIR_REQUIRED',
        });
      }
    }
  });

export type AnnouncementPatchPayload = z.infer<typeof announcementPatchSchema>;

export function getAnnouncementValidationMessages(code: string): {
  message_en: string;
  message_id: string;
} {
  switch (code) {
    case 'TITLE_REQUIRED':
      return {
        message_en: 'Announcement headline is required.',
        message_id: 'Judul pengumuman wajib diisi.',
      };
    case 'TITLE_TOO_LONG':
      return {
        message_en: `Headline must be ${ANNOUNCEMENT_MAX_TITLE_LEN} characters or fewer.`,
        message_id: `Judul maksimal ${ANNOUNCEMENT_MAX_TITLE_LEN} karakter.`,
      };
    case 'CTA_PAIR_REQUIRED':
      return {
        message_en: 'Button label and destination URL must both be filled or both left empty.',
        message_id: 'Label tombol dan URL tujuan harus diisi keduanya atau dikosongkan keduanya.',
      };
    case 'CTA_URL_INVALID':
      return {
        message_en: 'URL must start with https:// or a single leading slash (e.g. /contests).',
        message_id: 'URL harus diawali https:// atau satu garis miring internal (mis. /contests).',
      };
    case 'INVALID_EXPIRES_AT':
      return {
        message_en: 'Expiry date and time is invalid.',
        message_id: 'Tanggal dan waktu kedaluwarsa tidak valid.',
      };
    default:
      return {
        message_en: 'Invalid announcement payload. Please check your inputs.',
        message_id: 'Data pengumuman tidak valid. Silakan periksa kembali masukan Anda.',
      };
  }
}

/**
 * Returns 1 to 2 uppercase initials for publisher avatar fallback monograms.
 */
export function getAnnouncementInitials(name: string | null | undefined): string {
  if (typeof name !== 'string') return 'P';
  const cleaned = name.trim().replace(/^@+/, '').trim();
  if (!cleaned) return 'P';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'P';
  if (words.length === 1) {
    return words[0].slice(0, 1).toUpperCase();
  }
  return `${words[0].slice(0, 1)}${words[1].slice(0, 1)}`.toUpperCase();
}

export interface AnnouncementToneThemeTokens {
  stripe: string;
  badgeText: string;
  badgeBorder: string;
  badgeBg: string;
  swatchDot: string;
}

export interface AnnouncementToneDefinition {
  tone: AnnouncementTone;
  hasStripe: boolean;
  light: AnnouncementToneThemeTokens;
  dark: AnnouncementToneThemeTokens;
}

const ANNOUNCEMENT_TONE_MAP: Record<AnnouncementTone, AnnouncementToneDefinition> = {
  default: {
    tone: 'default',
    hasStripe: false,
    light: {
      stripe: 'transparent',
      badgeText: 'var(--text-muted)',
      badgeBorder: 'var(--border-hairline)',
      badgeBg: 'var(--surface-recessed)',
      swatchDot: '#8A948D',
    },
    dark: {
      stripe: 'transparent',
      badgeText: 'var(--text-muted)',
      badgeBorder: 'var(--border-hairline)',
      badgeBg: 'var(--surface-recessed)',
      swatchDot: '#7D8A82',
    },
  },
  olive: {
    tone: 'olive',
    hasStripe: true,
    light: {
      stripe: '#1F3B2C',
      badgeText: '#1F3B2C',
      badgeBorder: 'rgba(31, 59, 44, 0.35)',
      badgeBg: 'rgba(31, 59, 44, 0.08)',
      swatchDot: '#1F3B2C',
    },
    dark: {
      stripe: '#3D5A45',
      badgeText: '#8EB297',
      badgeBorder: 'rgba(142, 178, 151, 0.35)',
      badgeBg: 'rgba(61, 90, 69, 0.22)',
      swatchDot: '#4E7458',
    },
  },
  brass: {
    tone: 'brass',
    hasStripe: true,
    light: {
      stripe: '#A67C24',
      badgeText: '#8C6514',
      badgeBorder: 'rgba(166, 124, 36, 0.4)',
      badgeBg: 'rgba(166, 124, 36, 0.1)',
      swatchDot: '#A67C24',
    },
    dark: {
      stripe: '#C89B3C',
      badgeText: '#D4A843',
      badgeBorder: 'rgba(200, 155, 60, 0.4)',
      badgeBg: 'rgba(200, 155, 60, 0.14)',
      swatchDot: '#C89B3C',
    },
  },
  oxblood: {
    tone: 'oxblood',
    hasStripe: true,
    light: {
      stripe: '#7D2E35',
      badgeText: '#7D2E35',
      badgeBorder: 'rgba(125, 46, 53, 0.38)',
      badgeBg: 'rgba(125, 46, 53, 0.08)',
      swatchDot: '#7D2E35',
    },
    dark: {
      stripe: '#A6444D',
      badgeText: '#D4747C',
      badgeBorder: 'rgba(212, 116, 124, 0.38)',
      badgeBg: 'rgba(166, 68, 77, 0.18)',
      swatchDot: '#A6444D',
    },
  },
};

export function normalizeAnnouncementCategory(raw: unknown): AnnouncementCategory {
  if (
    raw === 'general' ||
    raw === 'update' ||
    raw === 'contest' ||
    raw === 'maintenance' ||
    raw === 'community'
  ) {
    return raw;
  }
  return 'general';
}

export function normalizeAnnouncementTone(raw: unknown): AnnouncementTone {
  if (raw === 'default' || raw === 'olive' || raw === 'brass' || raw === 'oxblood') {
    return raw;
  }
  return 'default';
}

export function getAnnouncementToneTokens(
  tone: AnnouncementTone | string | null | undefined
): AnnouncementToneDefinition {
  return ANNOUNCEMENT_TONE_MAP[normalizeAnnouncementTone(tone)];
}

export function isAnnouncementEdited(
  createdAt: string,
  updatedAt: string | null | undefined
): boolean {
  if (!updatedAt) return false;
  const createdMs = Date.parse(createdAt);
  const updatedMs = Date.parse(updatedAt);
  if (Number.isNaN(createdMs) || Number.isNaN(updatedMs)) return false;
  return updatedMs - createdMs > 60_000;
}

export function isAnnouncementExpired(
  expiresAt: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!expiresAt) return false;
  const expMs = Date.parse(expiresAt);
  if (Number.isNaN(expMs)) return false;
  return expMs <= nowMs;
}

/** Converts an ISO timestamp to `<input type="datetime-local">` value in local time. */
export function isoToLocalDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Converts `<input type="datetime-local">` local string to a UTC ISO string. */
export function localDateTimeInputToIso(localVal: string): string | null {
  const trimmed = localVal.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function normalizeAccentInkNullable(raw: unknown): AccentInk | null {
  if (raw === 'olive' || raw === 'ochre' || raw === 'oxblood' || raw === 'slate') {
    return raw;
  }
  return null;
}
