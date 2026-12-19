'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, resolveLocalizedText, t } from '@/lib/i18n/dictionary';
import { useLoad } from '@/lib/useLoad';
import { fetchProfiles, formatDate, ProfileMap } from '@/lib/data';
import { fetchWithSWR } from '@/lib/client-cache';
import { getJakartaDateString } from '@/lib/daily-matcher';
import {
  ANNOUNCEMENT_COLUMNS,
  CONTEST_LIST_COLUMNS,
  PUBLIC_PROFILE_COLUMNS,
} from '@/lib/supabase/columns';
import { countUnclearedMistakes, type MistakeSubmissionRecord } from '@/lib/mistakes';
import { SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import type { Announcement, Contest, DailyPuzzlePublic, PublicProfile } from '@/lib/types';
import {
  Container,
  EmptyState,
  ErrorNote,
  Loading,
  Panel,
} from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { CountdownTimer } from '@/components/ui/CountdownTimer';
import { TreasuryHeroIllustration } from '@/components/daily/DailyArtwork';

interface DailySummary {
  puzzle: DailyPuzzlePublic;
  completed: boolean;
  totalScore: number;
  streak: number;
}

interface HomeData {
  activeContests: Contest[];
  announcements: Announcement[];
  topRatings: PublicProfile[];
  profiles: ProfileMap;
  mySolvedCount: number;
  unreviewedMistakeCount: number;
  starterProblemCode: string | null;
  daily: DailySummary | null;
}

function formatEditionNumber(num?: number): string {
  if (!num || num <= 0) return '01';
  return String(num).padStart(2, '0');
}

export default function HomePage() {
  const { supabase, status, user, profile, isAdmin, uiLang } = useAuth();
  const [composeOpen, setComposeOpen] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [posting, setPosting] = useState(false);
  const [postErr, setPostErr] = useState<string | null>(null);

  const { data, loading, error, reload } = useLoad<HomeData>(async () => {
    const todayStr = getJakartaDateString();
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

    if (!supabase) {
      return {
        activeContests: [],
        announcements: [],
        topRatings: [],
        profiles: {},
        mySolvedCount: 0,
        unreviewedMistakeCount: 0,
        starterProblemCode: null,
        daily: await dailyPromise,
      };
    }

    const nowIso = new Date().toISOString();

    const [contestsRes, announcementsRes, topRes, daily] = await Promise.all([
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
        .limit(5),
      supabase
        .from('public_profiles')
        .select(PUBLIC_PROFILE_COLUMNS)
        .order('rating', { ascending: false })
        .limit(50),
      dailyPromise,
    ]);

    if (contestsRes.error) throw new Error(contestsRes.error.message);
    if (announcementsRes.error) throw new Error(announcementsRes.error.message);
    if (topRes.error) throw new Error(topRes.error.message);

    let mySolvedCount = 0;
    let unreviewedMistakeCount = 0;
    let starterProblemCode: string | null = null;

    if (user) {
      const [subsRes, pubProbsRes] = await Promise.all([
        supabase
          .from('submissions')
          .select('problem_id, verdict, attempt_number, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('problems_public')
          .select('id, visibility')
          .eq('status', 'published'),
      ]);

      const subs = (subsRes.data ?? []) as MistakeSubmissionRecord[];
      mySolvedCount = new Set(subs.filter((r) => r.verdict === 'AC').map((r) => r.problem_id)).size;

      if (!pubProbsRes.error && Array.isArray(pubProbsRes.data)) {
        const publicIds = new Set(
          (pubProbsRes.data as { id: string; visibility?: string | null }[])
            .filter((p) => (p.visibility ?? 'public') !== 'contest_only')
            .map((p) => p.id)
        );
        unreviewedMistakeCount = countUnclearedMistakes(subs, publicIds);
      } else {
        unreviewedMistakeCount = countUnclearedMistakes(subs);
      }
    } else {
      // Guest onboarding starter: earliest published public Official (PKO) MCQ, else Community (PKC) MCQ
      let starterRes = await supabase
        .from('problems_public')
        .select('code, problem_source, format, visibility, created_at')
        .eq('status', 'published')
        .eq('format', 'MCQ')
        .order('created_at', { ascending: true })
        .limit(30);

      if (starterRes.error && /problems_public/i.test(starterRes.error.message)) {
        starterRes = await supabase
          .from('problems')
          .select(SAFE_PROBLEM_COLUMNS)
          .eq('status', 'published')
          .eq('format', 'MCQ')
          .order('created_at', { ascending: true })
          .limit(30);
      }

      if (!starterRes.error && Array.isArray(starterRes.data)) {
        const publicMcqs = (
          starterRes.data as {
            code: string;
            problem_source?: string | null;
            visibility?: string | null;
          }[]
        ).filter((p) => (p.visibility ?? 'public') !== 'contest_only');

        const earliestOfficial = publicMcqs.find((p) => p.problem_source === 'official');
        const earliestCommunity = publicMcqs.find((p) => (p.problem_source ?? 'community') !== 'official');
        starterProblemCode = earliestOfficial?.code ?? earliestCommunity?.code ?? null;
      }
    }

    const announcements = (announcementsRes.data ?? []) as Announcement[];
    const profiles = await fetchProfiles(
      supabase,
      announcements.map((a) => a.author_id)
    );

    const rawTop = (topRes.data ?? []) as PublicProfile[];
    const hasDualCols = rawTop.some((p) => typeof p.competitive_rated_count === 'number');
    const topRatings = rawTop
      .filter((p) => (hasDualCols ? (p.competitive_rated_count ?? 0) > 0 : p.rating > 0))
      .slice(0, 10);

    return {
      activeContests: (contestsRes.data ?? []) as Contest[],
      announcements,
      topRatings,
      profiles,
      mySolvedCount,
      unreviewedMistakeCount,
      starterProblemCode,
      daily,
    };
  }, [supabase, user?.id]);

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

  const isCompRated = Boolean(
    profile &&
      (typeof profile.competitive_rated_count === 'number'
        ? profile.competitive_rated_count > 0
        : profile.rating > 0)
  );
  const schoolDisplay = profile?.school_name ?? profile?.school ?? null;

  return (
    <div>
      {/* Broadsheet Editorial Masthead Strip */}
      <section className="border-b border-line bg-canvas">
        <div className="mx-auto max-w-6xl px-4 py-7 sm:px-6">
          {status === 'authed' && profile?.handle ? (
            <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0">
                <h1 className="font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
                  {t(uiLang, 'welcome_back')}{' '}
                  <Link
                    href={`/u/${profile.handle}`}
                    className="italic text-gold transition-colors hover:underline"
                  >
                    @{profile.handle}
                  </Link>
                </h1>

                {/* Understated Tracked Editorial Metadata Line (Zero Pill Soup) */}
                <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  <span className="tabular-nums">
                    {pick(uiLang, 'Kompetitif', 'Competitive')}{' '}
                    <span className={isCompRated ? 'mono text-gold' : 'text-fg'}>
                      {isCompRated ? profile.rating : t(uiLang, 'unrated')}
                    </span>
                  </span>
                  <span className="text-subtle">·</span>
                  <span className="tabular-nums">
                    Casual{' '}
                    <span className="mono text-fg">
                      {(profile.casual_rated_count ?? 0) > 0 ? (profile.casual_elo ?? 1200) : '—'}
                    </span>
                  </span>
                  <span className="text-subtle">·</span>
                  <span className="tabular-nums">
                    <span className="mono text-fg">{data?.mySolvedCount ?? 0}</span>{' '}
                    {t(uiLang, 'solved')}
                  </span>
                  {schoolDisplay && (
                    <>
                      <span className="hidden text-subtle sm:inline">·</span>
                      <span className="hidden text-fg/80 sm:inline">{schoolDisplay}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Link href="/problems" className="btn-gold">
                  <span>{t(uiLang, 'browse_problems')}</span>
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </Link>
                <Link href="/setter" className="btn-ghost">
                  {t(uiLang, 'open_setter')}
                </Link>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
              <div className="max-w-2xl">
                <p className="eyebrow text-gold">
                  {pick(uiLang, 'Pemecahan Masalah Ekonomi', 'Economics Problem Solving')}
                </p>
                <h1 className="mt-1.5 font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
                  {t(uiLang, 'welcome_title')}
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  {pick(
                    uiLang,
                    'Arsip soal ekonomi dwibahasa, kontes berjangka waktu, dan edisi harian Peak Trillion.',
                    'A bilingual economics problem-solving archive, timed contests, and the Peak Trillion daily edition.'
                  )}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                <Link
                  href={
                    data?.starterProblemCode
                      ? `/problems/${encodeURIComponent(data.starterProblemCode)}?guest=1`
                      : '/daily'
                  }
                  className="btn-gold min-h-[44px]"
                >
                  <span>{pick(uiLang, 'Coba 1 Soal Contoh', 'Try 1 Sample Problem')}</span>
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </Link>
                <Link href="/daily" className="btn-ghost min-h-[44px]">
                  {pick(uiLang, 'Main Trillion Harian', 'Play Daily Trillion')}
                </Link>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Broadsheet 2-Column Editorial Grid Separated by Vertical 1px Hairline Rule */}
      <Container>
        {error && <ErrorNote message={error} />}

        {/* Authenticated Mistake-Review Retention Bar (strictly active uncleared count >= 1) */}
        {status === 'authed' && (data?.unreviewedMistakeCount ?? 0) >= 1 && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-line border-l-2 border-l-gold bg-panel px-4 py-3">
            <p className="text-sm font-medium text-fg">
              {pick(
                uiLang,
                `Ulas ${data!.unreviewedMistakeCount} Kesalahan`,
                `Review ${data!.unreviewedMistakeCount} ${
                  data!.unreviewedMistakeCount === 1 ? 'Mistake' : 'Mistakes'
                }`
              )}
            </p>
            <Link
              href="/problems?tab=review"
              className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-gold transition-colors hover:underline"
            >
              <span>{pick(uiLang, 'Buka Ulasan', 'Open Review')}</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </Link>
          </div>
        )}

        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-0">
          {/* Left Main Column (~65%) */}
          <div className="space-y-10 lg:col-span-8 lg:pr-9">
            {/* Today's Peak Trillion Feature Block (Borderless Broadsheet Lead Story) */}
            <section className="border-b border-line pb-8">
              <div className="flex items-center justify-between gap-3">
                <span className="eyebrow text-gold">
                  {pick(uiLang, 'Edisi Harian', 'Daily Edition')}
                  {data?.daily?.puzzle.puzzle_number
                    ? ` · NO. ${formatEditionNumber(data.daily.puzzle.puzzle_number)}`
                    : ''}
                  {data?.daily?.puzzle.puzzle_date ? ` · ${data.daily.puzzle.puzzle_date}` : ''}
                </span>
                <Link href="/daily" className="card-link">
                  {pick(uiLang, 'Buka Edisi →', 'Open Edition →')}
                </Link>
              </div>

              <div className="mt-4 flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1 space-y-3">
                  <h2 className="font-serif text-3xl font-medium tracking-tight text-fg sm:text-4xl">
                    {dailyTheme ?? 'Peak Trillion'}
                  </h2>
                  <p className="max-w-lg text-sm leading-relaxed text-muted">
                    {dailySubtitle ??
                      pick(
                        uiLang,
                        'Tujuh kategori ekonomi terbuka dengan jam 25 detik per ronde. Temukan jawaban valid paling langka untuk membangun valuasi brankas.',
                        'Seven open-ended economics categories on a 25-second clock. Name rarer valid answers to raise your treasury valuation.'
                      )}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-medium uppercase tracking-[0.12em] text-subtle">
                    <span className="mono tabular-nums">
                      {pick(uiLang, '7 Ronde · Maks $700M', '7 Rounds · Max $700M')}
                    </span>
                    {effectiveStreak > 0 && (
                      <>
                        <span>·</span>
                        <span className="mono tabular-nums text-gold">
                          {effectiveStreak}d {pick(uiLang, 'untai', 'streak')}
                        </span>
                      </>
                    )}
                    {data?.daily?.completed && (
                      <>
                        <span>·</span>
                        <span className="mono tabular-nums text-ac">
                          {pick(uiLang, 'Selesai', 'Completed')} ${data.daily.totalScore}M
                        </span>
                      </>
                    )}
                  </div>

                  <div className="pt-2">
                    <Link href="/daily" className="btn-gold">
                      <span>
                        {data?.daily?.completed
                          ? pick(uiLang, 'Lihat Brankas & Jawaban', 'View Vault & Answers')
                          : pick(uiLang, 'Mainkan Edisi Hari Ini', "Play Today's Edition")}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </Link>
                  </div>
                </div>

                {/* Minimalist Editorial Line-Art Engraving */}
                <div className="hidden shrink-0 sm:block">
                  <TreasuryHeroIllustration compact className="w-[152px]" />
                </div>
              </div>
            </section>

            {/* Active Contests Ledger */}
            <Panel
              title={t(uiLang, 'active_contests')}
              right={
                <Link href="/contests" className="card-link">
                  {pick(uiLang, 'Arsip kontes →', 'View archive →')}
                </Link>
              }
            >
              {loading ? (
                <Loading />
              ) : !data || data.activeContests.length === 0 ? (
                <EmptyState
                  action={
                    <Link href="/contests" className="card-link">
                      {pick(uiLang, 'Lihat kontes terdahulu →', 'Browse past contests →')}
                    </Link>
                  }
                >
                  {t(uiLang, 'no_contests')}
                </EmptyState>
              ) : (
                <table className="tbl">
                  <tbody>
                    {data.activeContests.map((c) => {
                      const now = Date.now();
                      const startMs = new Date(c.starts_at).getTime();
                      const isLive = now >= startMs;
                      return (
                        <tr key={c.id}>
                          <td>
                            <Link
                              href={`/contests/${c.slug}`}
                              className="font-serif text-base font-medium text-fg transition-colors hover:text-gold hover:underline"
                            >
                              {resolveLocalizedText({ id: c.title_id, en: c.title_en }, uiLang, c.slug)}
                            </Link>
                            <div className="mono mt-0.5 text-[11px] uppercase tracking-wider text-subtle">
                              {c.osn_level} · {c.duration_minutes} min
                            </div>
                          </td>
                          <td className="mono tabular-nums whitespace-nowrap text-right text-xs text-muted">
                            <span className={isLive ? 'font-medium text-ac' : ''}>
                              {isLive
                                ? pick(uiLang, 'Berakhir ', 'Ends in ')
                                : pick(uiLang, 'Mulai ', 'Starts in ')}
                              <CountdownTimer targetIso={isLive ? c.ends_at : c.starts_at} />
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </Panel>

            {/* Newspaper Dispatches / Announcements */}
            <Panel
              title={t(uiLang, 'announcements')}
              right={
                isAdmin ? (
                  <button
                    type="button"
                    onClick={() => setComposeOpen((v) => !v)}
                    className="card-link"
                  >
                    {composeOpen ? t(uiLang, 'cancel') : pick(uiLang, '+ Tulis', '+ Dispatch')}
                  </button>
                ) : undefined
              }
            >
              {composeOpen && isAdmin && (
                <form
                  onSubmit={handlePublishAnnouncement}
                  className="mb-4 space-y-3 border-b border-line pb-4 pt-3"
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
                    rows={2}
                    value={annBody}
                    onChange={(e) => setAnnBody(e.target.value)}
                    placeholder={pick(uiLang, 'Ringkasan singkat (opsional)…', 'Short note (optional)…')}
                    className="input"
                  />
                  <div className="flex justify-end">
                    <button type="submit" disabled={posting} className="btn-gold">
                      {pick(uiLang, 'Terbitkan', 'Publish')}
                    </button>
                  </div>
                </form>
              )}

              {loading ? (
                <Loading />
              ) : !data || data.announcements.length === 0 ? (
                <EmptyState
                  action={
                    isAdmin && !composeOpen ? (
                      <button
                        type="button"
                        onClick={() => setComposeOpen(true)}
                        className="card-link"
                      >
                        {pick(uiLang, 'Buat pengumuman →', 'Post announcement →')}
                      </button>
                    ) : undefined
                  }
                >
                  {t(uiLang, 'no_announcements')}
                </EmptyState>
              ) : (
                <div className="divide-y divide-line/70">
                  {data.announcements.map((a) => {
                    const author = data.profiles[a.author_id];
                    return (
                      <article key={a.id} className="py-4 first:pt-3">
                        <div className="flex items-baseline justify-between gap-4">
                          <h3 className="font-serif text-base font-medium text-fg">{a.title}</h3>
                          <span className="mono shrink-0 text-[11px] text-subtle">
                            {formatDate(a.created_at, uiLang)}
                          </span>
                        </div>
                        {a.body && (
                          <p className="mt-1.5 text-xs leading-relaxed text-muted">{a.body}</p>
                        )}
                        {author && (
                          <div className="mt-2 text-xs text-subtle">
                            <HandleBadge handle={author.handle} rating={author.rating} />
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </Panel>
          </div>

          {/* Right Rail (~35%) — Separated by crisp vertical 1px hairline rule */}
          <aside className="lg:col-span-4 lg:border-l lg:border-line lg:pl-8">
            <Panel
              title={t(uiLang, 'top_ratings')}
              right={
                <Link href="/ranking" className="card-link">
                  {t(uiLang, 'see_all')} →
                </Link>
              }
            >
              {loading ? (
                <Loading />
              ) : !data || data.topRatings.length === 0 ? (
                <EmptyState
                  action={
                    <Link href="/ranking" className="card-link">
                      {pick(uiLang, 'Peringkat →', 'Rankings →')}
                    </Link>
                  }
                >
                  {t(uiLang, 'no_rated')}
                </EmptyState>
              ) : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="w-8">#</th>
                      <th>{t(uiLang, 'col_user')}</th>
                      <th className="text-right">{t(uiLang, 'col_rating')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.topRatings.map((u, idx) => (
                      <tr key={u.id}>
                        <td
                          className={`mono tabular-nums text-xs ${
                            idx === 0
                              ? 'font-semibold text-gold'
                              : idx < 3
                                ? 'text-fg'
                                : 'text-subtle'
                          }`}
                        >
                          {idx + 1}
                        </td>
                        <td>
                          <HandleBadge handle={u.handle} rating={u.rating} />
                        </td>
                        <td
                          className={`mono tabular-nums text-right text-xs ${
                            idx === 0 ? 'font-semibold text-gold' : 'text-fg'
                          }`}
                        >
                          {u.rating}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          </aside>
        </div>
      </Container>
    </div>
  );
}
