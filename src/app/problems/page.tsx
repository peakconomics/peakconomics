'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Bookmark, ShieldCheck, SlidersHorizontal, ThumbsUp } from 'lucide-react';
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
  normalizeEssayParts,
  type EssayPeerReviewRecord,
  type PeerReviewQueueItem,
  type PeerReviewRubricScoreItem,
} from '@/lib/essay-types';
import {
  buildMistakeNotebook,
  type MistakeNotebookEntry,
  type MistakeSubmissionRecord,
} from '@/lib/mistakes';
import { archiveFormatLabel, normalizeQuestionFormat } from '@/lib/osn-formats';
import { isOfficialProblem, normalizeProblemRows, SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { useLoad } from '@/lib/useLoad';
import type {
  EconomicsDomain,
  Problem,
  ProblemSource,
  ProblemStat,
  PublicSubmission,
  SubmissionRow,
  Verdict,
} from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { AdminDeleteSubmissionControl } from '@/components/ui/AdminDeleteSubmissionControl';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';
import { StatusIcon, VerdictPill } from '@/components/ui/StatusBadge';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { SubmissionDetailDrawer } from '@/components/problems/SubmissionDetailDrawer';
import { PeerReviewTab } from '@/components/problems/PeerReviewTab';

type ProblemsTab = ProblemSource | 'submissions' | 'review';
type ProblemSort = 'newest' | 'most_liked' | 'rating_asc' | 'rating_desc';
type ArchiveFormatFilter = 'ALL' | 'standard' | 'sebab_akibat' | 'kompleks_1234' | 'kompleks_bs' | 'essay';

type MistakeEntry = MistakeNotebookEntry<Problem>;

interface ArchiveData {
  problems: Problem[];
  problemById: Record<string, Problem>;
  stats: Record<string, ProblemStat>;
  userVerdict: Record<string, Verdict>;
  mySubmissionCount: number;
  myEssaySubmissions: SubmissionRow[];
  peerReviewsBySubId: Record<string, EssayPeerReviewRecord[]>;
  peerQueue: PeerReviewQueueItem[];
  activeMistakes: MistakeEntry[];
  clearedMistakes: MistakeEntry[];
  bookmarkedIds: string[];
}

interface SubmissionsData {
  mySubmissions: SubmissionRow[];
  publicSubmissions: PublicSubmission[];
  profiles: ProfileMap;
  extraProblemsById: Record<string, Problem>;
}

function normalizePeerQueueRows(rows: unknown): PeerReviewQueueItem[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r) => ({
      submission_id: String(r.submission_id ?? ''),
      problem_id: String(r.problem_id ?? ''),
      problem_code: String(r.problem_code ?? ''),
      title_id: String(r.title_id ?? ''),
      title_en: String(r.title_en ?? ''),
      domain: String(r.domain ?? 'microeconomics'),
      statement_id: String(r.statement_id ?? ''),
      statement_en: String(r.statement_en ?? ''),
      essay_parts: normalizeEssayParts(r.essay_parts),
      rubric_criteria: Array.isArray(r.rubric_criteria)
        ? (r.rubric_criteria as PeerReviewQueueItem['rubric_criteria'])
        : [],
      essay_answers:
        r.essay_answers && typeof r.essay_answers === 'object' && !Array.isArray(r.essay_answers)
          ? (r.essay_answers as Record<string, string>)
          : {},
      submitted_at: String(r.submitted_at ?? ''),
      solver_alias: String(r.solver_alias ?? 'Solver'),
      existing_review_count: Number(r.existing_review_count) || 0,
    }))
    .filter((item) => item.submission_id.length > 0);
}

function normalizePeerReviewRecords(rows: unknown): Record<string, EssayPeerReviewRecord[]> {
  const bySub: Record<string, EssayPeerReviewRecord[]> = {};
  if (!Array.isArray(rows)) return bySub;
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const subId = String(r.submission_id ?? '');
    if (!subId) continue;
    const scores: PeerReviewRubricScoreItem[] = Array.isArray(r.rubric_scores)
      ? r.rubric_scores
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((x, idx) => ({
            criterion_id: typeof x.criterion_id === 'string' ? x.criterion_id : `c${idx + 1}`,
            criterion_title:
              typeof x.criterion_title === 'string' ? x.criterion_title : `Criterion ${idx + 1}`,
            part_label: typeof x.part_label === 'string' ? x.part_label : null,
            awarded_points: Number(x.awarded_points) || 0,
            max_points: Number(x.max_points) || 0,
          }))
      : [];
    const rec: EssayPeerReviewRecord = {
      id: String(r.id ?? ''),
      submission_id: subId,
      problem_id: String(r.problem_id ?? ''),
      reviewer_id: String(r.reviewer_id ?? ''),
      rubric_scores: scores,
      total_score: Number(r.total_score) || 0,
      max_score: Number(r.max_score) || 0,
      feedback: String(r.feedback ?? ''),
      created_at: String(r.created_at ?? ''),
    };
    (bySub[subId] ??= []).push(rec);
  }
  return bySub;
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
  const [query, setQuery] = useState('');
  const [domain, setDomain] = useState<EconomicsDomain | 'ALL'>('ALL');
  const [format, setFormat] = useState<ArchiveFormatFilter>('ALL');
  const [sortBy, setSortBy] = useState<ProblemSort>('newest');
  const [minRating, setMinRating] = useState<number>(600);
  const [maxRating, setMaxRating] = useState<number>(2600);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [bookmarkedSet, setBookmarkedSet] = useState<Set<string>>(() => new Set());
  const [bookmarkBusyId, setBookmarkBusyId] = useState<string | null>(null);

  // Submissions sub-tab filters & detail drawer
  const [subScope, setSubScope] = useState<'mine' | 'all'>('mine');
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | 'AC' | 'WA' | 'PR'>('ALL');
  const [deletedSubIds, setDeletedSubIds] = useState<Set<string>>(() => new Set());
  const [subDeleteNotice, setSubDeleteNotice] = useState<string | null>(null);
  const [subDeleteErr, setSubDeleteErr] = useState<string | null>(null);
  const [detailSubmission, setDetailSubmission] = useState<SubmissionRow | null>(null);
  const [subOverrides, setSubOverrides] = useState<Record<string, Partial<SubmissionRow>>>({});

  // Live Peer Review Queue & status overrides
  const [reviewedQueueIds, setReviewedQueueIds] = useState<Set<string>>(() => new Set());
  const [peerStatusOverrides, setPeerStatusOverrides] = useState<Record<string, 'open' | 'none'>>({});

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
        myEssaySubmissions: [],
        peerReviewsBySubId: {},
        peerQueue: [],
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
    let myEssaySubmissions: SubmissionRow[] = [];
    let peerReviewsBySubId: Record<string, EssayPeerReviewRecord[]> = {};
    let peerQueue: PeerReviewQueueItem[] = [];
    let activeMistakes: MistakeEntry[] = [];
    let clearedMistakes: MistakeEntry[] = [];
    const bookmarkedIds: string[] = [];

    if (user) {
      const [subsRes, bmRes, queueRes] = await Promise.all([
        supabase
          .from('submissions')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('problem_bookmarks')
          .select('problem_id, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false }),
        supabase.rpc('get_peer_review_queue', { p_limit: 30 }),
      ]);

      const allMyRows = (subsRes.data ?? []) as SubmissionRow[];
      mySubmissionCount = allMyRows.length;
      myEssaySubmissions = allMyRows
        .filter((r) => r.format === 'ESSAY')
        .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));

      if (!queueRes.error && Array.isArray(queueRes.data)) {
        peerQueue = normalizePeerQueueRows(queueRes.data);
      }

      if (myEssaySubmissions.length > 0) {
        const essaySubIds = myEssaySubmissions.map((s) => s.id);
        const peerRevRes = await supabase
          .from('essay_peer_reviews')
          .select('id, submission_id, problem_id, reviewer_id, rubric_scores, total_score, max_score, feedback, created_at')
          .in('submission_id', essaySubIds)
          .order('created_at', { ascending: false });
        if (!peerRevRes.error && Array.isArray(peerRevRes.data)) {
          peerReviewsBySubId = normalizePeerReviewRecords(peerRevRes.data);
        }
      }

      const list: MistakeSubmissionRecord[] = allMyRows.map((s) => ({
        problem_id: s.problem_id,
        verdict:
          s.status === 'solved' || s.is_correct === true || s.verdict === 'AC'
            ? 'AC'
            : s.status === 'pending_review' || s.verdict === 'PR'
              ? 'PR'
              : 'WA',
        attempt_number: s.attempt_number,
        created_at: s.created_at,
      }));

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
      myEssaySubmissions,
      peerReviewsBySubId,
      peerQueue,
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
      return { mySubmissions: [], publicSubmissions: [], profiles: {}, extraProblemsById: {} };
    }

    if (effectiveSubScope === 'mine' && user) {
      // Fetch ALL persisted rows (MCQ + Essay) directly from `public.submissions` for `auth.uid()`
      let q = supabase
        .from('submissions')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(200);

      if (verdictFilter !== 'ALL') {
        q = q.eq('verdict', verdictFilter);
      }

      const res = await q;
      if (res.error) throw new Error(res.error.message);
      const mySubmissions = (res.data ?? []) as SubmissionRow[];

      // Load metadata for any referenced problem not already in the public archive map (e.g., drafts/removed)
      const missingIds = Array.from(
        new Set(mySubmissions.map((s) => s.problem_id).filter((pid) => !data?.problemById[pid]))
      );
      const extraProblemsById: Record<string, Problem> = {};
      if (missingIds.length > 0) {
        const extraRes = await supabase
          .from('problems_public')
          .select('*')
          .in('id', missingIds);
        if (!extraRes.error && Array.isArray(extraRes.data)) {
          for (const p of normalizeProblemRows(extraRes.data)) {
            extraProblemsById[p.id] = p;
          }
        }
      }

      return { mySubmissions, publicSubmissions: [], profiles: {}, extraProblemsById };
    }

    let q = supabase
      .from('public_submissions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);

    if (verdictFilter !== 'ALL') {
      q = q.eq('verdict', verdictFilter);
    }

    const res = await q;
    if (res.error) throw new Error(res.error.message);
    const publicSubmissions = (res.data ?? []) as PublicSubmission[];
    const profiles = await fetchProfiles(
      supabase,
      publicSubmissions.map((s) => s.user_id)
    );
    return { mySubmissions: [], publicSubmissions, profiles, extraProblemsById: {} };
  }, [supabase, activeTab, effectiveSubScope, user?.id, verdictFilter]);

  // Canonical `is_official` boolean predicate drives BOTH tab filters AND tab count badges
  const officialCount = useMemo(
    () =>
      (data?.problems ?? []).filter(
        (p) => p.status === 'published' && (p.visibility ?? 'public') !== 'contest_only' && isOfficialProblem(p)
      ).length,
    [data?.problems]
  );

  const communityCount = useMemo(
    () =>
      (data?.problems ?? []).filter(
        (p) => p.status === 'published' && (p.visibility ?? 'public') !== 'contest_only' && !isOfficialProblem(p)
      ).length,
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

  const livePeerQueue = useMemo(
    () => (data?.peerQueue ?? []).filter((item) => !reviewedQueueIds.has(item.submission_id)),
    [data?.peerQueue, reviewedQueueIds]
  );

  const liveMyEssaySubmissions = useMemo(
    () =>
      (data?.myEssaySubmissions ?? []).map((s) => {
        const overrideStatus = peerStatusOverrides[s.id];
        return overrideStatus ? { ...s, peer_review_status: overrideStatus } : s;
      }),
    [data?.myEssaySubmissions, peerStatusOverrides]
  );

  // Top `Review N` tab badge reflects live Open Queue count from `get_peer_review_queue`
  const reviewBadgeCount = livePeerQueue.length;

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
      if ((p.visibility ?? 'public') === 'contest_only') return false;
      const official = isOfficialProblem(p);
      if (activeTab === 'official' && !official) return false;
      if (activeTab === 'community' && official) return false;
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
            ) : effectiveSubScope === 'mine' && user ? (
              (() => {
                const visibleMine = (subData?.mySubmissions ?? [])
                  .filter((s) => !deletedSubIds.has(s.id))
                  .map((s) => (subOverrides[s.id] ? { ...s, ...subOverrides[s.id] } : s));

                if (visibleMine.length === 0) {
                  return (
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
                  );
                }

                return (
                  <div className="overflow-x-auto">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>{t(uiLang, 'col_problem')}</th>
                          <th>{t(uiLang, 'col_title')}</th>
                          <th>{t(uiLang, 'col_type')}</th>
                          <th>{t(uiLang, 'col_time')}</th>
                          <th className="text-right">{t(uiLang, 'col_score')}</th>
                          <th>{t(uiLang, 'col_status')}</th>
                          <th className="text-right">{pick(uiLang, 'Delta Elo', 'Rating Δ')}</th>
                          <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleMine.map((s) => {
                          const prob =
                            data?.problemById[s.problem_id] ??
                            subData?.extraProblemsById[s.problem_id] ??
                            null;
                          const rowStatus =
                            s.status ??
                            (s.verdict === 'AC'
                              ? 'solved'
                              : s.verdict === 'PR'
                                ? 'pending_review'
                                : 'attempted');
                          const pct =
                            typeof s.score_pct === 'number'
                              ? Math.round(s.score_pct)
                              : s.max_score > 0
                                ? Math.round((s.score / s.max_score) * 100)
                                : 0;
                          const scoreCell =
                            s.format === 'ESSAY'
                              ? rowStatus === 'pending_review'
                                ? pick(uiLang, 'Menunggu', 'Pending')
                                : `${s.score}/${s.max_score} (${pct}%)`
                              : rowStatus === 'solved' || s.verdict === 'AC'
                                ? pick(uiLang, 'Benar', 'Correct')
                                : pick(uiLang, 'Salah', 'Incorrect');
                          const delta = s.rating_delta ?? 0;
                          const rated = Boolean(s.rating_applied || s.is_rated);

                          return (
                            <tr key={s.id}>
                              <td className="mono whitespace-nowrap text-xs">
                                {prob?.code ? (
                                  <Link
                                    href={`/problems/${prob.code}`}
                                    className="font-semibold text-link hover:underline"
                                  >
                                    {prob.code}
                                  </Link>
                                ) : (
                                  <span className="text-muted">—</span>
                                )}
                              </td>
                              <td className="max-w-[220px] truncate text-xs font-medium text-fg">
                                {prob ? (
                                  <Link
                                    href={`/problems/${prob.code}`}
                                    className="hover:text-gold hover:underline"
                                  >
                                    {resolveProblemTitle(prob, uiLang, prob.code)}
                                  </Link>
                                ) : (
                                  <span className="text-muted">—</span>
                                )}
                              </td>
                              <td className="mono whitespace-nowrap text-xs text-muted">
                                {prob
                                  ? archiveFormatLabel(prob.format, prob.question_format, uiLang)
                                  : s.format}
                              </td>
                              <td className="mono tabular-nums whitespace-nowrap text-xs text-muted">
                                {formatDateTime(s.created_at, uiLang)}
                              </td>
                              <td className="mono tabular-nums whitespace-nowrap text-right text-xs text-fg">
                                {scoreCell}
                              </td>
                              <td className="whitespace-nowrap">
                                <span
                                  className={`mono inline-block rounded-[2px] border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                                    rowStatus === 'solved'
                                      ? 'border-ac/50 bg-ac/10 text-ac'
                                      : rowStatus === 'pending_review'
                                        ? 'border-gold/50 bg-gold/10 text-gold'
                                        : 'border-wa/50 bg-wa/10 text-wa'
                                  }`}
                                >
                                  {rowStatus === 'solved'
                                    ? pick(uiLang, 'Selesai', 'Solved')
                                    : rowStatus === 'pending_review'
                                      ? pick(uiLang, 'Menunggu Ulasan', 'Pending Review')
                                      : pick(uiLang, 'Dicoba', 'Attempted')}
                                </span>
                              </td>
                              <td className="mono tabular-nums whitespace-nowrap text-right text-xs">
                                {rated && delta !== 0 ? (
                                  <span className={delta > 0 ? 'font-semibold text-ac' : 'font-semibold text-wa'}>
                                    {delta > 0 ? `+${delta}` : delta}
                                    {s.rating_track === 'casual' ? ' (C)' : ''}
                                  </span>
                                ) : (
                                  <span className="text-subtle">-</span>
                                )}
                              </td>
                              <td className="whitespace-nowrap text-right">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setDetailSubmission(s)}
                                    className="text-xs font-medium text-gold hover:underline"
                                  >
                                    {pick(uiLang, 'Lihat Detail', 'View Details')}
                                  </button>
                                  {isAdmin && (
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
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              })()
            ) : !subData ||
              subData.publicSubmissions.filter((s) => !deletedSubIds.has(s.id)).length === 0 ? (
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
                    {subData.publicSubmissions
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

      {/* 3. REVIEW SUB-TAB: OPEN PEER REVIEW QUEUE, FEEDBACK ON MY ESSAYS & MISTAKES/BOOKMARKS */}
      {activeTab === 'review' && (
        <PeerReviewTab
          uiLang={uiLang}
          loading={loading && !data}
          queue={livePeerQueue}
          myEssaySubmissions={liveMyEssaySubmissions}
          reviewsBySubmissionId={data?.peerReviewsBySubId ?? {}}
          problemById={data?.problemById ?? {}}
          activeMistakes={data?.activeMistakes ?? []}
          clearedMistakes={data?.clearedMistakes ?? []}
          bookmarkedProblems={bookmarkedProblems}
          userVerdict={data?.userVerdict ?? {}}
          bookmarkBusyId={bookmarkBusyId}
          onToggleBookmark={(pid) => void toggleBookmark(pid)}
          onBrowseEssayProblems={() => {
            const hasOfficialEssay = (data?.problems ?? []).some(
              (p) => p.format === 'ESSAY' && isOfficialProblem(p)
            );
            setFormat('essay');
            switchTab(hasOfficialEssay ? 'official' : 'community');
          }}
          onBrowseProblems={() => switchTab('official')}
          onQueueItemReviewed={(subId) => {
            setReviewedQueueIds((prev) => new Set(prev).add(subId));
          }}
          onPeerStatusChanged={(subId, nextStatus) => {
            setPeerStatusOverrides((prev) => ({ ...prev, [subId]: nextStatus }));
          }}
        />
      )}

      {/* Submission Detail Drawer (submitted answers, AI review, peer reviews & peer toggle) */}
      <SubmissionDetailDrawer
        open={Boolean(detailSubmission)}
        submission={
          detailSubmission
            ? subOverrides[detailSubmission.id]
              ? { ...detailSubmission, ...subOverrides[detailSubmission.id] }
              : detailSubmission
            : null
        }
        problem={
          detailSubmission
            ? (data?.problemById[detailSubmission.problem_id] ??
              subData?.extraProblemsById[detailSubmission.problem_id] ??
              null)
            : null
        }
        uiLang={uiLang}
        onClose={() => setDetailSubmission(null)}
        onSubmissionUpdated={(upd) => {
          setSubOverrides((prev) => ({
            ...prev,
            [upd.id]: { ...(prev[upd.id] ?? {}), ...upd },
          }));
          if (upd.peer_review_status === 'open' || upd.peer_review_status === 'none') {
            setPeerStatusOverrides((prev) => ({
              ...prev,
              [upd.id]: upd.peer_review_status as 'open' | 'none',
            }));
          }
        }}
      />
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
