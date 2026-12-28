'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  GraduationCap,
  MapPin,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { getHighResAvatarUrl, sanitizeEpigraphQuote } from '@/lib/avatar-utils';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { formatDateTime } from '@/lib/data';
import { pick, t } from '@/lib/i18n/dictionary';
import { resolveLocalizedTitle } from '@/lib/localize';
import { formatProvinceLabel } from '@/lib/indonesia-provinces';
import {
  computeTopicMastery,
  MasteryProblemCatalogItem,
  pillarLabel,
  recommendSmartTrainerProblem,
} from '@/lib/mastery';
import { normalizeProblemRows } from '@/lib/problems-api';
import { getProfileInkStyle } from '@/lib/profile-ink';
import { formatWebsiteHostname, getActivityGridWeeks } from '@/lib/profile-utils';
import {
  schoolOfThoughtLabel,
  trackLabel,
  validateHttpsWebsiteUrl,
} from '@/lib/profile-validation';
import {
  PUBLIC_PROFILE_BASE_COLUMNS,
  PUBLIC_PROFILE_COLUMNS,
  PUBLIC_SUBMISSION_COLUMNS,
  RATING_HISTORY_COLUMNS,
} from '@/lib/supabase/columns';
import { useLoad } from '@/lib/useLoad';
import type {
  ProfilePinsResponse,
  ProfileSocialLink,
  PublicProfile,
  PublicSubmission,
  RatingHistoryRow,
} from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { AdminDeleteSubmissionControl } from '@/components/ui/AdminDeleteSubmissionControl';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { SubmissionStatusBadge, VerdictPill } from '@/components/ui/StatusBadge';
import { RatingHistoryChart } from '@/components/profile/RatingHistoryChart';
import { PinnedShelf } from '@/components/profile/PinnedShelf';
import {
  ProfileAuthoredTab,
  ProfileMilestonesTab,
  ProfileSolvedTab,
} from '@/components/profile/ProfileDossierTabs';
import { ActivityHeatmap } from '@/components/charts/ActivityHeatmap';
import { TopicMasteryRadar } from '@/components/TopicMasteryRadar';

type ProfileTab = 'overview' | 'authored' | 'solved' | 'milestones';

function parseProfileTab(raw: string | null): ProfileTab {
  if (raw === 'authored' || raw === 'solved' || raw === 'milestones' || raw === 'overview') {
    return raw;
  }
  return 'overview';
}

interface ProfileOverviewData {
  profile: PublicProfile | null;
  submissions: PublicSubmission[];
  ratingHistory: RatingHistoryRow[];
  authoredCount: number;
  catalog: MasteryProblemCatalogItem[];
  ratingByProblemId: Record<string, number>;
  pins: ProfilePinsResponse;
}

export default function UserProfilePage() {
  const params = useParams<{ handle: string }>();
  const handle = decodeURIComponent(params.handle);
  const { supabase, user, isAdmin, uiLang, theme } = useAuth();

  const tabBarRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<ProfileTab>('overview');
  const [avatarModalOpen, setAvatarModalOpen] = useState(false);
  const [copiedDiscord, setCopiedDiscord] = useState(false);
  const [deletedSubIds, setDeletedSubIds] = useState<Set<string>>(() => new Set());
  const [adminSubNotice, setAdminSubNotice] = useState<string | null>(null);
  const [adminSubErr, setAdminSubErr] = useState<string | null>(null);

  // Sync initial active tab from `?tab=...` without triggering Next.js router navigations
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    setActiveTab(parseProfileTab(sp.get('tab')));
  }, [handle]);

  // Dismiss avatar preview dialog on Escape
  useEffect(() => {
    if (!avatarModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAvatarModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [avatarModalOpen]);

  const switchTab = useCallback((next: ProfileTab, shouldScroll = false) => {
    setActiveTab(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next === 'overview') url.searchParams.delete('tab');
      else url.searchParams.set('tab', next);
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
    if (shouldScroll) {
      window.requestAnimationFrame(() => {
        tabBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, []);

  const { data, loading, error, reload } = useLoad<ProfileOverviewData>(async () => {
    if (!supabase) {
      return {
        profile: null,
        submissions: [],
        ratingHistory: [],
        authoredCount: 0,
        catalog: [],
        ratingByProblemId: {},
        pins: { is_fallback: true, items: [] },
      };
    }

    let { data: prof, error: profErr } = await supabase
      .from('public_profiles')
      .select(PUBLIC_PROFILE_COLUMNS)
      .ilike('handle', handle)
      .maybeSingle();

    if (
      profErr &&
      /track|accent_ink|pinned_items|social_links|show_activity_grid/i.test(profErr.message)
    ) {
      const fallbackProf = await supabase
        .from('public_profiles')
        .select(PUBLIC_PROFILE_BASE_COLUMNS)
        .ilike('handle', handle)
        .maybeSingle();
      prof = fallbackProf.data as typeof prof;
      profErr = fallbackProf.error;
    }

    if (profErr) throw new Error(profErr.message);
    if (!prof) {
      return {
        profile: null,
        submissions: [],
        ratingHistory: [],
        authoredCount: 0,
        catalog: [],
        ratingByProblemId: {},
        pins: { is_fallback: true, items: [] },
      };
    }

    const userProf = prof as PublicProfile;

    // Fetch ONLY Overview essentials (never eagerly calls Authored/Solved/Milestones tab RPCs)
    const [subsRes, histRes, authCountRes, catalogRes, pinsRes] = await Promise.all([
      supabase
        .from('public_submissions')
        .select(PUBLIC_SUBMISSION_COLUMNS)
        .eq('user_id', userProf.id)
        .eq('attempt_number', 1)
        .order('created_at', { ascending: false })
        .limit(1000),
      supabase
        .from('rating_history')
        .select(RATING_HISTORY_COLUMNS)
        .eq('user_id', userProf.id)
        .order('created_at', { ascending: true }),
      supabase
        .from('problems_public')
        .select('id', { count: 'exact', head: true })
        .eq('author_id', userProf.id)
        .eq('status', 'published')
        .eq('visibility', 'public')
        .not('code', 'ilike', 'CNT-%')
        .not('code', 'ilike', 'PKC-CNT-%')
        .not('code', 'ilike', 'PKO-CNT-%'),
      supabase
        .from('problems_public')
        .select('id, code, domain, rating, problem_source, is_official, visibility, statements')
        .eq('status', 'published'),
      supabase.rpc('get_public_profile_pins_and_fallback', {
        p_profile_id: userProf.id,
      }),
    ]);

    const ratingByProblemId: Record<string, number> = {};
    const catalog: MasteryProblemCatalogItem[] = [];
    for (const r of normalizeProblemRows(catalogRes.data ?? [])) {
      if ((r.visibility ?? 'public') === 'contest_only') continue;
      const upperCode = r.code.toUpperCase();
      if (upperCode.startsWith('CNT-') || /^(?:PKC|PKO)-CNT-/.test(upperCode)) continue;
      ratingByProblemId[r.id] = r.rating;
      catalog.push({
        id: r.id,
        code: r.code,
        domain: r.domain,
        rating: r.rating,
        problem_source: r.problem_source ?? 'community',
        titleId: r.statements.id?.title,
        titleEn: r.statements.en?.title,
      });
    }

    let pins: ProfilePinsResponse = { is_fallback: true, items: [] };
    if (!pinsRes.error && pinsRes.data && typeof pinsRes.data === 'object') {
      const parsed = pinsRes.data as Partial<ProfilePinsResponse>;
      pins = {
        is_fallback: parsed.is_fallback !== false,
        items: Array.isArray(parsed.items) ? parsed.items : [],
      };
    }

    return {
      profile: userProf,
      submissions: (subsRes.data ?? []) as PublicSubmission[],
      ratingHistory: (histRes.data ?? []) as RatingHistoryRow[],
      authoredCount: authCountRes.count ?? 0,
      catalog,
      ratingByProblemId,
      pins,
    };
  }, [supabase, handle]);

  const visibleSubmissions = useMemo(
    () => (data?.submissions ?? []).filter((s) => !deletedSubIds.has(s.id)),
    [data?.submissions, deletedSubIds]
  );

  const mastery = useMemo(
    () =>
      data
        ? computeTopicMastery(visibleSubmissions, data.ratingByProblemId)
        : computeTopicMastery([]),
    [data, visibleSubmissions]
  );

  const solvedProblemIds = useMemo(
    () =>
      new Set(
        visibleSubmissions
          .filter((s) => s.verdict === 'AC' || s.is_correct === true || s.status === 'solved')
          .map((s) => s.problem_id)
      ),
    [visibleSubmissions]
  );

  const recommendation = useMemo(() => {
    if (!data?.profile) return null;
    const compRated =
      typeof data.profile.competitive_rated_count === 'number'
        ? data.profile.competitive_rated_count > 0
        : data.profile.rating > 0;
    const casRated = (data.profile.casual_rated_count ?? 0) > 0;
    return recommendSmartTrainerProblem({
      mastery,
      userRating: compRated ? data.profile.rating : 1200,
      userCasualRating: casRated ? (data.profile.casual_elo ?? 1200) : 1200,
      solvedProblemIds,
      catalog: data.catalog,
    });
  }, [data?.profile, data?.catalog, mastery, solvedProblemIds]);

  const handleCopyDiscord = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedDiscord(true);
      window.setTimeout(() => setCopiedDiscord(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  if (loading) {
    return (
      <Container>
        <Loading />
      </Container>
    );
  }
  if (error) {
    return (
      <Container>
        <ErrorNote message={error} />
      </Container>
    );
  }

  if (!data?.profile) {
    return (
      <Container>
        <Panel>
          <EmptyState>
            {pick(
              uiLang,
              `Pengguna "@${handle}" tidak ditemukan.`,
              `User "@${handle}" was not found.`
            )}
          </EmptyState>
        </Panel>
      </Container>
    );
  }

  const u = data.profile;
  const isOwnProfile = Boolean(user && user.id === u.id);
  const solvedCount = solvedProblemIds.size;
  const authoredCount = data.authoredCount;
  const isCompRated =
    typeof u.competitive_rated_count === 'number' ? u.competitive_rated_count > 0 : u.rating > 0;
  const isCasualRated = (u.casual_rated_count ?? 0) > 0;
  const displaySchool = u.school_name ?? u.school;
  const displayName = u.display_name?.trim() || null;

  const inkStyle = getProfileInkStyle(u.accent_ink, theme);
  const highResAvatarUrl = getHighResAvatarUrl(u.avatar_url);
  const favoriteQuote = sanitizeEpigraphQuote(u.favorite_quote);
  const quoteAuthor = favoriteQuote && u.quote_author?.trim() ? u.quote_author.trim() : null;
  const socialLinks: ProfileSocialLink[] = Array.isArray(u.social_links)
    ? u.social_links
        .filter(
          (l): l is ProfileSocialLink =>
            Boolean(l && typeof l.platform === 'string' && typeof l.value === 'string' && l.value.trim())
        )
        .slice(0, 2)
    : [];
  const showActivityGrid = u.show_activity_grid !== false;
  const activityWeeks = getActivityGridWeeks(u.created_at);

  const profileTabs: { id: ProfileTab; label: string }[] = [
    { id: 'overview', label: pick(uiLang, 'Ringkasan', 'Overview') },
    { id: 'authored', label: `${pick(uiLang, 'Soal Dibuat', 'Authored')} (${authoredCount})` },
    { id: 'solved', label: `${pick(uiLang, 'Diselesaikan', 'Solved')} (${solvedCount})` },
    { id: 'milestones', label: pick(uiLang, 'Tonggak', 'Milestones') },
  ];

  return (
    <div style={inkStyle}>
      <Container className="space-y-6">
        {/* Economist's Dossier Header */}
        <section className="border-b border-line pb-6">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div className="flex min-w-0 items-start gap-4 sm:gap-5">
              {/* Ink Spot 1: Sharp 96px/112px Avatar with Click-to-View 256px Preview */}
              <button
                type="button"
                onClick={() => setAvatarModalOpen(true)}
                aria-label={pick(
                  uiLang,
                  `Lihat foto profil ${displayName || `@${u.handle}`}`,
                  `View profile photo of ${displayName || `@${u.handle}`}`
                )}
                className="shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-canvas)]"
              >
                <UserAvatar
                  src={highResAvatarUrl}
                  name={displayName}
                  handle={u.handle}
                  size="xl"
                  className="h-24 w-24 sm:h-28 sm:w-28"
                  ringColor="var(--profile-ink-ring)"
                />
              </button>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {displayName ? (
                    <h1 className="break-words font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
                      {displayName}
                    </h1>
                  ) : (
                    <h1 className="break-words font-serif text-2xl font-medium italic text-gold sm:text-3xl">
                      @{u.handle}
                    </h1>
                  )}
                  {displayName && (
                    <span className="mono text-sm font-medium text-gold">@{u.handle}</span>
                  )}
                </div>

                {/* Ink Spot 3: Competition Track badge + optional Goal */}
                {(u.track || u.track_goal) && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    {u.track && (
                      <span
                        className="mono inline-flex items-center rounded-[2px] border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em]"
                        style={{
                          borderColor: 'var(--profile-ink-badge-border)',
                          color: 'var(--profile-ink-badge-text)',
                        }}
                      >
                        {trackLabel(u.track, uiLang)}
                      </span>
                    )}
                    {u.track_goal && (
                      <span className="text-xs text-muted">{u.track_goal}</span>
                    )}
                  </div>
                )}

                {u.bio && (
                  <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">{u.bio}</p>
                )}

                {/* Epigraph / Favorite Quote (never renders attribution alone) */}
                {favoriteQuote && (
                  <p className="mt-2 max-w-xl font-serif text-sm italic leading-relaxed text-fg/85">
                    &ldquo;{favoriteQuote}&rdquo;
                    {quoteAuthor && (
                      <span className="not-italic text-muted"> - {quoteAuthor}</span>
                    )}
                  </p>
                )}

                {/* Quiet Metadata Row: School, Province, School of Thought, Social Links, Customize */}
                {(displaySchool ||
                  u.province ||
                  u.school_of_thought ||
                  socialLinks.length > 0 ||
                  isOwnProfile) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[11px] font-medium text-muted">
                    {displaySchool && (
                      <span className="inline-flex items-center gap-1 uppercase tracking-[0.08em] text-fg/85">
                        <GraduationCap className="h-3.5 w-3.5 text-subtle" strokeWidth={1.5} />
                        <span>{displaySchool}</span>
                      </span>
                    )}
                    {displaySchool && u.province && <span className="text-subtle">·</span>}
                    {u.province && (
                      <span className="inline-flex items-center gap-1 uppercase tracking-[0.08em]">
                        <MapPin className="h-3.5 w-3.5 text-subtle" strokeWidth={1.5} />
                        <span>{formatProvinceLabel(u.province, uiLang)}</span>
                      </span>
                    )}
                    {u.school_of_thought && (
                      <>
                        {(displaySchool || u.province) && <span className="text-subtle">·</span>}
                        <span className="text-muted">
                          {schoolOfThoughtLabel(u.school_of_thought, uiLang)}
                        </span>
                      </>
                    )}
                    {socialLinks.map((link) => {
                      const hasPreceding = Boolean(
                        displaySchool || u.province || u.school_of_thought
                      );
                      if (link.platform === 'discord') {
                        return (
                          <React.Fragment key={`soc-${link.platform}`}>
                            {hasPreceding && <span className="text-subtle">·</span>}
                            <button
                              type="button"
                              onClick={() => void handleCopyDiscord(link.value)}
                              className="mono inline-flex items-center gap-1 text-[11px] text-muted transition-colors hover:text-fg hover:underline"
                            >
                              {copiedDiscord ? (
                                <>
                                  <Check className="h-3 w-3 text-ac" />
                                  <span className="text-ac">
                                    {pick(uiLang, 'Disalin', 'Copied')}
                                  </span>
                                </>
                              ) : (
                                <span>discord: {link.value}</span>
                              )}
                            </button>
                          </React.Fragment>
                        );
                      }
                      if (link.platform === 'website') {
                        const safeHref = validateHttpsWebsiteUrl(link.value);
                        if (!safeHref) return null;
                        return (
                          <React.Fragment key={`soc-${link.platform}`}>
                            {hasPreceding && <span className="text-subtle">·</span>}
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer nofollow"
                              className="mono text-[11px] text-muted transition-colors hover:text-gold hover:underline"
                            >
                              {formatWebsiteHostname(safeHref)}
                            </a>
                          </React.Fragment>
                        );
                      }
                      const href =
                        link.platform === 'x'
                          ? `https://x.com/${encodeURIComponent(link.value)}`
                          : `https://github.com/${encodeURIComponent(link.value)}`;
                      const prefix = link.platform === 'x' ? 'x/' : 'github/';
                      return (
                        <React.Fragment key={`soc-${link.platform}`}>
                          {hasPreceding && <span className="text-subtle">·</span>}
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="mono text-[11px] text-muted transition-colors hover:text-gold hover:underline"
                          >
                            {prefix}
                            {link.value}
                          </a>
                        </React.Fragment>
                      );
                    })}
                    {isOwnProfile && (
                      <>
                        {(displaySchool ||
                          u.province ||
                          u.school_of_thought ||
                          socialLinks.length > 0) && <span className="text-subtle">·</span>}
                        <Link
                          href="/settings?tab=profile"
                          className="inline-flex items-center gap-1 uppercase tracking-[0.08em] text-gold transition-colors hover:underline"
                        >
                          <SlidersHorizontal className="h-3 w-3" strokeWidth={1.5} />
                          <span>{t(uiLang, 'customize_profile')}</span>
                        </Link>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Financial-Ledger Stat Strip with Clickable SOLVED & AUTHORED Counters */}
            <div className="grid shrink-0 grid-cols-2 gap-y-3 border-t border-b border-line py-3 sm:flex sm:flex-wrap sm:items-center sm:divide-x sm:divide-line lg:border-y-0 lg:py-0">
              <div className="pr-4 text-left sm:px-4 sm:first:pl-0 lg:text-right">
                <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-gold/80">
                  {pick(uiLang, 'Kompetitif', 'Competitive')}
                </div>
                <div
                  className={`mono tabular-nums mt-0.5 text-lg font-medium ${
                    isCompRated ? 'text-gold' : 'text-muted'
                  }`}
                >
                  {isCompRated ? u.rating : t(uiLang, 'unrated')}
                </div>
              </div>
              <div className="pr-4 text-left sm:px-4 lg:text-right">
                <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">
                  Casual Elo
                </div>
                <div className="mono tabular-nums mt-0.5 text-lg font-medium text-fg">
                  {isCasualRated ? (u.casual_elo ?? 1200) : '—'}
                </div>
              </div>
              <div className="pr-4 text-left sm:px-4 lg:text-right">
                <button
                  type="button"
                  onClick={() => switchTab('solved', true)}
                  className="group min-h-[36px] text-left focus:outline-none focus-visible:underline lg:text-right"
                >
                  <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle group-hover:text-fg group-hover:underline">
                    {t(uiLang, 'solved')}
                  </div>
                  <div className="mono tabular-nums mt-0.5 text-lg font-medium text-ac group-hover:underline">
                    {solvedCount}
                  </div>
                </button>
              </div>
              <div className="pr-4 text-left sm:pl-4 sm:pr-0 lg:text-right">
                <button
                  type="button"
                  onClick={() => switchTab('authored', true)}
                  className="group min-h-[36px] text-left focus:outline-none focus-visible:underline lg:text-right"
                >
                  <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle group-hover:text-fg group-hover:underline">
                    {pick(uiLang, 'Soal', 'Authored')}
                  </div>
                  <div className="mono tabular-nums mt-0.5 text-lg font-medium text-fg group-hover:underline">
                    {authoredCount}
                  </div>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Ink Spot 2: Profile Navigation Tab Bar (synced to ?tab=...) */}
        <div
          ref={tabBarRef}
          role="tablist"
          aria-label={pick(uiLang, 'Tab profil', 'Profile sections')}
          className="flex gap-1 overflow-x-auto border-b border-line scroll-mt-[calc(var(--header-h)+1rem)]"
        >
          {profileTabs.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchTab(item.id, false)}
                className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-xs font-semibold uppercase tracking-[0.08em] transition-colors ${
                  active ? 'text-fg' : 'border-transparent text-muted hover:text-fg'
                }`}
                style={active ? { borderColor: 'var(--profile-ink-underline)' } : undefined}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* ── TAB 1: OVERVIEW ── */}
        {activeTab === 'overview' && (
          <div className="space-y-8">
            {/* Pinned Shelf (or public Recent Work fallback / owner inline link) */}
            <PinnedShelf
              items={data.pins.items}
              isFallback={data.pins.is_fallback}
              isOwnProfile={isOwnProfile}
              uiLang={uiLang}
            />

            {/* Topic Mastery + Weakest Topic */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <Panel
                title={pick(uiLang, 'PENGUASAAN TOPIK', 'TOPIC MASTERY')}
                className="lg:col-span-8"
              >
                <div className="space-y-3 py-3">
                  <p className="text-xs leading-relaxed text-muted">
                    {pick(
                      uiLang,
                      'Dihitung dari kesulitan soal dan akurasi percobaan pertama.',
                      'Based on solved difficulty and first-try accuracy.'
                    )}
                  </p>
                  <TopicMasteryRadar
                    mastery={mastery}
                    totalSubmissions={visibleSubmissions.length}
                  />
                </div>
              </Panel>

              <Panel
                title={
                  <span className="inline-flex items-center gap-1.5">
                    <Target className="h-3.5 w-3.5 text-gold" />
                    <span>{pick(uiLang, 'Topik terlemah', 'Weakest topic')}</span>
                  </span>
                }
                className="flex flex-col justify-between lg:col-span-4"
              >
                <div className="flex flex-1 flex-col justify-between space-y-4 py-3">
                  {recommendation && recommendation.problem ? (
                    <>
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-subtle">
                            {pick(uiLang, 'Saran berikutnya', 'Suggested next')}
                          </span>
                          <span className="mono tabular-nums rounded-[2px] border border-gold/30 bg-gold/10 px-2 py-0.5 text-[11px] font-semibold text-gold">
                            {recommendation.weakestScore} / 100
                          </span>
                        </div>

                        <div>
                          <h3 className="font-serif text-base font-medium text-fg">
                            {pillarLabel(recommendation.weakestPillar, uiLang)}
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-muted">
                            {recommendation.isMatchedWithin150
                              ? pick(
                                  uiLang,
                                  `Rating ${recommendation.problem.rating} (dekat dengan rating Anda)`,
                                  `Rating ${recommendation.problem.rating} (near your rating)`
                                )
                              : pick(
                                  uiLang,
                                  `Rating ${recommendation.problem.rating} (terdekat di topik ini)`,
                                  `Rating ${recommendation.problem.rating} (closest in topic)`
                                )}
                          </p>
                        </div>

                        <div className="rounded-[2px] border border-line bg-panel-alt/60 p-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="mono flex items-center gap-1.5 text-xs font-semibold text-gold">
                              {(recommendation.problem.problem_source ?? 'community') ===
                                'official' && <ShieldCheck className="h-3.5 w-3.5 text-ac" />}
                              <span>{recommendation.problem.code}</span>
                            </div>
                            <span className="mono tabular-nums text-[11px] text-muted">
                              Rating {recommendation.problem.rating}
                            </span>
                          </div>
                          {(() => {
                            const rt = resolveLocalizedTitle(
                              {
                                code: recommendation.problem.code,
                                title_id: recommendation.problem.titleId,
                                title_en: recommendation.problem.titleEn,
                              },
                              uiLang
                            );
                            return (
                              <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-serif text-xs font-medium leading-snug text-fg">
                                <span>{rt.text}</span>
                                <LangFallbackBadge
                                  isFallback={rt.isFallback}
                                  sourceLang={rt.sourceLang}
                                  uiLang={uiLang}
                                  className="self-center"
                                />
                              </div>
                            );
                          })()}
                        </div>
                      </div>

                      <Link
                        href={`/problems/${recommendation.problem.code}`}
                        className="btn min-h-[44px] w-full text-xs"
                      >
                        <span>
                          {pick(
                            uiLang,
                            `Kerjakan ${recommendation.problem.code}`,
                            `Try ${recommendation.problem.code}`
                          )}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </>
                  ) : (
                    <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
                      <CheckCircle2 className="h-6 w-6 text-ac" />
                      <h3 className="mt-2 font-serif text-sm font-medium text-fg">
                        {data.catalog.length === 0
                          ? pick(uiLang, 'Belum ada soal yang diterbitkan.', 'No published problems yet.')
                          : pick(
                              uiLang,
                              'Semua soal publik sudah diselesaikan.',
                              'All public problems solved.'
                            )}
                      </h3>
                      <Link href="/problems" className="btn-ghost mt-3 text-xs">
                        {t(uiLang, 'browse_problems')}
                      </Link>
                    </div>
                  )}
                </div>
              </Panel>
            </div>

            {/* Rating History + Adaptive Activity Grid */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <Panel
                title={pick(uiLang, 'Riwayat Rating', 'Rating History')}
                className={showActivityGrid ? 'lg:col-span-7' : 'lg:col-span-12'}
              >
                <div className="pt-3">
                  <RatingHistoryChart
                    submissions={visibleSubmissions}
                    contestHistory={data.ratingHistory}
                    currentCompetitiveRating={u.rating}
                    peakCompetitiveRating={u.max_rating}
                    competitiveRatedCount={u.competitive_rated_count ?? 0}
                    currentCasualElo={u.casual_elo ?? 1200}
                    casualRatedCount={u.casual_rated_count ?? 0}
                    isOwnProfile={isOwnProfile}
                    targetHandle={u.handle}
                  />
                </div>
              </Panel>

              {showActivityGrid && (
                <Panel
                  title={
                    uiLang === 'id'
                      ? `Aktivitas (${activityWeeks} minggu)`
                      : `Activity (${activityWeeks} weeks)`
                  }
                  className="lg:col-span-5"
                >
                  <div className="py-4">
                    <ActivityHeatmap
                      dates={visibleSubmissions.map((s) => s.created_at)}
                      weeksCount={activityWeeks}
                    />
                  </div>
                </Panel>
              )}
            </div>

            {!showActivityGrid && isOwnProfile && (
              <p className="text-xs text-muted">
                {pick(
                  uiLang,
                  'Kalender aktivitas disembunyikan dari profil publik. ',
                  'Activity grid hidden from public profile. '
                )}
                <Link href="/settings?tab=profile" className="text-gold hover:underline">
                  {pick(uiLang, 'Ubah di Pengaturan', 'Change in Settings')}
                </Link>
              </p>
            )}

            {/* Admin-only submission moderation drawer */}
            {isAdmin && visibleSubmissions.length > 0 && (
              <details className="border-t border-line pt-4">
                <summary className="cursor-pointer text-xs font-medium text-muted hover:text-fg">
                  {pick(
                    uiLang,
                    `Moderasi Pengumpulan Admin (${visibleSubmissions.length})`,
                    `Admin Submission Log (${visibleSubmissions.length})`
                  )}
                </summary>
                <div className="mt-3 space-y-2">
                  {adminSubErr && <ErrorNote message={adminSubErr} />}
                  {adminSubNotice && (
                    <div className="border-l-2 border-ac bg-ac/10 px-3 py-2 text-xs text-ac">
                      {adminSubNotice}
                    </div>
                  )}
                  <div className="overflow-x-auto border-t border-line">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>{t(uiLang, 'col_time')}</th>
                          <th>{t(uiLang, 'col_problem')}</th>
                          <th>{t(uiLang, 'col_verdict')}</th>
                          <th className="text-right">{t(uiLang, 'col_score')}</th>
                          <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleSubmissions.slice(0, 50).map((s) => (
                          <tr key={s.id}>
                            <td className="whitespace-nowrap text-xs text-muted">
                              {formatDateTime(s.created_at, uiLang)}
                            </td>
                            <td className="mono text-xs font-semibold">
                              <Link
                                href={`/problems/${s.problem_code}`}
                                className="text-fg hover:text-gold hover:underline"
                              >
                                {s.problem_code}
                              </Link>
                            </td>
                            <td>
                              {typeof s.correct_count === 'number' &&
                              typeof s.total_count === 'number' &&
                              s.total_count > 0 ? (
                                <SubmissionStatusBadge
                                  verdict={s.verdict}
                                  status={
                                    s.status ??
                                    (s.correct_count === s.total_count
                                      ? 'solved'
                                      : s.correct_count > 0
                                        ? 'partial'
                                        : 'incorrect')
                                  }
                                  uiLang={uiLang}
                                />
                              ) : (
                                <VerdictPill verdict={s.verdict} />
                              )}
                            </td>
                            <td className="mono tabular-nums text-right text-xs font-semibold">
                              {typeof s.correct_count === 'number' &&
                              typeof s.total_count === 'number' &&
                              s.total_count > 0
                                ? `${s.correct_count}/${s.total_count}`
                                : `${s.score}/${s.max_score}`}
                            </td>
                            <td className="whitespace-nowrap text-right">
                              <AdminDeleteSubmissionControl
                                supabase={supabase}
                                submissionId={s.id}
                                uiLang={uiLang}
                                onDeleted={(id) => {
                                  setDeletedSubIds((prev) => new Set(prev).add(id));
                                  setAdminSubErr(null);
                                  setAdminSubNotice(
                                    pick(
                                      uiLang,
                                      'Pengumpulan dihapus oleh admin.',
                                      'Submission deleted by admin.'
                                    )
                                  );
                                  invalidateCachePrefix('profile:');
                                  reload();
                                }}
                                onError={setAdminSubErr}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </details>
            )}
          </div>
        )}

        {/* ── TAB 2: AUTHORED (Lazy SWR + Pagination) ── */}
        {activeTab === 'authored' && (
          <ProfileAuthoredTab supabase={supabase} profileId={u.id} uiLang={uiLang} />
        )}

        {/* ── TAB 3: SOLVED (Lazy SWR + Pagination) ── */}
        {activeTab === 'solved' && (
          <ProfileSolvedTab supabase={supabase} profileId={u.id} uiLang={uiLang} />
        )}

        {/* ── TAB 4: MILESTONES (Lazy SWR) ── */}
        {activeTab === 'milestones' && (
          <ProfileMilestonesTab supabase={supabase} profileId={u.id} uiLang={uiLang} />
        )}
      </Container>

      {/* Minimal 256px Avatar Preview Dialog */}
      {avatarModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={pick(
            uiLang,
            `Pratinjau foto profil ${displayName || `@${u.handle}`}`,
            `Profile photo preview of ${displayName || `@${u.handle}`}`
          )}
          onClick={() => setAvatarModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex flex-col items-center gap-3 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5"
          >
            <button
              type="button"
              onClick={() => setAvatarModalOpen(false)}
              aria-label={pick(uiLang, 'Tutup pratinjau foto', 'Close photo preview')}
              className="absolute right-2.5 top-2.5 inline-flex h-8 w-8 items-center justify-center rounded-[2px] border border-[var(--border-hairline)] text-[var(--text-muted)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" strokeWidth={1.6} />
            </button>
            <UserAvatar
              src={highResAvatarUrl}
              name={displayName}
              handle={u.handle}
              size="xl"
              className="h-64 w-64 text-5xl"
              ringColor="var(--profile-ink-ring)"
            />
            <div className="text-center">
              {displayName && (
                <div className="font-serif text-base font-medium text-fg">{displayName}</div>
              )}
              <div className="mono text-xs text-gold">@{u.handle}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
