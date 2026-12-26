'use client';

import React from 'react';
import type { AppLocale } from '@/lib/localize';

export interface LangFallbackBadgeProps {
  isFallback: boolean;
  sourceLang: AppLocale | null;
  uiLang: AppLocale;
  className?: string;
}

/**
 * Quiet editorial micro-badge displayed strictly when a fallback language title
 * (e.g. `EN` while viewing in `ID` mode, or `ID` while viewing in `EN` mode) is shown.
 */
export function LangFallbackBadge({
  isFallback,
  sourceLang,
  uiLang,
  className = '',
}: LangFallbackBadgeProps) {
  if (!isFallback || !sourceLang) return null;

  const tooltip =
    sourceLang === 'en'
      ? uiLang === 'id'
        ? 'Judul Bahasa Inggris ditampilkan'
        : 'English title shown'
      : uiLang === 'id'
        ? 'Judul Bahasa Indonesia ditampilkan'
        : 'Indonesian title shown';

  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-1.5 py-0.5 text-[10px] font-medium uppercase leading-none tracking-wide text-[var(--text-muted)] ${className}`}
      title={tooltip}
      aria-label={tooltip}
    >
      {sourceLang.toUpperCase()}
    </span>
  );
}
