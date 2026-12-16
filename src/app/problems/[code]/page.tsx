'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft,
  Bookmark,
  BookMarked,
  Calculator,
  Lightbulb,
  Lock,
  NotebookPen,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { formatVoteError, type VoteProblemResult, type VoteValue } from '@/lib/community-votes';
import { formatSignedElo, previewProblemStakes } from '@/lib/elo';
import {
  domainLabel,
  pick,
  resolveLocalizedText,
  resolveProblemContent,
  t,
} from '@/lib/i18n/dictionary';
import {
  isGlossaryHintsEnabled,
  setGlossaryHintsEnabled,
  subscribeGlossaryPref,
} from '@/lib/glossary-pref';
import { parseEconDiagramConfig } from '@/lib/econ-models';
import {
  fetchProblemEditorial,
  fetchProblemStakes,
  normalizeProblemRow,
  SAFE_PROBLEM_COLUMNS,
} from '@/lib/problems-api';
import { useLoad } from '@/lib/useLoad';
import { fetchProfiles, formatDateTime, ProfileMap } from '@/lib/data';
import type {
  Problem,
  ProblemStakesInfo,
  SubmissionRow,
  UiLanguage,
  UnlockedEditorialPayload,
} from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { VerdictPill } from '@/components/ui/StatusBadge';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { SolverPane } from '@/components/solver/SolverPane';
import { CalculatorPanel, ScratchpadPanel } from '@/components/solver/SolverDeskTools';
import { InteractiveEconDiagram } from '@/components/InteractiveEconDiagram';

interface CommentRow {
  id: string;
  user_id: string;
  body: string;
  created_at: string;
}

interface WorkspaceData {
  problem: Problem | null;
  mySubmissions: SubmissionRow[];
  comments: CommentRow[];
  profiles: ProfileMap;
  editorial: UnlockedEditorialPayload;
  stakes: ProblemStakesInfo | null;
  isBookmarked: boolean;
  userVote: VoteValue;
}

const LOCKED_EDITORIAL: UnlockedEditorialPayload = {
  unlocked: false,
  editorials: null,
  diagram_config: null,
  model_answer_id: null,
  model_answer_en: null,
};

type ReadingScale = 'normal' | 'large';

export default function ProblemWorkspacePage() {
  const params = useParams<{ code: string }>();
  const code = decodeURIComponent(params.code);
  const { supabase, user, profile, status, uiLang } = useAuth();

  const [statementLang, setStatementLang] = useState<UiLanguage>(uiLang);
  const [langOverridden, setLangOverridden] = useState(false);
  const [tab, setTab] = useState<'statement' | 'editorial' | 'submissions' | 'discuss'>('statement');
  const [glossaryHints, setGlossaryHints] = useState(true);
  const [readingScale, setReadingScale] = useState<ReadingScale>('normal');
  const [showScratchpad, setShowScratchpad] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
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
  const [commentBody, setCommentBody] = useState('');
  const [commentErr, setCommentErr] = useState<string | null>(null);
  const [postingComment, setPostingComment] = useState(false);

  useEffect(() => {
    setGlossaryHints(isGlossaryHintsEnabled());
    return subscribeGlossaryPref(setGlossaryHints);
  }, []);

  useEffect(() => {
    if (!langOverridden) setStatementLang(uiLang);
  }, [uiLang, langOverridden]);

  // Reset per-problem transient states when navigating between problem codes
  useEffect(() => {
    setUnlockedOverride(null);
    setHintOpen(false);
    setHintConfirmedRated(false);
    setVoteErr(null);
    setRemovedByVote(false);
  }, [code]);

  const { data, loading, error, reload } = useLoad<WorkspaceData>(async () => {
    if (!supabase) {
      return {
        problem: null,
        mySubmissions: [],
        comments: [],
        profiles: {},
        editorial: LOCKED_EDITORIAL,
        stakes: null,
        isBookmarked: false,
        userVote: 0,
      };
    }

    let probRes = await supabase
      .from('problems_public')
      .select('*')
      .eq('code', code)
      .maybeSingle();

    if (probRes.error && /problems_public/i.test(probRes.error.message)) {
      probRes = await supabase
        .from('problems')
        .select(SAFE_PROBLEM_COLUMNS)
        .eq('code', code)
        .maybeSingle();
    }

    if (probRes.error) throw new Error(probRes.error.message);
    if (!probRes.data) {
      return {
        problem: null,
        mySubmissions: [],
        comments: [],
        profiles: {},
        editorial: LOCKED_EDITORIAL,
        stakes: null,
        isBookmarked: false,
        userVote: 0,
      };
    }

    const problem: Problem = normalizeProblemRow({
      ...(probRes.data as Record<string, unknown>),
      editorials: {},
      diagram_config: null,
    });

    const [subsRes, comsRes, editorialRes, stakesRes, bookmarkRes, voteRes] = await Promise.all([
      user
        ? supabase
            .from('submissions')
            .select('*')
            .eq('problem_id', problem.id)
            .eq('user_id', user.id)
            .order('created_at', { ascending: false })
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
    ]);

    if (subsRes.error) throw new Error(subsRes.error.message);
    if (comsRes.error) throw new Error(comsRes.error.message);

    const comments = (comsRes.data ?? []) as CommentRow[];
    const profiles = await fetchProfiles(supabase, [
      problem.author_id,
      ...comments.map((c) => c.user_id),
    ]);

    const rawVote = !voteRes.error && voteRes.data ? (voteRes.data as { vote: number }).vote : 0;
    const parsedVote: VoteValue = rawVote === 1 ? 1 : rawVote === -1 ? -1 : 0;

    return {
      problem,
      mySubmissions: (subsRes.data ?? []) as SubmissionRow[],
      comments,
      profiles,
      editorial: editorialRes,
      stakes: stakesRes,
      isBookmarked: Boolean(!bookmarkRes.error && bookmarkRes.data),
      userVote: parsedVote,
    };
  }, [supabase, code, user?.id]);

  useEffect(() => {
    if (data?.problem) {
      setBookmarked(data.isBookmarked);
      setLikeCount(data.problem.like_count ?? 0);
      setDislikeCount(data.problem.dislike_count ?? 0);
      setUserVote(data.userVote);
    }
  }, [data?.isBookmarked, data?.problem?.id, data?.problem?.like_count, data?.problem?.dislike_count, data?.userVote]);

  const handleVote = async (target: 1 | -1) => {
    if (!supabase || !user || !data?.problem || voteBusy) return;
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
    } finally {
      setVoteBusy(false);
    }
  };

  const toggleBookmark = async () => {
    if (!supabase || !user || !data?.problem || bookmarkBusy) return;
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

  const activeEditorial = useMemo<UnlockedEditorialPayload>(() => {
    if (unlockedOverride?.unlocked) return unlockedOverride;
    return data?.editorial ?? LOCKED_EDITORIAL;
  }, [unlockedOverride, data?.editorial]);

  const statementDiagramConfig = useMemo(
    () => parseEconDiagramConfig(data?.problem?.statement_diagram_config),
    [data?.problem?.statement_diagram_config]
  );

  const editorialDiagramConfig = useMemo(
    () => (activeEditorial.unlocked ? parseEconDiagramConfig(activeEditorial.diagram_config) : null),
    [activeEditorial]
  );

  // Client-side fallback stakes preview aligned with Balanced Single-Problem Elo (K=20 / K=30)
  const resolvedStakes = useMemo<ProblemStakesInfo | null>(() => {
    if (data?.stakes) return data.stakes;
    if (!user || !data?.problem) return null;
    const p = data.problem;
    const prev = previewProblemStakes({
      userCompetitiveRating: profile?.rating ?? 1200,
      userCasualElo: profile?.casual_elo ?? 1200,
      userCompetitiveRatedCount: profile?.competitive_rated_count ?? 0,
      userCasualRatedCount: profile?.casual_rated_count ?? 0,
      problemRating: p.rating,
      problemSource: p.problem_source ?? 'community',
      isPublished: p.status === 'published',
      isAuthor: p.author_id === user.id,
      isEssay: p.format === 'ESSAY',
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

  if (!data?.problem) {
    return (
      <Container>
        <Panel>
          <EmptyState
            action={
              <Link href="/problems" className="btn-ghost text-xs">
                ← {t(uiLang, 'nav_problems')}
              </Link>
            }
          >
            {pick(uiLang, `Soal "${code}" tidak ditemukan.`, `Problem "${code}" was not found.`)}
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
  const author = data.profiles[data.problem.author_id];
  const latestEssay = data.mySubmissions.find((s) => s.format === 'ESSAY') ?? null;
  const setterHint = resolveLocalizedText(
    { id: data.problem.hint_id, en: data.problem.hint_en },
    statementLang,
    ''
  );
  const isRatedFirstAttempt = Boolean(resolvedStakes?.is_rated && resolvedStakes.attempt_number === 1);
  const isProblemAuthor = Boolean(user && user.id === data.problem.author_id);
  const isCommunityProblem = (data.problem.problem_source ?? 'community') !== 'official';
  const canVote = status === 'authed' && !isProblemAuthor && data.problem.status === 'published';
  const voteDisabledTooltip = isProblemAuthor
    ? pick(uiLang, 'Anda tidak dapat menilai soal buatan sendiri.', 'You cannot vote on your own problem.')
    : status !== 'authed'
      ? pick(uiLang, 'Masuk untuk memberikan suara.', 'Log in to vote on problems.')
      : undefined;
  const proseScaleClass =
    readingScale === 'large' ? 'text-[1.12rem] leading-[1.92]' : '';

  return (
    <Container className="space-y-4">
      {/* Olympiad Desk Utility Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line pb-3">
        <Link
          href="/problems"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-gold"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>{t(uiLang, 'nav_problems')}</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Reading Comfort Toggle (A- / A+) */}
          <div
            className="inline-flex items-center rounded-[2px] border border-line"
            role="group"
            aria-label={pick(uiLang, 'Ukuran teks bacaan', 'Reading text size')}
          >
            <button
              type="button"
              onClick={() => setReadingScale('normal')}
              className={`mono px-2 py-1 text-[11px] transition-colors ${
                readingScale === 'normal'
                  ? 'bg-panel-alt font-semibold text-gold'
                  : 'text-muted hover:text-fg'
              }`}
              title={pick(uiLang, 'Ukuran standar', 'Standard reading size')}
            >
              A-
            </button>
            <button
              type="button"
              onClick={() => setReadingScale('large')}
              className={`mono border-l border-line px-2 py-1 text-[11px] transition-colors ${
                readingScale === 'large'
                  ? 'bg-panel-alt font-semibold text-gold'
                  : 'text-muted hover:text-fg'
              }`}
              title={pick(uiLang, 'Ukuran bacaan nyaman', 'Comfortable reading size')}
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

          {/* Bookmark Toggle */}
          {status === 'authed' && (
            <button
              type="button"
              disabled={bookmarkBusy}
              onClick={() => void toggleBookmark()}
              aria-pressed={bookmarked}
              title={
                bookmarked
                  ? pick(uiLang, 'Hapus dari bookmark', 'Remove bookmark')
                  : pick(uiLang, 'Simpan ke bookmark', 'Bookmark problem')
              }
              className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-[11px] font-medium transition-colors ${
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
          )}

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

      {/* Collapsible Olympiad Desk Tools Drawer (Zero Clutter When Closed) */}
      {(showScratchpad || showCalculator) && (
        <div
          className={`grid grid-cols-1 gap-4 ${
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

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Calm Magazine-Quality Reading Column */}
        <section className="lg:col-span-7 lg:pr-4">
          <div className="border-b border-line pb-5">
            <div className="mono flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] uppercase tracking-[0.1em] text-subtle">
              <span className="text-fg">{data.problem.code}</span>
              <span>·</span>
              <span className={(data.problem.problem_source ?? 'community') === 'official' ? 'text-gold' : 'text-muted'}>
                {(data.problem.problem_source ?? 'community') === 'official'
                  ? pick(uiLang, 'Resmi', 'Official')
                  : pick(uiLang, 'Komunitas', 'Community')}
              </span>
              <span>·</span>
              <span>{domainLabel(uiLang, data.problem.domain)}</span>
              <span>·</span>
              <span>{data.problem.osn_level}</span>
              <span>·</span>
              <span className="tabular-nums">Rating {data.problem.rating}</span>
            </div>
            <h1 className="mt-2 font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
              {resolved.statement?.title || data.problem.code}
            </h1>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              <span className="mono tabular-nums">{data.problem.points} pts</span>
              <span className="mono tabular-nums">~{data.problem.suggested_minutes} min</span>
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
            </div>

            {resolved.isFallback && (
              <div className="mt-3 border-l-2 border-pr bg-pr/10 px-3 py-1.5 text-xs text-pr">
                {t(uiLang, 'problems_bilingual_fallback')}
              </div>
            )}

            {/* Editorial Hairline Vote Bar */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 border-t border-line/70 pt-3">
              <div className="flex items-center gap-2">
                <div className="inline-flex items-center rounded-[2px] border border-line">
                  <button
                    type="button"
                    disabled={!canVote || voteBusy}
                    title={voteDisabledTooltip ?? pick(uiLang, 'Sukai soal ini', 'Like this problem')}
                    aria-pressed={userVote === 1}
                    onClick={() => void handleVote(1)}
                    className={`mono tabular-nums inline-flex items-center gap-1.5 px-2.5 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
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
                    className={`mono tabular-nums inline-flex items-center gap-1.5 border-l border-line px-2.5 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                      userVote === -1
                        ? 'bg-wa/15 font-semibold text-wa'
                        : 'text-muted hover:bg-panel-alt hover:text-wa'
                    }`}
                  >
                    <ThumbsDown className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{dislikeCount}</span>
                  </button>
                </div>
                {voteErr && <span className="text-xs text-wa">{voteErr}</span>}
              </div>

              {isCommunityProblem && (
                <span className="text-[11px] text-subtle">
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
                ['submissions', `${t(uiLang, 'nav_submissions')} (${data.mySubmissions.length})`],
                ['discuss', `${pick(uiLang, 'Diskusi', 'Discuss')} (${data.comments.length})`],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`tab ${tab === k ? 'tab-active' : ''}`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="max-w-3xl py-5">
            {tab === 'statement' && (
              <div className="space-y-4">
                <MarkdownMath content={resolved.statement?.body ?? ''} className={proseScaleClass} />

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

            {tab === 'editorial' && (
              <div>
                {!activeEditorial.unlocked ? (
                  <div className="rounded-[2px] border border-line bg-panel px-4 py-6 text-center">
                    <Lock className="mx-auto h-5 w-5 text-gold" strokeWidth={1.5} />
                    <p className="mt-2 text-sm font-medium text-fg">
                      {pick(uiLang, 'Pembahasan Resmi Terkunci', 'Official Editorial Locked')}
                    </p>
                    <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
                      {status === 'authed'
                        ? pick(
                            uiLang,
                            'Kirim minimal 1 percobaan jawaban terlebih dahulu untuk membuka Pembahasan Resmi dan simulator kurva interaktif dari server.',
                            'Submit at least 1 attempt first to unlock the Official Editorial and interactive simulator from the server.'
                          )
                        : pick(
                            uiLang,
                            'Masuk dengan Google dan kirim minimal 1 percobaan untuk membuka Pembahasan Resmi.',
                            'Log in with Google and submit at least 1 attempt to unlock the Official Editorial.'
                          )}
                    </p>
                  </div>
                ) : !resolved.editorial && !editorialDiagramConfig ? (
                  <EmptyState>{pick(uiLang, 'Belum ada pembahasan.', 'No editorial available yet.')}</EmptyState>
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-2 text-xs">
                      <span className="font-semibold text-muted">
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
                  </div>
                )}
              </div>
            )}

            {tab === 'submissions' && (
              <div>
                {data.mySubmissions.length === 0 ? (
                  <EmptyState>{t(uiLang, 'no_submissions')}</EmptyState>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>{t(uiLang, 'col_time')}</th>
                          <th>{t(uiLang, 'col_verdict')}</th>
                          <th className="text-right">{t(uiLang, 'col_score')}</th>
                          <th className="text-right">Elo</th>
                          <th>{pick(uiLang, 'Keterangan', 'Diagnostic')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.mySubmissions.map((s) => (
                          <tr key={s.id}>
                            <td className="whitespace-nowrap text-xs text-muted">
                              {formatDateTime(s.created_at, uiLang)}
                            </td>
                            <td>
                              <VerdictPill verdict={s.verdict} />
                            </td>
                            <td className="mono tabular-nums text-right text-xs font-semibold">
                              {s.score}/{s.max_score}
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
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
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

        {/* Right: Interactive Solver */}
        <section className="h-fit border-t border-line pt-6 lg:col-span-5 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
          <SolverPane
            problem={data.problem}
            statementLang={statementLang}
            stakes={resolvedStakes}
            unlockedModelAnswer={
              activeEditorial.unlocked
                ? { id: activeEditorial.model_answer_id, en: activeEditorial.model_answer_en }
                : null
            }
            latestEssaySubmission={latestEssay}
            onSubmitted={(_res, _sub, _ratingUpdate, unlocked) => {
              if (unlocked?.unlocked) {
                setUnlockedOverride(unlocked);
              }
              reload();
            }}
          />
        </section>
      </div>
    </Container>
  );
}
