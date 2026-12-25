'use client';

import React from 'react';
import { t } from '@/lib/i18n/dictionary';

export const PROBLEMS_PAGE_SIZE_STORAGE_KEY = 'peakconomics:problems:pageSize';

export type PageItem = number | 'ellipsis';

/**
 * Deterministic pagination window builder.
 * Always keeps first and last page visible and collapses interior ranges cleanly.
 */
export function getPageItems(currentPage: number, totalPages: number): PageItem[] {
  const safeTotal = Math.max(1, Math.floor(totalPages));
  const safeCurrent = Math.min(Math.max(1, Math.floor(currentPage)), safeTotal);

  if (safeTotal <= 7) {
    return Array.from({ length: safeTotal }, (_, i) => i + 1);
  }
  if (safeCurrent <= 2) {
    return [1, 2, 3, 'ellipsis', safeTotal];
  }
  if (safeCurrent === 3) {
    return [1, 2, 3, 4, 'ellipsis', safeTotal];
  }
  if (safeCurrent === safeTotal - 2) {
    return [1, 'ellipsis', safeTotal - 3, safeTotal - 2, safeTotal - 1, safeTotal];
  }
  if (safeCurrent >= safeTotal - 1) {
    return [1, 'ellipsis', safeTotal - 2, safeTotal - 1, safeTotal];
  }
  return [1, 'ellipsis', safeCurrent - 1, safeCurrent, safeCurrent + 1, 'ellipsis', safeTotal];
}

/**
 * Hydration-safe localStorage reader for persisted page size.
 * Must be called inside `useEffect` (never during SSR initial render).
 */
export function readStoredPageSize(
  storageKey: string,
  allowedSizes: readonly number[],
  fallback: number
): number {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    const num = typeof parsed === 'number' ? parsed : Number(parsed);
    if (Number.isInteger(num) && allowedSizes.includes(num)) {
      return num;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/** Hydration-safe localStorage writer for persisted page size. */
export function writeStoredPageSize(storageKey: string, size: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(size));
  } catch {
    // Ignore storage quota or private-browsing failures
  }
}

export interface PaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: { id: string; en: string };
  locale: 'id' | 'en';
  className?: string;
}

const DEFAULT_PAGE_SIZE_OPTIONS = [15, 25, 50];
const DEFAULT_ITEM_LABEL = { en: 'problems', id: 'soal' };

export function Pagination({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  itemLabel = DEFAULT_ITEM_LABEL,
  locale,
  className = '',
}: PaginationProps) {
  const safeTotal = Math.max(0, Math.floor(totalItems));
  const safeSize = Math.max(1, Math.floor(pageSize));
  const totalPages = safeTotal === 0 ? 1 : Math.ceil(safeTotal / safeSize);
  const safePage = Math.min(Math.max(1, Math.floor(currentPage)), totalPages);

  const start = safeTotal === 0 ? 0 : (safePage - 1) * safeSize + 1;
  const end = safeTotal === 0 ? 0 : Math.min(safePage * safeSize, safeTotal);

  const label = locale === 'id' ? itemLabel.id : itemLabel.en;
  const summaryText =
    safeTotal === 0
      ? locale === 'id'
        ? `Menampilkan 0 dari 0 ${label}`
        : `Showing 0 of 0 ${label}`
      : locale === 'id'
        ? `Menampilkan ${start}-${end} dari ${safeTotal} ${label}`
        : `Showing ${start}-${end} of ${safeTotal} ${label}`;

  const minOption = pageSizeOptions.length > 0 ? Math.min(...pageSizeOptions) : safeSize;
  const showSizeSelector = Boolean(onPageSizeChange) && safeTotal > minOption;
  const pageItems = getPageItems(safePage, totalPages);

  return (
    <div
      className={`flex flex-col gap-3 border-t border-[var(--border-hairline)] pt-4 sm:flex-row sm:items-center sm:justify-between ${className}`}
    >
      {/* Left side: item count summary + anti-trap page-size selector */}
      <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
        <span className="mono tabular-nums">{summaryText}</span>

        {showSizeSelector && onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5">
            <span className="sr-only">{t(locale, 'pagination_per_page')}</span>
            <select
              value={safeSize}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (Number.isInteger(next) && next > 0) {
                  onPageSizeChange(next);
                }
              }}
              aria-label={t(locale, 'pagination_per_page')}
              className="mono tabular-nums min-h-[36px] rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1 text-xs text-[var(--text-primary)] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)]"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt} {t(locale, 'pagination_per_page')}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* Right side: numbered pagination controls (only when totalPages > 1) */}
      {totalPages > 1 && (
        <nav
          aria-label={t(locale, 'pagination_aria')}
          className="flex flex-wrap items-center gap-1"
        >
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-recessed)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[36px] sm:min-w-[36px]"
          >
            {t(locale, 'pagination_prev')}
          </button>

          {pageItems.map((item, idx) => {
            if (item === 'ellipsis') {
              return (
                <span
                  key={`ellipsis-${idx}`}
                  aria-hidden="true"
                  className="mono inline-flex min-h-[44px] min-w-[32px] select-none items-center justify-center px-1 text-xs text-[var(--text-muted)] sm:min-h-[36px]"
                >
                  ...
                </span>
              );
            }
            const isActive = item === safePage;
            return (
              <button
                key={`page-${item}`}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  if (!isActive) onPageChange(item);
                }}
                className={`mono tabular-nums inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[2px] border px-2 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)] sm:min-h-[36px] sm:min-w-[36px] ${
                  isActive
                    ? 'border-[var(--accent-forest)] bg-[var(--accent-forest)] font-semibold text-[#FBF9F4] dark:border-[var(--accent-primary)] dark:bg-[var(--accent-primary)] dark:text-[#0C0F0D]'
                    : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:bg-[var(--surface-recessed)]'
                }`}
              >
                {item}
              </button>
            );
          })}

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-recessed)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[36px] sm:min-w-[36px]"
          >
            {t(locale, 'pagination_next')}
          </button>
        </nav>
      )}
    </div>
  );
}

export default Pagination;
