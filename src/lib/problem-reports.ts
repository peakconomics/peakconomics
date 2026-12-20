import { z } from 'zod';
import { pick } from '@/lib/i18n/dictionary';
import type { UiLanguage } from '@/lib/types';

export const PROBLEM_REPORT_CATEGORIES = [
  'typo_or_clarity',
  'broken_latex_or_diagram',
  'disputed_answer_key',
  'other',
] as const;

export type ProblemReportCategory = (typeof PROBLEM_REPORT_CATEGORIES)[number];

export const PROBLEM_REPORT_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export type ProblemReportStatus = (typeof PROBLEM_REPORT_STATUSES)[number];

export const REPORT_DETAILS_MIN = 10;
export const REPORT_DETAILS_MAX = 500;
export const REPORT_ADMIN_NOTE_MAX = 500;
export const REPORT_RATE_LIMIT_PER_HOUR = 5;
export const ADMIN_REPORTS_PAGE_SIZE = 20;

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const createProblemReportSchema = z.object({
  category: z.enum(PROBLEM_REPORT_CATEGORIES),
  details: z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().min(REPORT_DETAILS_MIN).max(REPORT_DETAILS_MAX)),
});

export const patchAdminReportSchema = z.object({
  status: z.enum(PROBLEM_REPORT_STATUSES),
  admin_note: z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => (typeof v === 'string' ? v.trim() : ''))
    .pipe(z.string().max(REPORT_ADMIN_NOTE_MAX)),
});

export interface AdminReportProblemMeta {
  id: string;
  code: string;
  title_id: string;
  title_en: string;
  is_official: boolean;
  visibility: 'public' | 'contest_only';
  solved_count: number;
}

export interface AdminReportItem {
  id: string;
  problem_id: string;
  reporter_id: string;
  reporter_handle: string | null;
  category: ProblemReportCategory;
  details: string;
  status: ProblemReportStatus;
  admin_note: string | null;
  resolved_by: string | null;
  created_at: string;
  resolved_at: string | null;
  is_locked: boolean;
  problem: AdminReportProblemMeta | null;
}

export function reportCategoryLabel(
  category: ProblemReportCategory | string,
  uiLang: UiLanguage
): string {
  switch (category) {
    case 'typo_or_clarity':
      return pick(
        uiLang,
        'Kesalahan ketik atau kalimat tidak jelas',
        'Typo or unclear wording'
      );
    case 'broken_latex_or_diagram':
      return pick(
        uiLang,
        'Rumus LaTeX atau diagram rusak',
        'Broken LaTeX formula or diagram'
      );
    case 'disputed_answer_key':
      return pick(
        uiLang,
        'Kunci jawaban atau rubrik dipermasalahkan',
        'Disputed answer key or rubric'
      );
    case 'other':
    default:
      return pick(uiLang, 'Masalah lainnya', 'Other issue');
  }
}

export function reportStatusLabel(
  status: ProblemReportStatus,
  uiLang: UiLanguage
): string {
  switch (status) {
    case 'open':
      return pick(uiLang, 'Terbuka', 'Open');
    case 'resolved':
      return pick(uiLang, 'Selesai', 'Resolved');
    case 'dismissed':
      return pick(uiLang, 'Abaikan', 'Dismissed');
  }
}
