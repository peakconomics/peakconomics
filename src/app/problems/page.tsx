'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Bookmark, ChevronDown, ShieldCheck, SlidersHorizontal, ThumbsUp } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  ALL_DOMAINS,
  domainLabel,
  pick,
  resolveProblemTitle,
  t,
} from '@/lib/i18n/dictionary';
import { fetchProfiles, formatDateTime, ProfileMap } from '@/lib/data';
import {
  buildMistakeNotebook,
  type MistakeNotebookEntry,
  type MistakeSubmissionRecord,
} from '@/lib/mistakes';
import { archiveFormatLabel, normalizeQuestionFormat } from '@/lib/osn-formats';
import { normalizeProblemRows, SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { useLoad } from '@/lib/useLoad';
import type {
  EconomicsDomain,
  Problem,
  ProblemSource,
  ProblemStat,
  PublicSubmission,
  Verdict,
} from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { AdminDeleteSubmissionControl } from '@/components/ui/AdminDeleteSubmissionControl';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';
import { StatusIcon, VerdictPill } from '@/components/ui/StatusBadge';
import { HandleBadge } from '@/components/ui/HandleBadge';

type ProblemsTab = ProblemSource | 'submissions' | 'review';
type ReviewFilter = 'mistakes' | 'bookmarks';
type ProblemSort = 'newest' | 'most_liked' | 'rating_asc' | 'rating_desc';
type ArchiveFormatFilter = 'ALL' | 'standard' | 'sebab_akibat' | 'kompleks_1234' | 'kompleks_bs' | 'essay';

type MistakeEntry = MistakeNotebookEntry<Problem>;

interface ArchiveData {
  problems: Problem[];
  problemById: Record<string, Problem>;
  stats: Record<string, ProblemStat>;
  userVerdict: Record<string, Verdict>;
  mySubmissionCount: number;
  activeMistakes: MistakeEntry[];
  clearedMistakes: MistakeEntry[];
  bookmarkedIds: string[];
}

interface SubmissionsData {
  submissions: PublicSubmission[];
  profiles: ProfileMap;
}

function parseTabParam(raw: string | null): ProblemsTab {
  if (raw === 'community') return 'community';
  if (raw === 'submissions') return 'submissions';
  if (raw === 'review') return 'review';
  return 'official';
}

function ProblemsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { supabase, status, user, isAdmin, uiLang } = useAuth();

  const [activeTab, setActiveTab] = useState<ProblemsTab>(() => parseTabParam(searchParams.get('tab')));
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('mistakes');
  const [query, setQuery] = useState('');
  const [domain, setDomain] = useState<EconomicsDomain | 'ALL'>('ALL');
  const [format, setFormat] = useState<ArchiveFormatFilter>('ALL');
  const [sortBy, setSortBy] = useState<ProblemSort>('newest');
  const [minRating, setMinRating] = useState<number>(600);
  const [maxRating, setMaxRating] = useState<number>(2600);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [resolvedMistakesOpen, setResolvedMistakesOpen] = useState(false);
  const [bookmarkedSet, setBookmarkedSet] = useState<Set<string>>(() => new Set());
  const [bookmarkBusyId, setBookmarkBusyId] = useState<string | null>(null);

  // Submissions sub-tab filters
  const [subScope, setSubScope] = useState<'mine' | 'all'>('mine');
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | 'AC' | 'WA' | 'PR'>('ALL');
  const [deletedSubIds, setDeletedSubIds] = useState<Set<string>>(() => new Set());
  const [subDeleteNotice, setSubDeleteNotice] = useState<string | null>(null);
  const [subDeleteErr, setSubDeleteErr] = useState<string | null>(null);

  useEffect(() => {
    const paramTab = searchParams.get('tab');
    if (paramTab) {
      setActiveTab(parseTabParam(paramTab));
    }
  }, [searchParams]);

  const switchTab = (next: ProblemsTab) => {
    setActiveTab(next);
    const url = next === 'official' ? '/problems' : `/problems?tab=${next}`;
    router.replace(url, { scroll: false });
  };

  const domainOptions = useMemo<EditorialSelectOption<EconomicsDomain | 'ALL'>[]>(
    () => [
      { value: 'ALL', label: `${t(uiLang, 'all')} — ${t(uiLang, 'col_domain')}` },
      ...ALL_DOMAINS.map((d) => ({ value: d, label: domainLabel(uiLang, d) })),
    ],
    [uiLang]
  );

  const formatOptions = useMemo<EditorialSelectOption<ArchiveFormatFilter>[]>(
    () => [
      { value: 'ALL', label: pick(uiLang, 'Semua Format', 'All Formats') },
      { value: 'standard', label: pick(uiLang, 'Pilihan Ganda', 'Multiple Choice') },
      { value: 'sebab_akibat', label: pick(uiLang, 'Sebab-Akibat', 'Cause & Effect') },
      { value: 'kompleks_1234', label: pick(uiLang, 'Kompleks 1-2-3-4', 'Multi-Statement') },
      { value: 'kompleks_bs', label: pick(uiLang, 'Benar-Salah', 'True/False') },
      { value: 'essay', label: pick(uiLang, 'Esai', 'Essay') },
    ],
    [uiLang]
  );

  const sortOptions = useMemo<EditorialSelectOption<ProblemSort>[]>(
    () => [
      { value: 'newest', label: pick(uiLang, 'Urut: Terbaru', 'Sort: Newest') },
      { value: 'most_liked', label: pick(uiLang, 'Urut: Paling Disukai', 'Sort: Most Liked') },
      { value: 'rating_asc', label: pick(uiLang, 'Rating: Rendah → Tinggi', 'Rating: Low → High') },
      { value: 'rating_desc', label: pick(uiLang, 'Rating: Tinggi → Rendah', 'Rating: High → Low') },
    ],
    [uiLang]
  );

  const { data, loading, error } = useLoad<ArchiveData>(async () => {
    if (!supabase) {
      return {
        problems: [],
        problemById: {},
        stats: {},
        userVerdict: {},
        mySubmissionCount: 0,
        activeMistakes: [],
        clearedMistakes: [],
        bookmarkedIds: [],
      };
    }

    let probsRes = await supabase
      .from('problems_public')
      .select('*')
      .eq('status', 'published')
      .order('created_at', { ascending: false });
    if (probsRes.error && /problems_public/i.test(probsRes.error.message)) {
      probsRes = await supabase
        .from('problems')
        .select(SAFE_PROBLEM_COLUMNS)
        .eq('status', 'published')
        .order('created_at', { ascending: false });
    }
    const statsRes = await supabase.from('problem_stats').select('*');
    if (probsRes.error) throw new Error(probsRes.error.message);

    // Exclude unreleased private `contest_only` problems from the public Problem Archive
    const problems = normalizeProblemRows(probsRes.data ?? []).filter(
      (p) => (p.visibility ?? 'public') !== 'contest_only'
    );
    const problemById: Record<string, Problem> = {};
    for (const p of problems) problemById[p.id] = p;

    const stats: Record<string, ProblemStat> = {};
    for (const s of (statsRes.data ?? []) as ProblemStat[]) stats[s.problem_id] = s;

    const userVerdict: Record<string, Verdict> = {};
    let mySubmissionCount = 0;
    let activeMistakes: MistakeEntry[] = [];
    let clearedMistakes: MistakeEntry[] = [];
    const bookmarkedIds: string[] = [];

    if (user) {
      const [subsRes, bmRes] = await Promise.all([
        supabase
          .from('submissions')
          .select('problem_id, verdict, attempt_number, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('problem_bookmarks')
          .select('problem_id, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false }),
      ]);

      const list = (subsRes.data ?? []) as MistakeSubmissionRecord[];
      mySubmissionCount = list.length;

      for (const s of list) {
        const cur = userVerdict[s.problem_id];
        if (cur !== 'AC') {
          if (s.verdict === 'AC') userVerdict[s.problem_id] = 'AC';
          else if (s.verdict === 'PR' && cur !== 'PR') userVerdict[s.problem_id] = 'PR';
          else if (!cur) userVerdict[s.problem_id] = s.verdict as Verdict;
        }
      }

      const notebook = buildMistakeNotebook(list, problemById);
      activeMistakes = notebook.active;
      clearedMistakes = notebook.cleared;

      if (!bmRes.error && Array.isArray(bmRes.data)) {
        for (const row of bmRes.data as { problem_id: string }[]) {
          bookmarkedIds.push(row.problem_id);
        }
      }
    }

    return {
      problems,
      problemById,
      stats,
      userVerdict,
      mySubmissionCount,
      activeMistakes,
      clearedMistakes,
      bookmarkedIds,
    };
  }, [supabase, user?.id]);

  useEffect(() => {
    if (data) {
      setBookmarkedSet(new Set(data.bookmarkedIds));
    }
  }, [data?.bookmarkedIds]);

  const toggleBookmark = async (problemId: string) => {
    if (!supabase || !user || bookmarkBusyId) return;
    const isCurrentlySaved = bookmarkedSet.has(problemId);
    const next = new Set(bookmarkedSet);
    if (isCurrentlySaved) next.delete(problemId);
    else next.add(problemId);

    setBookmarkedSet(next);
    setBookmarkBusyId(problemId);
    try {
      if (isCurrentlySaved) {
        const { error: delErr } = await supabase
          .from('problem_bookmarks')
          .delete()
          .eq('user_id', user.id)
          .eq('problem_id', problemId);
        if (delErr) {
          const rollback = new Set(next);
          rollback.add(problemId);
          setBookmarkedSet(rollback);
        }
      } else {
        const { error: insErr } = await supabase
          .from('problem_bookmarks')
          .upsert({ user_id: user.id, problem_id: problemId }, { onConflict: 'user_id,problem_id' });
        if (insErr) {
          const rollback = new Set(next);
          rollback.delete(problemId);
          setBookmarkedSet(rollback);
        }
      }
    } finally {
      setBookmarkBusyId(null);
    }
  };

  // Effective submissions scope: anonymous users default to recent public feed
  const effectiveSubScope: 'mine' | 'all' = status === 'authed' ? subScope : 'all';

  const {
    data: subData,
    loading: subLoading,
    error: subError,
  } = useLoad<SubmissionsData>(async () => {
    if (!supabase || activeTab !== 'submissions') {
      return { submissions: [], profiles: {} };
    }

    let q = supabase
      .from('public_submissions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);

    if (effectiveSubScope === 'mine' && user) {
      q = q.eq('user_id', user.id);
    }
    if (verdictFilter !== 'ALL') {
      q = q.eq('verdict', verdictFilter);
    }

    const res = await q;
    if (res.error) throw new Error(res.error.message);
    const submissions = (res.data ?? []) as PublicSubmission[];
    const profiles = await fetchProfiles(
      supabase,
      submissions.map((s) => s.user_id)
    );
    return { submissions, profiles };
  }, [supabase, activeTab, effectiveSubScope, user?.id, verdictFilter]);

  const officialCount = useMemo(
    () => (data?.problems ?? []).filter((p) => (p.problem_source ?? 'community') === 'official').length,
    [data?.problems]
  );

  const communityCount = useMemo(
    () => (data?.problems ?? []).filter((p) => (p.problem_source ?? 'community') !== 'official').length,
    [data?.problems]
  );

  const bookmarkedProblems = useMemo(() => {
    const out: Problem[] = [];
    if (!data) return out;
    for (const pid of bookmarkedSet) {
      const prob = data.problemById[pid];
      if (prob) out.push(prob);
    }
    return out;
  }, [data, bookmarkedSet]);

  const activeMistakeCount = data?.activeMistakes.length ?? 0;
  const totalMistakeCount = activeMistakeCount + (data?.clearedMistakes.length ?? 0);
  const reviewBadgeCount = activeMistakeCount + bookmarkedProblems.length;

  const activeFilterCount =
    (domain !== 'ALL' ? 1 : 0) +
    (format !== 'ALL' ? 1 : 0) +
    (sortBy !== 'newest' ? 1 : 0) +
    (minRating !== 600 || maxRating !== 2600 ? 1 : 0);

  const filtered = useMemo(() => {
    if (activeTab === 'submissions' || activeTab === 'review') return [];
    const q = query.trim().toLowerCase();
    const matched = (data?.problems ?? []).filter((p) => {
      if (p.status !== 'published') return false;
      const src: ProblemSource = p.problem_source ?? 'community';
      if (src !== activeTab) return false;
      if (domain !== 'ALL' && p.domain !== domain) return false;
      if (format !== 'ALL') {
        const qf = normalizeQuestionFormat(p.question_format, p.format);
        if (format === 'essay') {
          if (p.format !== 'ESSAY') return false;
        } else if (p.format !== 'MCQ' || qf !== format) {
          return false;
        }
      }
      if (p.rating < minRating || p.rating > maxRating) return false;
      if (q) {
        const inCode = (p.code ?? '').toLowerCase().includes(q);
        const inId = resolveProblemTitle(p, 'id', '').toLowerCase().includes(q);
        const inEn = resolveProblemTitle(p, 'en', '').toLowerCase().includes(q);
        if (!inCode && !inId && !inEn) return false;
      }
      return true;
    });

    return [...matched].sort((a, b) => {
      if (sortBy === 'most_liked') {
        const diff = (b.like_count ?? 0) - (a.like_count ?? 0);
        if (diff !== 0) return diff;
        return (a.dislike_count ?? 0) - (b.dislike_count ?? 0);
      }
      if (sortBy === 'rating_asc') return a.rating - b.rating;
      if (sortBy === 'rating_desc') return b.rating - a.rating;
      return (b.created_at ?? '').localeCompare(a.created_at ?? '');
    });
  }, [data?.problems, activeTab, query, domain, format, sortBy, minRating, maxRating]);

  return (
    <Container className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div>
          <p className="eyebrow">{pick(uiLang, 'Arsip Latihan', 'Problem Archive')}</p>
          <h1 className="mt-1 font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
            {t(uiLang, 'nav_problems')}
          </h1>
        </div>
        <div className="flex items-center gap-2.5">
          {status === 'authed' && (
            <Link href="/setter" className="btn-gold">
              {t(uiLang, 'propose_problem')}
            </Link>
          )}
        </div>
      </div>

      {/* Crisp Editorial Underline Tabs: Official | Community | My Submissions | Review */}
      <div
        className="flex flex-wrap items-center gap-6 border-b border-line"
        role="tablist"
        aria-label="Problem archive views"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'official'}
          onClick={() => switchTab('official')}
          className={`flex items-baseline gap-2 border-b-2 pb-2.5 text-sm font-medium transition-colors ${
            activeTab === 'official'
              ? 'border-gold text-fg'
              : 'border-transparent text-muted hover:text-fg'
          }`}
        >
          <span>{t(uiLang, 'official_problems')}</span>
          <span className="mono tabular-nums text-[11px] text-subtle">{officialCount}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'community'}
          onClick={() => switchTab('community')}
          className={`flex items-baseline gap-2 border-b-2 pb-2.5 text-sm font-medium transition-colors ${
            activeTab === 'community'
              ? 'border-gold text-fg'
              : 'border-transparent text-muted hover:text-fg'
          }`}
        >
          <span>{t(uiLang, 'community_problems')}</span>
          <span className="mono tabular-nums text-[11px] text-subtle">{communityCount}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'submissions'}
          onClick={() => switchTab('submissions')}
          className={`flex items-baseline gap-2 border-b-2 pb-2.5 text-sm font-medium transition-colors ${
            activeTab === 'submissions'
              ? 'border-gold text-fg'
              : 'border-transparent text-muted hover:text-fg'
          }`}
        >
          <span>
            {status === 'authed'
              ? pick(uiLang, 'Pengumpulan Saya', 'My Submissions')
              : t(uiLang, 'nav_submissions')}
          </span>
          {status === 'authed' && (
            <span className="mono tabular-nums text-[11px] text-subtle">
              {data?.mySubmissionCount ?? 0}
            </span>
          )}
        </button>

        {status === 'authed' && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'review'}
            onClick={() => switchTab('review')}
            className={`flex items-baseline gap-2 border-b-2 pb-2.5 text-sm font-medium transition-colors ${
              activeTab === 'review'
                ? 'border-gold text-fg'
                : 'border-transparent text-muted hover:text-fg'
            }`}
          >
            <span>{pick(uiLang, 'Ulasan', 'Review')}</span>
            <span className="mono tabular-nums text-[11px] text-subtle">{reviewBadgeCount}</span>
          </button>
        )}
      </div>

      {/* 1. OFFICIAL / COMMUNITY ARCHIVE VIEW */}
      {(activeTab === 'official' || activeTab === 'community') && (
        <>
          <div className="border-b border-line pb-4">
            {/* Mobile (<768px): Full-width search + collapsible Filters drawer button */}
            <div className="space-y-2.5 md:hidden">
              <div className="flex items-stretch gap-2">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t(uiLang, 'search_placeholder')}
                  className="input min-h-[44px] flex-1 text-base"
                />
                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen((v) => !v)}
                  aria-expanded={mobileFiltersOpen}
                  className={`btn-ghost min-h-[44px] shrink-0 px-3 text-xs ${
                    activeFilterCount > 0 ? 'border-gold text-gold' : ''
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>
                    {pick(uiLang, 'Filter', 'Filters')}
                    {activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                  </span>
                </button>
              </div>

              {mobileFiltersOpen && (
                <div className="space-y-3 rounded-[2px] border border-line bg-panel p-3.5">
                  <div>
                    <span className="label">{t(uiLang, 'col_domain')}</span>
                    <EditorialSelect
                      value={domain}
                      options={domainOptions}
                      onChange={setDomain}
                      ariaLabel={t(uiLang, 'col_domain')}
                    />
                  </div>
                  <div>
                    <span className="label">{t(uiLang, 'col_type')}</span>
                    <EditorialSelect
                      value={format}
                      options={formatOptions}
                      onChange={setFormat}
                      ariaLabel={t(uiLang, 'col_type')}
                    />
                  </div>
                  <div>
                    <span className="label">{pick(uiLang, 'Urutan', 'Sort')}</span>
                    <EditorialSelect
                      value={sortBy}
                      options={sortOptions}
                      onChange={setSortBy}
                      ariaLabel={pick(uiLang, 'Urutkan soal', 'Sort problems')}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted">
                    <span className="eyebrow">{t(uiLang, 'col_rating')}</span>
                    <input
                      type="number"
                      min={400}
                      max={3500}
                      step={100}
                      value={minRating}
                      onChange={(e) => setMinRating(Number(e.target.value) || 600)}
                      aria-label="Min rating"
                      className="input mono min-h-[44px] w-24 px-2 py-1 text-center text-base"
                    />
                    <span className="text-xs text-muted">–</span>
                    <input
                      type="number"
                      min={400}
                      max={3500}
                      step={100}
                      value={maxRating}
                      onChange={(e) => setMaxRating(Number(e.target.value) || 2600)}
                      aria-label="Max rating"
                      className="input mono min-h-[44px] w-24 px-2 py-1 text-center text-base"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Desktop (>=768px): Inline filter bar */}
            <div className="hidden md:block">
              <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-12">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t(uiLang, 'search_placeholder')}
                  className="input lg:col-span-4"
                />
                <div className="lg:col-span-3">
                  <EditorialSelect
                    value={domain}
                    options={domainOptions}
                    onChange={setDomain}
                    ariaLabel={t(uiLang, 'col_domain')}
                  />
                </div>
                <div className="lg:col-span-3">
                  <EditorialSelect
                    value={format}
                    options={formatOptions}
                    onChange={setFormat}
                    ariaLabel={t(uiLang, 'col_type')}
                  />
                </div>
                <div className="lg:col-span-2">
                  <EditorialSelect
                    value={sortBy}
                    options={sortOptions}
                    onChange={setSortBy}
                    ariaLabel={pick(uiLang, 'Urutkan soal', 'Sort problems')}
                  />
                </div>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span className="eyebrow">{t(uiLang, 'col_rating')}</span>
                <input
                  type="number"
                  min={400}
                  max={3500}
                  step={100}
                  value={minRating}
                  onChange={(e) => setMinRating(Number(e.target.value) || 600)}
                  aria-label="Min rating"
                  className="input mono w-20 px-2 py-1 text-center text-xs"
                />
                <span className="text-xs text-muted">–</span>
                <input
                  type="number"
                  min={400}
                  max={3500}
                  step={100}
                  value={maxRating}
                  onChange={(e) => setMaxRating(Number(e.target.value) || 2600)}
                  aria-label="Max rating"
                  className="input mono w-20 px-2 py-1 text-center text-xs"
                />
              </div>
            </div>
          </div>

          {/* Single-line Status Legend Directly Above Archive List */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              <StatusIcon verdict="AC" uiLang={uiLang} />
              <span>{pick(uiLang, 'Benar', 'Solved')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <StatusIcon verdict="WA" uiLang={uiLang} />
              <span>{pick(uiLang, 'Salah', 'Attempted')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <StatusIcon verdict="UNSOLVED" uiLang={uiLang} />
              <span>{pick(uiLang, 'Belum Dicoba', 'Unattempted')}</span>
            </span>
          </div>

          <Panel>
            {error && <ErrorNote message={error} />}
            {loading && !data ? (
              <Loading />
            ) : filtered.length === 0 ? (
              <EmptyState
                action={
                  status === 'authed' ? (
                    <Link href="/setter" className="btn text-xs">
                      {t(uiLang, 'propose_problem')}
                    </Link>
                  ) : undefined
                }
              >
                {(data?.problems.length ?? 0) === 0
                  ? t(uiLang, 'no_problems')
                  : pick(uiLang, 'Tidak ada soal yang cocok dengan filter.', 'No problems match the selected filters.')}
              </EmptyState>
            ) : (
              <>
                {/* Mobile (<768px): Single-Column Editorial Cards (Zero Horizontal Scroll) */}
                <div className="space-y-3 pt-2 md:hidden">
                  {filtered.map((p) => {
                    const title = resolveProblemTitle(p, uiLang, p.code);
                    const verdict = data?.userVerdict[p.id] ?? 'UNSOLVED';
                    const isSaved = bookmarkedSet.has(p.id);
                    const fmtLabel = archiveFormatLabel(p.format, p.question_format, uiLang);
                    return (
                      <article
                        key={p.id}
                        className="flex flex-col gap-3 rounded-[2px] border border-line bg-panel p-4"
                      >
                        {/* Top row: Code + Format label + Rating right-aligned */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                            <Link
                              href={`/problems/${p.code}`}
                              className="mono inline-flex items-center gap-1 text-xs font-semibold text-link hover:underline"
                            >
                              {(p.problem_source ?? 'community') === 'official' && (
                                <ShieldCheck className="h-3.5 w-3.5 text-ac" aria-hidden="true" />
                              )}
                              <span>{p.code}</span>
                            </Link>
                            <span className="text-subtle">·</span>
                            <span className="text-xs text-muted">{fmtLabel}</span>
                          </div>
                          <span className="mono tabular-nums shrink-0 text-xs font-semibold text-gold">
                            {p.rating}
                          </span>
                        </div>

                        {/* Middle row: Title at 16px, line-height 1.45 */}
                        <Link
                          href={`/problems/${p.code}`}
                          className="text-base font-medium leading-[1.45] text-fg transition-colors hover:text-gold"
                        >
                          {title}
                        </Link>

                        {/* Bottom row: Domain + Likes + Status glyph + 44x44px Bookmark */}
                        <div className="flex items-center justify-between gap-2 border-t border-line/60 pt-2.5 text-xs text-muted">
                          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="truncate">{domainLabel(uiLang, p.domain)}</span>
                            {activeTab === 'community' && (
                              <span className="mono tabular-nums inline-flex items-center gap-1">
                                <ThumbsUp className="h-3 w-3 text-ac" strokeWidth={1.5} />
                                <span>{p.like_count ?? 0}</span>
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <StatusIcon verdict={verdict} uiLang={uiLang} />
                            {status === 'authed' && (
                              <button
                                type="button"
                                disabled={bookmarkBusyId === p.id}
                                onClick={() => void toggleBookmark(p.id)}
                                aria-label={
                                  isSaved ? `Remove ${p.code} bookmark` : `Bookmark ${p.code}`
                                }
                                aria-pressed={isSaved}
                                className={`inline-flex h-11 w-11 items-center justify-center rounded-[2px] transition-colors ${
                                  isSaved ? 'text-gold' : 'text-subtle hover:text-fg'
                                }`}
                              >
                                <Bookmark
                                  className={`h-4 w-4 ${isSaved ? 'fill-gold text-gold' : ''}`}
                                  strokeWidth={1.5}
                                />
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>

                {/* Desktop (>=768px): High-Density Editorial Table */}
                <div className="hidden overflow-x-auto md:block">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th className="w-10 text-center">{t(uiLang, 'col_status')}</th>
                        <th>{t(uiLang, 'col_code')}</th>
                        <th>{t(uiLang, 'col_title')}</th>
                        <th>{t(uiLang, 'col_domain')}</th>
                        <th>{t(uiLang, 'col_type')}</th>
                        <th className="text-right">{t(uiLang, 'col_rating')}</th>
                        {activeTab === 'community' && (
                          <th className="text-right">{pick(uiLang, 'Suka', 'Likes')}</th>
                        )}
                        <th className="text-right">{t(uiLang, 'col_solved')}</th>
                        {status === 'authed' && <th className="w-8 text-right" />}
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((p) => {
                        const title = resolveProblemTitle(p, uiLang, p.code);
                        const stat = data?.stats[p.id];
                        const verdict = data?.userVerdict[p.id] ?? 'UNSOLVED';
                        const isSaved = bookmarkedSet.has(p.id);
                        return (
                          <tr key={p.id}>
                            <td className="text-center">
                              <div className="flex justify-center">
                                <StatusIcon verdict={verdict} uiLang={uiLang} />
                              </div>
                            </td>
                            <td className="mono whitespace-nowrap text-xs font-semibold">
                              <Link
                                href={`/problems/${p.code}`}
                                className="inline-flex items-center gap-1.5 text-link hover:underline"
                              >
                                {(p.problem_source ?? 'community') === 'official' && (
                                  <span title={t(uiLang, 'official_problems')}>
                                    <ShieldCheck className="h-3.5 w-3.5 text-ac" />
                                  </span>
                                )}
                                <span>{p.code}</span>
                              </Link>
                            </td>
                            <td>
                              <Link
                                href={`/problems/${p.code}`}
                                className="font-medium text-fg hover:text-link hover:underline"
                              >
                                {title}
                              </Link>
                            </td>
                            <td className="whitespace-nowrap text-xs text-muted">
                              {domainLabel(uiLang, p.domain)}
                            </td>
                            <td className="whitespace-nowrap text-xs text-muted">
                              {archiveFormatLabel(p.format, p.question_format, uiLang)}
                            </td>
                            <td className="mono tabular-nums text-right text-xs font-semibold text-fg">
                              {p.rating}
                            </td>
                            {activeTab === 'community' && (
                              <td className="mono tabular-nums whitespace-nowrap text-right text-xs text-muted">
                                <span className="inline-flex items-center justify-end gap-1">
                                  <ThumbsUp className="h-3 w-3 text-ac" strokeWidth={1.5} />
                                  <span>{p.like_count ?? 0}</span>
                                </span>
                              </td>
                            )}
                            <td className="mono tabular-nums text-right text-xs text-muted">
                              {stat?.solved ?? 0}
                            </td>
                            {status === 'authed' && (
                              <td className="text-right">
                                <button
                                  type="button"
                                  disabled={bookmarkBusyId === p.id}
                                  onClick={() => void toggleBookmark(p.id)}
                                  aria-label={
                                    isSaved ? `Remove ${p.code} bookmark` : `Bookmark ${p.code}`
                                  }
                                  aria-pressed={isSaved}
                                  className={`inline-flex h-7 w-7 items-center justify-center rounded-[2px] transition-colors ${
                                    isSaved ? 'text-gold' : 'text-subtle hover:text-fg'
                                  }`}
                                >
                                  <Bookmark
                                    className={`h-3.5 w-3.5 ${isSaved ? 'fill-gold text-gold' : ''}`}
                                    strokeWidth={1.5}
                                  />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Panel>
        </>
      )}

      {/* 2. SUBMISSIONS SUB-TAB */}
      {activeTab === 'submissions' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
            <div className="flex items-center gap-3">
              {status === 'authed' ? (
                <div className="flex items-center gap-4 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setSubScope('mine')}
                    className={`transition-colors ${
                      subScope === 'mine' ? 'font-semibold text-gold' : 'text-muted hover:text-fg'
                    }`}
                  >
                    {pick(uiLang, 'Milik Saya', 'Mine')}
                  </button>
                  <span className="text-line-strong">/</span>
                  <button
                    type="button"
                    onClick={() => setSubScope('all')}
                    className={`transition-colors ${
                      subScope === 'all' ? 'font-semibold text-gold' : 'text-muted hover:text-fg'
                    }`}
                  >
                    {pick(uiLang, 'Semua Pengumpulan', 'All Submissions')}
                  </button>
                </div>
              ) : (
                <span className="text-xs text-muted">
                  {pick(uiLang, 'Menampilkan pengumpulan publik terbaru.', 'Showing recent public submissions.')}
                </span>
              )}
            </div>

            <div className="inline-flex items-center gap-1.5 text-xs">
              {(['ALL', 'AC', 'WA', 'PR'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVerdictFilter(v)}
                  className={`mono rounded-[2px] border px-2 py-1 text-[11px] font-medium transition-colors ${
                    verdictFilter === v
                      ? 'border-gold text-gold'
                      : 'border-line text-muted hover:border-line-strong hover:text-fg'
                  }`}
                >
                  {v === 'ALL' ? t(uiLang, 'all') : v}
                </button>
              ))}
            </div>
          </div>

          <Panel>
            {subError && <ErrorNote message={subError} />}
            {subDeleteErr && <ErrorNote message={subDeleteErr} />}
            {subDeleteNotice && (
              <div className="mb-3 border-l-2 border-ac bg-ac/10 px-3 py-2 text-xs text-ac">
                {subDeleteNotice}
              </div>
            )}
            {subLoading && !subData ? (
              <Loading />
            ) : !subData || subData.submissions.filter((s) => !deletedSubIds.has(s.id)).length === 0 ? (
              <EmptyState
                action={
                  <button
                    type="button"
                    onClick={() => switchTab('official')}
                    className="btn-ghost text-xs"
                  >
                    {t(uiLang, 'browse_problems')}
                  </button>
                }
              >
                {t(uiLang, 'no_submissions')}
              </EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>{t(uiLang, 'col_time')}</th>
                      <th>{t(uiLang, 'col_user')}</th>
                      <th>{t(uiLang, 'col_problem')}</th>
                      <th>{t(uiLang, 'col_verdict')}</th>
                      <th className="text-right">{t(uiLang, 'col_score')}</th>
                      <th className="text-right">{pick(uiLang, 'Delta Elo', 'Elo Δ')}</th>
                      {isAdmin && <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {subData.submissions
                      .filter((s) => !deletedSubIds.has(s.id))
                      .map((s) => {
                      const prof = subData.profiles[s.user_id];
                      const prob = data?.problemById[s.problem_id];
                      const delta = s.rating_delta ?? 0;
                      const rated = Boolean(s.is_rated);
                      return (
                        <tr key={s.id}>
                          <td className="mono tabular-nums whitespace-nowrap text-xs text-muted">
                            {formatDateTime(s.created_at, uiLang)}
                          </td>
                          <td>
                            <HandleBadge handle={prof?.handle} rating={prof?.rating} />
                          </td>
                          <td className="mono text-xs">
                            {s.problem_code || prob?.code ? (
                              <Link
                                href={`/problems/${s.problem_code || prob?.code}`}
                                className="font-semibold text-link hover:underline"
                              >
                                {s.problem_code || prob?.code}
                              </Link>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                          <td>
                            <VerdictPill verdict={s.verdict} />
                          </td>
                          <td className="mono tabular-nums text-right text-xs text-fg">
                            {s.score} / {s.max_score}
                          </td>
                          <td className="mono tabular-nums text-right text-xs">
                            {rated && delta !== 0 ? (
                              <span className={delta > 0 ? 'font-semibold text-ac' : 'font-semibold text-wa'}>
                                {delta > 0 ? `+${delta}` : delta}
                                {s.rating_track === 'casual' ? ' (C)' : ''}
                              </span>
                            ) : (
                              <span className="text-subtle">—</span>
                            )}
                          </td>
                          {isAdmin && (
                            <td className="whitespace-nowrap text-right">
                              <AdminDeleteSubmissionControl
                                supabase={supabase}
                                submissionId={s.id}
                                uiLang={uiLang}
                                onDeleted={(id) => {
                                  setDeletedSubIds((prev) => new Set(prev).add(id));
                                  setSubDeleteErr(null);
                                  setSubDeleteNotice(
                                    pick(
                                      uiLang,
                                      'Pengumpulan berhasil dihapus oleh admin.',
                                      'Submission deleted by admin.'
                                    )
                                  );
                                }}
                                onError={setSubDeleteErr}
                              />
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}

      {/* 3. REVIEW SUB-TAB: MISTAKE NOTEBOOK & BOOKMARKS */}
      {activeTab === 'review' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
            <div className="flex items-center gap-4 text-xs font-medium">
              <button
                type="button"
                onClick={() => setReviewFilter('mistakes')}
                className={`transition-colors ${
                  reviewFilter === 'mistakes'
                    ? 'font-semibold text-gold'
                    : 'text-muted hover:text-fg'
                }`}
              >
                {pick(uiLang, 'Buku Kesalahan', 'Mistake Notebook')}{' '}
                <span className="mono tabular-nums text-[11px] text-subtle">
                  ({activeMistakeCount})
                </span>
              </button>
              <span className="text-line-strong">/</span>
              <button
                type="button"
                onClick={() => setReviewFilter('bookmarks')}
                className={`transition-colors ${
                  reviewFilter === 'bookmarks'
                    ? 'font-semibold text-gold'
                    : 'text-muted hover:text-fg'
                }`}
              >
                {pick(uiLang, 'Tersimpan', 'Bookmarked')}{' '}
                <span className="mono tabular-nums text-[11px] text-subtle">
                  ({bookmarkedProblems.length})
                </span>
              </button>
            </div>
            <p className="text-xs text-subtle">
              {reviewFilter === 'mistakes'
                ? pick(
                    uiLang,
                    'Terisi otomatis dari soal yang salah pada Percobaan ke-1.',
                    'Auto-populated from problems missed on Attempt #1.'
                  )
                : pick(
                    uiLang,
                    'Soal pilihan yang Anda tandai untuk dipelajari ulang.',
                    'Problems you saved for targeted revision.'
                  )}
            </p>
          </div>

          <Panel>
            {loading && !data ? (
              <Loading />
            ) : reviewFilter === 'mistakes' ? (
              !data || totalMistakeCount === 0 ? (
                <EmptyState
                  action={
                    <button
                      type="button"
                      onClick={() => switchTab('official')}
                      className="btn-ghost text-xs"
                    >
                      {t(uiLang, 'browse_problems')}
                    </button>
                  }
                >
                  {pick(
                    uiLang,
                    'Belum ada catatan kesalahan. Soal yang salah pada Percobaan ke-1 akan otomatis masuk di sini.',
                    'Your Mistake Notebook is clear. Any problem missed on Attempt #1 appears here automatically.'
                  )}
                </EmptyState>
              ) : (
                <div className="space-y-5">
                  {/* Active (Uncleared) Mistakes First */}
                  {data.activeMistakes.length === 0 ? (
                    <div className="border-b border-line/70 py-3 text-xs text-ac">
                      {pick(
                        uiLang,
                        'Semua kesalahan percobaan pertama Anda sudah berhasil diselesaikan.',
                        'All Attempt #1 mistakes have been cleared in practice.'
                      )}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="tbl">
                        <thead>
                          <tr>
                            <th>{t(uiLang, 'col_code')}</th>
                            <th>{t(uiLang, 'col_title')}</th>
                            <th>{t(uiLang, 'col_domain')}</th>
                            <th>{t(uiLang, 'col_status')}</th>
                            <th className="text-right">{t(uiLang, 'col_rating')}</th>
                            <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.activeMistakes.map((m) => (
                            <tr key={m.problem.id}>
                              <td className="mono whitespace-nowrap text-xs font-semibold text-link">
                                <Link href={`/problems/${m.problem.code}`} className="hover:underline">
                                  {m.problem.code}
                                </Link>
                              </td>
                              <td className="font-medium text-fg">
                                <Link href={`/problems/${m.problem.code}`} className="hover:text-gold hover:underline">
                                  {resolveProblemTitle(m.problem, uiLang, m.problem.code)}
                                </Link>
                              </td>
                              <td className="whitespace-nowrap text-xs text-muted">
                                {domainLabel(uiLang, m.problem.domain)}
                              </td>
                              <td className="whitespace-nowrap text-xs">
                                <span className="mono text-[11px] font-semibold uppercase tracking-wider text-wa">
                                  {pick(uiLang, 'Belum Terpecahkan', 'Needs Review')}
                                </span>
                              </td>
                              <td className="mono tabular-nums text-right text-xs font-semibold text-fg">
                                {m.problem.rating}
                              </td>
                              <td className="whitespace-nowrap text-right">
                                <Link
                                  href={`/problems/${m.problem.code}`}
                                  className="text-xs font-medium text-gold hover:underline"
                                >
                                  {pick(uiLang, 'Latih ulang →', 'Re-drill →')}
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Collapsible Resolved / Cleared Mistakes Section */}
                  {data.clearedMistakes.length > 0 && (
                    <div className="rounded-[2px] border border-line bg-panel/50">
                      <button
                        type="button"
                        aria-expanded={resolvedMistakesOpen}
                        onClick={() => setResolvedMistakesOpen((v) => !v)}
                        className="flex min-h-[44px] w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-medium text-fg transition-colors hover:text-gold"
                      >
                        <span className="mono text-[11px] uppercase tracking-[0.1em] text-muted">
                          {pick(
                            uiLang,
                            `Kesalahan Tuntas (${data.clearedMistakes.length})`,
                            `Resolved Mistakes (${data.clearedMistakes.length})`
                          )}
                        </span>
                        <ChevronDown
                          strokeWidth={1.5}
                          className={`h-4 w-4 text-muted transition-transform ${
                            resolvedMistakesOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {resolvedMistakesOpen && (
                        <div className="overflow-x-auto border-t border-line px-3 py-1">
                          <table className="tbl">
                            <thead>
                              <tr>
                                <th>{t(uiLang, 'col_code')}</th>
                                <th>{t(uiLang, 'col_title')}</th>
                                <th>{t(uiLang, 'col_domain')}</th>
                                <th>{t(uiLang, 'col_status')}</th>
                                <th className="text-right">{t(uiLang, 'col_rating')}</th>
                                <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {data.clearedMistakes.map((m) => (
                                <tr key={m.problem.id}>
                                  <td className="mono whitespace-nowrap text-xs font-semibold text-link">
                                    <Link href={`/problems/${m.problem.code}`} className="hover:underline">
                                      {m.problem.code}
                                    </Link>
                                  </td>
                                  <td className="font-medium text-fg">
                                    <Link
                                      href={`/problems/${m.problem.code}`}
                                      className="hover:text-gold hover:underline"
                                    >
                                      {resolveProblemTitle(m.problem, uiLang, m.problem.code)}
                                    </Link>
                                  </td>
                                  <td className="whitespace-nowrap text-xs text-muted">
                                    {domainLabel(uiLang, m.problem.domain)}
                                  </td>
                                  <td className="whitespace-nowrap text-xs">
                                    <span className="mono inline-block rounded-[2px] border border-ac/50 bg-ac/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ac">
                                      {pick(uiLang, 'Tuntas', 'Cleared')}
                                    </span>
                                  </td>
                                  <td className="mono tabular-nums text-right text-xs font-semibold text-fg">
                                    {m.problem.rating}
                                  </td>
                                  <td className="whitespace-nowrap text-right">
                                    <Link
                                      href={`/problems/${m.problem.code}`}
                                      className="text-xs font-medium text-muted hover:text-gold hover:underline"
                                    >
                                      {pick(uiLang, 'Buka →', 'View →')}
                                    </Link>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            ) : bookmarkedProblems.length === 0 ? (
              <EmptyState
                action={
                  <button
                    type="button"
                    onClick={() => switchTab('official')}
                    className="btn-ghost text-xs"
                  >
                    {t(uiLang, 'browse_problems')}
                  </button>
                }
              >
                {pick(
                  uiLang,
                  'Belum ada soal yang disimpan. Klik ikon bookmark pada soal mana pun untuk menyimpannya di sini.',
                  'No bookmarked problems yet. Click the bookmark icon on any problem to save it here.'
                )}
              </EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="w-10 text-center">{t(uiLang, 'col_status')}</th>
                      <th>{t(uiLang, 'col_code')}</th>
                      <th>{t(uiLang, 'col_title')}</th>
                      <th>{t(uiLang, 'col_domain')}</th>
                      <th className="text-right">{t(uiLang, 'col_rating')}</th>
                      <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bookmarkedProblems.map((p) => {
                      const verdict = data?.userVerdict[p.id] ?? 'UNSOLVED';
                      return (
                        <tr key={p.id}>
                          <td className="text-center">
                            <div className="flex justify-center">
                              <StatusIcon verdict={verdict} uiLang={uiLang} />
                            </div>
                          </td>
                          <td className="mono whitespace-nowrap text-xs font-semibold text-link">
                            <Link href={`/problems/${p.code}`} className="hover:underline">
                              {p.code}
                            </Link>
                          </td>
                          <td className="font-medium text-fg">
                            <Link href={`/problems/${p.code}`} className="hover:text-gold hover:underline">
                              {resolveProblemTitle(p, uiLang, p.code)}
                            </Link>
                          </td>
                          <td className="whitespace-nowrap text-xs text-muted">
                            {domainLabel(uiLang, p.domain)}
                          </td>
                          <td className="mono tabular-nums text-right text-xs font-semibold text-fg">
                            {p.rating}
                          </td>
                          <td className="whitespace-nowrap text-right">
                            <div className="inline-flex items-center gap-3">
                              <button
                                type="button"
                                disabled={bookmarkBusyId === p.id}
                                onClick={() => void toggleBookmark(p.id)}
                                className="text-[11px] text-muted hover:text-wa"
                              >
                                {pick(uiLang, 'Hapus', 'Remove')}
                              </button>
                              <Link
                                href={`/problems/${p.code}`}
                                className="text-xs font-medium text-gold hover:underline"
                              >
                                {pick(uiLang, 'Kerjakan →', 'Solve →')}
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
    </Container>
  );
}

export default function ProblemsPage() {
  return (
    <Suspense
      fallback={
        <Container>
          <Loading />
        </Container>
      }
    >
      <ProblemsContent />
    </Suspense>
  );
}
