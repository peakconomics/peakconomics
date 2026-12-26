/**
 * Centralized Peakconomics site configuration, canonical domain helpers & social links.
 */

export const DEFAULT_SITE_URL = 'https://peakconomics.my.id';

/**
 * Resolves the canonical public site origin from `NEXT_PUBLIC_SITE_URL`,
 * stripping trailing slashes and falling back to `https://peakconomics.my.id`.
 * Allows explicit `http://localhost` / `http://127.0.0.1` for local development.
 */
export function getSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return DEFAULT_SITE_URL;
  const cleaned = raw.replace(/\/+$/, '');
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'https:') {
      return `${parsed.protocol}//${parsed.host}`;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch {
    // Fall back to canonical production URL
  }
  return DEFAULT_SITE_URL;
}

/** Returns the bare display hostname (e.g. `peakconomics.my.id`). */
export function getSiteHostname(): string {
  try {
    return new URL(getSiteUrl()).hostname;
  } catch {
    return 'peakconomics.my.id';
  }
}

/**
 * Builds an absolute OAuth / redirect URL.
 * Uses `window.location.origin` in the browser so localhost stays on localhost
 * and production stays on `https://peakconomics.my.id`; falls back to `getSiteUrl()` on SSR.
 */
export function getAuthRedirectUrl(path = '/'): string {
  const trimmed = path.trim();
  const safePath =
    trimmed.startsWith('/') && !trimmed.startsWith('//')
      ? trimmed
      : '/';
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin.replace(/\/+$/, '')}${safePath}`;
  }
  return `${getSiteUrl()}${safePath}`;
}

export type SocialPlatform = 'instagram' | 'discord' | 'email';

export interface SocialLinkItem {
  id: SocialPlatform;
  name: string;
  handle: string;
  href: string;
  descriptionId: string;
  descriptionEn: string;
}

export const SITE_CONFIG = {
  name: 'Peakconomics',
  taglineId: 'Platform Pemecahan Masalah Ekonomi',
  taglineEn: 'Economics Problem Solving Platform',
  socials: [
    {
      id: 'instagram',
      name: 'Instagram',
      handle: '@peakconomics',
      href: 'https://instagram.com/peakconomics',
      descriptionId: 'Jadwal kontes, soal harian, dan ringkasan konsep ekonomi.',
      descriptionEn: 'Contest schedules, daily drills, and economics study notes.',
    },
    {
      id: 'discord',
      name: 'Discord',
      handle: 'Peakconomics Community',
      href: 'https://discord.gg/7PJt95MucM',
      descriptionId: 'Diskusi pembahasan soal, tantangan harian Peak Trillion, dan komunitas setter.',
      descriptionEn: 'Problem discussions, Peak Trillion daily trivia, and setter community.',
    },
    {
      id: 'email',
      name: 'Email',
      handle: 'peakconomics@gmail.com',
      href: 'mailto:peakconomics@gmail.com',
      descriptionId: 'Kolaborasi sekolah, kemitraan kontes, dan dukungan teknis.',
      descriptionEn: 'School partnerships, contest collaborations, and support.',
    },
  ] as SocialLinkItem[],
} as const;
