'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bookmark, Check, ShieldCheck, SlidersHorizontal, ThumbsUp } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  ALL_DOMAINS,
  domainLabel,
  pick,
  t,
} from '@/lib/i18n/dictionary';
import { matchesBilingualProblemSearch, resolveProblemRowTitle } from '@/lib/localize';
import { fetchWithSWR, invalidateCachePrefix } from '@/lib/client-cache';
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
import { isOfficialProblem, normalizeProblemRows } from '@/lib/problems-api';
import {
  PUBLIC_SUBMISSION_COLUMNS,
  SUBMISSION_LIST_COLUMNS,
} from '@/lib/supabase/columns';
import type { CatalogProblemSummary } from '@/app/api/problems/catalog/route';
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
import {
  Pagination,
  PROBLEMS_PAGE_SIZE_STORAGE_KEY,
  readStoredPageSize,
  writeStoredPageSize,
} from '@/components/ui/Pagination';
import { AdminDeleteSubmissionControl } from '@/components/ui/AdminDeleteSubmissionControl';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';
import { StatusIcon, SubmissionStatusBadge, VerdictPill } from '@/components/ui/StatusBadge';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { SubmissionDetailDrawer } from '@/components/problems/SubmissionDetailDrawer';
import { PeerReviewTab, type SavedContestMistakeRow } from '@/components/problems/PeerReviewTab';
import { AdminReportsTab } from '@/components/problems/AdminReportsTab';

type ProblemsTab = ProblemSource | 'submissions' | 'review' | 'reports';
type ProblemSort = 'newest' | 'most_liked' | 'most_solved' | 'rating_asc' | 'rating_desc';
type ArchiveFormatFilter = 'ALL' | 'standard' | 'sebab_akibat' | 'kompleks_1234' | 'kompleks_bs' | 'essay';

type MistakeEntry = MistakeNotebookEntry<Problem>;

const ALLOWED_PAGE_SIZES = [15, 25, 50] as const;
const DEFAULT_PAGE_SIZE = 15;

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : fallback;
}

function ProblemsTableSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading problems"
      className="space-y-2 py-2"
    >
      {Array.from({ length: 10 }, (_, idx) => (
        <div
          key={idx}
          className="flex items-center justify-between gap-4 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-3.5 py-3"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="h-3.5 w-16 rounded-[2px] bg-[var(--border-hairline)]/70" />
            <div className="h-3.5 w-2/5 max-w-xs rounded-[2px] bg-[var(--border-hairline)]/60" />
          </div>
          <div className="hidden h-3.5 w-24 rounded-[2px] bg-[var(--border-hairline)]/60 sm:block" />
          <div className="h-3.5 w-12 rounded-[2px] bg-[var(--border-hairline)]/70" />
        </div>
      ))}
    </div>
  );
}

interface CatalogPayload {
  version: string;
  items: CatalogProblemSummary[];
}

interface UserProblemStatusCache {
  userVerdict: Record<string, Verdict>;
  mySubmissionCount: number;
  myEssaySubmissions: SubmissionRow[];
  peerReviewsBySubId: Record<string, EssayPeerReviewRecord[]>;
  mistakesRaw: MistakeSubmissionRecord[];
  savedContestMistakes: SavedContestMistakeRow[];
  bookmarkedIds: string[];
}

function catalogSummaryToProblem(c: CatalogProblemSummary): Problem {
  return {
    id: c.id,
    code: c.code,
    author_id: '',
    domain: c.domain,
    tags: [],
    format: c.format,
    question_format: c.question_format,
    osn_level: 'OSN-P',
    rating: c.rating,
    points: 100,
    suggested_minutes: 5,
    source: null,
    statements: {
      id: { title: c.title_id, body: '' },
      en: { title: c.title_en, body: '' },
    },
    editorials: {},
    public_spec:
      c.format === 'ESSAY'
        ? { format: 'ESSAY', criteria: [], modelAnswerId: '', modelAnswerEn: '' }
        : { format: 'MCQ', multiSelect: false, options: [] },
    status: 'published',
    is_official: c.is_official,
    problem_source: c.is_official ? 'official' : 'community',
    visibility: 'public',
    like_count: c.like_count,
    dislike_count: 0,
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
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
  if (raw === 'reports') return 'reports';
  return 'official';
}

function ProblemsContent() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { supabase, status, user, isAdmin, uiLang } = useAuth();
  const tableTopRef = useRef<HTMLDivElement>(null);

  const [activeTab, setActiveTab] = useState<ProblemsTab>(() => parseTabParam(searchParams.get('tab')));
  const [currentPage, setCurrentPage] = useState<number>(() =>
    parsePositiveInt(searchParams.get('page'), 1)
  );
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [query, setQuery] = useState('');
  const [domain, setDomain] = useState<EconomicsDomain | 'ALL'>('ALL');
  const [format, setFormat] = useState<ArchiveFormatFilter>('ALL');
  const [sortBy, setSortBy] = useState<ProblemSort>('newest');
  const [minRatingInput, setMinRatingInput] = useState<string>('600');
  const [maxRatingInput, setMaxRatingInput] = useState<string>('2600');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Hydrate persisted pageSize strictly after mount (prevents SSR hydration mismatch)
  useEffect(() => {
    const stored = readStoredPageSize(
      PROBLEMS_PAGE_SIZE_STORAGE_KEY,
      ALLOWED_PAGE_SIZES,
      DEFAULT_PAGE_SIZE
    );
    if (stored !== DEFAULT_PAGE_SIZE) {
      setPageSize(stored);
    }
  }, []);

  // Cached public catalog (zero blocking spinner on cache hit)
  const [catalogItems, setCatalogItems] = useState<CatalogProblemSummary[] | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // Authenticated lightweight status overlay
  const [userStatus, setUserStatus] = useState<UserProblemStatusCache | null>(null);
  const [bookmarkedSet, setBookmarkedSet] = useState<Set<string>>(() => new Set());
  const [bookmarkBusyId, setBookmarkBusyId] = useState<string | null>(null);

  // Server-paginated Peer Review Open Queue
  const [peerQueue, setPeerQueue] = useState<PeerReviewQueueItem[]>([]);
  const [peerQueueTotal, setPeerQueueTotal] = useState<number>(0);
  const [peerQueueLoading, setPeerQueueLoading] = useState(false);
  const [peerQueueLoaded, setPeerQueueLoaded] = useState(false);
  const [reviewedQueueIds, setReviewedQueueIds] = useState<Set<string>>(() => new Set());
  const [peerStatusOverrides, setPeerStatusOverrides] = useState<Record<string, 'open' | 'none'>>({});

  // Server-paginated Submissions sub-tab & detail drawer
  const [subScope, setSubScope] = useState<'mine' | 'all'>('mine');
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | 'AC' | 'WA' | 'PR'>('ALL');
  const [mySubmissions, setMySubmissions] = useState<SubmissionRow[]>([]);
  const [publicSubmissions, setPublicSubmissions] = useState<PublicSubmission[]>([]);
  const [subTotalCount, setSubTotalCount] = useState<number>(0);
  const [subProfiles, setSubProfiles] = useState<ProfileMap>({});
  const [extraProblemsById, setExtraProblemsById] = useState<Record<string, Problem>>({});
  const [contestSlugById, setContestSlugById] = useState<
    Record<string, { slug: string; title_id: string; title_en: string }>
  >({});
  const [subLoading, setSubLoading] = useState(false);
  const [subLoaded, setSubLoaded] = useState(false);
  const [subError, setSubError] = useState<string | null>(null);
  const [deletedSubIds, setDeletedSubIds] = useState<Set<string>>(() => new Set());
  const [subDeleteNotice, setSubDeleteNotice] = useState<string | null>(null);
  const [subDeleteErr, setSubDeleteErr] = useState<string | null>(null);
  const [detailSubmission, setDetailSubmission] = useState<SubmissionRow | null>(null);
  const [subOverrides, setSubOverrides] = useState<Record<string, Partial<SubmissionRow>>>({});
  const [openReportsCount, setOpenReportsCount] = useState<number>(0);

  const scrollToTableTop = useCallback(() => {
    if (typeof window === 'undefined' || !tableTopRef.current) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    tableTopRef.current.scrollIntoView({
      behavior: reduced ? 'auto' : 'smooth',
      block: 'start',
    });
  }, []);

  const replaceUrlQuery = useCallback(
    (mutate: (params: URLSearchParams) => void) => {
      const nextParams = new URLSearchParams(searchParams.toString());
      mutate(nextParams);
      const qs = nextParams.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  const setPageAndSyncUrl = useCallback(
    (nextPage: number, shouldScroll = false) => {
      const safe = Math.max(1, Math.floor(nextPage));
      setCurrentPage(safe);
      replaceUrlQuery((p) => {
        if (safe <= 1) p.delete('page');
        else p.set('page', String(safe));
      });
      if (shouldScroll) {
        scrollToTableTop();
      }
    },
    [replaceUrlQuery, scrollToTableTop]
  );

  const handlePageSizeChange = useCallback(
    (nextSize: number) => {
      if (!(ALLOWED_PAGE_SIZES as readonly number[]).includes(nextSize)) return;
      setPageSize(nextSize);
      writeStoredPageSize(PROBLEMS_PAGE_SIZE_STORAGE_KEY, nextSize);
      setPageAndSyncUrl(1, false);
    },
    [setPageAndSyncUrl]
  );

  // Sync tab & page from URL changes (e.g. Back/Forward navigation) without wiping ?page= on initial mount
  useEffect(() => {
    const paramTab = searchParams.get('tab');
    setActiveTab(parseTabParam(paramTab));
    setCurrentPage(parsePositiveInt(searchParams.get('page'), 1));
  }, [searchParams]);

  // Fetch Admin-only open reports count strictly when `isAdmin === true` (never called by non-admins)
  useEffect(() => {
    if (!isAdmin) {
      setOpenReportsCount(0);
      if (activeTab === 'reports') {
        setActiveTab('official');
      }
      return;
    }
    let active = true;
    fetch('/api/admin/reports?status=open&page=0&pageSize=1', { method: 'GET' })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { openCount?: number } | null) => {
        if (active && payload && typeof payload.openCount === 'number') {
          setOpenReportsCount(payload.openCount);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAdmin, activeTab]);

  const switchTab = (next: ProblemsTab) => {
    setActiveTab(next);
    setCurrentPage(1);
    replaceUrlQuery((p) => {
      if (next === 'official') p.delete('tab');
      else p.set('tab', next);
      p.delete('page');
    });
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
      { value: 'most_solved', label: pick(uiLang, 'Urut: Paling Banyak Selesai', 'Sort: Most Solved') },
      { value: 'most_liked', label: pick(uiLang, 'Urut: Paling Disukai', 'Sort: Most Liked') },
      { value: 'rating_asc', label: pick(uiLang, 'Rating: Rendah → Tinggi', 'Rating: Low → High') },
      { value: 'rating_desc', label: pick(uiLang, 'Rating: Tinggi → Rendah', 'Rating: High → Low') },
    ],
    [uiLang]
  );

  // 1. Fetch public Problem Catalog via SWR (`problems:catalog`, 5 min TTL, Edge CDN cached)
  const bustParam = searchParams.get('bust');
  useEffect(() => {
    let active = true;
    setCatalogError(null);
    if (bustParam) {
      invalidateCachePrefix('problems:');
    }

    fetchWithSWR<CatalogPayload>(
      'problems:catalog',
      async () => {
        const url = bustParam
          ? `/api/problems/catalog?bust=${encodeURIComponent(bustParam)}`
          : '/api/problems/catalog';
        const res = await fetch(url);
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || 'Failed to load problem catalog.');
        }
        return (await res.json()) as CatalogPayload;
      },
      {
        ttlMs: 300_000,
        onUpdate: (fresh) => {
          if (active) setCatalogItems(fresh.items ?? []);
        },
      }
    )
      .then(({ data: payload }) => {
        if (!active) return;
        setCatalogItems(payload.items ?? []);
        setCatalogLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setCatalogError(err instanceof Error ? err.message : 'Failed to load problem catalog.');
        setCatalogLoading(false);
      });

    return () => {
      active = false;
    };
  }, [bustParam]);

  // 2. Fetch lightweight authenticated user status overlay (`user:${uid}:problem_status`, 60s TTL)
  useEffect(() => {
    if (!supabase || !user) {
      setUserStatus(null);
      setBookmarkedSet(new Set());
      return;
    }

    let active = true;

    const loadUserOverlay = async (): Promise<UserProblemStatusCache> => {
      const [subsRes, bmRes, savedMistakesRes] = await Promise.all([
        supabase
          .from('submissions')
          .select(SUBMISSION_LIST_COLUMNS)
          .eq('user_id', user.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('problem_bookmarks')
          .select('problem_id, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false }),
        supabase
          .from('user_mistake_notebook')
          .select(
            'problem_id, problem_code, title_id, title_en, domain, rating, source_contest_id, source_contest_slug, source_contest_title, is_contest_only, created_at'
          )
          .eq('user_id', user.id)
          .order('created_at', { ascending: false }),
      ]);

      const allMyRows = (subsRes.data ?? []) as SubmissionRow[];
      const myEssaySubmissions = allMyRows
        .filter((r) => r.format === 'ESSAY')
        .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));

      let peerReviewsBySubId: Record<string, EssayPeerReviewRecord[]> = {};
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

      const mistakesRaw: MistakeSubmissionRecord[] = allMyRows.map((s) => ({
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

      const userVerdict: Record<string, Verdict> = {};
      for (const s of mistakesRaw) {
        const cur = userVerdict[s.problem_id];
        if (cur !== 'AC') {
          if (s.verdict === 'AC') userVerdict[s.problem_id] = 'AC';
          else if (s.verdict === 'PR' && cur !== 'PR') userVerdict[s.problem_id] = 'PR';
          else if (!cur) userVerdict[s.problem_id] = s.verdict as Verdict;
        }
      }

      const bookmarkedIds =
        !bmRes.error && Array.isArray(bmRes.data)
          ? (bmRes.data as { problem_id: string }[]).map((r) => r.problem_id)
          : [];

      const savedContestMistakes: SavedContestMistakeRow[] =
        !savedMistakesRes.error && Array.isArray(savedMistakesRes.data)
          ? (savedMistakesRes.data as SavedContestMistakeRow[])
          : [];

      return {
        userVerdict,
        mySubmissionCount: allMyRows.length,
        myEssaySubmissions,
        peerReviewsBySubId,
        mistakesRaw,
        savedContestMistakes,
        bookmarkedIds,
      };
    };

    fetchWithSWR<UserProblemStatusCache>(
      `user:${user.id}:problem_status`,
      loadUserOverlay,
      {
        ttlMs: 60_000,
        onUpdate: (fresh) => {
          if (!active) return;
          setUserStatus(fresh);
          setBookmarkedSet(new Set(fresh.bookmarkedIds));
        },
      }
    )
      .then(({ data: overlay }) => {
        if (!active) return;
        setUserStatus(overlay);
        setBookmarkedSet(new Set(overlay.bookmarkedIds));
      })
      .catch(() => {
        // non-blocking overlay failure
      });

    return () => {
      active = false;
    };
  }, [supabase, user?.id]);

  // 3. Server-paginated Peer Review Open Queue loader (reads `total_count` from migration 021 RPC)
  const fetchPeerQueuePage = useCallback(
    async (pageNum: number, size: number) => {
      if (!supabase || !user) {
        setPeerQueue([]);
        setPeerQueueTotal(0);
        setPeerQueueLoaded(true);
        return;
      }
      setPeerQueueLoading(true);
      const offset = Math.max(0, (pageNum - 1) * size);

      try {
        let res = await supabase.rpc('get_peer_review_queue', {
          p_limit: size,
          p_offset: offset,
        });
        if (res.error && /p_offset|Could not find the function/i.test(res.error.message)) {
          res = await supabase.rpc('get_peer_review_queue', { p_limit: size });
        }
        if (!res.error && Array.isArray(res.data)) {
          const rawRows = res.data as Array<Record<string, unknown>>;
          const rows = normalizePeerQueueRows(rawRows);
          setPeerQueue(rows);
          const firstTotal = rawRows[0]?.total_count;
          if (typeof firstTotal === 'number' || typeof firstTotal === 'string') {
            setPeerQueueTotal(Math.max(0, Number(firstTotal) || 0));
          } else if (rows.length === 0) {
            const countRes = await supabase.rpc('get_peer_review_queue_count');
            if (!countRes.error && countRes.data !== null && countRes.data !== undefined) {
              setPeerQueueTotal(Math.max(0, Number(countRes.data) || 0));
            } else {
              setPeerQueueTotal(0);
            }
          } else {
            setPeerQueueTotal(offset + rows.length);
          }
        } else {
          setPeerQueue([]);
          setPeerQueueTotal(0);
        }
      } finally {
        setPeerQueueLoading(false);
        setPeerQueueLoaded(true);
      }
    },
    [supabase, user?.id]
  );

  // Fetch lightweight peer review badge count on auth; fetch full page when Review tab is active
  useEffect(() => {
    if (!user || !supabase) {
      setPeerQueue([]);
      setPeerQueueTotal(0);
      setPeerQueueLoaded(false);
      return;
    }
    if (activeTab === 'review') {
      void fetchPeerQueuePage(currentPage, pageSize);
    } else {
      void supabase.rpc('get_peer_review_queue_count').then((res) => {
        if (!res.error && res.data !== null && res.data !== undefined) {
          setPeerQueueTotal(Math.max(0, Number(res.data) || 0));
        }
      });
    }
  }, [activeTab, currentPage, pageSize, fetchPeerQueuePage, supabase, user?.id]);

  // Derived normalized problems & stats map from slim catalog
  const { problems, problemById, stats } = useMemo(() => {
    const probs: Problem[] = [];
    const byId: Record<string, Problem> = {};
    const st: Record<string, ProblemStat> = {};
    for (const c of catalogItems ?? []) {
      const p = catalogSummaryToProblem(c);
      probs.push(p);
      byId[p.id] = p;
      st[p.id] = {
        problem_id: p.id,
        attempts: c.attempts_count,
        solved: c.solved_count,
      };
    }
    return { problems: probs, problemById: byId, stats: st };
  }, [catalogItems]);

  const { activeMistakes, clearedMistakes } = useMemo(() => {
    if (!userStatus) return { activeMistakes: [] as MistakeEntry[], clearedMistakes: [] as MistakeEntry[] };
    const nb = buildMistakeNotebook(userStatus.mistakesRaw, problemById);
    return { activeMistakes: nb.active, clearedMistakes: nb.cleared };
  }, [userStatus, problemById]);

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
          return;
        }
      } else {
        const { error: insErr } = await supabase
          .from('problem_bookmarks')
          .upsert({ user_id: user.id, problem_id: problemId }, { onConflict: 'user_id,problem_id' });
        if (insErr) {
          const rollback = new Set(next);
          rollback.delete(problemId);
          setBookmarkedSet(rollback);
          return;
        }
      }
      invalidateCachePrefix('user:');
      invalidateCachePrefix('problems:');
    } finally {
      setBookmarkBusyId(null);
    }
  };

  // 4. Server-paginated Submissions loader (slim columns + exact total count)
  const effectiveSubScope: 'mine' | 'all' = status === 'authed' ? subScope : 'all';

  const fetchSubmissionsPage = useCallback(
    async (pageNum: number, size: number) => {
      if (!supabase || activeTab !== 'submissions') return;
      setSubLoading(true);
      setSubError(null);

      try {
        const from = Math.max(0, (pageNum - 1) * size);
        const to = from + size - 1;

        if (effectiveSubScope === 'mine' && user) {
          let q = supabase
            .from('submissions')
            .select(SUBMISSION_LIST_COLUMNS, { count: 'exact' })
            .eq('user_id', user.id)
            .order('created_at', { ascending: false })
            .range(from, to);

          if (verdictFilter !== 'ALL') {
            q = q.eq('verdict', verdictFilter);
          }

          const res = await q;
          if (res.error) throw new Error(res.error.message);
          const rows = (res.data ?? []) as SubmissionRow[];

          setMySubmissions(rows);
          setSubTotalCount(typeof res.count === 'number' ? res.count : from + rows.length);

          const missingContestIds = Array.from(
            new Set(
              rows
                .map((s) => s.contest_id)
                .filter(
                  (cid): cid is string =>
                    typeof cid === 'string' && cid.length > 0 && !contestSlugById[cid]
                )
            )
          );
          if (missingContestIds.length > 0) {
            const cRes = await supabase
              .from('contests')
              .select('id, slug, title_id, title_en')
              .in('id', missingContestIds);
            if (!cRes.error && Array.isArray(cRes.data)) {
              setContestSlugById((prev) => {
                const next = { ...prev };
                for (const row of cRes.data as Array<{
                  id: string;
                  slug: string;
                  title_id: string;
                  title_en: string;
                }>) {
                  next[row.id] = { slug: row.slug, title_id: row.title_id, title_en: row.title_en };
                }
                return next;
              });
            }
          }

          const missingIds = Array.from(
            new Set(
              rows
                .filter((s) => !s.contest_id)
                .map((s) => s.problem_id)
                .filter((pid) => !problemById[pid] && !extraProblemsById[pid])
            )
          );
          if (missingIds.length > 0) {
            const extraRes = await supabase
              .from('problems_public')
              .select('id, code, domain, format, question_format, rating, is_official, problem_source, status, statements')
              .in('id', missingIds);
            if (!extraRes.error && Array.isArray(extraRes.data)) {
              setExtraProblemsById((prev) => {
                const next = { ...prev };
                for (const p of normalizeProblemRows(extraRes.data)) {
                  next[p.id] = p;
                }
                return next;
              });
            }
          }
          return;
        }

        let q = supabase
          .from('public_submissions')
          .select(PUBLIC_SUBMISSION_COLUMNS, { count: 'exact' })
          .eq('attempt_number', 1)
          .order('created_at', { ascending: false })
          .range(from, to);

        if (verdictFilter !== 'ALL') {
          q = q.eq('verdict', verdictFilter);
        }

        const res = await q;
        if (res.error) throw new Error(res.error.message);
        const rows = (res.data ?? []) as PublicSubmission[];
        const newProfiles = await fetchProfiles(
          supabase,
          rows.map((s) => s.user_id)
        );

        setPublicSubmissions(rows);
        setSubProfiles((prev) => ({ ...prev, ...newProfiles }));
        setSubTotalCount(typeof res.count === 'number' ? res.count : from + rows.length);
      } catch (err) {
        setSubError(err instanceof Error ? err.message : 'Failed to load submissions.');
      } finally {
        setSubLoading(false);
        setSubLoaded(true);
      }
    },
    [supabase, activeTab, effectiveSubScope, user?.id, verdictFilter, problemById, extraProblemsById]
  );

  useEffect(() => {
    if (activeTab !== 'submissions') return;
    void fetchSubmissionsPage(currentPage, pageSize);
  }, [activeTab, currentPage, pageSize, effectiveSubScope, verdictFilter, user?.id]);

  // Canonical `is_official` boolean predicate drives BOTH tab filters AND tab count badges
  const officialCount = useMemo(
    () => problems.filter((p) => isOfficialProblem(p)).length,
    [problems]
  );

  const communityCount = useMemo(
    () => problems.filter((p) => !isOfficialProblem(p)).length,
    [problems]
  );

  const bookmarkedProblems = useMemo(() => {
    const out: Problem[] = [];
    for (const pid of bookmarkedSet) {
      const prob = problemById[pid];
      if (prob) out.push(prob);
    }
    return out;
  }, [problemById, bookmarkedSet]);

  const livePeerQueue = useMemo(
    () => peerQueue.filter((item) => !reviewedQueueIds.has(item.submission_id)),
    [peerQueue, reviewedQueueIds]
  );

  const liveMyEssaySubmissions = useMemo(
    () =>
      (userStatus?.myEssaySubmissions ?? []).map((s) => {
        const overrideStatus = peerStatusOverrides[s.id];
        return overrideStatus ? { ...s, peer_review_status: overrideStatus } : s;
      }),
    [userStatus?.myEssaySubmissions, peerStatusOverrides]
  );

  const reviewBadgeCount = Math.max(0, peerQueueTotal - reviewedQueueIds.size);

  const effectiveMinRating = useMemo(() => {
    const trimmed = minRatingInput.trim();
    if (!trimmed) return 600;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : 600;
  }, [minRatingInput]);

  const effectiveMaxRating = useMemo(() => {
    const trimmed = maxRatingInput.trim();
    if (!trimmed) return 2600;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : 2600;
  }, [maxRatingInput]);

  const ratingRangeInvalid = effectiveMinRating > effectiveMaxRating;

  const activeFilterCount =
    (domain !== 'ALL' ? 1 : 0) +
    (format !== 'ALL' ? 1 : 0) +
    (sortBy !== 'newest' ? 1 : 0) +
    (effectiveMinRating !== 600 || effectiveMaxRating !== 2600 ? 1 : 0);

  const resetFilters = useCallback(() => {
    setQuery('');
    setDomain('ALL');
    setFormat('ALL');
    setSortBy('newest');
    setMinRatingInput('600');
    setMaxRatingInput('2600');
    setPageAndSyncUrl(1, false);
  }, [setPageAndSyncUrl]);

  // 100% client-side Search, Tab, Domain, Format, Rating & Sort (ZERO network requests!)
  const filtered = useMemo(() => {
    if (
      activeTab === 'submissions' ||
      activeTab === 'review' ||
      activeTab === 'reports' ||
      ratingRangeInvalid
    ) {
      return [];
    }
    const q = query.trim().toLowerCase();
    const matched = problems.filter((p) => {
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
      if (p.rating < effectiveMinRating || p.rating > effectiveMaxRating) return false;
      if (q && !matchesBilingualProblemSearch(p, query)) return false;
      return true;
    });

    return [...matched].sort((a, b) => {
      if (sortBy === 'most_solved') {
        const diff = (stats[b.id]?.solved ?? 0) - (stats[a.id]?.solved ?? 0);
        if (diff !== 0) return diff;
      }
      if (sortBy === 'most_liked') {
        const diff = (b.like_count ?? 0) - (a.like_count ?? 0);
        if (diff !== 0) return diff;
      }
      if (sortBy === 'rating_asc') return a.rating - b.rating;
      if (sortBy === 'rating_desc') return b.rating - a.rating;
      return (b.created_at ?? '').localeCompare(a.created_at ?? '');
    });
  }, [
    problems,
    stats,
    activeTab,
    query,
    domain,
    format,
    sortBy,
    effectiveMinRating,
    effectiveMaxRating,
    ratingRangeInvalid,
  ]);

  // Clamp out-of-range ?page=99 strictly AFTER the active tab's total has finished loading
  useEffect(() => {
    let loaded = false;
    let total = 0;
    if (activeTab === 'official' || activeTab === 'community') {
      loaded = !catalogLoading && catalogItems !== null;
      total = filtered.length;
    } else if (activeTab === 'submissions') {
      loaded = subLoaded && !subLoading;
      total = subTotalCount;
    } else if (activeTab === 'review') {
      loaded = peerQueueLoaded && !peerQueueLoading;
      total = reviewBadgeCount;
    }
    if (!loaded) return;
    const maxPages = total === 0 ? 1 : Math.ceil(total / pageSize);
    if (currentPage > maxPages) {
      setPageAndSyncUrl(maxPages, false);
    }
  }, [
    activeTab,
    catalogLoading,
    catalogItems,
    filtered.length,
    subLoaded,
    subLoading,
    subTotalCount,
    peerQueueLoaded,
    peerQueueLoading,
    reviewBadgeCount,
    pageSize,
    currentPage,
    setPageAndSyncUrl,
  ]);

  const archiveTotalPages = filtered.length === 0 ? 1 : Math.ceil(filtered.length / pageSize);
  const safeArchivePage = Math.min(Math.max(1, currentPage), archiveTotalPages);
  const pagedProblems = useMemo(
    () => filtered.slice((safeArchivePage - 1) * pageSize, safeArchivePage * pageSize),
    [filtered, safeArchivePage, pageSize]
  );

  const userVerdict = userStatus?.userVerdict ?? {};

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
              {userStatus?.mySubmissionCount ?? 0}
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

        {isAdmin && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'reports'}
            onClick={() => switchTab('reports')}
            className={`flex items-baseline gap-2 border-b-2 pb-2.5 text-sm font-medium transition-colors ${
              activeTab === 'reports'
                ? 'border-gold text-fg'
                : 'border-transparent text-muted hover:text-fg'
            }`}
          >
            <span>{pick(uiLang, 'Laporan', 'Reports')}</span>
            <span className="mono tabular-nums text-[11px] text-gold">{openReportsCount}</span>
          </button>
        )}
      </div>

      {/* 1. OFFICIAL / COMMUNITY ARCHIVE VIEW */}
      {(activeTab === 'official' || activeTab === 'community') && (
        <>
          <div className="border-b border-line pb-4 pt-1">
            {/* Mobile (<768px): Single-row search + collapsible Filters drawer button */}
            <div className="space-y-2.5 md:hidden">
              <div className="flex items-stretch gap-2">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPageAndSyncUrl(1, false);
                  }}
                  placeholder={t(uiLang, 'search_placeholder')}
                  className="input min-h-[40px] flex-1 text-base sm:text-sm"
                />
                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen((v) => !v)}
                  aria-expanded={mobileFiltersOpen}
                  className={`btn-ghost min-h-[40px] shrink-0 px-3 text-xs ${
                    activeFilterCount > 0 ? 'border-gold text-gold' : ''
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>
                    {pick(uiLang, 'Filter', 'Filter')}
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
                      onChange={(val) => {
                        setDomain(val);
                        setPageAndSyncUrl(1, false);
                      }}
                      ariaLabel={t(uiLang, 'col_domain')}
                    />
                  </div>
                  <div>
                    <span className="label">{t(uiLang, 'col_type')}</span>
                    <EditorialSelect
                      value={format}
                      options={formatOptions}
                      onChange={(val) => {
                        setFormat(val);
                        setPageAndSyncUrl(1, false);
                      }}
                      ariaLabel={t(uiLang, 'col_type')}
                    />
                  </div>
                  <div>
                    <span className="label">{pick(uiLang, 'Urutan', 'Sort')}</span>
                    <EditorialSelect
                      value={sortBy}
                      options={sortOptions}
                      onChange={(val) => {
                        setSortBy(val);
                        setPageAndSyncUrl(1, false);
                      }}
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
                      value={minRatingInput}
                      onChange={(e) => {
                        setMinRatingInput(e.target.value);
                        setPageAndSyncUrl(1, false);
                      }}
                      placeholder="600"
                      aria-label="Min rating"
                      className="input mono min-h-[40px] w-24 px-2 py-1 text-center text-base sm:text-sm"
                    />
                    <span className="text-xs text-muted">–</span>
                    <input
                      type="number"
                      min={400}
                      max={3500}
                      step={100}
                      value={maxRatingInput}
                      onChange={(e) => {
                        setMaxRatingInput(e.target.value);
                        setPageAndSyncUrl(1, false);
                      }}
                      placeholder="2600"
                      aria-label="Max rating"
                      className="input mono min-h-[40px] w-24 px-2 py-1 text-center text-base sm:text-sm"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-line/70 pt-2.5">
                    <button
                      type="button"
                      onClick={() => resetFilters()}
                      className="btn-ghost min-h-[36px] px-3 text-xs text-muted hover:text-fg"
                    >
                      {pick(uiLang, 'Atur Ulang', 'Reset')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileFiltersOpen(false)}
                      className="btn-gold min-h-[36px] px-4 text-xs"
                    >
                      {pick(uiLang, 'Tutup', 'Close')}
                    </button>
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
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPageAndSyncUrl(1, false);
                  }}
                  placeholder={t(uiLang, 'search_placeholder')}
                  className="input lg:col-span-4"
                />
                <div className="lg:col-span-3">
                  <EditorialSelect
                    value={domain}
                    options={domainOptions}
                    onChange={(val) => {
                      setDomain(val);
                      setPageAndSyncUrl(1, false);
                    }}
                    ariaLabel={t(uiLang, 'col_domain')}
                  />
                </div>
                <div className="lg:col-span-3">
                  <EditorialSelect
                    value={format}
                    options={formatOptions}
                    onChange={(val) => {
                      setFormat(val);
                      setPageAndSyncUrl(1, false);
                    }}
                    ariaLabel={t(uiLang, 'col_type')}
                  />
                </div>
                <div className="lg:col-span-2">
                  <EditorialSelect
                    value={sortBy}
                    options={sortOptions}
                    onChange={(val) => {
                      setSortBy(val);
                      setPageAndSyncUrl(1, false);
                    }}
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
                  value={minRatingInput}
                  onChange={(e) => {
                    setMinRatingInput(e.target.value);
                    setPageAndSyncUrl(1, false);
                  }}
                  placeholder="600"
                  aria-label="Min rating"
                  className="input mono w-20 px-2 py-1 text-center text-xs"
                />
                <span className="text-xs text-muted">–</span>
                <input
                  type="number"
                  min={400}
                  max={3500}
                  step={100}
                  value={maxRatingInput}
                  onChange={(e) => {
                    setMaxRatingInput(e.target.value);
                    setPageAndSyncUrl(1, false);
                  }}
                  placeholder="2600"
                  aria-label="Max rating"
                  className="input mono w-20 px-2 py-1 text-center text-xs"
                />
              </div>
            </div>

            {ratingRangeInvalid && (
              <p className="mt-2.5 text-xs text-[var(--text-muted)]" role="status">
                {t(uiLang, 'rating_range_warning')}
              </p>
            )}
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

          <div
            ref={tableTopRef}
            id="problems-table"
            className="scroll-mt-[calc(var(--header-h)+1rem)]"
          >
            <Panel>
              {catalogError && <ErrorNote message={catalogError} />}
              {catalogLoading && catalogItems === null ? (
                <ProblemsTableSkeleton />
              ) : filtered.length === 0 ? (
                <div className="space-y-3">
                  <EmptyState
                    action={
                      problems.length > 0 ? (
                        <button
                          type="button"
                          onClick={resetFilters}
                          className="btn-ghost min-h-[36px] text-xs"
                        >
                          {t(uiLang, 'reset_filters')}
                        </button>
                      ) : status === 'authed' ? (
                        <Link href="/setter" className="btn text-xs">
                          {t(uiLang, 'propose_problem')}
                        </Link>
                      ) : undefined
                    }
                  >
                    {ratingRangeInvalid
                      ? t(uiLang, 'rating_range_warning')
                      : problems.length === 0
                        ? t(uiLang, 'no_problems')
                        : pick(
                            uiLang,
                            'Tidak ada soal yang cocok dengan filter.',
                            'No problems match the selected filters.'
                          )}
                  </EmptyState>
                  <Pagination
                    currentPage={1}
                    totalItems={0}
                    pageSize={pageSize}
                    onPageChange={(p) => setPageAndSyncUrl(p, true)}
                    onPageSizeChange={handlePageSizeChange}
                    locale={uiLang}
                  />
                </div>
              ) : (
                <>
                  {/* Mobile (<768px): Compact 2-Row Editorial Problem Cards (72px-88px, zero internal divider) */}
                  <div className="space-y-2 pt-1 md:hidden">
                    {pagedProblems.map((p) => {
                      const resolvedTitle = resolveProblemRowTitle(p, uiLang);
                      const stat = stats[p.id];
                      const verdict = userVerdict[p.id] ?? 'UNSOLVED';
                      const isSaved = bookmarkedSet.has(p.id);
                      const fmtLabel = archiveFormatLabel(p.format, p.question_format, uiLang);
                      const solvedCount = stat?.solved ?? 0;
                      return (
                        <article
                          key={p.id}
                          className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-panel)] px-3.5 py-3 transition-colors hover:border-[var(--border-strong)]"
                        >
                          {/* Row 1: Problem Title (+ fallback badge) | Rating + Bookmark */}
                          <div className="flex items-start justify-between gap-2">
                            <Link
                              href={`/problems/${p.code}`}
                              className="line-clamp-2 min-w-0 flex-1 text-[15px] font-medium leading-snug text-fg transition-colors hover:text-gold"
                            >
                              <span>{resolvedTitle.text}</span>
                              {resolvedTitle.isFallback && resolvedTitle.sourceLang && (
                                <LangFallbackBadge
                                  isFallback={resolvedTitle.isFallback}
                                  sourceLang={resolvedTitle.sourceLang}
                                  uiLang={uiLang}
                                  className="ml-1.5 align-middle"
                                />
                              )}
                            </Link>
                            <div className="flex shrink-0 items-center gap-1 pt-0.5">
                              <span className="mono tabular-nums text-xs font-semibold text-[#8C6514] dark:text-[#D4A843]">
                                {p.rating}
                              </span>
                              {status === 'authed' && (
                                <button
                                  type="button"
                                  disabled={bookmarkBusyId === p.id}
                                  onClick={() => void toggleBookmark(p.id)}
                                  aria-label={
                                    isSaved ? `Remove ${p.code} bookmark` : `Bookmark ${p.code}`
                                  }
                                  aria-pressed={isSaved}
                                  className={`-mr-1 inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-[2px] p-1 transition-colors ${
                                    isSaved ? 'text-gold' : 'text-subtle hover:text-fg'
                                  }`}
                                >
                                  <Bookmark
                                    className={`h-3.5 w-3.5 ${isSaved ? 'fill-gold text-gold' : ''}`}
                                    strokeWidth={1.5}
                                  />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Row 2: Status + Shield + Code · Domain · Format | Solved Count */}
                          <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted">
                            <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                              <span className="shrink-0">
                                <StatusIcon verdict={verdict} uiLang={uiLang} />
                              </span>
                              {isOfficialProblem(p) && (
                                <ShieldCheck
                                  className="h-3.5 w-3.5 shrink-0 text-ac"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="truncate">
                                <span className="mono font-medium text-fg/85">{p.code}</span>
                                <span className="mx-1 text-subtle">·</span>
                                <span>{domainLabel(uiLang, p.domain)}</span>
                                <span className="mx-1 text-subtle">·</span>
                                <span>{fmtLabel}</span>
                              </span>
                            </div>

                            <div className="mono tabular-nums flex shrink-0 items-center gap-2 text-[11px] text-subtle">
                              {activeTab === 'community' && (p.like_count ?? 0) > 0 && (
                                <span className="inline-flex items-center gap-0.5">
                                  <ThumbsUp className="h-3 w-3 text-ac" strokeWidth={1.5} />
                                  <span>{p.like_count}</span>
                                </span>
                              )}
                              <span
                                className="inline-flex items-center gap-0.5"
                                title={t(uiLang, 'col_solved')}
                              >
                                <Check className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                                <span>{solvedCount > 0 ? solvedCount : '-'}</span>
                              </span>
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
                      {pagedProblems.map((p) => {
                        const resolvedTitle = resolveProblemRowTitle(p, uiLang);
                        const stat = stats[p.id];
                        const verdict = userVerdict[p.id] ?? 'UNSOLVED';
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
                                {isOfficialProblem(p) && (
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
                                <span>{resolvedTitle.text}</span>
                              </Link>
                              <LangFallbackBadge
                                isFallback={resolvedTitle.isFallback}
                                sourceLang={resolvedTitle.sourceLang}
                                uiLang={uiLang}
                                className="ml-1.5 align-middle"
                              />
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

                <Pagination
                  currentPage={safeArchivePage}
                  totalItems={filtered.length}
                  pageSize={pageSize}
                  onPageChange={(nextPage) => setPageAndSyncUrl(nextPage, true)}
                  onPageSizeChange={handlePageSizeChange}
                  locale={uiLang}
                  className="mt-4"
                />
              </>
            )}
          </Panel>
          </div>
        </>
      )}

      {/* 2. SUBMISSIONS SUB-TAB (Paginated PAGE_SIZE = 25, Slim Columns Only) */}
      {activeTab === 'submissions' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
            <div className="flex items-center gap-3">
              {status === 'authed' ? (
                <div className="flex items-center gap-4 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => {
                      setSubScope('mine');
                      setPageAndSyncUrl(1, false);
                    }}
                    className={`transition-colors ${
                      subScope === 'mine' ? 'font-semibold text-gold' : 'text-muted hover:text-fg'
                    }`}
                  >
                    {pick(uiLang, 'Milik Saya', 'Mine')}
                  </button>
                  <span className="text-line-strong">/</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSubScope('all');
                      setPageAndSyncUrl(1, false);
                    }}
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
                  onClick={() => {
                    setVerdictFilter(v);
                    setPageAndSyncUrl(1, false);
                  }}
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

          <div
            ref={tableTopRef}
            id="problems-table"
            className="scroll-mt-[calc(var(--header-h)+1rem)]"
          >
          <Panel>
            {subError && <ErrorNote message={subError} />}
            {subDeleteErr && <ErrorNote message={subDeleteErr} />}
            {subDeleteNotice && (
              <div className="mb-3 border-l-2 border-ac bg-ac/10 px-3 py-2 text-xs text-ac">
                {subDeleteNotice}
              </div>
            )}
            {subLoading && mySubmissions.length === 0 && publicSubmissions.length === 0 ? (
              <ProblemsTableSkeleton />
            ) : effectiveSubScope === 'mine' && user ? (
              (() => {
                const visibleMine = mySubmissions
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
                  <>
                    <p className="mb-3 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Percobaan #1 menentukan perubahan rating dan log publik. Percobaan ulang bersifat latihan pribadi.',
                        'Attempt #1 determines rating changes and public submission logs. Retries are private practice.'
                      )}
                    </p>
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
                              problemById[s.problem_id] ?? extraProblemsById[s.problem_id] ?? null;
                            const hasTfCounts =
                              typeof s.correct_count === 'number' &&
                              typeof s.total_count === 'number' &&
                              s.total_count > 0;
                            const tfPct = hasTfCounts
                              ? Math.round((s.correct_count! / s.total_count!) * 100)
                              : null;
                            const rowStatus =
                              s.status ??
                              (hasTfCounts
                                ? s.correct_count === s.total_count
                                  ? 'solved'
                                  : s.correct_count! > 0
                                    ? 'partial'
                                    : 'incorrect'
                                : s.verdict === 'AC'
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
                            const scoreCell = hasTfCounts
                              ? `${s.correct_count}/${s.total_count} (${tfPct}%)`
                              : s.format === 'ESSAY'
                                ? rowStatus === 'pending_review'
                                  ? pick(uiLang, 'Menunggu', 'Pending')
                                  : `${s.score}/${s.max_score} (${pct}%)`
                                : rowStatus === 'solved' || s.verdict === 'AC'
                                  ? pick(uiLang, 'Benar', 'Correct')
                                  : pick(uiLang, 'Salah', 'Incorrect');
                            const delta = s.rating_delta ?? 0;
                            const rated = Boolean(s.rating_applied || s.is_rated);
                            const attemptNum =
                              typeof s.attempt_number === 'number' && s.attempt_number >= 1
                                ? s.attempt_number
                                : 1;

                            return (
                              <tr key={s.id}>
                                <td className="mono whitespace-nowrap text-xs">
                                  {s.contest_id && (!prob || prob.is_contest_only) ? (
                                    <Link
                                      href={
                                        contestSlugById[s.contest_id]?.slug
                                          ? `/contests/${contestSlugById[s.contest_id].slug}?tab=review`
                                          : '/contests'
                                      }
                                      className="font-semibold text-gold hover:underline"
                                    >
                                      {pick(uiLang, 'Kontes', 'Contest')}
                                    </Link>
                                  ) : prob?.code ? (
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
                                <td className="max-w-[240px] truncate text-xs font-medium text-fg">
                                  {s.contest_id && (!prob || prob.is_contest_only) ? (
                                    <Link
                                      href={
                                        contestSlugById[s.contest_id]?.slug
                                          ? `/contests/${contestSlugById[s.contest_id].slug}?tab=review`
                                          : '/contests'
                                      }
                                      className="truncate text-fg hover:text-gold hover:underline"
                                    >
                                      {contestSlugById[s.contest_id]
                                        ? pick(
                                            uiLang,
                                            contestSlugById[s.contest_id].title_id ||
                                              contestSlugById[s.contest_id].title_en,
                                            contestSlugById[s.contest_id].title_en ||
                                              contestSlugById[s.contest_id].title_id
                                          )
                                        : pick(
                                            uiLang,
                                            'Soal Kontes (Lihat Pembahasan)',
                                            'Contest Question (View Review)'
                                          )}
                                    </Link>
                                  ) : prob ? (() => {
                                    const rt = resolveProblemRowTitle(prob, uiLang);
                                    return (
                                      <span className="inline-flex max-w-full items-center gap-1.5">
                                        <Link
                                          href={`/problems/${prob.code}`}
                                          className="truncate hover:text-gold hover:underline"
                                        >
                                          {rt.text}
                                        </Link>
                                        <LangFallbackBadge
                                          isFallback={rt.isFallback}
                                          sourceLang={rt.sourceLang}
                                          uiLang={uiLang}
                                        />
                                      </span>
                                    );
                                  })() : (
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
                                  <div className="inline-flex items-center gap-1.5">
                                    <span
                                      className={`mono inline-block rounded-[2px] border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                                        rowStatus === 'solved'
                                          ? 'border-[#5F9E6B]/60 bg-[#5F9E6B]/10 text-[#5F9E6B]'
                                          : rowStatus === 'partial' || rowStatus === 'pending_review'
                                            ? 'border-gold/60 bg-gold/10 text-gold'
                                            : 'border-[#C95B4C]/60 bg-[#C95B4C]/10 text-[#C95B4C]'
                                      }`}
                                    >
                                      {rowStatus === 'solved'
                                        ? pick(uiLang, 'Selesai', 'Solved')
                                        : rowStatus === 'partial'
                                          ? pick(uiLang, 'Sebagian', 'Partial')
                                          : rowStatus === 'incorrect'
                                            ? pick(uiLang, 'Salah', 'Incorrect')
                                            : rowStatus === 'pending_review'
                                              ? pick(uiLang, 'Menunggu Ulasan', 'Pending Review')
                                              : pick(uiLang, 'Dicoba', 'Attempted')}
                                    </span>
                                    <span className="mono tabular-nums rounded-[2px] border border-line bg-canvas px-1 py-0.5 text-[10px] text-muted">
                                      #{attemptNum}
                                    </span>
                                  </div>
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
                                          invalidateCachePrefix('user:');
                                          invalidateCachePrefix('problems:');
                                          invalidateCachePrefix('rankings:');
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
                    <Pagination
                      currentPage={currentPage}
                      totalItems={Math.max(0, subTotalCount - deletedSubIds.size)}
                      pageSize={pageSize}
                      onPageChange={(nextPage) => setPageAndSyncUrl(nextPage, true)}
                      onPageSizeChange={handlePageSizeChange}
                      itemLabel={{ en: 'submissions', id: 'pengumpulan' }}
                      locale={uiLang}
                      className="mt-4"
                    />
                  </>
                );
              })()
            ) : publicSubmissions.filter((s) => !deletedSubIds.has(s.id)).length === 0 ? (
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
              <>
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
                      {publicSubmissions
                        .filter((s) => !deletedSubIds.has(s.id))
                        .map((s) => {
                          const prof = subProfiles[s.user_id];
                          const prob = problemById[s.problem_id];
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
                              <td className="mono tabular-nums text-right text-xs text-fg">
                                {typeof s.correct_count === 'number' &&
                                typeof s.total_count === 'number' &&
                                s.total_count > 0
                                  ? `${s.correct_count}/${s.total_count} (${Math.round((s.correct_count / s.total_count) * 100)}%)`
                                  : `${s.score} / ${s.max_score}`}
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
                                      invalidateCachePrefix('user:');
                                      invalidateCachePrefix('problems:');
                                      invalidateCachePrefix('rankings:');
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
                <Pagination
                  currentPage={currentPage}
                  totalItems={Math.max(0, subTotalCount - deletedSubIds.size)}
                  pageSize={pageSize}
                  onPageChange={(nextPage) => setPageAndSyncUrl(nextPage, true)}
                  onPageSizeChange={handlePageSizeChange}
                  itemLabel={{ en: 'submissions', id: 'pengumpulan' }}
                  locale={uiLang}
                  className="mt-4"
                />
              </>
            )}
          </Panel>
          </div>
        </>
      )}

      {/* 3. REVIEW SUB-TAB: PAGINATED OPEN QUEUE, FEEDBACK ON MY ESSAYS & MISTAKES/BOOKMARKS */}
      {activeTab === 'review' && (
        <div
          ref={tableTopRef}
          id="problems-table"
          className="scroll-mt-[calc(var(--navbar-height)+1rem)]"
        >
        <PeerReviewTab
          uiLang={uiLang}
          loading={peerQueueLoading && peerQueue.length === 0}
          queue={livePeerQueue}
          queuePage={currentPage}
          queuePageSize={pageSize}
          queueTotalCount={reviewBadgeCount}
          onQueuePageChange={(nextPage) => setPageAndSyncUrl(nextPage, true)}
          onQueuePageSizeChange={handlePageSizeChange}
          myEssaySubmissions={liveMyEssaySubmissions}
          reviewsBySubmissionId={userStatus?.peerReviewsBySubId ?? {}}
          problemById={problemById}
          activeMistakes={activeMistakes}
          clearedMistakes={clearedMistakes}
          savedContestMistakes={userStatus?.savedContestMistakes ?? []}
          bookmarkedProblems={bookmarkedProblems}
          userVerdict={userVerdict}
          bookmarkBusyId={bookmarkBusyId}
          onToggleBookmark={(pid) => void toggleBookmark(pid)}
          onBrowseEssayProblems={() => {
            const hasOfficialEssay = problems.some(
              (p) => p.format === 'ESSAY' && isOfficialProblem(p)
            );
            setFormat('essay');
            switchTab(hasOfficialEssay ? 'official' : 'community');
          }}
          onBrowseProblems={() => switchTab('official')}
          onQueueItemReviewed={(subId) => {
            setReviewedQueueIds((prev) => new Set(prev).add(subId));
            invalidateCachePrefix('user:');
          }}
          onPeerStatusChanged={(subId, nextStatus) => {
            setPeerStatusOverrides((prev) => ({ ...prev, [subId]: nextStatus }));
            invalidateCachePrefix('user:');
          }}
        />
        </div>
      )}

      {/* 4. ADMIN-ONLY PROBLEM REPORTS MODERATION QUEUE */}
      {isAdmin && activeTab === 'reports' && (
        <AdminReportsTab
          uiLang={uiLang}
          onOpenCountChange={setOpenReportsCount}
        />
      )}

      {/* Submission Detail Drawer (lazily loads essay_answers, ai_review, essay_parts & peer reviews ONLY when opened) */}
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
            ? (problemById[detailSubmission.problem_id] ??
              extraProblemsById[detailSubmission.problem_id] ??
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
          invalidateCachePrefix('user:');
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
          <ProblemsTableSkeleton />
        </Container>
      }
    >
      <ProblemsContent />
    </Suspense>
  );
}
