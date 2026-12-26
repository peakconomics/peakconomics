'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  Pencil,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchWithSWR } from '@/lib/client-cache';
import { formatDate } from '@/lib/data';
import { domainLabel, t, type TranslationKey } from '@/lib/i18n/dictionary';
import { resolveLocalizedField, resolveLocalizedTitle } from '@/lib/localize';
import { archiveFormatLabel } from '@/lib/osn-formats';
import {
  extractTocHeadings,
  validateDiagramConfigSafe,
  type ReadableContentType,
  type ReadableDetail,
} from '@/lib/readables';
import type { RelatedPublicProblem } from '@/lib/readables-server';
import type { CatalogProblemSummary } from '@/app/api/problems/catalog/route';
import {
  getOfflineReadable,
  getReadState,
  putOfflineReadable,
  readScrollPosition,
  saveScrollPosition,
  toggleBookmark,
  toggleMarkedRead,
  type ReadState,
} from '@/lib/read-storage';
import { JournalTabs } from '@/components/journal/JournalTabs';
import { PdfResourceViewer } from '@/components/journal/PdfResourceViewer';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { MarkdownMath } from '@/components/ui/MarkdownMath';

const InteractiveEconDiagram = dynamic(
  () =>
    import('@/components/InteractiveEconDiagram').then(
      (m) => m.InteractiveEconDiagram
    ),
  {
    ssr: false,
    loading: () => (
      <div className="my-6 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-6 text-xs text-[var(--text-muted)]">
        Loading interactive diagram...
      </div>
    ),
  }
);

function typeBadgeKey(ct: ReadableContentType): TranslationKey {
  if (ct === 'pdf') return 'journal_badge_pdf';
  if (ct === 'guide') return 'journal_badge_guide';
  return 'journal_badge_article';
}

interface JournalReaderClientProps {
  initialReadable: ReadableDetail;
  initialRelatedProblems: RelatedPublicProblem[];
}

export function JournalReaderClient({
  initialReadable,
  initialRelatedProblems,
}: JournalReaderClientProps) {
  const { isAdmin, uiLang } = useAuth();
  const [readable, setReadable] = useState<ReadableDetail>(initialReadable);
  const [relatedProblems, setRelatedProblems] = useState<RelatedPublicProblem[]>(
    initialRelatedProblems
  );
  const [readState, setReadState] = useState<ReadState>({
    bookmarks: [],
    readSlugs: [],
    scrollBySlug: {},
  });
  const [cachedOffline, setCachedOffline] = useState(false);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);

  const progressBarRef = useRef<HTMLDivElement>(null);
  const restoredScrollRef = useRef(false);

  const isPdf = readable.content_type === 'pdf';

  const effectiveTitleInfo = resolveLocalizedField(
    uiLang === 'id' ? readable.title_id : readable.title_en,
    uiLang === 'id' ? readable.title_en : readable.title_id,
    readable.slug,
    { primaryLang: uiLang }
  );
  const effectiveTitle = effectiveTitleInfo.text;

  const effectiveBody =
    uiLang === 'id'
      ? readable.body_id?.trim() || readable.body_en?.trim() || ''
      : readable.body_en?.trim() || readable.body_id?.trim() || '';

  const tocHeadings = useMemo(
    () => (isPdf ? [] : extractTocHeadings(effectiveBody)),
    [isPdf, effectiveBody]
  );

  const validDiagramConfig = useMemo(
    () => (isPdf ? null : validateDiagramConfigSafe(readable.diagram_config)),
    [isPdf, readable.diagram_config]
  );

  // Sync localStorage reading state & LRU offline cache (zero DB writes)
  useEffect(() => {
    setReadState(getReadState());

    if (initialReadable.is_published) {
      const existing = getOfflineReadable<ReadableDetail>(initialReadable.slug);
      if (existing && existing.updatedAt === initialReadable.updated_at && existing.data) {
        setReadable(existing.data);
      } else {
        setReadable(initialReadable);
      }
      putOfflineReadable(
        initialReadable.slug,
        initialReadable.updated_at,
        initialReadable
      );
      setCachedOffline(true);
    } else {
      setReadable(initialReadable);
      setCachedOffline(false);
    }
  }, [initialReadable]);

  // Fallback resolution of related_problem_codes from already-cached public catalog if server returned empty
  useEffect(() => {
    if (
      initialRelatedProblems.length > 0 ||
      readable.related_problem_codes.length === 0
    ) {
      return;
    }
    let active = true;
    const wanted = readable.related_problem_codes
      .map((c) => c.trim().toUpperCase())
      .filter((c) => c.length > 0 && !c.startsWith('CNT-'))
      .slice(0, 3);
    if (wanted.length === 0) return;

    fetchWithSWR<{ items?: CatalogProblemSummary[] }>(
      'problems:catalog',
      async () => {
        const res = await fetch('/api/problems/catalog');
        if (!res.ok) return { items: [] };
        return (await res.json()) as { items?: CatalogProblemSummary[] };
      },
      { ttlMs: 300_000 }
    )
      .then(({ data }) => {
        if (!active || !Array.isArray(data?.items)) return;
        const byCode = new Map<string, CatalogProblemSummary>();
        for (const item of data.items) {
          const upper = item.code.trim().toUpperCase();
          if (!upper || upper.startsWith('CNT-')) continue;
          byCode.set(upper, item);
        }
        const matched: RelatedPublicProblem[] = wanted
          .map((code) => byCode.get(code))
          .filter((p): p is CatalogProblemSummary => Boolean(p))
          .map((p) => ({
            id: p.id,
            code: p.code,
            title_id: p.title_id || p.title_en || p.code,
            title_en: p.title_en || p.title_id || p.code,
            domain: p.domain,
            format: p.format,
            question_format: p.question_format ?? null,
            rating: p.rating,
            is_official: p.is_official,
          }));
        if (matched.length > 0) {
          setRelatedProblems(matched);
        }
      })
      .catch(() => {
        // omit section cleanly on error
      });

    return () => {
      active = false;
    };
  }, [initialRelatedProblems.length, readable.related_problem_codes]);

  // Scroll restoration (once on mount for articles/guides) + rAF progress bar + throttled scroll save
  useEffect(() => {
    if (isPdf || typeof window === 'undefined') return;

    if (!restoredScrollRef.current) {
      restoredScrollRef.current = true;
      const savedY = readScrollPosition(readable.slug);
      const docHeight = document.documentElement.scrollHeight;
      if (savedY >= 200 && savedY <= docHeight - 200) {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: savedY, behavior: 'auto' });
        });
      }
    }

    let rafId: number | null = null;
    let lastSavedAt = 0;

    const updateProgress = () => {
      rafId = null;
      const scrollTop = window.scrollY;
      const maxScroll = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight
      );
      const ratio = Math.min(1, Math.max(0, scrollTop / maxScroll));
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${ratio})`;
      }

      const now = Date.now();
      if (now - lastSavedAt >= 450) {
        lastSavedAt = now;
        saveScrollPosition(readable.slug, scrollTop);
      }
    };

    const onScroll = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(updateProgress);
      }
    };

    updateProgress();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      saveScrollPosition(readable.slug, window.scrollY);
    };
  }, [isPdf, readable.slug]);

  // Sticky TOC active heading highlight via IntersectionObserver
  useEffect(() => {
    if (isPdf || tocHeadings.length < 2 || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const elements = tocHeadings
      .map((h) => document.getElementById(h.id))
      .filter((el): el is HTMLElement => Boolean(el));

    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0 && visible[0].target.id) {
          setActiveHeadingId(visible[0].target.id);
        }
      },
      {
        rootMargin: '-96px 0px -65% 0px',
        threshold: 0,
      }
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [isPdf, tocHeadings]);

  const isBookmarked = readState.bookmarks.includes(readable.slug);
  const isMarkedRead = readState.readSlugs.includes(readable.slug);
  const showDesktopToc = !isPdf && tocHeadings.length >= 2;
  const showMobileToc = !isPdf && tocHeadings.length >= 3;

  const relatedGridClass =
    relatedProblems.length === 1
      ? 'grid grid-cols-1 max-w-md gap-3'
      : relatedProblems.length === 2
        ? 'grid grid-cols-1 gap-3 sm:grid-cols-2'
        : 'grid grid-cols-1 gap-3 sm:grid-cols-3';

  return (
    <>
      {/* Top 2px Reading Progress Bar (Articles & Guides Only) */}
      {!isPdf && (
        <div
          ref={progressBarRef}
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50 h-[2px] w-full origin-left bg-[var(--accent-primary)]"
          style={{ transform: 'scaleX(0)' }}
        />
      )}

      <div className="mx-auto w-full max-w-7xl px-4 pb-16 pt-5 sm:px-6 lg:px-8">
        <JournalTabs className="mb-4" />

        {/* Breadcrumb Row */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-1.5">
            <Link
              href="/journal"
              className="font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--accent-primary)] hover:underline"
            >
              {t(uiLang, 'journal_title')}
            </Link>
            <span>/</span>
            <span>{domainLabel(uiLang, readable.domain)}</span>
            {isAdmin && !readable.is_published && (
              <span className="ml-2 rounded-[2px] border border-[#7D2E35]/40 bg-[#7D2E35]/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#7D2E35] dark:border-[#D4747C]/40 dark:text-[#D4747C]">
                {t(uiLang, 'journal_badge_draft')}
              </span>
            )}
          </div>

          {cachedOffline && (
            <span className="mono text-[10px] uppercase tracking-[0.08em] text-[var(--text-muted)]">
              {t(uiLang, 'journal_offline_badge')}
            </span>
          )}
        </div>

        {/* Main Content Area */}
        {isPdf ? (
          <div className="mx-auto max-w-4xl">
            <PdfResourceViewer readable={readable} uiLang={uiLang} />
          </div>
        ) : (
          <div
            className={
              showDesktopToc
                ? 'grid grid-cols-1 justify-center gap-10 lg:grid-cols-[minmax(0,68ch)_240px]'
                : 'mx-auto max-w-[68ch]'
            }
          >
            {/* Primary Reading Column */}
            <article className="min-w-0">
              <header className="space-y-3 border-b border-[var(--border-hairline)] pb-5">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="mono rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-2 py-0.5 font-semibold uppercase tracking-[0.1em] text-[var(--accent-primary)]">
                    {t(uiLang, typeBadgeKey(readable.content_type))}
                  </span>
                  <span className="font-medium text-[var(--text-muted)]">
                    {domainLabel(uiLang, readable.domain)}
                  </span>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="mono tabular-nums text-[var(--text-muted)]">
                    {readable.reading_minutes} {t(uiLang, 'journal_min_read')}
                  </span>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="mono tabular-nums text-[var(--text-muted)]">
                    {formatDate(readable.published_at, uiLang)}
                  </span>
                </div>

                <h1 className="flex items-start gap-2 font-serif text-2xl font-medium leading-tight tracking-tight text-[var(--text-primary)] sm:text-4xl">
                  <span className="min-w-0 flex-1">{effectiveTitle}</span>
                  <LangFallbackBadge
                    isFallback={effectiveTitleInfo.isFallback}
                    sourceLang={effectiveTitleInfo.sourceLang}
                    uiLang={uiLang}
                    className="mt-1.5"
                  />
                </h1>

                {(readable.author_display || readable.source_label) && (
                  <p className="text-xs text-[var(--text-muted)]">
                    {[readable.author_display, readable.source_label]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </header>

              {/* Mobile Collapsible TOC (>= 3 headings) */}
              {showMobileToc && (
                <details className="mt-5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-3 lg:hidden">
                  <summary className="cursor-pointer font-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                    {t(uiLang, 'journal_toc_title')}
                  </summary>
                  <ul className="mt-2.5 space-y-1.5 border-t border-[var(--border-hairline)] pt-2.5 text-xs">
                    {tocHeadings.map((h) => (
                      <li key={h.id} className={h.level === 3 ? 'pl-3' : ''}>
                        <a
                          href={`#${h.id}`}
                          className="block py-0.5 text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:underline"
                        >
                          {h.text}
                        </a>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {/* Article / Concept Guide Prose (Hardened KaTeX + Tables + Glossary Tooltips) */}
              <div className="mt-6">
                <MarkdownMath
                  content={effectiveBody}
                  enableGlossary
                  enableHeadingAnchors
                  className="text-[16px] leading-[1.75] sm:text-[17px]"
                />
              </div>

              {/* Optional Lazy-Loaded Interactive Economics Curve Simulator */}
              {validDiagramConfig && (
                <div className="my-8">
                  <InteractiveEconDiagram config={validDiagramConfig} />
                </div>
              )}
            </article>

            {/* Desktop Sticky Table of Contents Rail (>= 2 headings) */}
            {showDesktopToc && (
              <aside className="hidden lg:block">
                <nav
                  aria-label={t(uiLang, 'journal_toc_title')}
                  className="sticky top-[calc(var(--navbar-height)+1.5rem)] border-l border-[var(--border-hairline)] pl-4"
                >
                  <p className="font-sans text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                    {t(uiLang, 'journal_toc_title')}
                  </p>
                  <ul className="mt-3 space-y-1.5 text-xs">
                    {tocHeadings.map((h) => {
                      const isActive = activeHeadingId === h.id;
                      return (
                        <li key={h.id} className={h.level === 3 ? 'pl-3' : ''}>
                          <a
                            href={`#${h.id}`}
                            className={`block py-0.5 leading-snug transition-colors ${
                              isActive
                                ? 'font-semibold text-[var(--accent-primary)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {h.text}
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </nav>
              </aside>
            )}
          </div>
        )}

        {/* Bottom Action Bar (100% Client-Side State, Zero DB Writes) */}
        <div
          className={`mt-10 border-t border-[var(--border-hairline)] pt-5 ${
            isPdf ? 'mx-auto max-w-4xl' : 'mx-auto max-w-[68ch]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={isMarkedRead}
                onClick={() => setReadState(toggleMarkedRead(readable.slug))}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[2px] border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  isMarkedRead
                    ? 'border-[#1F3B2C]/50 bg-[#1F3B2C]/10 text-[#1F3B2C] dark:border-[#8EB297]/50 dark:bg-[#3D5A45]/25 dark:text-[#8EB297]'
                    : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]'
                }`}
              >
                <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>
                  {isMarkedRead
                    ? t(uiLang, 'journal_marked_read')
                    : t(uiLang, 'journal_mark_read')}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={isBookmarked}
                onClick={() => setReadState(toggleBookmark(readable.slug))}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[2px] border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  isBookmarked
                    ? 'border-[var(--accent-primary)] bg-[var(--surface-recessed)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]'
                }`}
              >
                <Bookmark
                  className="h-3.5 w-3.5 shrink-0"
                  strokeWidth={1.75}
                  fill={isBookmarked ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
                <span>
                  {isBookmarked
                    ? t(uiLang, 'journal_bookmark_saved')
                    : t(uiLang, 'journal_bookmark_add')}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <Link
                  href={`/journal/${readable.slug}/edit`}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                >
                  <Pencil className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t(uiLang, 'ann_edit')}</span>
                </Link>
              )}

              <Link
                href="/journal"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{t(uiLang, 'journal_back')}</span>
              </Link>
            </div>
          </div>

          {/* Read-to-Practice Section (Strictly Public PKO-/PKC- Problems Only) */}
          {relatedProblems.length > 0 && (
            <section className="mt-10 space-y-3 border-t border-[var(--border-hairline)] pt-6">
              <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                {t(uiLang, 'journal_practice_heading')}
              </h2>

              <div className={relatedGridClass}>
                {relatedProblems.map((p) => {
                  const pTitleInfo = resolveLocalizedTitle(p, uiLang);
                  return (
                    <Link
                      key={p.id}
                      href={`/problems/${encodeURIComponent(p.code)}`}
                      className="group flex flex-col justify-between rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 transition-colors hover:border-[var(--accent-primary)]/70"
                    >
                      <div>
                        <div className="mono flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text-primary)]">
                          <span className="inline-flex items-center gap-1.5">
                            {p.is_official ? (
                              <ShieldCheck
                                className="h-3.5 w-3.5 shrink-0 text-ac"
                                strokeWidth={1.6}
                                aria-label={t(uiLang, 'official_problems')}
                              />
                            ) : (
                              <Users
                                className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                                strokeWidth={1.6}
                                aria-label={t(uiLang, 'community_problems')}
                              />
                            )}
                            <span>{p.code}</span>
                          </span>
                          <LangFallbackBadge
                            isFallback={pTitleInfo.isFallback}
                            sourceLang={pTitleInfo.sourceLang}
                            uiLang={uiLang}
                          />
                        </div>

                        <h3 className="mt-2 line-clamp-2 min-h-[2.5rem] font-serif text-sm font-medium leading-snug text-[var(--text-primary)] group-hover:text-[var(--accent-primary)]">
                          {pTitleInfo.text}
                        </h3>

                        <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                          {domainLabel(uiLang, p.domain)} ·{' '}
                          {archiveFormatLabel(p.format, p.question_format ?? undefined, uiLang)}
                        </p>
                      </div>

                      <div className="mt-3.5 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2 text-xs">
                        <span className="mono tabular-nums font-medium text-[var(--text-muted)]">
                          Rating {p.rating}
                        </span>
                        <span className="inline-flex items-center gap-1 font-medium text-[var(--accent-primary)] group-hover:underline">
                          <span>{t(uiLang, 'solve_cta')}</span>
                          <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
                        </span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
