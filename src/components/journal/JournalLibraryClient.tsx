'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bookmark, Check, Search } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchWithSWR } from '@/lib/client-cache';
import { domainLabel, t, type TranslationKey } from '@/lib/i18n/dictionary';
import { resolveLocalizedField } from '@/lib/localize';
import {
  READABLE_DOMAINS,
  READABLES_ADMIN_CATALOG_CACHE_KEY,
  READABLES_CACHE_TTL_MS,
  READABLES_CATALOG_CACHE_KEY,
  type ReadableContentType,
  type ReadableDomain,
  type ReadableListItem,
} from '@/lib/readables';
import { getReadState, toggleBookmark, type ReadState } from '@/lib/read-storage';
import { JournalTabs } from '@/components/journal/JournalTabs';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import {
  Pagination,
  readStoredPageSize,
  writeStoredPageSize,
} from '@/components/ui/Pagination';

const JOURNAL_PAGE_SIZE_KEY = 'peakconomics:journal:pageSize';
const JOURNAL_PAGE_SIZE_OPTIONS = [12, 24, 36];

function typeBadgeKey(ct: ReadableContentType): TranslationKey {
  if (ct === 'pdf') return 'journal_badge_pdf';
  if (ct === 'guide') return 'journal_badge_guide';
  return 'journal_badge_article';
}

export function JournalLibrarySkeleton() {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-12 pt-6 sm:px-6 lg:px-8" aria-busy="true">
      <JournalTabs />
      <div className="mt-6 h-8 w-44 rounded-[2px] bg-[var(--surface-recessed)]" />
      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div
            key={i}
            className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5"
          >
            <div className="h-3 w-36 rounded-[2px] bg-[var(--surface-recessed)]" />
            <div className="mt-3 h-5 w-full rounded-[2px] bg-[var(--surface-recessed)]" />
            <div className="mt-1.5 h-5 w-3/4 rounded-[2px] bg-[var(--surface-recessed)]" />
            <div className="mt-4 h-3 w-full rounded-[2px] bg-[var(--surface-recessed)]" />
            <div className="mt-1.5 h-3 w-5/6 rounded-[2px] bg-[var(--surface-recessed)]" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function JournalLibraryClient() {
  const { isAdmin, uiLang } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [items, setItems] = useState<ReadableListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [readState, setReadState] = useState<ReadState>({
    bookmarks: [],
    readSlugs: [],
    scrollBySlug: {},
  });

  const [query, setQuery] = useState('');
  const [domainFilter, setDomainFilter] = useState<ReadableDomain | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<ReadableContentType | 'all'>('all');
  const [savedOnly, setSavedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'newest' | 'shortest'>('newest');
  const [pageSize, setPageSize] = useState<number>(12);

  const listTopRef = useRef<HTMLDivElement>(null);

  const rawPage = Number.parseInt(searchParams.get('page') ?? '1', 10);
  const currentPage = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;

  useEffect(() => {
    setReadState(getReadState());
    setPageSize(readStoredPageSize(JOURNAL_PAGE_SIZE_KEY, JOURNAL_PAGE_SIZE_OPTIONS, 12));
  }, []);

  const cacheKey = isAdmin ? READABLES_ADMIN_CATALOG_CACHE_KEY : READABLES_CATALOG_CACHE_KEY;

  useEffect(() => {
    let active = true;
    setLoading(true);

    fetchWithSWR<{ items?: ReadableListItem[] }>(
      cacheKey,
      async () => {
        const res = await fetch('/api/readables');
        if (!res.ok) return { items: [] };
        return (await res.json()) as { items?: ReadableListItem[] };
      },
      {
        ttlMs: READABLES_CACHE_TTL_MS,
        onUpdate: (fresh) => {
          if (active && Array.isArray(fresh.items)) {
            setItems(fresh.items);
          }
        },
      }
    )
      .then(({ data }) => {
        if (active) {
          setItems(Array.isArray(data?.items) ? data.items : []);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setItems([]);
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [cacheKey]);

  const updateUrlPage = useCallback(
    (nextPage: number, shouldScroll = false) => {
      const params = new URLSearchParams(searchParams.toString());
      if (nextPage <= 1) {
        params.delete('page');
      } else {
        params.set('page', String(nextPage));
      }
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });

      if (shouldScroll && listTopRef.current) {
        const reduced =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        listTopRef.current.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      }
    },
    [pathname, router, searchParams]
  );

  const bookmarkSet = useMemo(() => new Set(readState.bookmarks), [readState.bookmarks]);
  const readSet = useMemo(() => new Set(readState.readSlugs), [readState.readSlugs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items.filter((item) => {
      if (domainFilter !== 'all' && item.domain !== domainFilter) return false;
      if (typeFilter !== 'all' && item.content_type !== typeFilter) return false;
      if (savedOnly && !bookmarkSet.has(item.slug)) return false;
      if (q) {
        const hay = [
          item.title_id,
          item.title_en,
          item.excerpt_id,
          item.excerpt_en,
          item.source_label ?? '',
          item.author_display ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'shortest') {
      return [...list].sort((a, b) => a.reading_minutes - b.reading_minutes);
    }

    return [...list].sort((a, b) => {
      if (a.is_featured !== b.is_featured) return a.is_featured ? -1 : 1;
      return Date.parse(b.published_at) - Date.parse(a.published_at);
    });
  }, [items, domainFilter, typeFilter, savedOnly, bookmarkSet, query, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const clampedPage = Math.min(currentPage, totalPages);

  useEffect(() => {
    if (!loading && currentPage > totalPages) {
      updateUrlPage(totalPages, false);
    }
  }, [loading, currentPage, totalPages, updateUrlPage]);

  const pageItems = useMemo(() => {
    const start = (clampedPage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, clampedPage, pageSize]);

  const hasActiveFilters =
    query.trim().length > 0 ||
    domainFilter !== 'all' ||
    typeFilter !== 'all' ||
    savedOnly ||
    sortBy !== 'newest';

  const resetFilters = () => {
    setQuery('');
    setDomainFilter('all');
    setTypeFilter('all');
    setSavedOnly(false);
    setSortBy('newest');
    if (currentPage !== 1) updateUrlPage(1, false);
  };

  const handleToggleBookmark = (slug: string) => {
    setReadState(toggleBookmark(slug));
  };

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-12 pt-6 sm:px-6 lg:px-8">
      <JournalTabs />

      {/* Header Row */}
      <div className="mt-6 flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-serif text-2xl font-medium tracking-tight text-[var(--text-primary)] sm:text-3xl">
            {t(uiLang, 'journal_title')}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            {t(uiLang, 'journal_subtitle')}
          </p>
        </div>

        {isAdmin && (
          <Link
            href="/journal/new"
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-[2px] bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-[#0C0F0D] transition-opacity hover:opacity-90"
          >
            {t(uiLang, 'journal_publish_btn')}
          </Link>
        )}
      </div>

      {/* Filter Toolbar (100% Client-Side, Zero Extra Queries) */}
      <div
        ref={listTopRef}
        className="mt-5 scroll-mt-[calc(var(--navbar-height)+1rem)] space-y-3"
      >
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          {/* Search Input */}
          <div className="relative flex-1 lg:max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (currentPage !== 1) updateUrlPage(1, false);
              }}
              placeholder={t(uiLang, 'journal_search_placeholder')}
              aria-label={t(uiLang, 'journal_search_placeholder')}
              className="input pl-9 text-xs"
            />
          </div>

          {/* Domain, Saved & Sort Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={domainFilter}
              onChange={(e) => {
                setDomainFilter(e.target.value as ReadableDomain | 'all');
                if (currentPage !== 1) updateUrlPage(1, false);
              }}
              aria-label={t(uiLang, 'journal_field_domain')}
              className="input min-h-[38px] w-auto py-1.5 text-xs"
            >
              <option value="all">{t(uiLang, 'journal_all_domains')}</option>
              {READABLE_DOMAINS.map((dom) => (
                <option key={dom} value={dom}>
                  {domainLabel(uiLang, dom)}
                </option>
              ))}
            </select>

            <button
              type="button"
              aria-pressed={savedOnly}
              onClick={() => {
                setSavedOnly((v) => !v);
                if (currentPage !== 1) updateUrlPage(1, false);
              }}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[2px] border px-3 py-1.5 text-xs font-medium transition-colors ${
                savedOnly
                  ? 'border-[var(--accent-primary)] bg-[var(--surface-recessed)] text-[var(--accent-primary)]'
                  : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Bookmark
                className="h-3.5 w-3.5 shrink-0"
                strokeWidth={1.75}
                fill={savedOnly ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
              <span>{t(uiLang, 'journal_saved_only')}</span>
              {readState.bookmarks.length > 0 && (
                <span className="mono tabular-nums text-[10px] opacity-80">
                  ({readState.bookmarks.length})
                </span>
              )}
            </button>

            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as 'newest' | 'shortest');
                if (currentPage !== 1) updateUrlPage(1, false);
              }}
              aria-label="Sort"
              className="input min-h-[38px] w-auto py-1.5 text-xs"
            >
              <option value="newest">{t(uiLang, 'journal_sort_newest')}</option>
              <option value="shortest">{t(uiLang, 'journal_sort_shortest')}</option>
            </select>
          </div>
        </div>

        {/* Type Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', 'journal_type_all'],
              ['article', 'journal_type_article'],
              ['guide', 'journal_type_guide'],
              ['pdf', 'journal_type_pdf'],
            ] as const
          ).map(([val, labelKey]) => {
            const active = typeFilter === val;
            return (
              <button
                key={val}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setTypeFilter(val);
                  if (currentPage !== 1) updateUrlPage(1, false);
                }}
                className={`inline-flex min-h-[34px] items-center rounded-[2px] border px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[var(--accent-forest)] bg-[var(--accent-forest)] text-[#FBF9F4] dark:border-[var(--accent-primary)] dark:bg-[var(--accent-primary)] dark:text-[#0C0F0D]'
                    : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t(uiLang, labelKey)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Results Grid */}
      <div className="mt-6">
        {loading && items.length === 0 ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
            {Array.from({ length: 6 }, (_, i) => (
              <div
                key={i}
                className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5"
              >
                <div className="h-3 w-36 rounded-[2px] bg-[var(--surface-recessed)]" />
                <div className="mt-3 h-5 w-full rounded-[2px] bg-[var(--surface-recessed)]" />
                <div className="mt-1.5 h-5 w-3/4 rounded-[2px] bg-[var(--surface-recessed)]" />
                <div className="mt-4 h-3 w-full rounded-[2px] bg-[var(--surface-recessed)]" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-5 py-8">
            <p className="text-sm text-[var(--text-muted)]">
              {hasActiveFilters
                ? t(uiLang, 'journal_empty_filtered')
                : t(uiLang, 'journal_empty_catalog')}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex min-h-[36px] items-center rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)]"
              >
                {t(uiLang, 'reset_filters')}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {pageItems.map((item) => {
                const titleInfo = resolveLocalizedField(
                  uiLang === 'id' ? item.title_id : item.title_en,
                  uiLang === 'id' ? item.title_en : item.title_id,
                  item.slug,
                  { primaryLang: uiLang }
                );
                const excerptInfo = resolveLocalizedField(
                  uiLang === 'id' ? item.excerpt_id : item.excerpt_en,
                  uiLang === 'id' ? item.excerpt_en : item.excerpt_id,
                  '',
                  { primaryLang: uiLang }
                );
                const isSaved = bookmarkSet.has(item.slug);
                const isRead = readSet.has(item.slug);
                const metaLength =
                  item.content_type === 'pdf' && item.file_meta
                    ? item.file_meta
                    : `${item.reading_minutes} ${t(uiLang, 'journal_min_read')}`;

                return (
                  <article
                    key={item.id}
                    className="flex flex-col justify-between rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5 transition-colors hover:border-[var(--accent-primary)]/70"
                  >
                    <div>
                      {/* Top Meta Row */}
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className="mono rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-1.5 py-0.5 font-semibold uppercase tracking-[0.08em] text-[var(--accent-primary)]">
                          {t(uiLang, typeBadgeKey(item.content_type))}
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {domainLabel(uiLang, item.domain)}
                        </span>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span className="mono tabular-nums text-[11px] text-[var(--text-muted)]">
                          {metaLength}
                        </span>
                        {isAdmin && !item.is_published && (
                          <span className="rounded-[2px] border border-[#7D2E35]/40 bg-[#7D2E35]/10 px-1.5 py-0.5 font-semibold uppercase tracking-[0.08em] text-[#7D2E35] dark:border-[#D4747C]/40 dark:text-[#D4747C]">
                            {t(uiLang, 'journal_badge_draft')}
                          </span>
                        )}
                        {isRead && (
                          <span className="inline-flex items-center gap-0.5 rounded-[2px] border border-[#1F3B2C]/35 bg-[#1F3B2C]/10 px-1.5 py-0.5 font-semibold uppercase tracking-[0.08em] text-[#1F3B2C] dark:border-[#8EB297]/35 dark:bg-[#3D5A45]/25 dark:text-[#8EB297]">
                            <Check className="h-2.5 w-2.5" strokeWidth={2.2} aria-hidden="true" />
                            <span>{t(uiLang, 'journal_badge_read')}</span>
                          </span>
                        )}
                      </div>

                      {/* Merriweather Headline */}
                      <div className="mt-2.5 flex items-start gap-1.5">
                        <Link
                          href={`/journal/${item.slug}`}
                          className="min-w-0 flex-1 font-serif text-lg font-medium leading-snug text-[var(--text-primary)] transition-colors hover:text-[var(--accent-primary)] line-clamp-2"
                        >
                          {titleInfo.text}
                        </Link>
                        <LangFallbackBadge
                          isFallback={titleInfo.isFallback}
                          sourceLang={titleInfo.sourceLang}
                          uiLang={uiLang}
                          className="mt-1"
                        />
                      </div>

                      {/* 2-Line Excerpt */}
                      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[var(--text-muted)]">
                        {excerptInfo.text}
                      </p>
                    </div>

                    {/* Bottom Row: Source/Author + Local Bookmark Toggle */}
                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
                      <span className="min-w-0 truncate text-xs text-[var(--text-muted)]">
                        {item.source_label || item.author_display || 'Peakconomics'}
                      </span>

                      <button
                        type="button"
                        aria-pressed={isSaved}
                        aria-label={
                          isSaved ? t(uiLang, 'journal_bookmark_saved') : t(uiLang, 'journal_bookmark_add')
                        }
                        title={
                          isSaved ? t(uiLang, 'journal_bookmark_saved') : t(uiLang, 'journal_bookmark_add')
                        }
                        onClick={() => handleToggleBookmark(item.slug)}
                        className={`inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-[2px] border transition-colors ${
                          isSaved
                            ? 'border-[var(--accent-primary)] bg-[var(--surface-recessed)] text-[var(--accent-primary)]'
                            : 'border-transparent text-[var(--text-muted)] hover:border-[var(--border-hairline)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Bookmark
                          className="h-3.5 w-3.5"
                          strokeWidth={1.75}
                          fill={isSaved ? 'currentColor' : 'none'}
                        />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="mt-6">
              <Pagination
                currentPage={clampedPage}
                totalItems={filtered.length}
                pageSize={pageSize}
                pageSizeOptions={JOURNAL_PAGE_SIZE_OPTIONS}
                itemLabel={{ en: 'reads', id: 'bacaan' }}
                locale={uiLang}
                onPageChange={(nextPage) => updateUrlPage(nextPage, true)}
                onPageSizeChange={(nextSize) => {
                  setPageSize(nextSize);
                  writeStoredPageSize(JOURNAL_PAGE_SIZE_KEY, nextSize);
                  updateUrlPage(1, false);
                }}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
