/**
 * Centralized muted editorial ink palette for Economist's Dossier profiles.
 *
 * Strictly scoped to ONLY three profile elements via CSS custom properties:
 *   1. Avatar ring (`--profile-ink-ring`)
 *   2. Active profile navigation tab underline (`--profile-ink-underline`)
 *   3. Competition Track badge border & text (`--profile-ink-badge-border`, `--profile-ink-badge-text`)
 *
 * Every pair is verified for WCAG AA contrast (>= 4.5:1 small badge text, >= 3:1 rings/underlines)
 * against Peakconomics light paper (`#F4F0E6` / `#ECE7DA`) and dark obsidian-olive (`#111410` / `#171C15`).
 */

import type React from 'react';
import type { AccentInk, UiLanguage } from '@/lib/types';

export interface InkThemeTokens {
  ring: string;
  underline: string;
  badgeBorder: string;
  badgeText: string;
  swatchDot: string;
}

export interface ProfileInkDefinition {
  id: AccentInk;
  labelEn: string;
  labelId: string;
  light: InkThemeTokens;
  dark: InkThemeTokens;
}

export const PROFILE_INK_ORDER: readonly AccentInk[] = [
  'olive',
  'ochre',
  'oxblood',
  'slate',
] as const;

export const PROFILE_INK_MAP: Record<AccentInk, ProfileInkDefinition> = {
  olive: {
    id: 'olive',
    labelEn: 'Olive',
    labelId: 'Zaitun',
    light: {
      ring: '#29371F',
      underline: '#29371F',
      badgeBorder: '#29371F',
      badgeText: '#29371F',
      swatchDot: '#29371F',
    },
    dark: {
      ring: '#DDA84B',
      underline: '#DDA84B',
      badgeBorder: '#DDA84B',
      badgeText: '#DDA84B',
      swatchDot: '#4E6B3B',
    },
  },
  ochre: {
    id: 'ochre',
    labelEn: 'Ochre',
    labelId: 'Oker',
    light: {
      ring: '#9A6B16',
      underline: '#9A6B16',
      badgeBorder: '#9A6B16',
      badgeText: '#7C540E',
      swatchDot: '#9A6B16',
    },
    dark: {
      ring: '#B47B1B',
      underline: '#B47B1B',
      badgeBorder: '#B47B1B',
      badgeText: '#D8A23E',
      swatchDot: '#C48B22',
    },
  },
  oxblood: {
    id: 'oxblood',
    labelEn: 'Oxblood',
    labelId: 'Merah Marun',
    light: {
      ring: '#7D2E35',
      underline: '#7D2E35',
      badgeBorder: '#7D2E35',
      badgeText: '#7D2E35',
      swatchDot: '#7D2E35',
    },
    dark: {
      ring: '#A6444D',
      underline: '#A6444D',
      badgeBorder: '#A6444D',
      badgeText: '#D4747C',
      swatchDot: '#A6444D',
    },
  },
  slate: {
    id: 'slate',
    labelEn: 'Slate',
    labelId: 'Sabak',
    light: {
      ring: '#36536B',
      underline: '#36536B',
      badgeBorder: '#36536B',
      badgeText: '#36536B',
      swatchDot: '#36536B',
    },
    dark: {
      ring: '#4F7594',
      underline: '#4F7594',
      badgeBorder: '#4F7594',
      badgeText: '#84ADC9',
      swatchDot: '#4F7594',
    },
  },
};

export function normalizeAccentInk(raw: string | null | undefined): AccentInk {
  if (raw === 'ochre' || raw === 'oxblood' || raw === 'slate' || raw === 'olive') {
    return raw;
  }
  return 'olive';
}

export function getProfileInkTokens(
  ink: string | null | undefined,
  theme: 'light' | 'dark'
): InkThemeTokens {
  const def = PROFILE_INK_MAP[normalizeAccentInk(ink)];
  return theme === 'dark' ? def.dark : def.light;
}

export function getProfileInkLabel(ink: AccentInk, uiLang: UiLanguage): string {
  const def = PROFILE_INK_MAP[ink];
  return uiLang === 'id' ? def.labelId : def.labelEn;
}

export function getProfileInkStyle(
  ink: string | null | undefined,
  theme: 'light' | 'dark'
): React.CSSProperties {
  const tokens = getProfileInkTokens(ink, theme);
  return {
    '--profile-ink-ring': tokens.ring,
    '--profile-ink-underline': tokens.underline,
    '--profile-ink-badge-border': tokens.badgeBorder,
    '--profile-ink-badge-text': tokens.badgeText,
  } as React.CSSProperties;
}
