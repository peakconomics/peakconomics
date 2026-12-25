'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ShieldCheck, Users } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchWithSWR } from '@/lib/client-cache';
import { DAILY_MAX_SCORE, getJakartaDateString } from '@/lib/daily-matcher';
import { fetchProfiles, formatDate, ProfileMap } from '@/lib/data';
import {
  domainLabel,
  pick,
  resolveLocalizedText,
  t,
} from '@/lib/i18n/dictionary';
import { countUnclearedMistakes, type MistakeSubmissionRecord } from '@/lib/mistakes';
import { archiveFormatLabel } from '@/lib/osn-formats';
import { selectRecommendedProblems } from '@/lib/recommended-problems';
import {
  ANNOUNCEMENT_COLUMNS,
  CONTEST_LIST_COLUMNS,
} from '@/lib/supabase/columns';
import { useLoad } from '@/lib/useLoad';
import type { CatalogProblemSummary } from '@/app/api/problems/catalog/route';
import type {
  Announcement,
  Contest,
  DailyPuzzlePublic,
  PublicProfile,
  UiLanguage,
} from '@/lib/types';
import { ErrorNote } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { CountdownTimer } from '@/components/ui/CountdownTimer';
import { TreasuryHeroIllustration } from '@/components/daily/DailyArtwork';

interface DailySummary {
  puzzle: DailyPuzzlePublic;
  completed: boolean;
  totalScore: number;
  streak: number;
}

interface RankingsPayload {
  items?: PublicProfile[];
}

interface CatalogPayload {
  version: string;
  items: CatalogProblemSummary[];
}

interface HomeData {
  catalog: CatalogProblemSummary[];
  activeContests: Contest[];
  announcements: Announcement[];
  topRatings: PublicProfile[];
  myCompetitiveRank: number | null;
  profiles: ProfileMap;
  mySolvedIds: string[];
  unreviewedMistakeCount: number;
  daily: DailySummary | null;
}

function formatEditionNumber(num?: number): string {
  if (!num || num <= 0) return '';
  return String(num).padStart(2, '0');
}

/**
 * Announcement body rendered strictly as safe plain text (`whitespace-pre-line`,
 * zero `dangerouslySetInnerHTML`) with real overflow measurement so "Read more"
 * appears ONLY when the copy genuinely exceeds 4 lines.
 */
function AnnouncementArticle({
  item,
  author,
  uiLang,
}: {
  item: Announcement;
  author?: { handle?: string | null; rating?: number | null };
  uiLang: UiLanguage;
}) {
  const [expanded, setExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const bodyRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el || expanded) return;

    const measure = () => {
      if (!bodyRef.current) return;
      setIsOverflowing(bodyRef.current.scrollHeight > bodyRef.current.clientHeight + 2);
    };

    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const obs = new ResizeObserver(measure);
      obs.observe(el);
      return () => obs.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [item.body, expanded]);

  return (
    <article className="py-4 first:pt-2 last:pb-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-serif text-base font-medium text-[var(--text-primary)]">
          {item.title}
        </h3>
        <span className="mono tabular-nums shrink-0 text-[11px] text-[var(--text-muted)]">
          {formatDate(item.created_at, uiLang)}
        </span>
      </div>

      {item.body && (
        <div className="mt-1.5">
          <p
            ref={bodyRef}
            className={`whitespace-pre-line text-xs leading-relaxed text-[var(--text-muted)] ${
              expanded ? '' : 'line-clamp-4'
            }`}
          >
            {item.body}
          </p>
          {(isOverflowing || expanded) && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1.5 text-xs font-medium text-[var(--accent-primary)] hover:underline"
            >
              {expanded ? t(uiLang, 'show_less') : t(uiLang, 'read_more')}
            </button>
          )}
        </div>
      )}

      {author?.handle && (
        <div className="mt-2 text-xs text-[var(--text-muted)]">
          <HandleBadge handle={author.handle} rating={author.rating ?? 0} />
        </div>
      )}
    </article>
  );
}

function FlatRecommendedSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4"
        >
          <div className="h-3 w-20 rounded-[2px] bg-[var(--surface-recessed)]" />
          <div className="mt-3 h-5 w-full rounded-[2px] bg-[var(--surface-recessed)]" />
          <div className="mt-1.5 h-5 w-3/4 rounded-[2px] bg-[var(--surface-recessed)]" />
          <div className="mt-4 h-3 w-32 rounded-[2px] bg-[var(--surface-recessed)]" />
          <div className="mt-4 flex justify-between border-t border-[var(--border-hairline)] pt-3">
            <div className="h-3 w-16 rounded-[2px] bg-[var(--surface-recessed)]" />
            <div className="h-3 w-14 rounded-[2px] bg-[var(--surface-recessed)]" />
          </div>
        </div>
      ))}
    </div>
  );
}

function FlatRankingsSkeleton() {
  return (
    <div className="space-y-2.5 pt-2" aria-busy="true">
      {Array.from({ length: 8 }, (_, idx) => (
        <div key={idx} className="flex items-center justify-between gap-3 py-1">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="h-3 w-5 rounded-[2px] bg-[var(--surface-recessed)]" />
            <div className="h-3.5 w-28 rounded-[2px] bg-[var(--surface-recessed)]" />
          </div>
          <div className="h-3.5 w-10 rounded-[2px] bg-[var(--surface-recessed)]" />
        </div>
      ))}
    </div>
  );
}

export default function HomePage() {
  const { supabase, status, user, profile, isAdmin, uiLang } = useAuth();
  const [composeOpen, setComposeOpen] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [posting, setPosting] = useState(false);
  const [postErr, setPostErr] = useState<string | null>(null);

  const isCompRated = Boolean(
    profile &&
      (typeof profile.competitive_rated_count === 'number'
        ? profile.competitive_rated_count > 0
        : profile.rating > 0)
  );
  const isCasualRated = Boolean(profile && (profile.casual_rated_count ?? 0) > 0);
  const schoolDisplay = profile?.school_name ?? profile?.school ?? null;
  const displayName =
    profile?.display_name?.trim() ||
    profile?.full_name?.trim() ||
    (profile?.handle ? `@${profile.handle}` : null);

  const { data, loading, error, reload } = useLoad<HomeData>(async () => {
    const todayStr = getJakartaDateString();

    // 1. Cached public endpoints (Edge CDN + SWR, zero redundant DB scans)
    const dailyPromise: Promise<DailySummary | null> = fetchWithSWR<{
      puzzle?: DailyPuzzlePublic | null;
    }>(
      `trillion:prompts:${todayStr}`,
      async () => {
        const res = await fetch(`/api/daily/today?date=${encodeURIComponent(todayStr)}`);
        if (!res.ok) return { puzzle: null };
        return (await res.json()) as { puzzle?: DailyPuzzlePublic | null };
      },
      { ttlMs: 86_400_000 }
    )
      .then(async ({ data: json }) => {
        if (!json?.puzzle) return null;
        let completed = false;
        let totalScore = 0;
        if (supabase && user) {
          const { data: runRow } = await supabase
            .from('daily_runs')
            .select('completed, total_score')
            .eq('puzzle_id', json.puzzle.id)
            .eq('user_id', user.id)
            .maybeSingle();
          if (runRow) {
            completed = Boolean(runRow.completed);
            totalScore = Number(runRow.total_score ?? 0);
          }
        }
        return {
          puzzle: json.puzzle,
          completed,
          totalScore,
          streak: Number(profile?.daily_streak ?? 0),
        };
      })
      .catch(() => null);

    const catalogPromise: Promise<CatalogProblemSummary[]> = fetchWithSWR<CatalogPayload>(
      'problems:catalog',
      async () => {
        const res = await fetch('/api/problems/catalog');
        if (!res.ok) return { version: '', items: [] };
        return (await res.json()) as CatalogPayload;
      },
      { ttlMs: 300_000 }
    )
      .then(({ data: payload }) => (Array.isArray(payload?.items) ? payload.items : []))
      .catch(() => []);

    const rankingsPromise: Promise<PublicProfile[]> = fetchWithSWR<RankingsPayload>(
      'rankings:competitive:all:p0:s25',
      async () => {
        const res = await fetch('/api/rankings?tab=competitive&page=0&pageSize=25');
        if (!res.ok) return { items: [] };
        return (await res.json()) as RankingsPayload;
      },
      { ttlMs: 300_000 }
    )
      .then(({ data: payload }) =>
        Array.isArray(payload?.items) ? payload.items.slice(0, 10) : []
      )
      .catch(() => []);

    if (!supabase) {
      const [catalog, topRatings, daily] = await Promise.all([
        catalogPromise,
        rankingsPromise,
        dailyPromise,
      ]);
      return {
        catalog,
        activeContests: [],
        announcements: [],
        topRatings,
        myCompetitiveRank: null,
        profiles: {},
        mySolvedIds: [],
        unreviewedMistakeCount: 0,
        daily,
      };
    }

    const nowIso = new Date().toISOString();

    const [catalog, topRatings, daily, contestsRes, announcementsRes] = await Promise.all([
      catalogPromise,
      rankingsPromise,
      dailyPromise,
      supabase
        .from('contests')
        .select(CONTEST_LIST_COLUMNS)
        .gte('ends_at', nowIso)
        .order('starts_at', { ascending: true })
        .limit(5),
      supabase
        .from('announcements')
        .select(ANNOUNCEMENT_COLUMNS)
        .order('pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(3),
    ]);

    if (contestsRes.error) throw new Error(contestsRes.error.message);
    if (announcementsRes.error) throw new Error(announcementsRes.error.message);

    let mySolvedIds: string[] = [];
    let unreviewedMistakeCount = 0;
    let myCompetitiveRank: number | null = null;

    if (user) {
      const publicCatalogIds = new Set(catalog.map((c) => c.id));
      const inTop10 = topRatings.some((r) => r.id === user.id);

      const [subsRes, rankCountRes] = await Promise.all([
        supabase
          .from('submissions')
          .select('problem_id, verdict, status, is_correct, attempt_number, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: true }),
        !inTop10 && isCompRated && profile
          ? supabase
              .from('public_profiles')
              .select('id', { count: 'exact', head: true })
              .gt('competitive_rated_count', 0)
              .gt('rating', profile.rating)
          : Promise.resolve({ count: null, error: null }),
      ]);

      const rawSubs = (subsRes.data ?? []) as Array<{
        problem_id: string;
        verdict: 'AC' | 'WA' | 'PR';
        status?: string | null;
        is_correct?: boolean | null;
        attempt_number?: number;
        created_at: string;
      }>;

      const subs: MistakeSubmissionRecord[] = rawSubs.map((s) => ({
        problem_id: s.problem_id,
        verdict:
          s.status === 'solved' || s.is_correct === true || s.verdict === 'AC'
            ? 'AC'
            : s.status === 'pending_review' || s.verdict === 'PR'
              ? 'PR'
              : 'WA',
        status: s.status ?? null,
        attempt_number: s.attempt_number,
        created_at: s.created_at,
      }));

      mySolvedIds = Array.from(
        new Set(subs.filter((r) => r.verdict === 'AC').map((r) => r.problem_id))
      );
      unreviewedMistakeCount =
        publicCatalogIds.size > 0
          ? countUnclearedMistakes(subs, publicCatalogIds)
          : countUnclearedMistakes(subs);

      if (typeof rankCountRes.count === 'number') {
        myCompetitiveRank = rankCountRes.count + 1;
      }
    }

    const announcements = (announcementsRes.data ?? []) as Announcement[];
    const profiles = await fetchProfiles(
      supabase,
      announcements.map((a) => a.author_id)
    );

    return {
      catalog,
      activeContests: (contestsRes.data ?? []) as Contest[],
      announcements,
      topRatings,
      myCompetitiveRank,
      profiles,
      mySolvedIds,
      unreviewedMistakeCount,
      daily,
    };
  }, [supabase, user?.id, isCompRated, profile?.rating]);

  const handlePublishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user || !annTitle.trim()) return;
    setPostErr(null);
    setPosting(true);
    const { error: insErr } = await supabase.from('announcements').insert({
      author_id: user.id,
      title: annTitle.trim(),
      body: annBody.trim(),
      pinned: false,
    });
    setPosting(false);
    if (insErr) {
      setPostErr(insErr.message);
      return;
    }
    setAnnTitle('');
    setAnnBody('');
    setComposeOpen(false);
    reload();
  };

  const isGuest = status !== 'authed' || !profile?.handle;

  const { officialCount, communityCount } = useMemo(() => {
    let off = 0;
    let comm = 0;
    for (const c of data?.catalog ?? []) {
      if (c.code.toUpperCase().startsWith('CNT-')) continue;
      if (c.is_official) off += 1;
      else comm += 1;
    }
    return { officialCount: off, communityCount: comm };
  }, [data?.catalog]);

  const recommended = useMemo(
    () =>
      selectRecommendedProblems(data?.catalog ?? [], {
        solvedIds: data?.mySolvedIds ?? [],
        userRating: isCompRated ? profile?.rating : 1200,
        isGuest,
      }),
    [data?.catalog, data?.mySolvedIds, isCompRated, profile?.rating, isGuest]
  );

  const dailyTheme = data?.daily
    ? uiLang === 'id'
      ? data.daily.puzzle.theme_id
      : data.daily.puzzle.theme_en
    : null;
  const dailySubtitle = data?.daily
    ? uiLang === 'id'
      ? data.daily.puzzle.subtitle_id
      : data.daily.puzzle.subtitle_en
    : null;
  const effectiveStreak = data?.daily?.streak || profile?.daily_streak || 0;
  const editionNo = formatEditionNumber(data?.daily?.puzzle.puzzle_number);

  const userInTop10 = Boolean(
    user && (data?.topRatings ?? []).some((u) => u.id === user.id)
  );
  const showUserRankingFooter = Boolean(
    status === 'authed' && profile?.handle && !userInTop10
  );

  const recommendedGridClass =
    recommended.length === 1
      ? 'grid grid-cols-1 max-w-md'
      : recommended.length === 2
        ? 'grid grid-cols-1 gap-3 sm:grid-cols-2'
        : 'grid grid-cols-1 gap-3 sm:grid-cols-3';

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-12 pt-6 sm:px-6 lg:px-8">
      {/* Compact Top Identity & Action Bar (Full Width) */}
      <section className="flex flex-col gap-4 border-b border-[var(--border-hairline)] pb-5 md:flex-row md:items-end md:justify-between">
        {!isGuest && profile?.handle ? (
          <div className="min-w-0 flex-1 space-y-2.5">
            <h1 className="font-serif text-2xl font-medium tracking-tight text-[var(--text-primary)] sm:text-3xl">
              {t(uiLang, 'welcome_back')}{' '}
              <Link
                href={`/u/${profile.handle}`}
                className="italic text-[var(--accent-primary)] transition-colors hover:underline"
              >
                {displayName}
              </Link>
            </h1>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
              <span className="tabular-nums text-[var(--text-muted)]">
                <span className="mr-1.5 text-[10px] font-semibold uppercase tracking-[0.1em]">
                  {pick(uiLang, 'KOMPETITIF', 'COMPETITIVE')}
                </span>
                <span
                  className={
                    isCompRated
                      ? 'mono font-semibold text-[var(--accent-primary)]'
                      : 'text-[var(--text-primary)]'
                  }
                >
                  {isCompRated ? profile.rating : t(uiLang, 'unrated')}
                </span>
              </span>

              <span className="tabular-nums text-[var(--text-muted)]">
                <span className="mr-1.5 text-[10px] font-semibold uppercase tracking-[0.1em]">
                  {pick(uiLang, 'KASUAL', 'CASUAL')}
                </span>
                <span className="mono font-medium text-[var(--text-primary)]">
                  {isCasualRated ? (profile.casual_elo ?? 1200) : t(uiLang, 'unrated')}
                </span>
              </span>

              <span className="tabular-nums text-[var(--text-muted)]">
                <span className="mr-1.5 text-[10px] font-semibold uppercase tracking-[0.1em]">
                  {pick(uiLang, 'SELESAI', 'SOLVED')}
                </span>
                <span className="mono font-medium text-[var(--text-primary)]">
                  {data?.mySolvedIds.length ?? 0}
                </span>
              </span>

              {schoolDisplay && (
                <span className="text-[var(--text-muted)]">
                  <span className="mr-1.5 text-[10px] font-semibold uppercase tracking-[0.1em]">
                    {pick(uiLang, 'SEKOLAH', 'SCHOOL')}
                  </span>
                  <span className="text-[var(--text-primary)]">{schoolDisplay}</span>
                </span>
              )}

              {(data?.unreviewedMistakeCount ?? 0) > 0 && (
                <Link
                  href="/problems?tab=review"
                  className="inline-flex min-h-[28px] items-center gap-1 rounded-[2px] border border-[var(--accent-primary)] bg-[var(--surface-recessed)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-primary)] transition-colors hover:bg-[var(--surface-card)]"
                >
                  <span>
                    {uiLang === 'id'
                      ? `Tinjau ${data!.unreviewedMistakeCount} kesalahan`
                      : `Review ${data!.unreviewedMistakeCount} ${
                          data!.unreviewedMistakeCount === 1 ? 'mistake' : 'mistakes'
                        }`}
                  </span>
                  <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
                </Link>
              )}
            </div>
          </div>
        ) : (
          <div className="min-w-0 flex-1 space-y-2">
            <h1 className="font-serif text-2xl font-medium tracking-tight text-[var(--text-primary)] sm:text-3xl">
              {t(uiLang, 'guest_headline')}
            </h1>
            <p className="mono tabular-nums text-xs text-[var(--text-muted)]">
              {uiLang === 'id'
                ? `${officialCount} Resmi · ${communityCount} Komunitas · Trivia Harian`
                : `${officialCount} Official · ${communityCount} Community · Daily Trivia`}
            </p>
          </div>
        )}

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <Link
            href="/problems"
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[2px] bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-[#0C0F0D] transition-opacity hover:opacity-90"
          >
            <span>{t(uiLang, 'browse_problems')}</span>
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </Link>
          <Link
            href="/setter"
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-recessed)]"
          >
            {t(uiLang, 'open_setter')}
          </Link>
        </div>
      </section>

      {error && (
        <div className="mt-4">
          <ErrorNote message={error} />
        </div>
      )}

      {/* Main Two-Column Editorial Grid */}
      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* Left Main Column */}
        <div className="min-w-0 space-y-6">
          {/* Block A: Daily Edition Hero Card (Peak Trillion) */}
          <section className="rounded-[2px] border border-[var(--border-hairline)] border-l-[3px] border-l-[var(--accent-primary)] bg-[var(--surface-card)] p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="mono tabular-nums text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--accent-primary)]">
                {t(uiLang, 'daily_edition')}
                {data?.daily?.puzzle.puzzle_date ? ` · ${data.daily.puzzle.puzzle_date}` : ''}
                {editionNo ? ` · NO. ${editionNo}` : ''}
              </span>
              <Link
                href="/daily"
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--accent-primary)] hover:underline"
              >
                <span>{t(uiLang, 'open_edition')}</span>
                <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
              </Link>
            </div>

            <div className="mt-4 flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1 space-y-3">
                <h2 className="font-serif text-2xl font-medium tracking-tight text-[var(--text-primary)] sm:text-3xl">
                  {dailyTheme ?? 'Peak Trillion'}
                </h2>
                <p className="line-clamp-2 max-w-xl text-sm leading-relaxed text-[var(--text-muted)]">
                  {dailySubtitle ??
                    pick(
                      uiLang,
                      'Tujuh kategori ekonomi terbuka dengan jam 25 detik per ronde. Temukan jawaban valid paling langka.',
                      'Seven open-ended economics categories on a 25-second clock. Name rarer valid answers to raise your score.'
                    )}
                </p>

                {/* Recessed Meta Chips */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <span className="mono tabular-nums rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider text-[var(--text-primary)]">
                    {pick(uiLang, '7 RONDE', '7 ROUNDS')}
                  </span>
                  <span className="mono tabular-nums rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider text-[var(--text-primary)]">
                    {pick(
                      uiLang,
                      `MAKS $${DAILY_MAX_SCORE}M`,
                      `MAX $${DAILY_MAX_SCORE}M`
                    )}
                  </span>
                  {!isGuest && effectiveStreak > 0 && (
                    <span className="mono tabular-nums rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider text-[var(--accent-primary)]">
                      {uiLang === 'id'
                        ? `STREAK ${effectiveStreak}H`
                        : `${effectiveStreak}D STREAK`}
                    </span>
                  )}
                  {data?.daily?.completed && (
                    <span className="mono tabular-nums rounded-[2px] border border-ac/50 bg-ac/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-ac">
                      {pick(uiLang, 'SELESAI', 'COMPLETED')} ${data.daily.totalScore}M
                    </span>
                  )}
                </div>

                <div className="pt-1.5">
                  <Link
                    href="/daily"
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[2px] bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-[#0C0F0D] transition-opacity hover:opacity-90"
                  >
                    <span>
                      {data?.daily?.completed
                        ? t(uiLang, 'view_vault_answers')
                        : t(uiLang, 'play_today_edition')}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </Link>
                </div>
              </div>

              <div className="hidden w-28 shrink-0 sm:block lg:w-36">
                <TreasuryHeroIllustration compact className="h-auto w-full" />
              </div>
            </div>
          </section>

          {/* Block B: Recommended Problems (3-Card Row) */}
          {loading && !data ? (
            <section className="space-y-3">
              <div className="h-3 w-40 rounded-[2px] bg-[var(--surface-recessed)]" />
              <FlatRecommendedSkeleton />
            </section>
          ) : recommended.length > 0 ? (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                  {isGuest ? t(uiLang, 'featured_problems') : t(uiLang, 'recommended_for_you')}
                </h2>
                <Link
                  href="/problems"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--accent-primary)] hover:underline"
                >
                  <span>{t(uiLang, 'browse_all')}</span>
                  <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
                </Link>
              </div>

              <div className={recommendedGridClass}>
                {recommended.map((p) => {
                  const title =
                    (uiLang === 'id' ? p.title_id || p.title_en : p.title_en || p.title_id) ||
                    p.code;
                  return (
                    <Link
                      key={p.id}
                      href={`/problems/${p.code}`}
                      className="group flex flex-col justify-between rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 transition-colors hover:border-[var(--accent-primary)]/70"
                    >
                      <div>
                        <div className="mono flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text-muted)]">
                          <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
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
                        </div>

                        <h3 className="mt-2 line-clamp-2 min-h-[2.75rem] font-serif text-base font-medium leading-snug text-[var(--text-primary)] group-hover:text-[var(--accent-primary)]">
                          {title}
                        </h3>

                        <p className="mt-2 text-xs text-[var(--text-muted)]">
                          {domainLabel(uiLang, p.domain)} ·{' '}
                          {archiveFormatLabel(p.format, p.question_format, uiLang)}
                        </p>
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2.5 text-xs">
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
          ) : null}

          {/* Block C: Active Contests Strip (Adaptive Height) */}
          {!loading && data && data.activeContests.length > 0 ? (
            <section className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
                <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                  {t(uiLang, 'active_contests')}
                </h2>
                <Link
                  href="/contests"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:underline"
                >
                  <span>{t(uiLang, 'browse_past_contests')}</span>
                  <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
                </Link>
              </div>

              <div className="divide-y divide-[var(--border-hairline)]">
                {data.activeContests.map((c) => {
                  const isLive = Date.now() >= new Date(c.starts_at).getTime();
                  const modeLabel =
                    c.schedule_mode === 'open_window'
                      ? pick(uiLang, 'Jendela Terbuka', 'Open Window')
                      : pick(uiLang, 'Serentak', 'Synchronized');
                  const ratedText = c.rated
                    ? pick(uiLang, 'Berperingkat', 'Rated')
                    : pick(uiLang, 'Tidak Berperingkat', 'Unrated');

                  return (
                    <div
                      key={c.id}
                      className="flex flex-col justify-between gap-3 py-3.5 last:pb-0 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 space-y-1">
                        <Link
                          href={`/contests/${c.slug}`}
                          className="font-serif text-base font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)] hover:underline"
                        >
                          {resolveLocalizedText({ id: c.title_id, en: c.title_en }, uiLang, c.slug)}
                        </Link>
                        <div className="mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                          <span>{modeLabel}</span>
                          <span>·</span>
                          <span>
                            {c.duration_minutes} {pick(uiLang, 'mnt', 'min')}
                          </span>
                          <span>·</span>
                          <span>{ratedText}</span>
                          <span>·</span>
                          <span className={isLive ? 'font-semibold text-ac' : ''}>
                            {isLive
                              ? pick(uiLang, 'Berakhir ', 'Ends in ')
                              : pick(uiLang, 'Mulai ', 'Starts in ')}
                            <CountdownTimer targetIso={isLive ? c.ends_at : c.starts_at} />
                          </span>
                        </div>
                      </div>

                      <Link
                        href={`/contests/${c.slug}`}
                        className={`inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-[2px] px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                          isLive
                            ? 'bg-[var(--accent-primary)] text-[#0C0F0D] hover:opacity-90'
                            : 'border border-[var(--border-hairline)] bg-[var(--surface-recessed)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]'
                        }`}
                      >
                        <span>
                          {isLive ? t(uiLang, 'enter_contest') : t(uiLang, 'view_details')}
                        </span>
                        <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
                      </Link>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : (
            <section className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-3.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                  {t(uiLang, 'active_contests')}
                </h2>
                <span className="text-xs text-[var(--text-muted)]">
                  {t(uiLang, 'no_live_contests')}
                </span>
              </div>
              <Link
                href="/contests"
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline"
              >
                <span>{t(uiLang, 'browse_past_contests')}</span>
                <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
              </Link>
            </section>
          )}

          {/* Block D: Announcements Card */}
          <section className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
              <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                {t(uiLang, 'announcements')}
              </h2>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setComposeOpen((v) => !v)}
                  className="text-xs font-medium text-[var(--accent-primary)] hover:underline"
                >
                  {composeOpen ? t(uiLang, 'cancel') : t(uiLang, 'dispatch_btn')}
                </button>
              )}
            </div>

            {composeOpen && isAdmin && (
              <form
                onSubmit={handlePublishAnnouncement}
                className="mb-4 space-y-3 border-b border-[var(--border-hairline)] pb-4 pt-3"
              >
                {postErr && <ErrorNote message={postErr} />}
                <input
                  type="text"
                  required
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder={pick(uiLang, 'Judul pengumuman…', 'Announcement headline…')}
                  className="input"
                />
                <textarea
                  rows={3}
                  value={annBody}
                  onChange={(e) => setAnnBody(e.target.value)}
                  placeholder={pick(uiLang, 'Isi pengumuman…', 'Announcement details…')}
                  className="input"
                />
                <div className="flex justify-end">
                  <button type="submit" disabled={posting} className="btn-gold">
                    {pick(uiLang, 'Terbitkan', 'Publish')}
                  </button>
                </div>
              </form>
            )}

            {loading && !data ? (
              <div className="space-y-2 py-4">
                <div className="h-4 w-48 rounded-[2px] bg-[var(--surface-recessed)]" />
                <div className="h-3 w-full rounded-[2px] bg-[var(--surface-recessed)]" />
              </div>
            ) : !data || data.announcements.length === 0 ? (
              <p className="pt-3 text-xs text-[var(--text-muted)]">
                {t(uiLang, 'no_announcements')}
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {data.announcements.map((a) => (
                  <AnnouncementArticle
                    key={a.id}
                    item={a}
                    author={data.profiles[a.author_id]}
                    uiLang={uiLang}
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Sidebar Column: Top Ratings Card */}
        <aside className="rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
            <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
              {t(uiLang, 'top_ratings')}
            </h2>
            <Link
              href="/ranking"
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--accent-primary)] hover:underline"
            >
              <span>{t(uiLang, 'see_all')}</span>
              <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
            </Link>
          </div>

          {loading && !data ? (
            <FlatRankingsSkeleton />
          ) : !data || data.topRatings.length === 0 ? (
            <p className="pt-3 text-xs text-[var(--text-muted)]">
              {t(uiLang, 'no_rated_players')}
            </p>
          ) : (
            <ol className="divide-y divide-[var(--border-hairline)]/70 pt-1">
              {data.topRatings.map((u, idx) => {
                const rankColor =
                  idx === 0
                    ? 'var(--rank-1)'
                    : idx === 1
                      ? 'var(--rank-2)'
                      : idx === 2
                        ? 'var(--rank-3)'
                        : undefined;
                const rowDisplay = u.display_name?.trim() || `@${u.handle}`;

                return (
                  <li
                    key={u.id}
                    className="flex items-center justify-between gap-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span
                        className={`mono tabular-nums w-6 shrink-0 ${
                          idx < 3 ? 'font-semibold' : 'text-[var(--text-muted)]'
                        }`}
                        style={rankColor ? { color: rankColor } : undefined}
                      >
                        #{idx + 1}
                      </span>
                      <Link
                        href={`/u/${u.handle}`}
                        className="min-w-0 truncate font-medium text-[var(--text-primary)] transition-colors hover:text-[var(--accent-primary)] hover:underline"
                        title={rowDisplay}
                      >
                        {rowDisplay}
                      </Link>
                    </div>
                    <span
                      className={`mono tabular-nums shrink-0 ${
                        idx < 3 ? 'font-semibold' : 'text-[var(--text-primary)]'
                      }`}
                      style={rankColor ? { color: rankColor } : undefined}
                    >
                      {u.rating}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}

          {/* Signed-in personal standing footer (ONLY when authenticated AND outside top 10) */}
          {showUserRankingFooter && profile?.handle && (
            <div className="mt-3 flex items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-3 text-xs">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="mono tabular-nums w-6 shrink-0 text-[var(--text-muted)]">
                  {isCompRated && data?.myCompetitiveRank ? `#${data.myCompetitiveRank}` : '-'}
                </span>
                <Link
                  href={`/u/${profile.handle}`}
                  className="min-w-0 truncate font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)] hover:underline"
                >
                  {displayName}
                </Link>
              </div>
              <span className="mono tabular-nums shrink-0 text-[var(--text-muted)]">
                {isCompRated ? profile.rating : t(uiLang, 'unrated')}
              </span>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
