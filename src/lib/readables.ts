import { z } from 'zod';
import { ACTIVE_ECONOMICS_DOMAINS } from '@/lib/domains';
import { parseEconDiagramConfig } from '@/lib/econ-models';
import { normalizeDiagramConfig, type AnyDiagramConfig } from '@/lib/universal-graph';
import { validateAndNormalizePdfUrl, type PdfUrlValidationResult } from '@/lib/pdf-url';
import type { EconomicsDomain } from '@/lib/types';

export type ReadableContentType = 'article' | 'pdf' | 'guide';
export type ReadableDomain = EconomicsDomain | 'general';

export const READABLE_CONTENT_TYPES: readonly ReadableContentType[] = [
  'article',
  'guide',
  'pdf',
] as const;

export const READABLE_DOMAINS: readonly ReadableDomain[] = [
  ...ACTIVE_ECONOMICS_DOMAINS,
  'general',
] as const;

export const READABLE_RESERVED_SLUGS = new Set([
  'new',
  'edit',
  'admin',
  'api',
  'trillion',
  'daily',
]);

export const READABLE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const READABLE_MAX_DIAGRAM_BYTES = 16_384;
export const READABLE_MAX_BODY_CHARS = 100_000;
export const READABLE_MAX_TITLE_CHARS = 120;
export const READABLE_MAX_EXCERPT_CHARS = 240;
export const READABLE_MAX_SOURCE_CHARS = 60;
export const READABLE_MAX_FILE_META_CHARS = 40;
export const READABLE_MAX_AUTHOR_DISPLAY_CHARS = 80;

export const READABLES_CATALOG_CACHE_KEY = 'readables:catalog';
export const READABLES_ADMIN_CATALOG_CACHE_KEY = 'readables:catalog:admin';
export const READABLES_FEATURED_CACHE_KEY = 'readables:featured';
export const READABLES_CACHE_TTL_MS = 300_000;

/** Slim catalog item returned by list & homepage endpoints (zero body/diagram/external_url egress). */
export interface ReadableListItem {
  id: string;
  slug: string;
  content_type: ReadableContentType;
  title_id: string;
  title_en: string;
  excerpt_id: string;
  excerpt_en: string;
  domain: ReadableDomain;
  reading_minutes: number;
  source_label: string | null;
  file_meta: string | null;
  author_display: string | null;
  is_featured: boolean;
  is_published: boolean;
  published_at: string;
  updated_at: string;
}

/** Full readable payload returned strictly by single-article routes. */
export interface ReadableDetail extends ReadableListItem {
  body_id: string | null;
  body_en: string | null;
  external_url: string | null;
  diagram_config: Record<string, unknown> | null;
  related_problem_codes: string[];
  author_id: string | null;
  normalizedPdf?: Extract<PdfUrlValidationResult, { valid: true }> | null;
}

export interface TocHeading {
  id: string;
  level: 2 | 3;
  text: string;
}

export function normalizeReadableDomain(raw: unknown): ReadableDomain {
  if (typeof raw !== 'string') return 'general';
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'general') return 'general';
  if ((ACTIVE_ECONOMICS_DOMAINS as readonly string[]).includes(cleaned)) {
    return cleaned as EconomicsDomain;
  }
  switch (cleaned) {
    case 'microeconomics':
      return 'microeconomics';
    case 'macroeconomics':
      return 'macroeconomics';
    case 'monetary & financial economics':
    case 'monetary & finance':
    case 'financial_literacy':
      return 'financial_literacy';
    case 'international economics':
    case 'international':
      return 'international';
    case 'mathematical economics':
    case 'mathematical_economics':
      return 'mathematical_economics';
    default:
      return 'general';
  }
}

export function slugifyReadableTitle(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '');
  return base;
}

export function isValidReadableSlug(slug: string): boolean {
  if (typeof slug !== 'string') return false;
  if (slug.length < 3 || slug.length > 100) return false;
  if (READABLE_RESERVED_SLUGS.has(slug)) return false;
  return READABLE_SLUG_RE.test(slug);
}

/** Estimates reading time at ~200 words/min, clamped to [1, 180]. */
export function estimateReadingMinutes(text: string | null | undefined): number {
  if (!text || !text.trim()) return 5;
  const words = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[^\p{L}\p{N}\s'-]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  if (words === 0) return 1;
  return Math.min(180, Math.max(1, Math.ceil(words / 200)));
}

/** Deterministic heading anchor slugifier shared between TOC extractor and MarkdownMath renderer. */
export function slugifyHeadingText(raw: string): string {
  const cleaned = raw
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~$]/g, '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'section';
}

export function createHeadingSlugAllocator(): (headingText: string) => string {
  const counts = new Map<string, number>();
  return (headingText: string) => {
    const base = slugifyHeadingText(headingText);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    return seen === 0 ? base : `${base}-${seen + 1}`;
  };
}

/**
 * Extracts `##` and `###` headings strictly outside fenced code blocks into deterministic,
 * deduplicated anchor IDs matching `<MarkdownMath enableHeadingAnchors />`.
 */
export function extractTocHeadings(markdown: string | null | undefined): TocHeading[] {
  if (!markdown || !markdown.trim()) return [];

  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const allocate = createHeadingSlugAllocator();
  const headings: TocHeading[] = [];
  let inFence = false;
  let fenceChar = '';

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }

    if (inFence) continue;

    const headingMatch = line.match(/^(#{2,3})\s+(.+?)\s*#*\s*$/);
    if (!headingMatch) continue;

    const level = headingMatch[1].length as 2 | 3;
    const rawText = headingMatch[2]
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]/g, '')
      .trim();

    if (!rawText) continue;

    headings.push({
      id: allocate(rawText),
      level,
      text: rawText,
    });
  }

  return headings;
}

export function utf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  return Buffer.byteLength(value, 'utf8');
}

const diagramConfigSchema = z
  .record(z.string(), z.unknown())
  .refine(
    (obj) => utf8ByteLength(JSON.stringify(obj)) <= READABLE_MAX_DIAGRAM_BYTES,
    { message: 'DIAGRAM_TOO_LARGE' }
  );

/**
 * Validates `diagram_config` via Zod + Peakconomics's canonical `parseEconDiagramConfig`.
 * Returns `null` cleanly if invalid so the reader never crashes on malformed JSON.
 */
export function validateDiagramConfigSafe(raw: unknown): AnyDiagramConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const checked = diagramConfigSchema.safeParse(raw);
  if (!checked.success) return null;
  return normalizeDiagramConfig(checked.data) ?? parseEconDiagramConfig(checked.data);
}

function normalizeOptionalString(val: unknown): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (typeof val !== 'string') return val as unknown as string;
  const trimmed = val.trim();
  return trimmed.length === 0 ? null : trimmed;
}

const optionalNullableStr = (maxLen: number) =>
  z.preprocess(normalizeOptionalString, z.string().max(maxLen).nullable().optional());

const normalizedCodesSchema = z
  .array(z.string())
  .transform((arr) => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of arr) {
      const code = raw.trim().toUpperCase();
      if (!code || seen.has(code)) continue;
      seen.add(code);
      out.push(code);
    }
    return out;
  })
  .refine((arr) => arr.length <= 3, { message: 'TOO_MANY_RELATED_CODES' });

const slugFieldSchema = z
  .string()
  .transform((v) => v.trim().toLowerCase())
  .refine((v) => v.length >= 3 && v.length <= 100, { message: 'SLUG_LENGTH' })
  .refine((v) => !READABLE_RESERVED_SLUGS.has(v), { message: 'SLUG_RESERVED' })
  .refine((v) => READABLE_SLUG_RE.test(v), { message: 'SLUG_FORMAT' });

const domainEnumSchema = z.enum([
  'microeconomics',
  'macroeconomics',
  'financial_literacy',
  'international',
  'mathematical_economics',
  'general',
]);

export const readableCreateSchema = z
  .object({
    slug: slugFieldSchema,
    content_type: z.enum(['article', 'pdf', 'guide']),
    title_id: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= READABLE_MAX_TITLE_CHARS, {
        message: 'TITLE_ID_INVALID',
      }),
    title_en: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= READABLE_MAX_TITLE_CHARS, {
        message: 'TITLE_EN_INVALID',
      }),
    excerpt_id: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= READABLE_MAX_EXCERPT_CHARS, {
        message: 'EXCERPT_ID_INVALID',
      }),
    excerpt_en: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= READABLE_MAX_EXCERPT_CHARS, {
        message: 'EXCERPT_EN_INVALID',
      }),
    body_id: optionalNullableStr(READABLE_MAX_BODY_CHARS).transform((v) => v ?? null),
    body_en: optionalNullableStr(READABLE_MAX_BODY_CHARS).transform((v) => v ?? null),
    domain: domainEnumSchema,
    reading_minutes: z
      .number()
      .int()
      .min(1)
      .max(180)
      .optional(),
    external_url: optionalNullableStr(500).transform((v) => v ?? null),
    source_label: optionalNullableStr(READABLE_MAX_SOURCE_CHARS).transform((v) => v ?? null),
    file_meta: optionalNullableStr(READABLE_MAX_FILE_META_CHARS).transform((v) => v ?? null),
    diagram_config: diagramConfigSchema.nullable().optional().transform((v) => v ?? null),
    related_problem_codes: normalizedCodesSchema.default([]),
    author_display: optionalNullableStr(READABLE_MAX_AUTHOR_DISPLAY_CHARS).transform((v) => v ?? null),
    is_featured: z.boolean().default(false),
    is_published: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.content_type === 'pdf' && !data.external_url) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['external_url'],
        message: 'PDF_URL_REQUIRED',
      });
    }
    if (data.external_url) {
      const urlCheck = validateAndNormalizePdfUrl(data.external_url);
      if (!urlCheck.valid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['external_url'],
          message: `PDF_URL_INVALID:${urlCheck.errorCode}`,
        });
      }
    }
    if (data.related_problem_codes.some((code) => code.startsWith('CNT-'))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['related_problem_codes'],
        message: 'PRIVATE_PROBLEM_CODE_FORBIDDEN',
      });
    }
  });

export type ReadableCreatePayload = z.infer<typeof readableCreateSchema>;

export const readablePatchSchema = z
  .object({
    slug: slugFieldSchema.optional(),
    content_type: z.enum(['article', 'pdf', 'guide']).optional(),
    title_id: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= READABLE_MAX_TITLE_CHARS, {
        message: 'TITLE_ID_INVALID',
      })
      .optional(),
    title_en: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= READABLE_MAX_TITLE_CHARS, {
        message: 'TITLE_EN_INVALID',
      })
      .optional(),
    excerpt_id: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= READABLE_MAX_EXCERPT_CHARS, {
        message: 'EXCERPT_ID_INVALID',
      })
      .optional(),
    excerpt_en: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= READABLE_MAX_EXCERPT_CHARS, {
        message: 'EXCERPT_EN_INVALID',
      })
      .optional(),
    body_id: optionalNullableStr(READABLE_MAX_BODY_CHARS),
    body_en: optionalNullableStr(READABLE_MAX_BODY_CHARS),
    domain: domainEnumSchema.optional(),
    reading_minutes: z.number().int().min(1).max(180).optional(),
    external_url: optionalNullableStr(500),
    source_label: optionalNullableStr(READABLE_MAX_SOURCE_CHARS),
    file_meta: optionalNullableStr(READABLE_MAX_FILE_META_CHARS),
    diagram_config: diagramConfigSchema.nullable().optional(),
    related_problem_codes: normalizedCodesSchema.optional(),
    author_display: optionalNullableStr(READABLE_MAX_AUTHOR_DISPLAY_CHARS),
    is_featured: z.boolean().optional(),
    is_published: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.external_url) {
      const urlCheck = validateAndNormalizePdfUrl(data.external_url);
      if (!urlCheck.valid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['external_url'],
          message: `PDF_URL_INVALID:${urlCheck.errorCode}`,
        });
      }
    }
    if (data.related_problem_codes?.some((code) => code.startsWith('CNT-'))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['related_problem_codes'],
        message: 'PRIVATE_PROBLEM_CODE_FORBIDDEN',
      });
    }
  });

export type ReadablePatchPayload = z.infer<typeof readablePatchSchema>;

export function getReadableValidationMessages(code: string): {
  message_en: string;
  message_id: string;
} {
  if (code.startsWith('PDF_URL_INVALID:')) {
    const sub = code.slice('PDF_URL_INVALID:'.length);
    const probe =
      sub === 'HTTPS_REQUIRED'
        ? validateAndNormalizePdfUrl('http://example.com')
        : sub === 'HOST_FORBIDDEN'
          ? validateAndNormalizePdfUrl('https://localhost/a.pdf')
          : sub === 'CREDENTIALS_FORBIDDEN'
            ? validateAndNormalizePdfUrl('https://u:p@example.com/a.pdf')
            : sub === 'DRIVE_ID_NOT_FOUND'
              ? validateAndNormalizePdfUrl('https://drive.google.com/drive/folders/invalid')
              : validateAndNormalizePdfUrl('not-a-url');
    if (!probe.valid) {
      return { message_en: probe.message_en, message_id: probe.message_id };
    }
  }

  switch (code) {
    case 'SLUG_LENGTH':
      return {
        message_en: 'Slug must be between 3 and 100 characters.',
        message_id: 'Slug harus antara 3 hingga 100 karakter.',
      };
    case 'SLUG_RESERVED':
      return {
        message_en: 'This slug is reserved by the platform. Choose a different slug.',
        message_id: 'Slug ini dicadangkan oleh sistem. Gunakan slug lain.',
      };
    case 'SLUG_FORMAT':
      return {
        message_en: 'Slug may only contain lowercase letters, numbers, and hyphens.',
        message_id: 'Slug hanya boleh berisi huruf kecil, angka, dan tanda hubung.',
      };
    case 'TITLE_ID_INVALID':
      return {
        message_en: 'Indonesian title is required (1-120 characters).',
        message_id: 'Judul Bahasa Indonesia wajib diisi (1-120 karakter).',
      };
    case 'TITLE_EN_INVALID':
      return {
        message_en: 'English title is required (1-120 characters).',
        message_id: 'Judul Bahasa Inggris wajib diisi (1-120 karakter).',
      };
    case 'EXCERPT_ID_INVALID':
      return {
        message_en: 'Indonesian excerpt is required (1-240 characters).',
        message_id: 'Ringkasan Bahasa Indonesia wajib diisi (1-240 karakter).',
      };
    case 'EXCERPT_EN_INVALID':
      return {
        message_en: 'English excerpt is required (1-240 characters).',
        message_id: 'Ringkasan Bahasa Inggris wajib diisi (1-240 karakter).',
      };
    case 'PDF_URL_REQUIRED':
      return {
        message_en: 'An external HTTPS PDF URL is required for PDF resources.',
        message_id: 'URL PDF HTTPS eksternal wajib diisi untuk sumber PDF.',
      };
    case 'DIAGRAM_TOO_LARGE':
      return {
        message_en: 'Diagram JSON must be 16 KB or smaller.',
        message_id: 'JSON diagram maksimal 16 KB.',
      };
    case 'TOO_MANY_RELATED_CODES':
      return {
        message_en: 'You can attach at most 3 related problem codes.',
        message_id: 'Anda dapat menautkan maksimal 3 kode soal terkait.',
      };
    case 'PRIVATE_PROBLEM_CODE_FORBIDDEN':
      return {
        message_en: 'Private contest (CNT-) problem codes cannot be linked in Journal articles.',
        message_id: 'Kode soal kontes privat (CNT-) tidak dapat ditautkan pada artikel Jurnal.',
      };
    default:
      return {
        message_en: 'Invalid readable payload. Please review all fields.',
        message_id: 'Data bacaan tidak valid. Silakan periksa kembali seluruh kolom.',
      };
  }
}
