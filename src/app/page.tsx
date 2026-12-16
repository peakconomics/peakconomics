'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, t } from '@/lib/i18n/dictionary';
import { useLoad } from '@/lib/useLoad';
import { fetchProfiles, formatDate, ProfileMap } from '@/lib/data';
import type { Announcement, ArenaRoom, Contest, PublicProfile } from '@/lib/types';
import {
  Container,
  EmptyState,
  ErrorNote,
  GoogleButton,
  Loading,
  Panel,
} from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { CountdownTimer } from '@/components/ui/CountdownTimer';

interface HomeData {
  activeContests: Contest[];
  activeRooms: ArenaRoom[];
  announcements: Announcement[];
  topRatings: PublicProfile[];
  profiles: ProfileMap;
  mySolvedCount: number;
}

export default function HomePage() {
  const { supabase, status, user, profile, isAdmin, uiLang } = useAuth();
  const [composeOpen, setComposeOpen] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [posting, setPosting] = useState(false);
  const [postErr, setPostErr] = useState<string | null>(null);

  const { data, loading, error, reload } = useLoad<HomeData>(async () => {
    if (!supabase) {
      return {
        activeContests: [],
        activeRooms: [],
        announcements: [],
        topRatings: [],
        profiles: {},
        mySolvedCount: 0,
      };
    }

    const nowIso = new Date().toISOString();

    const [contestsRes, announcementsRes, topRes] = await Promise.all([
      supabase
        .from('contests')
        .select('*')
        .gte('ends_at', nowIso)
        .order('starts_at', { ascending: true })
        .limit(5),
      supabase
        .from('announcements')
        .select('*')
        .order('pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(5),
      supabase
        .from('public_profiles')
        .select('*')
        .order('rating', { ascending: false })
        .limit(50),
    ]);

    if (contestsRes.error) throw new Error(contestsRes.error.message);
    if (announcementsRes.error) throw new Error(announcementsRes.error.message);
    if (topRes.error) throw new Error(topRes.error.message);

    // Arena rooms require authenticated RLS policy; query only when logged in
    let activeRooms: ArenaRoom[] = [];
    if (user) {
      const roomsRes = await supabase
        .from('arena_rooms')
        .select('*')
        .in('status', ['waiting', 'in_progress'])
        .eq('is_public', true)
        .order('created_at', { ascending: false })
        .limit(5);
      if (!roomsRes.error) activeRooms = (roomsRes.data ?? []) as ArenaRoom[];
    }

    let mySolvedCount = 0;
    if (user) {
      const { data: solvedRows } = await supabase
        .from('submissions')
        .select('problem_id')
        .eq('user_id', user.id)
        .eq('verdict', 'AC');
      if (solvedRows) {
        mySolvedCount = new Set(solvedRows.map((r) => r.problem_id)).size;
      }
    }

    const announcements = (announcementsRes.data ?? []) as Announcement[];
    const profiles = await fetchProfiles(supabase, [
      ...announcements.map((a) => a.author_id),
      ...activeRooms.map((r) => r.host_id),
    ]);

    const rawTop = (topRes.data ?? []) as PublicProfile[];
    const hasDualCols = rawTop.some((p) => typeof p.competitive_rated_count === 'number');
    const topRatings = rawTop
      .filter((p) => (hasDualCols ? (p.competitive_rated_count ?? 0) > 0 : p.rating > 0))
      .slice(0, 10);

    return {
      activeContests: (contestsRes.data ?? []) as Contest[],
      activeRooms,
      announcements,
      topRatings,
      profiles,
      mySolvedCount,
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

  return (
    <div>
      {/* Tight Editorial Masthead on Base Canvas (No Tinted SaaS Hero Band) */}
      <section className="border-b border-line bg-canvas">
        <div className="mx-auto max-w-6xl px-4 py-5">
          {status === 'authed' && profile?.handle ? (
            <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <h1 className="font-serif text-lg font-bold tracking-tight text-fg sm:text-xl">
                    {t(uiLang, 'welcome_back')}
                  </h1>
                  <Link
                    href={`/u/${profile.handle}`}
                    className="mono text-base font-bold text-gold hover:underline sm:text-lg"
                  >
                    @{profile.handle}
                  </Link>
                </div>

                {/* Compact Inline Stat Pills */}
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span className="mono tabular-nums inline-flex items-center gap-1.5 rounded border border-gold/30 bg-gold/10 px-2 py-0.5 font-semibold text-gold">
                    <span className="font-sans text-[11px] font-medium opacity-80">
                      {pick(uiLang, 'Kompetitif', 'Competitive')}
                    </span>
                    <span>
                      {(typeof profile.competitive_rated_count === 'number'
                        ? profile.competitive_rated_count > 0
                        : profile.rating > 0)
                        ? profile.rating
                        : t(uiLang, 'unrated')}
                    </span>
                  </span>
                  <span className="mono tabular-nums inline-flex items-center gap-1.5 rounded border border-line bg-panel px-2 py-0.5 font-semibold text-fg">
                    <span className="font-sans text-[11px] font-medium text-muted">
                      Casual Elo
                    </span>
                    <span>
                      {(profile.casual_rated_count ?? 0) > 0 ? (profile.casual_elo ?? 1200) : '—'}
                    </span>
                  </span>
                  <span className="mono tabular-nums inline-flex items-center gap-1.5 rounded border border-line bg-panel px-2 py-0.5 font-semibold text-fg">
                    <span className="font-sans text-[11px] font-medium text-muted">
                      {t(uiLang, 'solved')}
                    </span>
                    <span className="text-ac">{data?.mySolvedCount ?? 0}</span>
                  </span>
                  {(profile.school_name ?? profile.school) && (
                    <span className="hidden rounded border border-line bg-panel px-2 py-0.5 text-[11px] text-muted sm:inline-block">
                      {profile.school_name ?? profile.school}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Link href="/problems" className="btn-gold text-xs">
                  <span>{t(uiLang, 'browse_problems')}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link href="/setter" className="btn-ghost text-xs">
                  {t(uiLang, 'open_setter')}
                </Link>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="max-w-2xl">
                <h1 className="font-serif text-xl font-bold tracking-tight text-fg sm:text-2xl">
                  {t(uiLang, 'welcome_title')}
                </h1>
                <p className="mt-1 text-xs leading-relaxed text-muted sm:text-sm">
                  {pick(
                    uiLang,
                    'Arsip soal dwibahasa OSN Ekonomi, kontes berjangka waktu, dan arena multipemain. Masuk dengan Google untuk menyimpan progres Anda.',
                    'Bilingual OSN Economics problem archive, timed contests, and multiplayer arena. Sign in with Google to track your progress.'
                  )}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                <GoogleButton />
                <Link href="/problems" className="btn-ghost text-xs">
                  {t(uiLang, 'browse_problems')}
                </Link>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Main Dense 2-Column Editorial Hub (Left 8/12, Right 4/12) */}
      <Container className="py-5">
        {error && <ErrorNote message={error} />}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Column */}
          <div className="space-y-4 lg:col-span-8">
            {/* Active Contests */}
            <Panel
              title={t(uiLang, 'active_contests')}
              right={
                <Link href="/contests" className="card-link">
                  {t(uiLang, 'see_all')}
                </Link>
              }
            >
              {loading ? (
                <Loading />
              ) : !data || data.activeContests.length === 0 ? (
                <EmptyState
                  action={
                    <Link href="/contests" className="card-link">
                      {pick(uiLang, 'Lihat arsip kontes →', 'View past contests →')}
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
                              className="font-medium text-fg transition-colors hover:text-gold hover:underline"
                            >
                              {uiLang === 'id' ? c.title_id : c.title_en}
                            </Link>
                            <div className="mono mt-0.5 text-[11px] text-muted">
                              {c.osn_level} · {c.duration_minutes} min
                            </div>
                          </td>
                          <td className="mono tabular-nums whitespace-nowrap text-right text-xs text-muted">
                            <span className={isLive ? 'font-semibold text-ac' : ''}>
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

            {/* Active Multiplayer Rooms */}
            <Panel
              title={t(uiLang, 'active_rooms')}
              right={
                <Link href="/arena" className="card-link">
                  {t(uiLang, 'lobby')}
                </Link>
              }
            >
              {loading ? (
                <Loading />
              ) : status !== 'authed' ? (
                <EmptyState
                  action={
                    <Link href="/login" className="card-link">
                      {t(uiLang, 'login')} →
                    </Link>
                  }
                >
                  {pick(
                    uiLang,
                    'Masuk dengan Google untuk melihat atau bergabung ke ruang multipemain.',
                    'Log in with Google to view or join multiplayer rooms.'
                  )}
                </EmptyState>
              ) : !data || data.activeRooms.length === 0 ? (
                <EmptyState
                  action={
                    <Link href="/arena" className="btn-ghost px-2.5 py-1 text-xs">
                      {t(uiLang, 'create_room')}
                    </Link>
                  }
                >
                  {t(uiLang, 'no_rooms')}
                </EmptyState>
              ) : (
                <table className="tbl">
                  <tbody>
                    {data.activeRooms.map((room) => {
                      const host = data.profiles[room.host_id];
                      return (
                        <tr key={room.id}>
                          <td className="mono w-24 text-xs font-bold text-gold">{room.code}</td>
                          <td>
                            <Link
                              href={`/arena/${room.code}`}
                              className="font-medium text-fg transition-colors hover:text-gold hover:underline"
                            >
                              {room.title}
                            </Link>
                            <div className="mt-0.5 text-xs text-muted">
                              {room.mode === 'lockout' ? 'Lockout' : 'Speed Race'} ·{' '}
                              {room.duration_minutes}m ·{' '}
                              <HandleBadge handle={host?.handle} rating={host?.rating} />
                            </div>
                          </td>
                          <td className="whitespace-nowrap text-right">
                            <Link href={`/arena/${room.code}`} className="card-link">
                              {pick(uiLang, 'Masuk →', 'Enter →')}
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </Panel>

            {/* Announcements */}
            <Panel
              title={t(uiLang, 'announcements')}
              right={
                isAdmin ? (
                  <button
                    type="button"
                    onClick={() => setComposeOpen((v) => !v)}
                    className="card-link"
                  >
                    {composeOpen ? t(uiLang, 'cancel') : pick(uiLang, '+ Tambah', '+ New')}
                  </button>
                ) : undefined
              }
            >
              {composeOpen && isAdmin && (
                <form
                  onSubmit={handlePublishAnnouncement}
                  className="space-y-2.5 border-b border-line bg-panel-alt/30 p-4"
                >
                  {postErr && <ErrorNote message={postErr} />}
                  <input
                    type="text"
                    required
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    placeholder={pick(uiLang, 'Judul pengumuman…', 'Announcement title…')}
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
                    <button type="submit" disabled={posting} className="btn text-xs">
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
                <div className="divide-y divide-line/60">
                  {data.announcements.map((a) => {
                    const author = data.profiles[a.author_id];
                    return (
                      <div key={a.id} className="px-4 py-3">
                        <div className="flex items-baseline justify-between gap-3">
                          <h3 className="font-serif text-sm font-bold text-fg">{a.title}</h3>
                          <span className="mono shrink-0 text-[11px] text-subtle">
                            {formatDate(a.created_at, uiLang)}
                          </span>
                        </div>
                        {a.body && <p className="mt-1 text-xs leading-relaxed text-muted">{a.body}</p>}
                        {author && (
                          <div className="mt-1.5 text-xs text-muted">
                            <HandleBadge handle={author.handle} rating={author.rating} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>
          </div>

          {/* Right Column — Top Ratings */}
          <aside className="lg:col-span-4">
            <Panel
              title={t(uiLang, 'top_ratings')}
              right={
                <Link href="/ranking" className="card-link">
                  {t(uiLang, 'see_all')}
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
                      <th className="w-10">#</th>
                      <th>{t(uiLang, 'col_user')}</th>
                      <th className="text-right">{t(uiLang, 'col_rating')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.topRatings.map((u, idx) => (
                      <tr key={u.id}>
                        <td
                          className={`mono tabular-nums text-xs ${
                            idx < 3 ? 'font-bold text-gold' : 'text-subtle'
                          }`}
                        >
                          {idx + 1}
                        </td>
                        <td>
                          <HandleBadge handle={u.handle} rating={u.rating} />
                        </td>
                        <td className="mono tabular-nums text-right text-xs font-semibold text-fg">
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
