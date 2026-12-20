/**
 * Shared client + server Zod validation and strict sanitization for Economist's Dossier
 * Profile Customization fields (`track`, `track_goal`, `school_of_thought`,
 * `favorite_quote`, `quote_author`, `accent_ink`, `social_links`, `pinned_items`,
 * `show_activity_grid`).
 */

import { z } from 'zod';
import type {
  AccentInk,
  PinnedItemInput,
  ProfileSocialLink,
  ProfileTrack,
  SchoolOfThought,
  SocialPlatformKey,
  UiLanguage,
} from '@/lib/types';

export const PROFILE_TRACKS = [
  'OSN-K',
  'OSN-P',
  'OSN-N',
  'IEO',
  'University',
  'General',
] as const satisfies readonly ProfileTrack[];

export const SCHOOLS_OF_THOUGHT = [
  'Keynesian',
  'Monetarist',
  'Austrian',
  'New Keynesian',
  'Behavioral',
  'Game Theory',
  'Development',
  'Empirical',
  'Undecided',
] as const satisfies readonly SchoolOfThought[];

export const ACCENT_INKS = [
  'olive',
  'ochre',
  'oxblood',
  'slate',
] as const satisfies readonly AccentInk[];

export const SOCIAL_PLATFORMS = [
  'discord',
  'x',
  'github',
  'website',
] as const satisfies readonly SocialPlatformKey[];

export const TRACK_GOAL_MAX = 60;
export const FAVORITE_QUOTE_MAX = 140;
export const QUOTE_AUTHOR_MAX = 60;
export const PIN_NOTE_MAX = 100;
export const MAX_SOCIAL_LINKS = 2;
export const MAX_PINNED_ITEMS = 3;
export const MAX_CONTEST_PINS = 1;

const HANDLE_RE = /^[A-Za-z0-9._-]{2,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BilingualValidationError {
  field: string;
  code: string;
  message_en: string;
  message_id: string;
}

export interface ValidatedProfileCustomization {
  track: ProfileTrack | null;
  track_goal: string | null;
  school_of_thought: SchoolOfThought | null;
  favorite_quote: string | null;
  quote_author: string | null;
  accent_ink: AccentInk;
  social_links: ProfileSocialLink[];
  pinned_items: PinnedItemInput[];
  show_activity_grid: boolean;
}

/** Strips HTML tags and ASCII control chars, collapses whitespace, and trims. */
export function stripHtmlAndControl(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Sanitizes a pinned item's margin note: strips HTML tags and Markdown control characters,
 * collapses newlines/spaces into single spaces, and trims.
 */
export function sanitizePinNote(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/[*_`#\[\]]/g, '')
    .replace(/[\r\n\t\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Validates and normalizes a single website URL: strictly `https://`, valid hostname with `.`,
 * length `<= 200`, zero whitespace or control characters.
 */
export function validateHttpsWebsiteUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) return null;
  if (!trimmed.toLowerCase().startsWith('https://')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    if (parsed.hostname.startsWith('.') || parsed.hostname.endsWith('.')) return null;
    return trimmed;
  } catch {
    return null;
  }
}

/**
 * Validates and normalizes `social_links` (0 to 2 links, unique platform).
 */
export function validateSocialLinks(
  raw: unknown
): { ok: true; data: ProfileSocialLink[] } | { ok: false; error: BilingualValidationError } {
  if (raw === undefined || raw === null) {
    return { ok: true, data: [] };
  }
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      error: {
        field: 'social_links',
        code: 'INVALID_SOCIAL_LINKS',
        message_en: 'Contact links must be a list.',
        message_id: 'Tautan kontak harus berupa daftar.',
      },
    };
  }
  if (raw.length > MAX_SOCIAL_LINKS) {
    return {
      ok: false,
      error: {
        field: 'social_links',
        code: 'SOCIAL_LINKS_LIMIT',
        message_en: 'You can add at most 2 contact links.',
        message_id: 'Maksimal 2 tautan kontak yang dapat ditambahkan.',
      },
    };
  }

  const seen = new Set<SocialPlatformKey>();
  const normalized: ProfileSocialLink[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      return {
        ok: false,
        error: {
          field: 'social_links',
          code: 'INVALID_SOCIAL_LINKS',
          message_en: 'Invalid contact link entry.',
          message_id: 'Entri tautan kontak tidak valid.',
        },
      };
    }

    const platformRaw = (entry as Record<string, unknown>).platform;
    const valueRaw = (entry as Record<string, unknown>).value;

    if (
      typeof platformRaw !== 'string' ||
      !(SOCIAL_PLATFORMS as readonly string[]).includes(platformRaw)
    ) {
      return {
        ok: false,
        error: {
          field: 'social_links',
          code: 'INVALID_SOCIAL_PLATFORM',
          message_en: 'Unsupported contact platform.',
          message_id: 'Platform kontak tidak didukung.',
        },
      };
    }

    const platform = platformRaw as SocialPlatformKey;
    if (seen.has(platform)) {
      return {
        ok: false,
        error: {
          field: 'social_links',
          code: 'DUPLICATE_SOCIAL_PLATFORM',
          message_en: 'Each contact platform can only be added once.',
          message_id: 'Setiap platform kontak hanya dapat ditambahkan satu kali.',
        },
      };
    }
    seen.add(platform);

    if (typeof valueRaw !== 'string' || !valueRaw.trim()) {
      return {
        ok: false,
        error: {
          field: 'social_links',
          code: 'EMPTY_SOCIAL_VALUE',
          message_en: 'Contact handle or URL cannot be empty.',
          message_id: 'Handle atau URL kontak tidak boleh kosong.',
        },
      };
    }

    if (platform === 'website') {
      const validUrl = validateHttpsWebsiteUrl(valueRaw);
      if (!validUrl) {
        return {
          ok: false,
          error: {
            field: 'social_links',
            code: 'INVALID_WEBSITE_URL',
            message_en: 'Website must start with https:// and be a valid URL.',
            message_id: 'Situs web harus diawali https:// dan berupa URL yang valid.',
          },
        };
      }
      normalized.push({ platform, value: validUrl });
    } else {
      const stripped = valueRaw.trim().replace(/^@+/, '');
      if (stripped.includes('://') || stripped.includes('/') || !HANDLE_RE.test(stripped)) {
        return {
          ok: false,
          error: {
            field: 'social_links',
            code: 'INVALID_SOCIAL_HANDLE',
            message_en:
              'Handle must be 2–40 characters using letters, numbers, dots, underscores, or hyphens (no URLs).',
            message_id:
              'Handle harus 2–40 karakter berisi huruf, angka, titik, garis bawah, atau tanda hubung (bukan URL).',
          },
        };
      }
      normalized.push({ platform, value: stripped });
    }
  }

  return { ok: true, data: normalized };
}

/**
 * Validates and sanitizes `pinned_items` (0 to 3 items, max 1 contest_result, unique IDs,
 * sanitized plain-text notes <= 100 chars).
 */
export function validatePinnedItems(
  raw: unknown
): { ok: true; data: PinnedItemInput[] } | { ok: false; error: BilingualValidationError } {
  if (raw === undefined || raw === null) {
    return { ok: true, data: [] };
  }
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      error: {
        field: 'pinned_items',
        code: 'INVALID_PINNED_ITEMS',
        message_en: 'Pinned items must be a list.',
        message_id: 'Daftar sematan tidak valid.',
      },
    };
  }
  if (raw.length > MAX_PINNED_ITEMS) {
    return {
      ok: false,
      error: {
        field: 'pinned_items',
        code: 'PINNED_ITEMS_LIMIT',
        message_en: 'You can pin at most 3 items.',
        message_id: 'Maksimal 3 item yang dapat disematkan.',
      },
    };
  }

  const seenProblems = new Set<string>();
  const seenContests = new Set<string>();
  let contestCount = 0;
  const normalized: PinnedItemInput[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      return {
        ok: false,
        error: {
          field: 'pinned_items',
          code: 'INVALID_PINNED_ITEMS',
          message_en: 'Invalid pinned item entry.',
          message_id: 'Entri sematan tidak valid.',
        },
      };
    }

    const obj = entry as Record<string, unknown>;
    const note = sanitizePinNote(obj.note);
    if (note.length > PIN_NOTE_MAX) {
      return {
        ok: false,
        error: {
          field: 'pinned_items',
          code: 'PIN_NOTE_TOO_LONG',
          message_en: `Margin note cannot exceed ${PIN_NOTE_MAX} characters.`,
          message_id: `Catatan tepi maksimal ${PIN_NOTE_MAX} karakter.`,
        },
      };
    }

    if (obj.type === 'problem') {
      const id = typeof obj.id === 'string' ? obj.id.trim() : '';
      if (!UUID_RE.test(id)) {
        return {
          ok: false,
          error: {
            field: 'pinned_items',
            code: 'INVALID_PINNED_ITEMS',
            message_en: 'Invalid pinned problem ID.',
            message_id: 'ID soal sematan tidak valid.',
          },
        };
      }
      if (seenProblems.has(id)) {
        return {
          ok: false,
          error: {
            field: 'pinned_items',
            code: 'DUPLICATE_PIN',
            message_en: 'Duplicate pinned problem.',
            message_id: 'Soal yang sama tidak dapat disematkan lebih dari sekali.',
          },
        };
      }
      seenProblems.add(id);
      normalized.push({ type: 'problem', id, note });
    } else if (obj.type === 'contest_result') {
      contestCount += 1;
      if (contestCount > MAX_CONTEST_PINS) {
        return {
          ok: false,
          error: {
            field: 'pinned_items',
            code: 'MAX_CONTEST_PINS',
            message_en: 'Max 1 contest result can be pinned.',
            message_id: 'Maksimal 1 hasil kontes yang dapat disematkan.',
          },
        };
      }
      const contestId = typeof obj.contest_id === 'string' ? obj.contest_id.trim() : '';
      if (!UUID_RE.test(contestId)) {
        return {
          ok: false,
          error: {
            field: 'pinned_items',
            code: 'INVALID_PINNED_ITEMS',
            message_en: 'Invalid pinned contest ID.',
            message_id: 'ID kontes sematan tidak valid.',
          },
        };
      }
      if (seenContests.has(contestId)) {
        return {
          ok: false,
          error: {
            field: 'pinned_items',
            code: 'DUPLICATE_PIN',
            message_en: 'Duplicate pinned contest result.',
            message_id: 'Hasil kontes yang sama tidak dapat disematkan lebih dari sekali.',
          },
        };
      }
      seenContests.add(contestId);
      normalized.push({ type: 'contest_result', contest_id: contestId, note });
    } else {
      return {
        ok: false,
        error: {
          field: 'pinned_items',
          code: 'INVALID_PINNED_ITEMS',
          message_en: 'Unsupported pinned item type.',
          message_id: 'Jenis item sematan tidak didukung.',
        },
      };
    }
  }

  return { ok: true, data: normalized };
}

const baseEnvelopeSchema = z.object({
  track: z
    .union([z.enum(PROFILE_TRACKS), z.literal(''), z.null()])
    .optional()
    .transform((v): ProfileTrack | null => (v ? v : null)),
  track_goal: z.union([z.string(), z.null()]).optional(),
  school_of_thought: z
    .union([z.enum(SCHOOLS_OF_THOUGHT), z.literal(''), z.null()])
    .optional()
    .transform((v): SchoolOfThought | null => (v ? v : null)),
  favorite_quote: z.union([z.string(), z.null()]).optional(),
  quote_author: z.union([z.string(), z.null()]).optional(),
  accent_ink: z.enum(ACCENT_INKS).default('olive'),
  show_activity_grid: z.boolean().default(true),
  social_links: z.unknown().optional(),
  pinned_items: z.unknown().optional(),
});

/**
 * Full payload validator for `PATCH /api/profile/customization`.
 * Returns either clean normalized DB columns or a structured bilingual 400 error.
 */
export function parseProfileCustomizationPayload(
  raw: unknown
):
  | { ok: true; data: ValidatedProfileCustomization }
  | { ok: false; error: BilingualValidationError } {
  const parsed = baseEnvelopeSchema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const field = firstIssue?.path?.[0] ? String(firstIssue.path[0]) : 'payload';
    return {
      ok: false,
      error: {
        field,
        code: 'INVALID_INPUT',
        message_en: 'Invalid profile customization values.',
        message_id: 'Nilai kustomisasi profil tidak valid.',
      },
    };
  }

  const d = parsed.data;

  // track_goal
  const rawGoal = typeof d.track_goal === 'string' ? stripHtmlAndControl(d.track_goal) : '';
  if (rawGoal.length > TRACK_GOAL_MAX) {
    return {
      ok: false,
      error: {
        field: 'track_goal',
        code: 'TRACK_GOAL_TOO_LONG',
        message_en: `Goal cannot exceed ${TRACK_GOAL_MAX} characters.`,
        message_id: `Target maksimal ${TRACK_GOAL_MAX} karakter.`,
      },
    };
  }
  const track_goal = rawGoal.length > 0 ? rawGoal : null;

  // favorite_quote & quote_author
  const rawQuote = typeof d.favorite_quote === 'string' ? stripHtmlAndControl(d.favorite_quote) : '';
  if (rawQuote.length > FAVORITE_QUOTE_MAX) {
    return {
      ok: false,
      error: {
        field: 'favorite_quote',
        code: 'QUOTE_TOO_LONG',
        message_en: `Favorite quote cannot exceed ${FAVORITE_QUOTE_MAX} characters.`,
        message_id: `Kutipan favorit maksimal ${FAVORITE_QUOTE_MAX} karakter.`,
      },
    };
  }
  const favorite_quote = rawQuote.length > 0 ? rawQuote : null;

  let quote_author: string | null = null;
  if (favorite_quote !== null) {
    const rawAuthor = typeof d.quote_author === 'string' ? stripHtmlAndControl(d.quote_author) : '';
    if (rawAuthor.length > QUOTE_AUTHOR_MAX) {
      return {
        ok: false,
        error: {
          field: 'quote_author',
          code: 'QUOTE_AUTHOR_TOO_LONG',
          message_en: `Quote attribution cannot exceed ${QUOTE_AUTHOR_MAX} characters.`,
          message_id: `Nama penulis kutipan maksimal ${QUOTE_AUTHOR_MAX} karakter.`,
        },
      };
    }
    quote_author = rawAuthor.length > 0 ? rawAuthor : null;
  }

  const socialCheck = validateSocialLinks(d.social_links);
  if (!socialCheck.ok) return socialCheck;

  const pinsCheck = validatePinnedItems(d.pinned_items);
  if (!pinsCheck.ok) return pinsCheck;

  return {
    ok: true,
    data: {
      track: d.track,
      track_goal,
      school_of_thought: d.school_of_thought,
      favorite_quote,
      quote_author,
      accent_ink: d.accent_ink,
      social_links: socialCheck.data,
      pinned_items: pinsCheck.data,
      show_activity_grid: d.show_activity_grid,
    },
  };
}

export function trackLabel(track: ProfileTrack, uiLang: UiLanguage): string {
  switch (track) {
    case 'University':
      return uiLang === 'id' ? 'Universitas' : 'University';
    case 'General':
      return uiLang === 'id' ? 'Umum' : 'General';
    default:
      return track;
  }
}

export function schoolOfThoughtLabel(school: SchoolOfThought, uiLang: UiLanguage): string {
  if (uiLang === 'en') return school;
  switch (school) {
    case 'Keynesian':
      return 'Keynesian';
    case 'Monetarist':
      return 'Monetaris';
    case 'Austrian':
      return 'Austria';
    case 'New Keynesian':
      return 'Keynesian Baru';
    case 'Behavioral':
      return 'Ekonomi Perilaku';
    case 'Game Theory':
      return 'Teori Permainan';
    case 'Development':
      return 'Ekonomi Pembangunan';
    case 'Empirical':
      return 'Empiris';
    case 'Undecided':
      return 'Belum Ditentukan';
  }
}

export function socialPlatformLabel(platform: SocialPlatformKey, uiLang: UiLanguage): string {
  switch (platform) {
    case 'discord':
      return 'Discord';
    case 'x':
      return 'X';
    case 'github':
      return 'GitHub';
    case 'website':
      return uiLang === 'id' ? 'Situs Web' : 'Website';
  }
}
