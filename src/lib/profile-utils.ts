/**
 * Pure helper utilities for Economist's Dossier profiles:
 * - Adaptive 12-week vs. 26-week activity grid sizing
 * - Safe website hostname extraction for social link chips
 * - Milestone formatting
 */

import type { ProfileMilestoneItem, UiLanguage } from '@/lib/types';
import { resolveLocalizedTitle } from '@/lib/localize';

const THIRTY_DAYS_MS = 30 * 86_400_000;

/**
 * Returns `12` weeks for newer accounts (< 30 days old) and `26` weeks once the
 * account reaches 30 days of age, preventing wide empty grids on new profiles.
 */
export function getActivityGridWeeks(
  createdAtIso: string | null | undefined,
  nowMs: number = Date.now()
): 12 | 26 {
  if (!createdAtIso) return 26;
  const createdMs = Date.parse(createdAtIso);
  if (!Number.isFinite(createdMs)) return 26;
  return nowMs - createdMs < THIRTY_DAYS_MS ? 12 : 26;
}

/** Extracts a clean display hostname (without `www.`) from an `https://` website URL. */
export function formatWebsiteHostname(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return url.replace(/^https?:\/\//i, '').split('/')[0] || url;
  }
}

/** Formats a signed Elo delta string (e.g. `+18`, `-7`, `0`). */
export function formatSignedDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  return String(delta);
}

/** Renders the plain bilingual single-line description for a dynamically derived profile milestone. */
export function formatMilestoneText(
  item: ProfileMilestoneItem,
  uiLang: UiLanguage
): string {
  const title = resolveLocalizedTitle(
    { title_id: item.title_id, title_en: item.title_en, code: item.ref_code || '' },
    uiLang
  ).text;

  switch (item.event_type) {
    case 'published_problem':
      return uiLang === 'id'
        ? `Menerbitkan ${item.ref_code}: ${title}`
        : `Published ${item.ref_code}: ${title}`;
    case 'first_rated_attempt': {
      const signed = formatSignedDelta(item.numeric_value ?? 0);
      return uiLang === 'id'
        ? `Percobaan berating pertama: ${signed} Elo`
        : `First rated attempt: ${signed} Elo`;
    }
    case 'solved_threshold': {
      const n = item.numeric_value ?? 1;
      return uiLang === 'id'
        ? `Menyelesaikan ${n} soal publik`
        : `Solved ${n} public ${n === 1 ? 'problem' : 'problems'}`;
    }
    case 'contest_completed': {
      const rank = item.numeric_value;
      const rankSuffix =
        typeof rank === 'number' && rank > 0
          ? uiLang === 'id'
            ? ` (Peringkat #${rank})`
            : ` (Rank #${rank})`
          : '';
      return uiLang === 'id'
        ? `Mengikuti ${title}${rankSuffix}`
        : `Competed in ${title}${rankSuffix}`;
    }
    default:
      return title;
  }
}
