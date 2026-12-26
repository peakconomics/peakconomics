'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchWithSWR } from '@/lib/client-cache';
import { formatDate } from '@/lib/data';
import { domainLabel, pick, t } from '@/lib/i18n/dictionary';
import { resolveLocalizedTitle } from '@/lib/localize';
import { archiveFormatLabel } from '@/lib/osn-formats';
import { formatMilestoneText } from '@/lib/profile-utils';
import type {
  ProblemFormat,
  ProfileAuthoredItem,
  ProfileMilestoneItem,
  ProfileSolvedItem,
  QuestionFormat,
  UiLanguage,
} from '@/lib/types';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { EmptyState, ErrorNote } from '@/components/ui/Primitives';

const PAGE_SIZE = 20;
const AUTHORED_TTL_MS = 180_000;
const SOLVED_TTL_MS = 180_000;
const MILESTONES_TTL_MS = 300_000;

type AuthoredSort = 'newest' | 'rating' | 'solved';

interface AuthoredTabProps {
  supabase: SupabaseClient | null;
  profileId: string;
  uiLang: UiLanguage;
}

export function ProfileAuthoredTab({ supabase, profileId, uiLang }: AuthoredTabProps) {
  const [sort, setSort] = useState<AuthoredSort>('newest');
  const [pages, setPages] = useState<ProfileAuthoredItem[][]>([]);
  const [pageIdx, setPageIdx] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sortOptions: EditorialSelectOption<AuthoredSort>[] = useMemo(
    () => [
      { value: 'newest', label: pick(uiLang, 'Terbaru', 'Newest') },
      { value: 'rating', label: pick(uiLang, 'Rating Kesulitan', 'Difficulty Rating') },
      { value: 'solved', label: pick(uiLang, 'Paling Banyak Diselesaikan', 'Most Solved') },
    ],
    [uiLang]
  );

  // Reset pagination when profile or sort changes
  useEffect(() => {
    setPages([]);
    setPageIdx(0);
    setHasMore(false);
  }, [profileId, sort]);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const targetPage = pageIdx;
    if (targetPage === 0) setLoading(true);
    else setLoadingMore(true);
    setError(null);

    const cacheKey = `profile:${profileId}:authored:${sort}:p${targetPage}`;

    void fetchWithSWR<ProfileAuthoredItem[]>(
      cacheKey,
      async () => {
        const { data, error: rpcErr } = await supabase.rpc('get_public_profile_authored', {
          p_profile_id: profileId,
          p_sort: sort,
          p_limit: PAGE_SIZE,
          p_offset: targetPage * PAGE_SIZE,
        });
        if (rpcErr) throw new Error(rpcErr.message);
        return (Array.isArray(data) ? data : []) as ProfileAuthoredItem[];
      },
      {
        ttlMs: AUTHORED_TTL_MS,
        onUpdate: (fresh) => {
          if (!active) return;
          setPages((prev) => {
            const next = [...prev];
            next[targetPage] = fresh;
            return next;
          });
          setHasMore(fresh.length === PAGE_SIZE);
        },
      }
    )
      .then(({ data }) => {
        if (!active) return;
        setPages((prev) => {
          const next = [...prev];
          next[targetPage] = data;
          return next;
        });
        setHasMore(data.length === PAGE_SIZE);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : t(uiLang, 'error_generic'));
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
        setLoadingMore(false);
      });

    return () => {
      active = false;
    };
  }, [supabase, profileId, sort, pageIdx, uiLang]);

  const rows = useMemo(() => pages.flat(), [pages]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-muted">
          {pick(uiLang, 'Soal publik yang diterbitkan', 'Published public problems')}
        </span>
        <div className="w-56">
          <EditorialSelect
            value={sort}
            options={sortOptions}
            ariaLabel={pick(uiLang, 'Urutkan soal dibuat', 'Sort authored problems')}
            onChange={(next) => setSort(next)}
          />
        </div>
      </div>

      {error && <ErrorNote message={error} />}

      {loading && rows.length === 0 ? (
        <p className="py-6 text-xs text-subtle">{t(uiLang, 'loading')}</p>
      ) : rows.length === 0 ? (
        <EmptyState>
          {pick(uiLang, 'Belum ada soal yang diterbitkan.', 'No published problems yet.')}
        </EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto border-t border-line">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t(uiLang, 'col_code')}</th>
                  <th>{t(uiLang, 'col_title')}</th>
                  <th>{pick(uiLang, 'Domain', 'Domain')}</th>
                  <th>{t(uiLang, 'col_type')}</th>
                  <th className="text-right">{t(uiLang, 'col_rating')}</th>
                  <th className="text-right">{t(uiLang, 'solved')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => {
                  const titleInfo = resolveLocalizedTitle(p, uiLang);
                  return (
                    <tr key={p.id}>
                      <td className="mono whitespace-nowrap text-xs font-semibold">
                        <Link
                          href={`/problems/${p.code}`}
                          className="text-fg hover:text-gold hover:underline"
                        >
                          {p.code}
                        </Link>
                      </td>
                      <td className="min-w-[180px] font-serif text-sm text-fg">
                        <div className="flex items-center gap-1.5">
                          <Link
                            href={`/problems/${p.code}`}
                            className="hover:text-gold hover:underline"
                          >
                            {titleInfo.text}
                          </Link>
                          <LangFallbackBadge
                            isFallback={titleInfo.isFallback}
                            sourceLang={titleInfo.sourceLang}
                            uiLang={uiLang}
                          />
                        </div>
                      </td>
                      <td className="whitespace-nowrap text-xs text-muted">
                        {domainLabel(uiLang, p.domain)}
                      </td>
                      <td className="whitespace-nowrap text-xs text-muted">
                        {archiveFormatLabel(
                          p.type as ProblemFormat,
                          p.question_format as QuestionFormat,
                          uiLang
                        )}
                      </td>
                      <td className="mono tabular-nums whitespace-nowrap text-right text-xs font-semibold text-fg">
                        {p.rating}
                      </td>
                      <td className="mono tabular-nums whitespace-nowrap text-right text-xs text-muted">
                        {p.solved_count}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {hasMore && (
            <div className="pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => setPageIdx((n) => n + 1)}
                className="btn-ghost min-h-[44px] w-full text-xs sm:w-auto"
              >
                {loadingMore
                  ? t(uiLang, 'loading')
                  : pick(uiLang, 'Muat Lebih Banyak', 'Load More')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

interface SolvedTabProps {
  supabase: SupabaseClient | null;
  profileId: string;
  uiLang: UiLanguage;
}

export function ProfileSolvedTab({ supabase, profileId, uiLang }: SolvedTabProps) {
  const [pages, setPages] = useState<ProfileSolvedItem[][]>([]);
  const [pageIdx, setPageIdx] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPages([]);
    setPageIdx(0);
    setHasMore(false);
  }, [profileId]);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const targetPage = pageIdx;
    if (targetPage === 0) setLoading(true);
    else setLoadingMore(true);
    setError(null);

    const cacheKey = `profile:${profileId}:solved:p${targetPage}`;

    void fetchWithSWR<ProfileSolvedItem[]>(
      cacheKey,
      async () => {
        const { data, error: rpcErr } = await supabase.rpc('get_public_profile_solved', {
          p_profile_id: profileId,
          p_limit: PAGE_SIZE,
          p_offset: targetPage * PAGE_SIZE,
        });
        if (rpcErr) throw new Error(rpcErr.message);
        return (Array.isArray(data) ? data : []) as ProfileSolvedItem[];
      },
      {
        ttlMs: SOLVED_TTL_MS,
        onUpdate: (fresh) => {
          if (!active) return;
          setPages((prev) => {
            const next = [...prev];
            next[targetPage] = fresh;
            return next;
          });
          setHasMore(fresh.length === PAGE_SIZE);
        },
      }
    )
      .then(({ data }) => {
        if (!active) return;
        setPages((prev) => {
          const next = [...prev];
          next[targetPage] = data;
          return next;
        });
        setHasMore(data.length === PAGE_SIZE);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : t(uiLang, 'error_generic'));
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
        setLoadingMore(false);
      });

    return () => {
      active = false;
    };
  }, [supabase, profileId, pageIdx, uiLang]);

  const rows = useMemo(() => pages.flat(), [pages]);

  if (error) return <ErrorNote message={error} />;

  if (loading && rows.length === 0) {
    return <p className="py-6 text-xs text-subtle">{t(uiLang, 'loading')}</p>;
  }

  if (rows.length === 0) {
    return (
      <EmptyState>
        {pick(uiLang, 'Belum ada soal yang diselesaikan.', 'No solved problems yet.')}
      </EmptyState>
    );
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto border-t border-line">
        <table className="tbl">
          <thead>
            <tr>
              <th>{t(uiLang, 'col_code')}</th>
              <th>{t(uiLang, 'col_title')}</th>
              <th>{pick(uiLang, 'Domain', 'Domain')}</th>
              <th className="text-right">{t(uiLang, 'col_rating')}</th>
              <th>{pick(uiLang, 'Percobaan', 'Attempt')}</th>
              <th className="text-right">{pick(uiLang, 'Tanggal', 'Date')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const titleInfo = resolveLocalizedTitle(row, uiLang);
              const hasFraction =
                typeof row.correct_count === 'number' &&
                typeof row.total_count === 'number' &&
                row.total_count > 0;

              return (
                <tr key={row.problem_id}>
                  <td className="mono whitespace-nowrap text-xs font-semibold">
                    <Link
                      href={`/problems/${row.code}`}
                      className="text-fg hover:text-gold hover:underline"
                    >
                      {row.code}
                    </Link>
                  </td>
                  <td className="min-w-[180px] font-serif text-sm text-fg">
                    <div className="flex items-center gap-1.5">
                      <Link
                        href={`/problems/${row.code}`}
                        className="hover:text-gold hover:underline"
                      >
                        {titleInfo.text}
                      </Link>
                      <LangFallbackBadge
                        isFallback={titleInfo.isFallback}
                        sourceLang={titleInfo.sourceLang}
                        uiLang={uiLang}
                      />
                    </div>
                  </td>
                  <td className="whitespace-nowrap text-xs text-muted">
                    {domainLabel(uiLang, row.domain)}
                  </td>
                  <td className="mono tabular-nums whitespace-nowrap text-right text-xs font-semibold text-fg">
                    {row.rating}
                  </td>
                  <td className="whitespace-nowrap text-xs">
                    <span
                      className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 text-[11px] font-medium ${
                        row.is_first_try
                          ? 'border-ac/40 bg-ac/10 text-ac'
                          : 'border-line bg-panel-alt/60 text-muted'
                      }`}
                    >
                      {row.is_first_try
                        ? pick(uiLang, 'Percobaan Pertama', 'First Try')
                        : pick(uiLang, 'Ulang', 'Retry')}
                    </span>
                    {hasFraction && (
                      <span className="mono tabular-nums ml-2 text-[11px] text-muted">
                        {row.correct_count}/{row.total_count}
                      </span>
                    )}
                  </td>
                  <td className="mono tabular-nums whitespace-nowrap text-right text-xs text-muted">
                    {formatDate(row.solved_at, uiLang)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {hasMore && (
        <div className="pt-2">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => setPageIdx((n) => n + 1)}
            className="btn-ghost min-h-[44px] w-full text-xs sm:w-auto"
          >
            {loadingMore
              ? t(uiLang, 'loading')
              : pick(uiLang, 'Muat Lebih Banyak', 'Load More')}
          </button>
        </div>
      )}
    </div>
  );
}

interface MilestonesTabProps {
  supabase: SupabaseClient | null;
  profileId: string;
  uiLang: UiLanguage;
}

export function ProfileMilestonesTab({ supabase, profileId, uiLang }: MilestonesTabProps) {
  const [items, setItems] = useState<ProfileMilestoneItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    setLoading(true);
    setError(null);

    const cacheKey = `profile:${profileId}:milestones`;

    void fetchWithSWR<ProfileMilestoneItem[]>(
      cacheKey,
      async () => {
        const { data, error: rpcErr } = await supabase.rpc('get_public_profile_milestones', {
          p_profile_id: profileId,
          p_limit: PAGE_SIZE,
        });
        if (rpcErr) throw new Error(rpcErr.message);
        return (Array.isArray(data) ? data : []) as ProfileMilestoneItem[];
      },
      {
        ttlMs: MILESTONES_TTL_MS,
        onUpdate: (fresh) => {
          if (active) setItems(fresh);
        },
      }
    )
      .then(({ data }) => {
        if (active) setItems(data);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : t(uiLang, 'error_generic'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [supabase, profileId, uiLang]);

  if (error) return <ErrorNote message={error} />;

  if (loading && items.length === 0) {
    return <p className="py-6 text-xs text-subtle">{t(uiLang, 'loading')}</p>;
  }

  if (items.length === 0) {
    return (
      <EmptyState>
        {pick(uiLang, 'Belum ada tonggak aktivitas.', 'No milestones yet.')}
      </EmptyState>
    );
  }

  return (
    <ul className="divide-y divide-line border-t border-line">
      {items.map((item, idx) => {
        const text = formatMilestoneText(item, uiLang);
        const href =
          item.event_type === 'published_problem' && item.ref_code
            ? `/problems/${item.ref_code}`
            : item.event_type === 'contest_completed' && item.ref_code
              ? `/contests/${item.ref_code}`
              : null;

        return (
          <li
            key={`${item.event_type}-${item.ref_id ?? idx}-${item.occurred_at}`}
            className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:gap-5"
          >
            <time
              dateTime={item.occurred_at}
              className="mono tabular-nums w-32 shrink-0 text-xs text-muted"
            >
              {formatDate(item.occurred_at, uiLang)}
            </time>
            <div className="min-w-0 flex-1 text-sm text-fg">
              {href ? (
                <Link href={href} className="hover:text-gold hover:underline">
                  {text}
                </Link>
              ) : (
                <span>{text}</span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
