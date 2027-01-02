'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookMarked,
  Calculator,
  Copy,
  Flag,
  Lightbulb,
  Lock,
  Maximize2,
  Minimize2,
  NotebookPen,
  ShieldCheck,
  SlidersHorizontal,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  READER_SIZE_LABELS,
  useReaderFontSize,
  type ReaderFontSize,
} from '@/hooks/useReaderFontSize';
import { cloneProblemAsDraft } from '@/lib/clone-problem-draft';
import { formatVoteError, type VoteProblemResult, type VoteValue } from '@/lib/community-votes';
import {
  evaluateEditorialAccess,
  getLockedEditorialCopy,
  LOCKED_EDITORIAL_PAYLOAD,
  sanitizeEditorialPayload,
} from '@/lib/editorial-access';
import { formatSignedElo, previewProblemStakes } from '@/lib/elo';
import {
  domainLabel,
  pick,
  resolveLocalizedText,
  resolveProblemContent,
  t,
} from '@/lib/i18n/dictionary';
import { resolveProblemRowTitle } from '@/lib/localize';
import {
  isGlossaryHintsEnabled,
  setGlossaryHintsEnabled,
  subscribeGlossaryPref,
} from '@/lib/glossary-pref';
import { normalizeDiagramConfig } from '@/lib/universal-graph';
import { isMultiPartEssay } from '@/lib/essay-types';
import {
  archiveFormatMicroLabel,
  hasSebabAkibatPremise,
  normalizeQuestionFormat,
  questionFormatLabel,
} from '@/lib/osn-formats';
import {
  fetchProblemEditorial,
  fetchProblemStakes,
  isOfficialProblem,
  normalizeProblemRow,
  SAFE_PROBLEM_COLUMNS,
  SAFE_PROBLEM_COLUMNS_LEGACY,
} from '@/lib/problems-api';
import { getCacheEntry, invalidateCachePrefix } from '@/lib/client-cache';
import {
  applyMarathonOutcome,
  createDefaultMarathonSession,
  pickNextProblem,
  readCachedPublicCatalog,
  readMarathonSession,
  writeMarathonSession,
  type MarathonMode,
  type MarathonOutcome,
  type MarathonSessionState,
} from '@/lib/marathon-next';
import {
  isSoundMuted,
  setSoundMuted,
  subscribeSoundPref,
} from '@/lib/sound-fx';
import { PUBLIC_SUBMISSION_COLUMNS, SUBMISSION_DETAIL_COLUMNS } from '@/lib/supabase/columns';
import {
  clearSolverDraft,
  createEmptySolverDraft,
  getSolverDraftKey,
  hasSolverDraftContent,
  parseSelectedOptions,
  readSolverDraft,
  serializeSelectedOptions,
  SOLVER_DRAFT_DEBOUNCE_MS,
  type SolverDraftPayload,
  writeSolverDraft,
} from '@/lib/solver-draft';
import { useLoad } from '@/lib/useLoad';
import { fetchProfiles, formatDateTime, ProfileMap } from '@/lib/data';
import type {
  Problem,
  ProblemStakesInfo,
  PublicSubmission,
  SubmissionRow,
  UiLanguage,
  UnlockedEditorialPayload,
} from '@/lib/types';
import {
  Container,
  EmptyState,
  ErrorNote,
  GoogleButton,
  Loading,
  Panel,
} from '@/components/ui/Primitives';
import { AdminDeleteSubmissionControl } from '@/components/ui/AdminDeleteSubmissionControl';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { SubmissionStatusBadge, VerdictPill } from '@/components/ui/StatusBadge';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { SolverPane, type SubmissionVerdictMeta } from '@/components/solver/SolverPane';
import { VerdictBanner } from '@/components/solver/VerdictBanner';
import { OsnStatementBlock } from '@/components/solver/OsnStatementBlock';
import { CalculatorPanel, ScratchpadPanel } from '@/components/solver/SolverDeskTools';
import { ReportProblemButton, ReportProblemModal } from '@/components/problems/ReportProblemModal';

const InteractiveEconDiagram = dynamic(
  () => import('@/components/InteractiveEconDiagram').then((m) => m.InteractiveEconDiagram),
  {
    ssr: false,
    loading: () => (
      <div className="h-[340px] w-full rounded-[2px] border border-line bg-panel/40" aria-busy="true" />
    ),
  }
);

interface CommentRow {
  id: string;
  user_id: string;
  body: string;
  created_at: string;
}

interface WorkspaceData {
  problem: Problem | null;
  mySubmissions: SubmissionRow[];
  allProblemSubmissions: PublicSubmission[];
  comments: CommentRow[];
  profiles: ProfileMap;
  editorial: UnlockedEditorialPayload;
  stakes: ProblemStakesInfo | null;
  isBookmarked: boolean;
  userVote: VoteValue;
  isLocked: boolean;
  hasOpenReport: boolean;
}

const LOCKED_EDITORIAL: UnlockedEditorialPayload = LOCKED_EDITORIAL_PAYLOAD;

type FullScreenView = 'split' | 'statement' | 'answer';

interface ActiveVerdictState {
  status: MarathonOutcome;
  yourAnswer: string | null;
  correctKey: string | null;
  isTrueFalse: boolean;
  correctCount: number | null;
  totalCount: number | null;
  attemptNumber: number;
  isRated: boolean;
  eloDelta: number | null;
  eloBefore: number | null;
  eloAfter: number | null;
  ratingTrack: 'competitive' | 'casual' | 'unrated';
}

export default function ProblemWorkspacePage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const code = decodeURIComponent(params.code);
  const { supabase, user, profile, status, isAdmin, uiLang } = useAuth();

  const [statementLang, setStatementLang] = useState<UiLanguage>(uiLang);
  const [langOverridden, setLangOverridden] = useState(false);
  const [tab, setTab] = useState<'statement' | 'editorial' | 'submissions' | 'discuss'>('statement');
  const [subListScope, setSubListScope] = useState<'mine' | 'all'>('mine');
  const [glossaryHints, setGlossaryHints] = useState(true);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [fsView, setFsView] = useState<FullScreenView>('split');
  const [muted, setMuted] = useState(false);
  const [verdictState, setVerdictState] = useState<ActiveVerdictState | null>(null);
  const [isEditorialOpen, setIsEditorialOpen] = useState(false);
  const [localAddedSubmissions, setLocalAddedSubmissions] = useState<SubmissionRow[]>([]);
  const [localProblemRating, setLocalProblemRating] = useState<number | null>(null);
  const [marathonSession, setMarathonSession] = useState<MarathonSessionState>(() =>
    createDefaultMarathonSession()
  );
  const [streakDismissed, setStreakDismissed] = useState(false);
  const [cloningDraft, setCloningDraft] = useState(false);
  const verdictRef = useRef<HTMLDivElement | null>(null);

  const {
    effectiveSize: readerFontSize,
    label: readerSizeLabel,
    canStepDown: canStepReaderDown,
    canStepUp: canStepReaderUp,
    setSize: setReaderFontSize,
    stepDown: stepReaderDown,
    stepUp: stepReaderUp,
    cssVars: readerCssVars,
  } = useReaderFontSize({ isFullScreen });
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [mobileReportOpen, setMobileReportOpen] = useState(false);
  const [hasOpenReportLocal, setHasOpenReportLocal] = useState(false);
  const [mobileActiveJump, setMobileActiveJump] = useState<'statement' | 'answer'>('statement');
  const mobileToolsRef = useRef<HTMLDivElement | null>(null);
  const [showScratchpad, setShowScratchpad] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const [deletedSubIds, setDeletedSubIds] = useState<Set<string>>(() => new Set());
  const [adminSubNotice, setAdminSubNotice] = useState<string | null>(null);
  const [adminSubErr, setAdminSubErr] = useState<string | null>(null);
  const [hintOpen, setHintOpen] = useState(false);
  const [hintConfirmedRated, setHintConfirmedRated] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [likeCount, setLikeCount] = useState(0);
  const [dislikeCount, setDislikeCount] = useState(0);
  const [userVote, setUserVote] = useState<VoteValue>(0);
  const [voteBusy, setVoteBusy] = useState(false);
  const [voteErr, setVoteErr] = useState<string | null>(null);
  const [removedByVote, setRemovedByVote] = useState(false);
  const [unlockedOverride, setUnlockedOverride] = useState<UnlockedEditorialPayload | null>(null);
  const [guestUnlockedEditorial, setGuestUnlockedEditorial] =
    useState<UnlockedEditorialPayload | null>(null);
  const [guestActionPrompt, setGuestActionPrompt] = useState(false);
  const [openMetaPopover, setOpenMetaPopover] = useState<'source' | 'rating' | null>(null);
  const metaPopoverRef = useRef<HTMLDivElement | null>(null);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [commentBody, setCommentBody] = useState('');
  const [commentErr, setCommentErr] = useState<string | null>(null);
  const [postingComment, setPostingComment] = useState(false);

  // Lifted solver answer state ABOVE the full-screen presentation wrapper (zero unmount / zero data loss)
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [bsAnswers, setBsAnswers] = useState<Record<number, 'T' | 'F'>>({});
  const [essayAnswers, setEssayAnswers] = useState<Record<string, string>>({});
  const [legacyEssayText, setLegacyEssayText] = useState<string>('');
  const [requestPeerReview, setRequestPeerReview] = useState<boolean>(true);

  const isFullScreenRef = useRef(isFullScreen);
  isFullScreenRef.current = isFullScreen;
  const latestDraftRef = useRef<SolverDraftPayload>(createEmptySolverDraft());
  const draftDebounceRef = useRef<number | null>(null);
  const activeDraftKeyRef = useRef<string>('');
  const draftHydratedKeyRef = useRef<string>('');

  useEffect(() => {
    setGlossaryHints(isGlossaryHintsEnabled());
    return subscribeGlossaryPref(setGlossaryHints);
  }, []);

  useEffect(() => {
    setMuted(isSoundMuted());
    return subscribeSoundPref(setMuted);
  }, []);

  useEffect(() => {
    setMarathonSession(readMarathonSession());
  }, []);

  const toggleAudioMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
  }, [muted]);

  // Dismiss mobile reading-options popover on outside tap or Escape
  useEffect(() => {
    if (!mobileToolsOpen) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (mobileToolsRef.current && !mobileToolsRef.current.contains(e.target as Node)) {
        setMobileToolsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileToolsOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileToolsOpen]);

  useEffect(() => {
    if (!langOverridden) setStatementLang(uiLang);
  }, [uiLang, langOverridden]);

  // Reset per-problem transient states when navigating between problem codes
  useEffect(() => {
    setUnlockedOverride(null);
    setGuestUnlockedEditorial(null);
    setGuestActionPrompt(false);
    setOpenMetaPopover(null);
    setMobileToolsOpen(false);
    setMobileReportOpen(false);
    setHasOpenReportLocal(false);
    setMobileActiveJump('statement');
    setJustSubmitted(false);
    setVerdictState(null);
    setIsEditorialOpen(false);
    setLocalAddedSubmissions([]);
    setLocalProblemRating(null);
    setTab('statement');
    setHintOpen(false);
    setHintConfirmedRated(false);
    setVoteErr(null);
    setRemovedByVote(false);
    setDeletedSubIds(new Set());
    setAdminSubNotice(null);
    setAdminSubErr(null);
  }, [code]);

  // Dismiss anchored metadata popovers (PKO/PKC/Rating) on outside tap or Escape
  useEffect(() => {
    if (!openMetaPopover) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (metaPopoverRef.current && !metaPopoverRef.current.contains(e.target as Node)) {
        setOpenMetaPopover(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMetaPopover(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openMetaPopover]);

  const flushDraftSync = useCallback(() => {
    if (draftDebounceRef.current !== null) {
      window.clearTimeout(draftDebounceRef.current);
      draftDebounceRef.current = null;
    }
    const key = activeDraftKeyRef.current;
    if (!key) return;
    if (hasSolverDraftContent(latestDraftRef.current)) {
      writeSolverDraft(key, latestDraftRef.current);
    }
  }, []);

  const scheduleDraftPersist = useCallback((nextDraft: SolverDraftPayload) => {
    latestDraftRef.current = nextDraft;
    const key = activeDraftKeyRef.current;
    if (!key) return;
    if (draftDebounceRef.current !== null) {
      window.clearTimeout(draftDebounceRef.current);
    }
    draftDebounceRef.current = window.setTimeout(() => {
      draftDebounceRef.current = null;
      if (hasSolverDraftContent(latestDraftRef.current)) {
        writeSolverDraft(key, latestDraftRef.current);
      }
    }, SOLVER_DRAFT_DEBOUNCE_MS);
  }, []);

  const enterFullScreen = useCallback(() => {
    flushDraftSync();
    setIsFullScreen(true);
    if (typeof document !== 'undefined' && !document.fullscreenElement) {
      const req = document.documentElement.requestFullscreen;
      if (typeof req === 'function') {
        void req.call(document.documentElement).catch(() => {});
      }
    }
  }, [flushDraftSync]);

  const exitFullScreen = useCallback(() => {
    flushDraftSync();
    setIsFullScreen(false);
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
  }, [flushDraftSync]);

  const toggleFullScreen = useCallback(() => {
    if (isFullScreenRef.current) {
      exitFullScreen();
    } else {
      enterFullScreen();
    }
  }, [enterFullScreen, exitFullScreen]);

  // Attach synchronous `fullscreenchange` and `beforeunload` draft flushers
  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement && isFullScreenRef.current) {
        flushDraftSync();
        setIsFullScreen(false);
      }
    };
    const handleBeforeUnload = () => {
      flushDraftSync();
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [flushDraftSync]);

  // Escape key exits full-screen focus mode cleanly (flushing draft first) + locks background scroll
  useEffect(() => {
    if (!isFullScreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        exitFullScreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isFullScreen, exitFullScreen]);

  const { data, loading, error, reload } = useLoad<WorkspaceData>(async () => {
    if (!supabase) {
      return {
        problem: null,
        mySubmissions: [],
        allProblemSubmissions: [],
        comments: [],
        profiles: {},
        editorial: LOCKED_EDITORIAL,
        stakes: null,
        isBookmarked: false,
        userVote: 0,
        isLocked: false,
        hasOpenReport: false,
      };
    }

    let probRes = await supabase
      .from('problems_public')
      .select(SAFE_PROBLEM_COLUMNS)
      .eq('code', code)
      .maybeSingle();

    if (
      probRes.error &&
      /problems_public|is_official|is_contest_only|is_released|released_from_contest_id|released_tier/i.test(
        probRes.error.message
      )
    ) {
      probRes = await supabase
        .from('problems')
        .select(SAFE_PROBLEM_COLUMNS_LEGACY)
        .eq('code', code)
        .maybeSingle();
    }

    if (probRes.error) throw new Error(probRes.error.message);
    if (!probRes.data) {
      return {
        problem: null,
        mySubmissions: [],
        allProblemSubmissions: [],
        comments: [],
        profiles: {},
        editorial: LOCKED_EDITORIAL,
        stakes: null,
        isBookmarked: false,
        userVote: 0,
        isLocked: false,
        hasOpenReport: false,
      };
    }

    const problem: Problem = normalizeProblemRow({
      ...(probRes.data as Record<string, unknown>),
      editorials: {},
      diagram_config: null,
    });

    const [subsRes, allSubsRes, comsRes, editorialRes, stakesRes, bookmarkRes, voteRes, lockRes, openReportRes] = await Promise.all([
      user
        ? supabase
            .from('submissions')
            .select(SUBMISSION_DETAIL_COLUMNS)
            .eq('problem_id', problem.id)
            .eq('user_id', user.id)
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      isAdmin
        ? supabase
            .from('public_submissions')
            .select(PUBLIC_SUBMISSION_COLUMNS)
            .eq('problem_id', problem.id)
            .eq('attempt_number', 1)
            .order('created_at', { ascending: false })
            .limit(100)
        : Promise.resolve({ data: [], error: null }),
      supabase
        .from('comments')
        .select('id, user_id, body, created_at')
        .eq('problem_id', problem.id)
        .order('created_at', { ascending: false }),
      user ? fetchProblemEditorial(supabase, problem.id) : Promise.resolve(LOCKED_EDITORIAL),
      user ? fetchProblemStakes(supabase, problem.id) : Promise.resolve(null),
      user
        ? supabase
            .from('problem_bookmarks')
            .select('problem_id')
            .eq('user_id', user.id)
            .eq('problem_id', problem.id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      user
        ? supabase
            .from('problem_votes')
            .select('vote')
            .eq('user_id', user.id)
            .eq('problem_id', problem.id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      user && (problem.author_id === user.id || isAdmin)
        ? supabase.rpc('problem_has_submissions', { p_problem_id: problem.id })
        : Promise.resolve({ data: false, error: null }),
      user
        ? supabase
            .from('problem_reports')
            .select('id')
            .eq('problem_id', problem.id)
            .eq('reporter_id', user.id)
            .eq('status', 'open')
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (subsRes.error) throw new Error(subsRes.error.message);
    if (comsRes.error) throw new Error(comsRes.error.message);

    const allProblemSubmissions = (allSubsRes.data ?? []) as PublicSubmission[];
    const comments = (comsRes.data ?? []) as CommentRow[];
    const profiles = await fetchProfiles(supabase, [
      problem.author_id,
      ...comments.map((c) => c.user_id),
      ...allProblemSubmissions.map((s) => s.user_id),
    ]);

    const rawVote = !voteRes.error && voteRes.data ? (voteRes.data as { vote: number }).vote : 0;
    const parsedVote: VoteValue = rawVote === 1 ? 1 : rawVote === -1 ? -1 : 0;

    return {
      problem,
      mySubmissions: (subsRes.data ?? []) as SubmissionRow[],
      allProblemSubmissions,
      comments,
      profiles,
      editorial: editorialRes,
      stakes: stakesRes,
      isBookmarked: Boolean(!bookmarkRes.error && bookmarkRes.data),
      userVote: parsedVote,
      isLocked: Boolean(!lockRes.error && lockRes.data === true),
      hasOpenReport: Boolean(!openReportRes.error && openReportRes.data),
    };
  }, [supabase, code, user?.id, isAdmin]);

  useEffect(() => {
    if (data?.problem) {
      setBookmarked(data.isBookmarked);
      setLikeCount(data.problem.like_count ?? 0);
      setDislikeCount(data.problem.dislike_count ?? 0);
      setUserVote(data.userVote);
    }
  }, [data?.isBookmarked, data?.problem?.id, data?.problem?.like_count, data?.problem?.dislike_count, data?.userVote]);

  const handleVote = async (target: 1 | -1) => {
    if (!data?.problem || voteBusy) return;
    if (status !== 'authed' || !user || !supabase) {
      setGuestActionPrompt(true);
      return;
    }
    if (data.problem.author_id === user.id) return;
    setVoteErr(null);
    setVoteBusy(true);
    try {
      const nextVote: VoteValue = userVote === target ? 0 : target;
      const { data: rpcData, error: rpcErr } = await supabase.rpc('vote_problem', {
        p_problem_id: data.problem.id,
        p_vote: nextVote,
      });
      if (rpcErr) {
        setVoteErr(formatVoteError(rpcErr.message, uiLang));
        return;
      }
      const res = (rpcData ?? {}) as Partial<VoteProblemResult>;
      if (typeof res.likeCount === 'number') setLikeCount(res.likeCount);
      if (typeof res.dislikeCount === 'number') setDislikeCount(res.dislikeCount);
      if (res.userVote === -1 || res.userVote === 0 || res.userVote === 1) {
        setUserVote(res.userVote);
      }
      if (res.removed) {
        setRemovedByVote(true);
      }
      invalidateCachePrefix('user:');
      invalidateCachePrefix('problems:');
    } finally {
      setVoteBusy(false);
    }
  };

  const toggleBookmark = async () => {
    if (!data?.problem || bookmarkBusy) return;
    if (status !== 'authed' || !user || !supabase) {
      setGuestActionPrompt(true);
      return;
    }
    const next = !bookmarked;
    setBookmarked(next);
    setBookmarkBusy(true);
    try {
      if (next) {
        const { error: insErr } = await supabase
          .from('problem_bookmarks')
          .upsert({ user_id: user.id, problem_id: data.problem.id }, { onConflict: 'user_id,problem_id' });
        if (insErr) setBookmarked(!next);
      } else {
        const { error: delErr } = await supabase
          .from('problem_bookmarks')
          .delete()
          .eq('user_id', user.id)
          .eq('problem_id', data.problem.id);
        if (delErr) setBookmarked(!next);
      }
      invalidateCachePrefix('user:');
      invalidateCachePrefix('problems:');
    } finally {
      setBookmarkBusy(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user || !data?.problem || !commentBody.trim()) return;
    setCommentErr(null);
    setPostingComment(true);
    const { error: insErr } = await supabase.from('comments').insert({
      problem_id: data.problem.id,
      user_id: user.id,
      body: commentBody.trim(),
    });
    setPostingComment(false);
    if (insErr) {
      setCommentErr(insErr.message);
      return;
    }
    setCommentBody('');
    reload();
  };

  const visibleMySubmissions = useMemo(() => {
    const combined: SubmissionRow[] = [];
    const seen = new Set<string>();
    for (const s of [...localAddedSubmissions, ...(data?.mySubmissions ?? [])]) {
      if (deletedSubIds.has(s.id) || seen.has(s.id)) continue;
      seen.add(s.id);
      combined.push(s);
    }
    return combined;
  }, [localAddedSubmissions, data?.mySubmissions, deletedSubIds]);

  const editorialAccess = useMemo(
    () =>
      evaluateEditorialAccess({
        viewerUserId: user?.id,
        viewerRole: profile?.role ?? (isAdmin ? 'admin' : null),
        problemAuthorId: data?.problem?.author_id,
        submissionCount: visibleMySubmissions.length + (justSubmitted ? 1 : 0),
      }),
    [user?.id, profile?.role, isAdmin, data?.problem?.author_id, visibleMySubmissions.length, justSubmitted]
  );

  // Guests unlock editorial ONLY after a `200` response from `/api/problems/[id]/guest-grade`
  const canAccessEditorial =
    editorialAccess.canAccess ||
    Boolean(status !== 'authed' && guestUnlockedEditorial?.unlocked);

  // Never allow the Editorial tab to remain open when editorial access is locked
  useEffect(() => {
    if (tab === 'editorial' && !canAccessEditorial) {
      setTab('statement');
    }
  }, [tab, canAccessEditorial]);

  const activeEditorial = useMemo<UnlockedEditorialPayload>(() => {
    if (status !== 'authed' && guestUnlockedEditorial?.unlocked) {
      return guestUnlockedEditorial;
    }
    const candidate = unlockedOverride?.unlocked ? unlockedOverride : (data?.editorial ?? LOCKED_EDITORIAL);
    return sanitizeEditorialPayload(candidate, editorialAccess);
  }, [status, guestUnlockedEditorial, unlockedOverride, data?.editorial, editorialAccess]);

  const statementDiagramConfig = useMemo(
    () => normalizeDiagramConfig(data?.problem?.statement_diagram_config),
    [data?.problem?.statement_diagram_config]
  );

  const editorialDiagramConfig = useMemo(
    () => (activeEditorial.unlocked ? normalizeDiagramConfig(activeEditorial.diagram_config) : null),
    [activeEditorial]
  );

  // Pure client-side marathon next-problem recommendation (zero DB queries)
  const nextMarathonPick = useMemo(() => {
    if (!data?.problem) return null;
    const cachedCatalog = readCachedPublicCatalog();
    if (cachedCatalog.length === 0) return null;

    const solvedIds = new Set<string>();
    const mistakeIds = new Set<string>();
    if (user?.id) {
      const userStatusHit = getCacheEntry<{
        userVerdict?: Record<string, string>;
        mistakesRaw?: Array<{ problem_id?: string }>;
      }>(`user:problems-status:${user.id}`);
      if (userStatusHit?.data?.userVerdict) {
        for (const [pid, v] of Object.entries(userStatusHit.data.userVerdict)) {
          if (v === 'AC') solvedIds.add(pid);
        }
      }
      if (Array.isArray(userStatusHit?.data?.mistakesRaw)) {
        for (const m of userStatusHit.data.mistakesRaw) {
          if (typeof m.problem_id === 'string' && !solvedIds.has(m.problem_id)) {
            mistakeIds.add(m.problem_id);
          }
        }
      }
    }
    if (verdictState?.status === 'correct') {
      solvedIds.add(data.problem.id);
    }

    return pickNextProblem({
      catalog: cachedCatalog,
      currentProblemId: data.problem.id,
      currentProblemRating: localProblemRating ?? data.problem.rating,
      currentDomain: data.problem.domain,
      currentFormat: data.problem.question_format,
      userId: user?.id ?? null,
      userCasualRating: profile?.casual_elo ?? profile?.rating ?? 1200,
      lastOutcome: verdictState?.status ?? 'correct',
      session: marathonSession,
      solvedIds,
      strongDomains: [],
      mistakeIds,
    });
  }, [
    data?.problem,
    user?.id,
    profile?.casual_elo,
    profile?.rating,
    localProblemRating,
    verdictState?.status,
    marathonSession,
  ]);

  const handleChangeMarathonMode = useCallback((mode: MarathonMode) => {
    setMarathonSession((prev) => {
      const next = { ...prev, mode };
      writeMarathonSession(next);
      return next;
    });
  }, []);

  const handleNavigateNextProblem = useCallback(() => {
    if (!nextMarathonPick) {
      router.push('/problems');
      return;
    }
    if (isFullScreen && typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    router.push(`/problems/${encodeURIComponent(nextMarathonPick.problem.code)}`);
  }, [nextMarathonPick, router, isFullScreen]);

  // Guarded [E] toggle editorial + [Enter] navigate next problem shortcuts when Verdict Banner is visible
  useEffect(() => {
    if (!verdictState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (mobileReportOpen || openMetaPopover) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if ((e.key === 'e' || e.key === 'E') && !isEditable) {
        if (activeEditorial.unlocked) {
          e.preventDefault();
          setIsEditorialOpen((v) => !v);
        }
        return;
      }

      if (e.key === 'Enter') {
        if (isEditable || tag === 'BUTTON' || tag === 'A') return;
        const activeEl = document.activeElement as HTMLElement | null;
        const activeTag = activeEl?.tagName ?? '';
        if (
          activeTag === 'INPUT' ||
          activeTag === 'TEXTAREA' ||
          activeTag === 'SELECT' ||
          activeTag === 'BUTTON' ||
          activeTag === 'A' ||
          activeEl?.isContentEditable
        ) {
          return;
        }
        if (nextMarathonPick) {
          e.preventDefault();
          handleNavigateNextProblem();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    verdictState,
    mobileReportOpen,
    openMetaPopover,
    activeEditorial.unlocked,
    nextMarathonPick,
    handleNavigateNextProblem,
  ]);

  // Hydrate persisted solver draft once per `(userId, problemId)` before user types
  const currentProblemId = data?.problem?.id ?? '';
  useEffect(() => {
    if (!currentProblemId) return;
    const nextKey = getSolverDraftKey(user?.id ?? null, currentProblemId, null);
    activeDraftKeyRef.current = nextKey;
    if (draftHydratedKeyRef.current === nextKey) return;
    draftHydratedKeyRef.current = nextKey;

    const saved = readSolverDraft(nextKey);
    if (saved) {
      latestDraftRef.current = saved;
      setSelectedOption(saved.selectedOption);
      setBsAnswers(saved.bsAnswers);
      setEssayAnswers(saved.essayAnswers);
      setLegacyEssayText(saved.legacyEssayText);
    } else {
      const empty = createEmptySolverDraft();
      latestDraftRef.current = empty;
      setSelectedOption(null);
      setBsAnswers({});
      setEssayAnswers({});
      setLegacyEssayText('');
    }
  }, [currentProblemId, user?.id]);

  const handleSelectedOptionIdsChange = useCallback(
    (ids: string[]) => {
      const serialized = serializeSelectedOptions(ids);
      setSelectedOption(serialized);
      scheduleDraftPersist({
        ...latestDraftRef.current,
        selectedOption: serialized,
        updatedAt: Date.now(),
      });
    },
    [scheduleDraftPersist]
  );

  const handleBsAnswersChange = useCallback(
    (next: Record<number, 'T' | 'F'>) => {
      setBsAnswers(next);
      scheduleDraftPersist({
        ...latestDraftRef.current,
        bsAnswers: next,
        updatedAt: Date.now(),
      });
    },
    [scheduleDraftPersist]
  );

  const handleEssayAnswersChange = useCallback(
    (next: Record<string, string>) => {
      setEssayAnswers(next);
      scheduleDraftPersist({
        ...latestDraftRef.current,
        essayAnswers: next,
        updatedAt: Date.now(),
      });
    },
    [scheduleDraftPersist]
  );

  const handleLegacyEssayTextChange = useCallback(
    (next: string) => {
      setLegacyEssayText(next);
      scheduleDraftPersist({
        ...latestDraftRef.current,
        legacyEssayText: next,
        updatedAt: Date.now(),
      });
    },
    [scheduleDraftPersist]
  );

  const handleDraftSubmittedSuccess = useCallback(() => {
    if (draftDebounceRef.current !== null) {
      window.clearTimeout(draftDebounceRef.current);
      draftDebounceRef.current = null;
    }
    const key = activeDraftKeyRef.current;
    if (key) {
      clearSolverDraft(key);
    }
    latestDraftRef.current = createEmptySolverDraft();
    invalidateCachePrefix('user:');
    invalidateCachePrefix('problems:');
    invalidateCachePrefix('rankings:');
  }, []);

  // Client-side fallback stakes preview aligned with Balanced Single-Problem Elo (K=20 / K=30)
  const resolvedStakes = useMemo<ProblemStakesInfo | null>(() => {
    if (data?.stakes && !(data.problem?.format === 'ESSAY' && data.stakes.unrated_reason === 'essay_rubric_pending')) {
      return data.stakes;
    }
    if (!user || !data?.problem) return null;
    const p = data.problem;
    const prev = previewProblemStakes({
      userCompetitiveRating: profile?.rating ?? 1200,
      userCasualElo: profile?.casual_elo ?? 1200,
      userCompetitiveRatedCount: profile?.competitive_rated_count ?? 0,
      userCasualRatedCount: profile?.casual_rated_count ?? 0,
      problemRating: p.rating,
      problemSource: isOfficialProblem(p) ? 'official' : 'community',
      isPublished: p.status === 'published',
      isAuthor: p.author_id === user.id,
      isEssay: false,
      priorAttempts: data.mySubmissions.length,
    });
    return {
      authenticated: true,
      is_rated: prev.isRated,
      rating_track: prev.ratingTrack,
      attempt_number: prev.attemptNumber,
      user_rating: prev.userRating,
      win_delta: prev.winDelta,
      loss_delta: prev.lossDelta,
      k_used: prev.kUsed,
      is_provisional: prev.isProvisional,
      unrated_reason: prev.unratedReason,
    };
  }, [data?.stakes, data?.problem, data?.mySubmissions.length, user, profile]);

  if (loading && !data) {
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

  if (!data?.problem) {
    const looksContestPrivate = /^(?:(?:PKC|PKO)-)?CNT-/i.test(code.trim());
    return (
      <Container>
        <Panel title={looksContestPrivate ? code : undefined}>
          <EmptyState
            action={
              <Link href={looksContestPrivate ? '/contests' : '/problems'} className="btn-ghost text-xs">
                ← {looksContestPrivate ? t(uiLang, 'nav_contests') : t(uiLang, 'nav_problems')}
              </Link>
            }
          >
            {looksContestPrivate
              ? pick(
                  uiLang,
                  'Soal ini berasal dari kontes privat dan belum dirilis ke arsip publik.',
                  'This problem belongs to a private contest and has not been released to the public archive.'
                )
              : pick(uiLang, `Soal "${code}" tidak ditemukan.`, `Problem "${code}" was not found.`)}
          </EmptyState>
        </Panel>
      </Container>
    );
  }

  const isUnreleasedContestOnly = Boolean(
    (data.problem.is_contest_only && !data.problem.is_released) ||
      (data.problem.visibility ?? 'public') === 'contest_only'
  );

  if (isUnreleasedContestOnly && !isAdmin) {
    return (
      <Container>
        <Panel title={data.problem.code}>
          <EmptyState
            action={
              <Link href="/contests" className="btn-gold text-xs">
                {t(uiLang, 'nav_contests')}
              </Link>
            }
          >
            {pick(
              uiLang,
              'Soal ini berasal dari kontes privat dan belum dirilis ke arsip publik.',
              'This problem belongs to a private contest and has not been released to the public archive.'
            )}
          </EmptyState>
        </Panel>
      </Container>
    );
  }

  if (removedByVote || data.problem.status === 'removed') {
    return (
      <Container>
        <Panel title={data.problem.code}>
          <div className="space-y-4 py-4">
            <div className="border-l-2 border-wa bg-wa/10 px-4 py-3 text-sm text-fg">
              {pick(
                uiLang,
                'Soal komunitas ini telah menerima lebih dari 15 dislike dan dihapus secara otomatis.',
                'This community problem reached over 15 dislikes and has been automatically removed.'
              )}
            </div>
            <Link href="/problems?tab=community" className="btn-ghost text-xs">
              ← {pick(uiLang, 'Kembali ke Arsip Soal', 'Back to Problems')}
            </Link>
          </div>
        </Panel>
      </Container>
    );
  }

  const problemWithUnlockedEditorial: Problem = {
    ...data.problem,
    editorials: activeEditorial.unlocked ? (activeEditorial.editorials ?? {}) : {},
    diagram_config: activeEditorial.unlocked ? activeEditorial.diagram_config : null,
  };

  const resolved = resolveProblemContent(problemWithUnlockedEditorial, statementLang);
  const resolvedTitle = resolveProblemRowTitle(data.problem, statementLang);
  const effectiveHasOpenReport = hasOpenReportLocal || data.hasOpenReport;
  const author = data.profiles[data.problem.author_id];
  const latestEssay = data.mySubmissions.find((s) => s.format === 'ESSAY') ?? null;
  const setterHint = resolveLocalizedText(
    { id: data.problem.hint_id, en: data.problem.hint_en },
    statementLang,
    ''
  );
  const isRatedFirstAttempt = Boolean(resolvedStakes?.is_rated && resolvedStakes.attempt_number === 1);
  const isProblemAuthor = Boolean(user && user.id === data.problem.author_id);
  const isOfficial = isOfficialProblem(data.problem);
  const isCommunityProblem = !isOfficial;
  const canVote = !isProblemAuthor && data.problem.status === 'published';
  const voteDisabledTooltip = isProblemAuthor
    ? pick(uiLang, 'Anda tidak dapat menilai soal buatan sendiri.', 'You cannot vote on your own problem.')
    : status !== 'authed'
      ? pick(uiLang, 'Masuk dengan Google untuk memberikan suara.', 'Sign in with Google to vote.')
      : undefined;
  const proseScaleClass = 'reader-prose problem-prose';

  const visibleAllSubmissions = data.allProblemSubmissions.filter((s) => !deletedSubIds.has(s.id));
  const lockedEditorialCopy = getLockedEditorialCopy(uiLang);

  const handleAdminSubDeleted = (subId: string) => {
    setDeletedSubIds((prev) => new Set(prev).add(subId));
    setUnlockedOverride(null);
    setJustSubmitted(false);
    setAdminSubErr(null);
    setAdminSubNotice(
      pick(uiLang, 'Pengumpulan berhasil dihapus oleh admin.', 'Submission deleted by admin.')
    );
    reload();
  };

  const handleStatementLangSwitch = (next: UiLanguage) => {
    setLangOverridden(true);
    setStatementLang(next);
  };

  const selectedOptionIdsList = parseSelectedOptions(selectedOption);

  // ONE single mounted workspace tree: toggling full-screen changes CSS layout classes only
  // and NEVER unmounts `<SolverPane>` or resets any typed MCQ / True-False / Essay answers.
  return (
    <div
      data-reader-size={readerFontSize}
      style={readerCssVars}
      role={isFullScreen ? 'dialog' : undefined}
      aria-modal={isFullScreen ? true : undefined}
      aria-label={
        isFullScreen
          ? pick(uiLang, 'Mode Layar Penuh Pengerjaan Soal', 'Full-Screen Solver Desk')
          : undefined
      }
      className={
        isFullScreen
          ? 'fixed inset-0 z-50 flex flex-col bg-canvas'
          : 'mx-auto w-full max-w-6xl pb-8 md:space-y-4 md:px-6 md:pt-8'
      }
    >
      {/* Full-Screen Top Editorial Utility Masthead (shown ONLY in full-screen mode) */}
      {isFullScreen && (
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-navline bg-nav px-4 py-2.5 text-[#F0EDE4] sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="mono shrink-0 text-xs font-semibold text-gold">
              {data.problem.code}
            </span>
            <span className="hidden text-[#9CA695] sm:inline">·</span>
            <h2 className="hidden truncate font-serif text-sm font-medium text-[#F0EDE4] sm:block">
              {resolvedTitle.text}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* Split | Statement | Answer View Switcher */}
            <div
              className="inline-flex items-center rounded-[2px] border border-navline bg-[#182113]"
              role="group"
              aria-label={pick(uiLang, 'Tata letak layar penuh', 'Full-screen layout mode')}
            >
              {(
                [
                  ['split', pick(uiLang, 'Bagi Dua', 'Split')],
                  ['statement', pick(uiLang, 'Soal', 'Statement')],
                  ['answer', pick(uiLang, 'Jawaban', 'Answer')],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFsView(mode)}
                  className={`px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    fsView === mode
                      ? 'bg-gold font-semibold text-[#141A10]'
                      : 'text-[#C6CEC1] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* A- / S|M|L|XL / A+ Unified Reading Size */}
            <div
              className="mono inline-flex items-center rounded-[2px] border border-navline"
              role="group"
              aria-label={pick(uiLang, 'Ukuran teks bacaan', 'Reading font size')}
            >
              <button
                type="button"
                disabled={!canStepReaderDown}
                onClick={stepReaderDown}
                aria-label={pick(uiLang, 'Perkecil teks', 'Decrease font size')}
                className="px-2 py-1 text-[11px] text-[#C6CEC1] transition-colors hover:text-white disabled:opacity-35"
              >
                A-
              </button>
              <span className="border-l border-navline bg-[#182113] px-2 py-1 text-[10px] font-semibold text-gold">
                {readerSizeLabel}
              </span>
              <button
                type="button"
                disabled={!canStepReaderUp}
                onClick={stepReaderUp}
                aria-label={pick(uiLang, 'Perbesar teks', 'Increase font size')}
                className="border-l border-navline px-2 py-1 text-[11px] text-[#C6CEC1] transition-colors hover:text-white disabled:opacity-35"
              >
                A+
              </button>
            </div>

            <button
              type="button"
              onClick={toggleAudioMute}
              title={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
              aria-label={muted ? t(uiLang, 'sound_muted') : t(uiLang, 'sound_on')}
              className="inline-flex items-center justify-center rounded-[2px] border border-navline px-2 py-1 text-[#C6CEC1] transition-colors hover:text-white"
            >
              {muted ? (
                <VolumeX className="h-3.5 w-3.5" strokeWidth={1.5} />
              ) : (
                <Volume2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowScratchpad((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-[2px] border px-2 py-1 text-[11px] ${
                showScratchpad ? 'border-gold text-gold' : 'border-navline text-[#C6CEC1] hover:text-white'
              }`}
            >
              <NotebookPen className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span className="hidden md:inline">{pick(uiLang, 'Coretan', 'Scratchpad')}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowCalculator((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-[2px] border px-2 py-1 text-[11px] ${
                showCalculator ? 'border-gold text-gold' : 'border-navline text-[#C6CEC1] hover:text-white'
              }`}
            >
              <Calculator className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span className="hidden md:inline">{pick(uiLang, 'Kalkulator', 'Calculator')}</span>
            </button>

            <div className="mono hidden items-center gap-1 border-l border-navline pl-2 text-[11px] sm:inline-flex">
              <button
                type="button"
                onClick={() => handleStatementLangSwitch('id')}
                className={statementLang === 'id' ? 'font-semibold text-gold underline' : 'text-[#C6CEC1]'}
              >
                ID
              </button>
              <span className="text-[#6E7869]">|</span>
              <button
                type="button"
                onClick={() => handleStatementLangSwitch('en')}
                className={statementLang === 'en' ? 'font-semibold text-gold underline' : 'text-[#C6CEC1]'}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              onClick={exitFullScreen}
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-gold/60 bg-gold/10 px-2.5 py-1 text-[11px] font-semibold text-gold transition-colors hover:bg-gold hover:text-[#141A10]"
            >
              <Minimize2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>{pick(uiLang, 'Keluar (Esc)', 'Exit Full Screen')}</span>
            </button>
          </div>
        </header>
      )}

      {/* Mobile (<768px) Focused Sticky Context Bar (44px) + Soal | Jawaban Bar (40px) — 84px total */}
      {!isFullScreen && (
        <>
          <div
            ref={mobileToolsRef}
            className="sticky top-0 z-40 flex h-[var(--header-h-problem-mobile)] w-full items-center justify-between gap-2 border-b border-navline bg-[var(--header-bg)] px-2 text-[#F0EDE4] md:hidden"
          >
            <Link
              href="/problems"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 px-2 text-xs font-medium text-[#D2D8CE] transition-colors hover:text-gold"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
              <span>{pick(uiLang, 'Soal', 'Problems')}</span>
            </Link>

            <span className="mono min-w-0 truncate text-xs font-semibold tracking-tight text-[#F0EDE4]">
              {data.problem.code}
            </span>

            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setMobileToolsOpen((v) => !v)}
                aria-expanded={mobileToolsOpen}
                aria-label={pick(uiLang, 'Opsi baca', 'Reading options')}
                className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[2px] transition-colors ${
                  mobileToolsOpen ? 'text-gold' : 'text-[#D2D8CE] hover:text-white'
                }`}
              >
                <SlidersHorizontal className="h-4 w-4" strokeWidth={1.6} />
              </button>

              {mobileToolsOpen && (
                <div
                  role="dialog"
                  aria-label={pick(uiLang, 'Opsi baca', 'Reading options')}
                  className="absolute right-0 top-[calc(100%+4px)] z-50 w-64 max-w-[calc(100vw-1rem)] space-y-3 rounded-[2px] border border-line-strong bg-[var(--surface-panel)] p-3 text-xs text-fg shadow-xl"
                >
                  {/* Font Size (S / M / L / XL) */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-muted">
                      {pick(uiLang, 'Ukuran teks', 'Text size')}
                    </span>
                    <div
                      className="mono inline-flex items-center rounded-[2px] border border-line"
                      role="group"
                      aria-label={pick(uiLang, 'Ukuran teks bacaan', 'Reading text size')}
                    >
                      {(['sm', 'md', 'lg', 'xl'] as ReaderFontSize[]).map((sz, idx) => (
                        <button
                          key={sz}
                          type="button"
                          aria-pressed={readerFontSize === sz}
                          onClick={() => setReaderFontSize(sz)}
                          className={`min-h-[34px] px-2 text-[11px] transition-colors ${
                            idx > 0 ? 'border-l border-line ' : ''
                          }${
                            readerFontSize === sz
                              ? 'bg-panel-alt font-semibold text-gold'
                              : 'text-muted hover:text-fg'
                          }`}
                        >
                          {READER_SIZE_LABELS[sz]}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Statement Language Toggle */}
                  <div className="flex items-center justify-between gap-2 border-t border-line/70 pt-2.5">
                    <span className="text-[11px] font-medium text-muted">
                      {pick(uiLang, 'Bahasa soal', 'Statement language')}
                    </span>
                    <div className="mono inline-flex items-center rounded-[2px] border border-line">
                      <button
                        type="button"
                        onClick={() => {
                          handleStatementLangSwitch('id');
                          setMobileToolsOpen(false);
                        }}
                        className={`min-h-[34px] px-2.5 text-[11px] transition-colors ${
                          statementLang === 'id'
                            ? 'bg-panel-alt font-semibold text-gold'
                            : 'text-muted hover:text-fg'
                        }`}
                      >
                        ID
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleStatementLangSwitch('en');
                          setMobileToolsOpen(false);
                        }}
                        className={`min-h-[34px] border-l border-line px-2.5 text-[11px] transition-colors ${
                          statementLang === 'en'
                            ? 'bg-panel-alt font-semibold text-gold'
                            : 'text-muted hover:text-fg'
                        }`}
                      >
                        EN
                      </button>
                    </div>
                  </div>

                  {/* Tools: Scratchpad & Calculator */}
                  <div className="grid grid-cols-2 gap-1.5 border-t border-line/70 pt-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowScratchpad((v) => !v);
                        setMobileToolsOpen(false);
                      }}
                      className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-[2px] border px-2 text-[11px] font-medium transition-colors ${
                        showScratchpad
                          ? 'border-gold bg-gold/10 text-gold'
                          : 'border-line text-muted hover:text-fg'
                      }`}
                    >
                      <NotebookPen className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>{pick(uiLang, 'Coretan', 'Notes')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowCalculator((v) => !v);
                        setMobileToolsOpen(false);
                      }}
                      className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-[2px] border px-2 text-[11px] font-medium transition-colors ${
                        showCalculator
                          ? 'border-gold bg-gold/10 text-gold'
                          : 'border-line text-muted hover:text-fg'
                      }`}
                    >
                      <Calculator className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>{pick(uiLang, 'Kalkulator', 'Calc')}</span>
                    </button>
                  </div>

                  {/* Bookmark & Report Issue */}
                  <div className="space-y-1 border-t border-line/70 pt-2">
                    <button
                      type="button"
                      disabled={bookmarkBusy}
                      onClick={() => {
                        setMobileToolsOpen(false);
                        void toggleBookmark();
                      }}
                      className={`flex min-h-[38px] w-full items-center gap-2 rounded-[2px] px-2 text-left text-xs font-medium transition-colors hover:bg-panel-alt ${
                        bookmarked ? 'text-gold' : 'text-fg'
                      }`}
                    >
                      <Bookmark
                        className={`h-3.5 w-3.5 shrink-0 ${bookmarked ? 'fill-gold text-gold' : 'text-muted'}`}
                        strokeWidth={1.5}
                      />
                      <span>
                        {bookmarked
                          ? pick(uiLang, 'Hapus dari Tersimpan', 'Remove Bookmark')
                          : pick(uiLang, 'Simpan Soal', 'Bookmark Problem')}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={effectiveHasOpenReport}
                      onClick={() => {
                        setMobileToolsOpen(false);
                        if (status !== 'authed' || !user) {
                          setGuestActionPrompt(true);
                        } else {
                          setMobileReportOpen(true);
                        }
                      }}
                      className="flex min-h-[38px] w-full items-center gap-2 rounded-[2px] px-2 text-left text-xs font-medium text-fg transition-colors hover:bg-panel-alt disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      <Flag className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={1.5} />
                      <span>
                        {effectiveHasOpenReport
                          ? pick(uiLang, 'Sudah Dilaporkan', 'Issue Reported')
                          : pick(uiLang, 'Laporkan Soal', 'Report Issue')}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div
            className="sticky top-[var(--header-h-problem-mobile)] z-30 grid h-[var(--problem-tabs-h-mobile)] w-full grid-cols-2 border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)] md:hidden"
            role="navigation"
            aria-label={pick(uiLang, 'Navigasi cepat soal dan jawaban', 'Quick problem and answer navigation')}
          >
            <button
              type="button"
              onClick={() => {
                setMobileActiveJump('statement');
                document
                  .getElementById('problem-statement')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className={`flex min-h-[40px] items-center justify-center border-r border-[var(--border-hairline)] px-3 text-xs font-medium transition-colors ${
                mobileActiveJump === 'statement'
                  ? 'border-b-2 border-b-gold font-semibold text-fg'
                  : 'text-muted hover:text-fg'
              }`}
            >
              {pick(uiLang, 'Soal', 'Problem')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileActiveJump('answer');
                document
                  .getElementById('answer-section')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className={`flex min-h-[40px] items-center justify-center px-3 text-xs font-medium transition-colors ${
                mobileActiveJump === 'answer'
                  ? 'border-b-2 border-b-gold font-semibold text-gold'
                  : 'text-muted hover:text-gold'
              }`}
            >
              {pick(uiLang, 'Jawaban', 'Answer')}
            </button>
          </div>
        </>
      )}

      {/* Desktop (>=768px) Normal-Flow Olympiad Desk Utility Strip (hidden in full-screen & mobile) */}
      {!isFullScreen && (
      <div className="hidden flex-wrap items-center justify-between gap-2.5 border-b border-line pb-3 md:flex">
        <Link
          href="/problems"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-gold"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>{t(uiLang, 'nav_problems')}</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Expand / Full Screen Focus Mode Toggle */}
          <button
            type="button"
            onClick={enterFullScreen}
            title={pick(uiLang, 'Buka Mode Layar Penuh', 'Open Full-Screen Focus Desk')}
            className="inline-flex items-center gap-1.5 rounded-[2px] border border-line px-2.5 py-1 text-[11px] font-medium text-fg transition-colors hover:border-gold hover:text-gold"
          >
            <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span className="hidden sm:inline">{pick(uiLang, 'Layar Penuh', 'Full Screen')}</span>
          </button>
          {/* Unified Reading Comfort Toggle (A- / S|M|L|XL / A+) */}
          <div
            className="inline-flex items-center rounded-[2px] border border-line"
            role="group"
            aria-label={pick(uiLang, 'Ukuran teks bacaan', 'Reading font size')}
          >
            <button
              type="button"
              disabled={!canStepReaderDown}
              onClick={stepReaderDown}
              className="mono px-2 py-1 text-[11px] text-muted transition-colors hover:text-fg disabled:opacity-35"
              aria-label={pick(uiLang, 'Perkecil teks', 'Decrease font size')}
              title={pick(uiLang, 'Perkecil teks', 'Decrease font size')}
            >
              A-
            </button>
            <span className="mono border-l border-line bg-panel-alt px-2 py-1 text-[10px] font-semibold text-gold">
              {readerSizeLabel}
            </span>
            <button
              type="button"
              disabled={!canStepReaderUp}
              onClick={stepReaderUp}
              className="mono border-l border-line px-2 py-1 text-[11px] text-muted transition-colors hover:text-fg disabled:opacity-35"
              aria-label={pick(uiLang, 'Perbesar teks', 'Increase font size')}
              title={pick(uiLang, 'Perbesar teks', 'Increase font size')}
            >
              A+
            </button>
          </div>

          {/* Collapsible Scratchpad Toggle */}
          <button
            type="button"
            onClick={() => setShowScratchpad((v) => !v)}
            aria-pressed={showScratchpad}
            className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              showScratchpad
                ? 'border-gold bg-gold/10 text-gold'
                : 'border-line text-muted hover:border-line-strong hover:text-fg'
            }`}
          >
            <NotebookPen className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span className="hidden sm:inline">{pick(uiLang, 'Coretan', 'Scratchpad')}</span>
          </button>

          {/* Collapsible Calculator Toggle */}
          <button
            type="button"
            onClick={() => setShowCalculator((v) => !v)}
            aria-pressed={showCalculator}
            className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              showCalculator
                ? 'border-gold bg-gold/10 text-gold'
                : 'border-line text-muted hover:border-line-strong hover:text-fg'
            }`}
          >
            <Calculator className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span className="hidden sm:inline">{pick(uiLang, 'Kalkulator', 'Calculator')}</span>
          </button>

          {/* Bookmark Toggle (guests see inline sign-in prompt on tap without clearing page) */}
          <button
            type="button"
            disabled={bookmarkBusy}
            onClick={() => void toggleBookmark()}
            aria-pressed={bookmarked}
            title={
              status !== 'authed'
                ? pick(uiLang, 'Masuk untuk menyimpan soal', 'Sign in to bookmark problem')
                : bookmarked
                  ? pick(uiLang, 'Hapus dari bookmark', 'Remove bookmark')
                  : pick(uiLang, 'Simpan ke bookmark', 'Bookmark problem')
            }
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-[11px] font-medium transition-colors md:min-h-0 ${
              bookmarked
                ? 'border-gold bg-gold/10 text-gold'
                : 'border-line text-muted hover:border-line-strong hover:text-fg'
            }`}
          >
            <Bookmark
              className={`h-3.5 w-3.5 ${bookmarked ? 'fill-gold text-gold' : ''}`}
              strokeWidth={1.5}
            />
            <span className="hidden sm:inline">
              {bookmarked
                ? pick(uiLang, 'Tersimpan', 'Saved')
                : pick(uiLang, 'Simpan', 'Bookmark')}
            </span>
          </button>

          {/* Statement Language Switch */}
          <div className="ml-1 flex items-center gap-1.5 border-l border-line pl-2.5 text-xs text-muted">
            <button
              type="button"
              onClick={() => {
                setLangOverridden(true);
                setStatementLang('id');
              }}
              className={statementLang === 'id' ? 'font-semibold text-gold underline' : 'hover:text-fg'}
            >
              ID
            </button>
            <span className="text-subtle">|</span>
            <button
              type="button"
              onClick={() => {
                setLangOverridden(true);
                setStatementLang('en');
              }}
              className={statementLang === 'en' ? 'font-semibold text-gold underline' : 'hover:text-fg'}
            >
              EN
            </button>
          </div>
        </div>
      </div>
      )}

      {/* Main Persistent Body Wrapper (switches overflow cleanly between normal & full-screen) */}
      <div
        className={
          isFullScreen
            ? 'min-h-0 flex-1 overflow-y-auto peak-scroll px-4 py-6 sm:px-8 space-y-5'
            : 'space-y-4 px-3.5 pt-4 sm:px-6 md:px-0 md:pt-0'
        }
      >

      {/* Quiet Dismissible Marathon Session Strip (shown when >= 2 solved in current session) */}
      {marathonSession.solvedCount >= 2 && !streakDismissed && (
        <div
          className={`${isFullScreen ? 'mx-auto max-w-7xl ' : ''}flex items-center justify-between gap-3 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3.5 py-1.5 text-xs text-[var(--text-muted)]`}
        >
          <span className="mono tabular-nums">
            {uiLang === 'id'
              ? `Sesi: ${marathonSession.solvedCount} selesai · ${marathonSession.currentStreak} beruntun`
              : `Session: ${marathonSession.solvedCount} solved · ${marathonSession.currentStreak} streak`}
          </span>
          <button
            type="button"
            onClick={() => setStreakDismissed(true)}
            aria-label={pick(uiLang, 'Tutup ringkasan sesi', 'Dismiss session strip')}
            className="inline-flex h-6 w-6 items-center justify-center text-subtle hover:text-fg"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.6} />
          </button>
        </div>
      )}

      {/* Collapsible Olympiad Desk Tools Drawer (Zero Clutter When Closed) */}
      {(showScratchpad || showCalculator) && (
        <div
          className={`${isFullScreen ? 'mx-auto max-w-7xl ' : ''}grid grid-cols-1 gap-4 ${
            showScratchpad && showCalculator ? 'lg:grid-cols-12' : ''
          }`}
        >
          {showScratchpad && (
            <div className={showCalculator ? 'lg:col-span-7' : ''}>
              <ScratchpadPanel
                problemCode={data.problem.code}
                uiLang={uiLang}
                onClose={() => setShowScratchpad(false)}
              />
            </div>
          )}
          {showCalculator && (
            <div className={showScratchpad ? 'lg:col-span-5' : 'max-w-sm'}>
              <CalculatorPanel uiLang={uiLang} onClose={() => setShowCalculator(false)} />
            </div>
          )}
        </div>
      )}

      {/* Inline Sign-In Gate Bar for Guest Like / Dislike / Bookmark Clicks */}
      {guestActionPrompt && status !== 'authed' && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-line border-l-2 border-l-gold bg-panel px-4 py-3 text-xs"
        >
          <span className="font-medium text-fg">
            {pick(
              uiLang,
              'Masuk dengan Google untuk melanjutkan.',
              'Sign in with Google to continue.'
            )}
          </span>
          <div className="flex items-center gap-2">
            <GoogleButton next={`/problems/${data.problem.code}`} />
            <button
              type="button"
              onClick={() => setGuestActionPrompt(false)}
              aria-label={pick(uiLang, 'Tutup', 'Close')}
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center text-muted hover:text-fg"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      )}

      <div className={`${isFullScreen ? 'mx-auto max-w-7xl ' : ''}grid grid-cols-1 gap-8 lg:grid-cols-12`}>
        {/* Left: Calm Magazine-Quality Reading Column (CSS-hidden ONLY in full-screen Answer-only view) */}
        <section
          id="problem-statement"
          className={`scroll-mt-[calc(var(--header-h-problem-mobile)+var(--problem-tabs-h-mobile)+1rem)] md:scroll-mt-[calc(var(--header-h-desktop)+1.5rem)] ${
            isFullScreen && fsView === 'answer'
              ? 'hidden'
              : isFullScreen && fsView === 'statement'
                ? 'mx-auto w-full max-w-[74ch] lg:col-span-12'
                : 'lg:col-span-7 lg:pr-4'
          }`}
        >
          <div className="border-b border-line pb-5">
            <div
              ref={metaPopoverRef}
              className="mono relative flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] uppercase tracking-[0.1em] text-subtle"
            >
              <span className="text-fg">{data.problem.code}</span>
              <span>·</span>

              {/* Clickable PKO / PKC Source Metadata Chip with Anchored Popover */}
              <div className="relative inline-flex">
                <button
                  type="button"
                  onClick={() =>
                    setOpenMetaPopover((prev) => (prev === 'source' ? null : 'source'))
                  }
                  aria-expanded={openMetaPopover === 'source'}
                  className={`inline-flex min-h-[36px] items-center gap-1 rounded-[2px] border px-2 py-0.5 transition-colors ${
                    isOfficial
                      ? 'border-gold/40 bg-gold/10 text-gold hover:border-gold'
                      : 'border-line bg-panel text-fg hover:border-line-strong'
                  }`}
                >
                  {isOfficial && !isUnreleasedContestOnly && (
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
                  )}
                  <span>
                    {isUnreleasedContestOnly
                      ? `CNT · ${pick(uiLang, 'Khusus Kontes Privat', 'Private Contest-Only')}`
                      : data.problem.code.toUpperCase().startsWith('CNT-')
                        ? isOfficial
                          ? `CNT · ${pick(uiLang, 'Resmi', 'Official')}`
                          : `CNT · ${pick(uiLang, 'Komunitas', 'Community')}`
                        : isOfficial
                          ? `PKO · ${pick(uiLang, 'Resmi', 'Official')}`
                          : `PKC · ${pick(uiLang, 'Komunitas', 'Community')}`}
                  </span>
                </button>
                {openMetaPopover === 'source' && (
                  <div
                    role="dialog"
                    aria-label={
                      isUnreleasedContestOnly
                        ? 'Private contest problem info'
                        : isOfficial
                          ? 'PKO Official problem info'
                          : 'PKC Community problem info'
                    }
                    className="normal-case tracking-normal font-sans absolute left-0 top-full z-30 mt-1.5 w-64 max-w-[calc(100vw-2rem)] rounded-[2px] border border-line-strong bg-panel p-3 text-xs leading-relaxed text-fg shadow-xl"
                  >
                    {isUnreleasedContestOnly
                      ? pick(
                          uiLang,
                          'Soal privat khusus kontes (hanya terlihat oleh Admin hingga kontes selesai dan dirilis secara eksplisit).',
                          'Private contest-only question (visible only to Admins until the contest ends and is explicitly released).'
                        )
                      : isOfficial
                        ? pick(
                            uiLang,
                            'Soal resmi Peakconomics. Percobaan pertama memperbarui Competitive Rating.',
                            'Official Peakconomics problem. First attempt updates Competitive Rating.'
                          )
                        : pick(
                            uiLang,
                            'Soal kontribusi komunitas. Percobaan pertama memperbarui Casual Elo.',
                            'Community-submitted problem. First attempt updates Casual Elo.'
                          )}
                  </div>
                )}
              </div>

              <span>·</span>
              <span>{domainLabel(uiLang, data.problem.domain)}</span>
              {archiveFormatMicroLabel(data.problem.format, data.problem.question_format) && (
                <>
                  <span>·</span>
                  <span className="text-fg">
                    {questionFormatLabel(data.problem.question_format, data.problem.format, uiLang)}
                  </span>
                </>
              )}
              <span>·</span>

              {/* Clickable Rating Metadata Chip with Anchored Popover */}
              <div className="relative inline-flex">
                <button
                  type="button"
                  onClick={() =>
                    setOpenMetaPopover((prev) => (prev === 'rating' ? null : 'rating'))
                  }
                  aria-expanded={openMetaPopover === 'rating'}
                  className="tabular-nums inline-flex min-h-[36px] items-center rounded-[2px] border border-line bg-panel px-2 py-0.5 text-fg transition-colors hover:border-gold/60 hover:text-gold"
                >
                  Rating {localProblemRating ?? data.problem.rating}
                </button>
                {openMetaPopover === 'rating' && (
                  <div
                    role="dialog"
                    aria-label="Problem rating info"
                    className="normal-case tracking-normal font-sans absolute left-0 top-full z-30 mt-1.5 w-64 max-w-[calc(100vw-2rem)] rounded-[2px] border border-line-strong bg-panel p-3 text-xs leading-relaxed text-fg shadow-xl sm:left-auto sm:right-0"
                  >
                    {pick(
                      uiLang,
                      'Tingkat kesulitan pada skala Elo. Dikalibrasi otomatis berdasarkan hasil peserta.',
                      'Difficulty rating on an Elo scale. Auto-calibrates as solvers attempt it.'
                    )}
                  </div>
                )}
              </div>
            </div>
            <h1 className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 font-serif text-xl font-medium tracking-tight text-fg sm:text-3xl">
              <span>{resolvedTitle.text}</span>
              <LangFallbackBadge
                isFallback={resolvedTitle.isFallback}
                sourceLang={resolvedTitle.sourceLang}
                uiLang={uiLang}
                className="self-center"
              />
            </h1>
            {(author || data.problem.source?.trim() || (user && (data.problem.author_id === user.id || isAdmin))) && (
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                {author && (
                  <span>
                    {pick(uiLang, 'Pembuat:', 'Author:')}{' '}
                    <HandleBadge handle={author.handle} rating={author.rating} />
                  </span>
                )}
                {data.problem.source?.trim() && (
                  <span className="italic text-subtle">
                    {pick(uiLang, 'Sumber:', 'Source:')} {data.problem.source.trim()}
                  </span>
                )}
                {user && (data.problem.author_id === user.id || isAdmin) && (
                  <span className="inline-flex flex-wrap items-center gap-3">
                    {data.isLocked && !isAdmin ? (
                      <span
                        title={pick(
                          uiLang,
                          'Terkunci setelah ada kiriman jawaban',
                          'Locked after first submission'
                        )}
                        className="mono inline-flex items-center gap-1 rounded-[2px] border border-line bg-panel px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted"
                      >
                        <Lock className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                        <span>{pick(uiLang, 'Terkunci', 'Locked')}</span>
                      </span>
                    ) : (
                      <Link
                        href={`/setter/${data.problem.id}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-gold hover:underline"
                      >
                        {data.isLocked && isAdmin && (
                          <Lock className="h-3 w-3 text-[#C95B4C]" strokeWidth={1.5} />
                        )}
                        <span>{pick(uiLang, 'Sunting Soal', 'Edit Problem')}</span>
                      </Link>
                    )}
                    {supabase && (
                      <button
                        type="button"
                        disabled={cloningDraft}
                        onClick={async () => {
                          if (!supabase || cloningDraft) return;
                          setCloningDraft(true);
                          const res = await cloneProblemAsDraft({
                            supabase,
                            problemId: data.problem!.id,
                            isAdmin,
                          });
                          setCloningDraft(false);
                          if (res.ok) {
                            invalidateCachePrefix('problems:');
                            router.push(`/setter/${res.id}`);
                          }
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-gold hover:underline disabled:opacity-50"
                      >
                        <Copy className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                        <span>
                          {cloningDraft
                            ? pick(uiLang, 'Menduplikat...', 'Cloning...')
                            : pick(uiLang, 'Duplikat sebagai Draf', 'Clone as Draft')}
                        </span>
                      </button>
                    )}
                  </span>
                )}
              </div>
            )}

            {resolved.isFallback && (
              <div className="mt-3 border-l-2 border-pr bg-pr/10 px-3 py-1.5 text-xs text-pr">
                {t(uiLang, 'problems_bilingual_fallback')}
              </div>
            )}

            {/* Editorial Hairline Vote & Report Bar */}
            <div className="mt-4 flex flex-wrap items-start justify-between gap-3 border-t border-line/70 pt-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex items-center rounded-[2px] border border-line">
                  <button
                    type="button"
                    disabled={!canVote || voteBusy}
                    title={voteDisabledTooltip ?? pick(uiLang, 'Sukai soal ini', 'Like this problem')}
                    aria-pressed={userVote === 1}
                    onClick={() => void handleVote(1)}
                    className={`mono tabular-nums inline-flex min-h-[36px] items-center gap-1.5 px-2.5 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                      userVote === 1
                        ? 'bg-ac/15 font-semibold text-ac'
                        : 'text-muted hover:bg-panel-alt hover:text-fg'
                    }`}
                  >
                    <ThumbsUp className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{likeCount}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canVote || voteBusy}
                    title={voteDisabledTooltip ?? pick(uiLang, 'Laporkan / Dislike soal ini', 'Dislike this problem')}
                    aria-pressed={userVote === -1}
                    onClick={() => void handleVote(-1)}
                    className={`mono tabular-nums inline-flex min-h-[36px] items-center gap-1.5 border-l border-line px-2.5 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                      userVote === -1
                        ? 'bg-wa/15 font-semibold text-wa'
                        : 'text-muted hover:bg-panel-alt hover:text-wa'
                    }`}
                  >
                    <ThumbsDown className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{dislikeCount}</span>
                  </button>
                </div>
                <ReportProblemButton
                  problemId={data.problem.id}
                  problemCode={data.problem.code}
                  initialHasOpenReport={effectiveHasOpenReport}
                  skipInitialFetch
                  nextPath={`/problems/${data.problem.code}`}
                  onReportSubmitted={() => setHasOpenReportLocal(true)}
                />
                {voteErr && <span className="text-xs text-wa">{voteErr}</span>}
              </div>

              {isCommunityProblem && (
                <span className="self-center text-[11px] text-subtle">
                  {pick(
                    uiLang,
                    'Dihapus otomatis jika dislike melebihi 15',
                    'Auto-removed if dislikes exceed 15'
                  )}
                </span>
              )}
            </div>
          </div>

          <div className="flex gap-1 overflow-x-auto border-b border-line">
            {(
              [
                ['statement', pick(uiLang, 'Soal', 'Statement')],
                ['editorial', pick(uiLang, 'Pembahasan', 'Editorial')],
                ['submissions', `${t(uiLang, 'nav_submissions')} (${visibleMySubmissions.length})`],
                ['discuss', `${pick(uiLang, 'Diskusi', 'Discuss')} (${data.comments.length})`],
              ] as const
            ).map(([k, lbl]) => {
              const isEditorialLocked = k === 'editorial' && !canAccessEditorial;
              return (
                <button
                  key={k}
                  type="button"
                  disabled={isEditorialLocked}
                  aria-disabled={isEditorialLocked || undefined}
                  title={isEditorialLocked ? lockedEditorialCopy : undefined}
                  onClick={() => {
                    if (isEditorialLocked) return;
                    setTab(k);
                  }}
                  className={`tab inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap ${
                    tab === k ? 'tab-active' : ''
                  } ${isEditorialLocked ? 'cursor-not-allowed opacity-50 hover:text-muted' : ''}`}
                >
                  {isEditorialLocked && <Lock className="h-3 w-3 shrink-0" strokeWidth={1.5} />}
                  <span>{lbl}</span>
                </button>
              );
            })}
          </div>

          <div className="max-w-3xl py-5">
            {tab === 'statement' && (
              <div className="space-y-4">
                {data.problem.format === 'ESSAY' && isMultiPartEssay(data.problem.essay_parts) && (
                  <div className="mono text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                    {pick(uiLang, 'Konteks Kasus / Informasi Bersama', 'Case / Shared Context')}
                  </div>
                )}
                {(() => {
                  const isLegacyTwoPartCauseEffect =
                    normalizeQuestionFormat(data.problem.question_format, data.problem.format) ===
                      'sebab_akibat' && !hasSebabAkibatPremise(data.problem.format_payload);
                  return (
                    <>
                      {resolved.statement?.body?.trim() && !isLegacyTwoPartCauseEffect && (
                        <MarkdownMath content={resolved.statement.body} className={proseScaleClass} />
                      )}

                      <OsnStatementBlock
                        problemFormat={data.problem.format}
                        questionFormat={data.problem.question_format}
                        formatPayload={data.problem.format_payload}
                        statementLang={statementLang}
                        proseScaleClass={proseScaleClass}
                        fallbackStatement={
                          isLegacyTwoPartCauseEffect ? (resolved.statement?.body ?? '') : ''
                        }
                      />
                    </>
                  );
                })()}

                {statementDiagramConfig && (
                  <InteractiveEconDiagram config={statementDiagramConfig} readOnly />
                )}

                {resolved.statement?.promptNotes && (
                  <p className="border-l-2 border-line-strong bg-panel px-3 py-2 text-xs text-muted">
                    {resolved.statement.promptNotes}
                  </p>
                )}

                {/* Optional Setter Hint */}
                {setterHint && (
                  <div className="border-t border-line pt-4">
                    {!hintOpen ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (isRatedFirstAttempt && !hintConfirmedRated) {
                              setHintConfirmedRated(true);
                            } else {
                              setHintOpen(true);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted transition-colors hover:text-gold"
                        >
                          <Lightbulb className="h-3.5 w-3.5 text-gold" strokeWidth={1.5} />
                          <span>
                            {hintConfirmedRated
                              ? pick(uiLang, 'Konfirmasi: Buka Petunjuk', 'Confirm: Reveal Hint')
                              : pick(uiLang, 'Tampilkan Petunjuk Penulis', 'Reveal Author Hint')}
                          </span>
                        </button>
                        {hintConfirmedRated && (
                          <span className="text-[11px] text-subtle">
                            {pick(
                              uiLang,
                              'Ini Percobaan 1 berating — pertimbangkan menyelesaikannya mandiri terlebih dahulu.',
                              'This is a rated Attempt 1 — consider solving independently first.'
                            )}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="border-l-2 border-gold bg-gold/5 px-3.5 py-2.5 text-xs text-fg">
                        <div className="mb-1 flex items-center justify-between">
                          <span className="font-semibold uppercase tracking-wider text-gold">
                            {pick(uiLang, 'Petunjuk', 'Hint')}
                          </span>
                          <button
                            type="button"
                            onClick={() => setHintOpen(false)}
                            className="text-[11px] text-muted hover:text-fg"
                          >
                            {pick(uiLang, 'Sembunyikan', 'Hide')}
                          </button>
                        </div>
                        <p className="leading-relaxed text-fg/90">{setterHint}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {tab === 'editorial' && canAccessEditorial && (
              <div>
                {!activeEditorial.unlocked ? (
                  <div className="flex items-center gap-2.5 border-t border-b border-line py-4 text-xs text-muted">
                    <Lock className="h-3.5 w-3.5 shrink-0 text-subtle" strokeWidth={1.5} />
                    <span>{lockedEditorialCopy}</span>
                  </div>
                ) : !resolved.editorial && !editorialDiagramConfig ? (
                  <EmptyState>{pick(uiLang, 'Belum ada pembahasan.', 'No editorial available yet.')}</EmptyState>
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-semibold text-muted">
                          {pick(uiLang, 'Pembahasan Resmi', 'Official Editorial')}
                        </span>
                        {editorialAccess.isAuthorOrAdminPreview && (
                          <span className="mono border-l border-line pl-2.5 text-[10px] uppercase tracking-[0.12em] text-gold">
                            {pick(uiLang, 'Pratinjau Penulis / Admin', 'Author / Admin Preview')}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !glossaryHints;
                          setGlossaryHints(next);
                          setGlossaryHintsEnabled(next);
                        }}
                        aria-pressed={glossaryHints}
                        className="inline-flex items-center gap-1.5 rounded-[2px] border border-line bg-panel px-2 py-1 text-[11px] font-medium text-fg transition-colors hover:border-gold/60"
                      >
                        <BookMarked className="h-3.5 w-3.5 text-gold" strokeWidth={1.5} />
                        <span>
                          {pick(uiLang, 'Glosarium:', 'Glossary Hints:')}{' '}
                          <strong className={glossaryHints ? 'text-gold' : 'text-muted'}>
                            {glossaryHints ? pick(uiLang, 'Aktif', 'On') : pick(uiLang, 'Mati', 'Off')}
                          </strong>
                        </span>
                      </button>
                    </div>

                    {resolved.editorial && (
                      <MarkdownMath
                        content={resolved.editorial}
                        enableGlossary={glossaryHints}
                        className={proseScaleClass}
                      />
                    )}

                    {editorialDiagramConfig && <InteractiveEconDiagram config={editorialDiagramConfig} />}
                  </div>
                )}
              </div>
            )}

            {tab === 'submissions' && (
              <div className="space-y-3">
                {isAdmin && (
                  <div className="flex items-center justify-between border-b border-line/70 pb-2 text-xs">
                    <div className="flex items-center gap-3 font-medium">
                      <button
                        type="button"
                        onClick={() => setSubListScope('mine')}
                        className={subListScope === 'mine' ? 'font-semibold text-gold' : 'text-muted hover:text-fg'}
                      >
                        {pick(uiLang, 'Milik Saya', 'Mine')} ({visibleMySubmissions.length})
                      </button>
                      <span className="text-line-strong">/</span>
                      <button
                        type="button"
                        onClick={() => setSubListScope('all')}
                        className={subListScope === 'all' ? 'font-semibold text-gold' : 'text-muted hover:text-fg'}
                      >
                        {pick(uiLang, 'Semua Pengguna (Admin)', 'All Users (Admin)')} ({visibleAllSubmissions.length})
                      </button>
                    </div>
                  </div>
                )}

                {adminSubErr && <ErrorNote message={adminSubErr} />}
                {adminSubNotice && (
                  <div className="border-l-2 border-ac bg-ac/10 px-3 py-2 text-xs text-ac">
                    {adminSubNotice}
                  </div>
                )}

                {isAdmin && subListScope === 'all' ? (
                  visibleAllSubmissions.length === 0 ? (
                    <EmptyState>{t(uiLang, 'no_submissions')}</EmptyState>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="tbl">
                        <thead>
                          <tr>
                            <th>{t(uiLang, 'col_time')}</th>
                            <th>{t(uiLang, 'col_user')}</th>
                            <th>{t(uiLang, 'col_verdict')}</th>
                            <th className="text-right">{t(uiLang, 'col_score')}</th>
                            <th className="text-right">Elo</th>
                            <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleAllSubmissions.map((s) => {
                            const subProf = data.profiles[s.user_id];
                            return (
                              <tr key={s.id}>
                                <td className="whitespace-nowrap text-xs text-muted">
                                  {formatDateTime(s.created_at, uiLang)}
                                </td>
                                <td>
                                  <HandleBadge handle={subProf?.handle} rating={subProf?.rating} />
                                </td>
                                <td>
                                  {typeof s.correct_count === 'number' &&
                                  typeof s.total_count === 'number' &&
                                  s.total_count > 0 ? (
                                    <SubmissionStatusBadge
                                      verdict={s.verdict}
                                      status={s.status}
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
                                    ? `${s.correct_count}/${s.total_count} (${Math.round((s.correct_count / s.total_count) * 100)}%)`
                                    : `${s.score}/${s.max_score}`}
                                </td>
                                <td className="mono tabular-nums whitespace-nowrap text-right text-xs">
                                  {s.is_rated && typeof s.rating_delta === 'number' ? (
                                    <span className={`font-bold ${s.rating_delta >= 0 ? 'text-ac' : 'text-wa'}`}>
                                      {formatSignedElo(s.rating_delta)}
                                    </span>
                                  ) : (
                                    <span className="text-subtle">—</span>
                                  )}
                                </td>
                                <td className="whitespace-nowrap text-right">
                                  <AdminDeleteSubmissionControl
                                    supabase={supabase}
                                    submissionId={s.id}
                                    uiLang={uiLang}
                                    onDeleted={handleAdminSubDeleted}
                                    onError={setAdminSubErr}
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )
                ) : visibleMySubmissions.length === 0 ? (
                  <EmptyState>{t(uiLang, 'no_submissions')}</EmptyState>
                ) : (
                  <>
                    <p className="text-xs text-muted">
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
                          <th>{t(uiLang, 'col_time')}</th>
                          <th>{t(uiLang, 'col_verdict')}</th>
                          <th className="text-right">{t(uiLang, 'col_score')}</th>
                          <th className="text-right">Elo</th>
                          <th>{pick(uiLang, 'Keterangan', 'Diagnostic')}</th>
                          {isAdmin && <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {visibleMySubmissions.map((s) => {
                          const hasTf =
                            typeof s.correct_count === 'number' &&
                            typeof s.total_count === 'number' &&
                            s.total_count > 0;
                          const attemptNum =
                            typeof s.attempt_number === 'number' && s.attempt_number >= 1
                              ? s.attempt_number
                              : 1;
                          return (
                          <tr key={s.id}>
                            <td className="whitespace-nowrap text-xs text-muted">
                              {formatDateTime(s.created_at, uiLang)}
                            </td>
                            <td className="whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {hasTf ? (
                                  <SubmissionStatusBadge
                                    verdict={s.verdict}
                                    status={s.status}
                                    uiLang={uiLang}
                                  />
                                ) : (
                                  <VerdictPill verdict={s.verdict} />
                                )}
                                <span className="mono tabular-nums rounded-[2px] border border-line bg-canvas px-1 py-0.5 text-[10px] text-muted">
                                  #{attemptNum}
                                </span>
                              </div>
                            </td>
                            <td className="mono tabular-nums text-right text-xs font-semibold">
                              {hasTf
                                ? `${s.correct_count}/${s.total_count} (${Math.round((s.correct_count! / s.total_count!) * 100)}%)`
                                : `${s.score}/${s.max_score}`}
                            </td>
                            <td className="mono tabular-nums whitespace-nowrap text-right text-xs">
                              {s.is_rated && typeof s.rating_delta === 'number' ? (
                                <span
                                  className={`font-bold ${
                                    s.rating_delta >= 0 ? 'text-ac' : 'text-wa'
                                  }`}
                                >
                                  {formatSignedElo(s.rating_delta)}
                                </span>
                              ) : (
                                <span className="text-subtle">—</span>
                              )}
                            </td>
                            <td className="text-xs text-muted">{s.diagnostic}</td>
                            {isAdmin && (
                              <td className="whitespace-nowrap text-right">
                                <AdminDeleteSubmissionControl
                                  supabase={supabase}
                                  submissionId={s.id}
                                  uiLang={uiLang}
                                  onDeleted={handleAdminSubDeleted}
                                  onError={setAdminSubErr}
                                />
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
              </div>
            )}

            {tab === 'discuss' && (
              <div className="space-y-4">
                {status === 'authed' ? (
                  <form onSubmit={handleAddComment} className="space-y-2">
                    {commentErr && <ErrorNote message={commentErr} />}
                    <textarea
                      rows={3}
                      value={commentBody}
                      onChange={(e) => setCommentBody(e.target.value)}
                      placeholder={pick(uiLang, 'Tulis komentar atau pertanyaan analitis…', 'Write an analytical comment or question…')}
                      className="input text-xs"
                    />
                    <button type="submit" disabled={postingComment || !commentBody.trim()} className="btn text-xs">
                      {pick(uiLang, 'Kirim Komentar', 'Post Comment')}
                    </button>
                  </form>
                ) : (
                  <p className="text-xs text-muted">
                    <Link href="/login" className="text-gold underline">
                      {t(uiLang, 'login')}
                    </Link>{' '}
                    {pick(uiLang, 'untuk ikut berdiskusi.', 'to join the discussion.')}
                  </p>
                )}

                {data.comments.length === 0 ? (
                  <EmptyState>{pick(uiLang, 'Belum ada komentar.', 'No comments yet.')}</EmptyState>
                ) : (
                  <div className="divide-y divide-line/60">
                    {data.comments.map((c) => {
                      const authorProf = data.profiles[c.user_id];
                      return (
                        <div key={c.id} className="py-3">
                          <div className="flex items-center justify-between text-xs text-muted">
                            <HandleBadge handle={authorProf?.handle} rating={authorProf?.rating} />
                            <span>{formatDateTime(c.created_at, uiLang)}</span>
                          </div>
                          <div className="mt-1.5">
                            <MarkdownMath content={c.body} className="text-sm [&>p:last-child]:mb-0" />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right: Single Mounted Interactive Solver (NEVER unmounted across full-screen / split toggles) */}
        <section
          id="answer-section"
          className={
            isFullScreen && fsView === 'statement'
              ? 'hidden'
              : isFullScreen && fsView === 'answer'
                ? 'mx-auto w-full max-w-[74ch] space-y-5 lg:col-span-12'
                : 'h-fit scroll-mt-[calc(var(--header-h-problem-mobile)+var(--problem-tabs-h-mobile)+1rem)] border-t border-line pt-6 md:scroll-mt-[calc(var(--header-h-desktop)+1.5rem)] lg:col-span-5 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0'
          }
        >
          {isFullScreen && fsView === 'answer' && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <div>
                <p className="eyebrow text-gold">{data.problem.code}</p>
                <h1 className="flex flex-wrap items-baseline gap-2 font-serif text-xl font-medium text-fg">
                  <span>{resolvedTitle.text}</span>
                  <LangFallbackBadge
                    isFallback={resolvedTitle.isFallback}
                    sourceLang={resolvedTitle.sourceLang}
                    uiLang={uiLang}
                    className="self-center"
                  />
                </h1>
              </div>
              <button
                type="button"
                onClick={() => setFsView('split')}
                className="btn-ghost py-1 text-xs"
              >
                {pick(uiLang, 'Lihat Soal Berdampingan', 'Show Split Statement')}
              </button>
            </div>
          )}

          <div className="reader-prose">
          <SolverPane
            problem={data.problem!}
            statementLang={statementLang}
            onChangeStatementLang={handleStatementLangSwitch}
            isFullScreen={isFullScreen}
            onToggleFullScreen={toggleFullScreen}
            hideInlineVerdict
            stakes={resolvedStakes}
            unlockedModelAnswer={
              activeEditorial.unlocked
                ? { id: activeEditorial.model_answer_id, en: activeEditorial.model_answer_en }
                : null
            }
            unlockedEditorial={activeEditorial}
            latestEssaySubmission={latestEssay}
            selectedOptionIds={selectedOptionIdsList}
            onChangeSelectedOptionIds={handleSelectedOptionIdsChange}
            bsAnswers={bsAnswers}
            onChangeBsAnswers={handleBsAnswersChange}
            essayAnswers={essayAnswers}
            onChangeEssayAnswers={handleEssayAnswersChange}
            legacyEssayText={legacyEssayText}
            onChangeLegacyEssayText={handleLegacyEssayTextChange}
            requestPeerReview={requestPeerReview}
            onChangeRequestPeerReview={setRequestPeerReview}
            onDraftSubmittedSuccess={handleDraftSubmittedSuccess}
            onEssayFinalized={(outcome) => {
              if (outcome) {
                setVerdictState((prev) =>
                  prev
                    ? {
                        ...prev,
                        status: outcome.is_correct ? 'correct' : 'incorrect',
                        isRated: Boolean(outcome.rating_applied),
                        eloDelta: outcome.rating_applied ? outcome.rating_delta : null,
                        eloBefore: outcome.rating_before ?? null,
                        eloAfter: outcome.new_rating ?? null,
                        ratingTrack: outcome.rating_track ?? 'unrated',
                      }
                    : prev
                );
              }
            }}
            onSubmitted={(res, sub, ratingUpdate, unlocked, meta?: SubmissionVerdictMeta) => {
              const outcomeStatus: MarathonOutcome =
                meta?.status ??
                (res.status === 'partial'
                  ? 'partial'
                  : res.verdict === 'AC'
                    ? 'correct'
                    : res.verdict === 'PR'
                      ? 'submitted'
                      : 'incorrect');

              if (status !== 'authed') {
                if (unlocked?.unlocked) {
                  setGuestUnlockedEditorial(unlocked);
                }
              } else {
                if (unlocked?.unlocked) {
                  setUnlockedOverride(unlocked);
                }
                if (sub) {
                  setLocalAddedSubmissions((prev) => [sub, ...prev.filter((x) => x.id !== sub.id)]);
                }
                if (typeof meta?.problemRatingAfter === 'number') {
                  setLocalProblemRating(meta.problemRatingAfter);
                }
              }

              setVerdictState({
                status: outcomeStatus,
                yourAnswer: meta?.yourAnswer ?? null,
                correctKey: meta?.correctKey ?? null,
                isTrueFalse: Boolean(meta?.isTrueFalse),
                correctCount: meta?.correctCount ?? res.correctCount ?? null,
                totalCount: meta?.totalCount ?? res.totalCount ?? null,
                attemptNumber: ratingUpdate?.attempt_number ?? visibleMySubmissions.length + 1,
                isRated: Boolean(ratingUpdate?.is_rated),
                eloDelta: ratingUpdate ? ratingUpdate.rating_delta : null,
                eloBefore: ratingUpdate?.rating_before ?? null,
                eloAfter: ratingUpdate?.rating_after ?? null,
                ratingTrack: ratingUpdate?.rating_track ?? 'unrated',
              });

              // Collapse Official Editorial on every fresh objective submit so user sees verdict first
              setIsEditorialOpen(false);
              setJustSubmitted(true);

              // Update client-side marathon session state
              if (data.problem) {
                setMarathonSession((prev) => {
                  const next = applyMarathonOutcome(prev, outcomeStatus, data.problem!.id, data.problem!.domain);
                  writeMarathonSession(next);
                  return next;
                });
              }

              // Scroll smoothly to Verdict Banner (never directly to editorial)
              window.requestAnimationFrame(() => {
                verdictRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              });

              // Only reload workspace on legacy non-fast-RPC paths (fast RPC updates state in-memory with 1 call)
              if (status === 'authed' && !meta?.usedFastRpc) {
                reload();
              }
            }}
          />
          </div>
        </section>
      </div>

      {/* Post-Submit Verdict Banner Directly Above Collapsible Official Editorial */}
      {verdictState && (
        <div className={isFullScreen ? 'mx-auto max-w-7xl' : ''}>
          <VerdictBanner
            ref={verdictRef}
            id="verdict-banner"
            className="mt-6"
            status={verdictState.status}
            correctCount={verdictState.correctCount}
            totalCount={verdictState.totalCount}
            isTrueFalse={verdictState.isTrueFalse}
            yourAnswer={verdictState.yourAnswer}
            correctKey={verdictState.correctKey}
            attemptNumber={verdictState.attemptNumber}
            isRated={verdictState.isRated}
            eloDelta={verdictState.eloDelta}
            eloBefore={verdictState.eloBefore}
            eloAfter={verdictState.eloAfter}
            ratingTrack={verdictState.ratingTrack}
            isSelfAuthored={isProblemAuthor}
            sessionStreak={marathonSession.currentStreak}
            hasEditorial={Boolean(
              activeEditorial.unlocked && (resolved.editorial || editorialDiagramConfig)
            )}
            isEditorialOpen={isEditorialOpen}
            onToggleEditorial={() => setIsEditorialOpen((v) => !v)}
            nextPick={nextMarathonPick}
            marathonMode={marathonSession.mode}
            onChangeMarathonMode={handleChangeMarathonMode}
            onGoNext={handleNavigateNextProblem}
            uiLang={uiLang}
          />
        </div>
      )}

      {/* Pre-Solve Hairline Lock Notice OR Collapsible Official Editorial Directly Below Verdict Banner */}
      {tab !== 'editorial' && (
        !canAccessEditorial ? (
          <div className={`${isFullScreen ? 'mx-auto max-w-7xl ' : ''}mt-6 flex items-center gap-2.5 border-t border-line pt-4 text-xs text-muted`}>
            <Lock className="h-3.5 w-3.5 shrink-0 text-subtle" strokeWidth={1.5} />
            <span>{lockedEditorialCopy}</span>
          </div>
        ) : (
          <div
            className={`${isFullScreen ? 'mx-auto max-w-7xl ' : ''}pkc-editorial-fold`}
            data-open={
              justSubmitted &&
              isEditorialOpen &&
              activeEditorial.unlocked &&
              Boolean(resolved.editorial || editorialDiagramConfig)
                ? 'true'
                : 'false'
            }
          >
            <div>
              {justSubmitted &&
                isEditorialOpen &&
                activeEditorial.unlocked &&
                Boolean(resolved.editorial || editorialDiagramConfig) && (
                  <section
                    aria-label={pick(uiLang, 'Pembahasan Resmi', 'Official Editorial')}
                    className="mt-6 border-t border-line pt-6"
                  >
                    <div className="max-w-3xl space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-2 text-xs">
                        <span className="eyebrow text-gold">
                          {pick(uiLang, 'Pembahasan Resmi', 'Official Editorial')}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const next = !glossaryHints;
                            setGlossaryHints(next);
                            setGlossaryHintsEnabled(next);
                          }}
                          aria-pressed={glossaryHints}
                          className="inline-flex items-center gap-1.5 rounded-[2px] border border-line bg-panel px-2 py-1 text-[11px] font-medium text-fg transition-colors hover:border-gold/60"
                        >
                          <BookMarked className="h-3.5 w-3.5 text-gold" strokeWidth={1.5} />
                          <span>
                            {pick(uiLang, 'Glosarium:', 'Glossary Hints:')}{' '}
                            <strong className={glossaryHints ? 'text-gold' : 'text-muted'}>
                              {glossaryHints ? pick(uiLang, 'Aktif', 'On') : pick(uiLang, 'Mati', 'Off')}
                            </strong>
                          </span>
                        </button>
                      </div>

                      {resolved.editorial && (
                        <MarkdownMath
                          content={resolved.editorial}
                          enableGlossary={glossaryHints}
                          className={proseScaleClass}
                        />
                      )}

                      {editorialDiagramConfig && <InteractiveEconDiagram config={editorialDiagramConfig} />}

                      {/* Compact Next Problem CTA repeated at bottom of expanded editorial */}
                      <div className="flex items-center justify-end border-t border-line/70 pt-4">
                        {nextMarathonPick ? (
                          <button
                            type="button"
                            onClick={handleNavigateNextProblem}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-gold transition-colors hover:underline"
                          >
                            <span>
                              {pick(uiLang, 'Soal Berikutnya', 'Next Problem')} ({nextMarathonPick.problem.code})
                            </span>
                            <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.8} />
                          </button>
                        ) : (
                          <Link
                            href="/problems"
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-gold transition-colors hover:underline"
                          >
                            <span>{pick(uiLang, 'Kembali ke Arsip Soal', 'Back to Problem Archive')}</span>
                            <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.8} />
                          </Link>
                        )}
                      </div>
                    </div>
                  </section>
                )}
            </div>
          </div>
        )
      )}
      </div>

      {/* Direct Report Modal triggered from Mobile Reading Options popover */}
      <ReportProblemModal
        open={mobileReportOpen}
        problemId={data.problem.id}
        problemCode={data.problem.code}
        uiLang={uiLang}
        onClose={() => setMobileReportOpen(false)}
        onSubmitted={() => {
          setHasOpenReportLocal(true);
        }}
      />
    </div>
  );
}
