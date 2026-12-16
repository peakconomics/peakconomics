'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, BookMarked, Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { formatSignedElo, previewProblemStakes } from '@/lib/elo';
import { domainLabel, pick, resolveProblemContent, t } from '@/lib/i18n/dictionary';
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
}

const LOCKED_EDITORIAL: UnlockedEditorialPayload = {
  unlocked: false,
  editorials: null,
  diagram_config: null,
  model_answer_id: null,
  model_answer_en: null,
};

export default function ProblemWorkspacePage() {
  const params = useParams<{ code: string }>();
  const code = decodeURIComponent(params.code);
  const { supabase, user, profile, status, uiLang } = useAuth();

  const [statementLang, setStatementLang] = useState<UiLanguage>(uiLang);
  const [langOverridden, setLangOverridden] = useState(false);
  const [tab, setTab] = useState<'statement' | 'editorial' | 'submissions' | 'discuss'>('statement');
  const [glossaryHints, setGlossaryHints] = useState(true);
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

  // Reset editorial override when navigating between problem codes
  useEffect(() => {
    setUnlockedOverride(null);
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
      };
    }

    // Fetch strictly from `problems_public` (never exposes answer keys, editorials, or diagram_config)
    let probRes = await supabase
      .from('problems_public')
      .select('*')
      .eq('code', code)
      .maybeSingle();

    if (probRes.error && /problems_public/i.test(probRes.error.message)) {
      // Safe pre-migration fallback still strictly excluding editorials & diagram_config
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
      };
    }

    const problem: Problem = normalizeProblemRow({
      ...(probRes.data as Record<string, unknown>),
      editorials: {},
      diagram_config: null,
    });

    const [subsRes, comsRes, editorialRes, stakesRes] = await Promise.all([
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
    ]);

    if (subsRes.error) throw new Error(subsRes.error.message);
    if (comsRes.error) throw new Error(comsRes.error.message);

    const comments = (comsRes.data ?? []) as CommentRow[];
    const profiles = await fetchProfiles(supabase, [
      problem.author_id,
      ...comments.map((c) => c.user_id),
    ]);

    return {
      problem,
      mySubmissions: (subsRes.data ?? []) as SubmissionRow[],
      comments,
      profiles,
      editorial: editorialRes,
      stakes: stakesRes,
    };
  }, [supabase, code, user?.id]);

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

  const diagramConfig = useMemo(
    () => (activeEditorial.unlocked ? parseEconDiagramConfig(activeEditorial.diagram_config) : null),
    [activeEditorial]
  );

  // Client-side fallback stakes preview if migration 005 RPC isn't applied yet
  const resolvedStakes = useMemo<ProblemStakesInfo | null>(() => {
    if (data?.stakes) return data.stakes;
    if (!user || !data?.problem) return null;
    const p = data.problem;
    const prev = previewProblemStakes({
      userCompetitiveRating: profile?.rating ?? 1200,
      userCasualElo: profile?.casual_elo ?? 1200,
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

  const problemWithUnlockedEditorial: Problem = {
    ...data.problem,
    editorials: activeEditorial.unlocked ? (activeEditorial.editorials ?? {}) : {},
    diagram_config: activeEditorial.unlocked ? activeEditorial.diagram_config : null,
  };

  const resolved = resolveProblemContent(problemWithUnlockedEditorial, statementLang);
  const author = data.profiles[data.problem.author_id];
  const latestEssay = data.mySubmissions.find((s) => s.format === 'ESSAY') ?? null;

  return (
    <Container className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/problems" className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-fg">
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{t(uiLang, 'nav_problems')}</span>
        </Link>

        <div className="flex items-center gap-2 text-xs text-muted">
          <span>{pick(uiLang, 'Bahasa soal:', 'Statement language:')}</span>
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
          <span>|</span>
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

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Calm Magazine-Quality Reading Column */}
        <section className="lg:col-span-7 lg:pr-4">
          <div className="border-b border-line pb-5">
            <div className="mono flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] uppercase tracking-[0.1em] text-subtle">
              <span className={(data.problem.problem_source ?? 'community') === 'official' ? 'text-gold' : 'text-muted'}>
                {(data.problem.problem_source ?? 'community') === 'official'
                  ? pick(uiLang, 'Resmi', 'Official')
                  : pick(uiLang, 'Komunitas', 'Community')}
              </span>
              <span>·</span>
              <span className="text-fg">{data.problem.code}</span>
              <span>·</span>
              <span>{data.problem.osn_level}</span>
              <span>·</span>
              <span>{domainLabel(uiLang, data.problem.domain)}</span>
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
            </div>

            {resolved.isFallback && (
              <div className="mt-3 border-l-2 border-pr bg-pr/10 px-3 py-1.5 text-xs text-pr">
                {t(uiLang, 'problems_bilingual_fallback')}
              </div>
            )}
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
              <div>
                <MarkdownMath content={resolved.statement?.body ?? ''} />
                {resolved.statement?.promptNotes && (
                  <p className="mt-3 rounded-md border border-line bg-panel-alt/50 px-3 py-2 text-xs text-muted">
                    {resolved.statement.promptNotes}
                  </p>
                )}
              </div>
            )}

            {tab === 'editorial' && (
              <div>
                {!activeEditorial.unlocked ? (
                  <div className="rounded-md border border-line bg-panel-alt/40 px-4 py-6 text-center">
                    <Lock className="mx-auto h-5 w-5 text-gold" />
                    <p className="mt-2 text-sm font-medium text-fg">
                      {pick(
                        uiLang,
                        'Pembahasan Resmi Terkunci',
                        'Official Editorial Locked'
                      )}
                    </p>
                    <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
                      {status === 'authed'
                        ? pick(
                            uiLang,
                            'Kirim minimal 1 percobaan jawaban terlebih dahulu untuk membuka Pembahasan Resmi dan diagram interaktif dari server.',
                            'Submit at least 1 attempt first to unlock the Official Editorial and interactive diagram from the server.'
                          )
                        : pick(
                            uiLang,
                            'Masuk dengan Google dan kirim minimal 1 percobaan untuk membuka Pembahasan Resmi.',
                            'Log in with Google and submit at least 1 attempt to unlock the Official Editorial.'
                          )}
                    </p>
                  </div>
                ) : !resolved.editorial && !diagramConfig ? (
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
                        className="inline-flex items-center gap-1.5 rounded border border-line bg-panel-alt/60 px-2 py-1 text-[11px] font-medium text-fg transition-colors hover:border-gold/60"
                      >
                        <BookMarked className="h-3.5 w-3.5 text-gold" />
                        <span>
                          {pick(uiLang, 'Glosarium:', 'Glossary Hints:')}{' '}
                          <strong className={glossaryHints ? 'text-gold' : 'text-muted'}>
                            {glossaryHints ? pick(uiLang, 'Aktif', 'On') : pick(uiLang, 'Mati', 'Off')}
                          </strong>
                        </span>
                      </button>
                    </div>

                    {resolved.editorial && (
                      <MarkdownMath content={resolved.editorial} enableGlossary={glossaryHints} />
                    )}

                    {diagramConfig && <InteractiveEconDiagram config={diagramConfig} />}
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
                      placeholder={pick(uiLang, 'Tulis komentar ($LaTeX$ didukung)…', 'Write a comment ($LaTeX$ supported)…')}
                      className="input mono text-xs"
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
