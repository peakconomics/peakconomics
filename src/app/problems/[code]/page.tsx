'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, BookMarked, Lock, ShieldCheck, Unlock } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { domainLabel, pick, resolveProblemContent, t } from '@/lib/i18n/dictionary';
import {
  isGlossaryHintsEnabled,
  setGlossaryHintsEnabled,
  subscribeGlossaryPref,
} from '@/lib/glossary-pref';
import { parseEconDiagramConfig } from '@/lib/econ-models';
import { useLoad } from '@/lib/useLoad';
import { fetchProfiles, formatDateTime, ProfileMap } from '@/lib/data';
import type { Problem, SubmissionRow, UiLanguage } from '@/lib/types';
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
}

export default function ProblemWorkspacePage() {
  const params = useParams<{ code: string }>();
  const code = decodeURIComponent(params.code);
  const { supabase, user, status, uiLang } = useAuth();

  const [statementLang, setStatementLang] = useState<UiLanguage>(uiLang);
  const [langOverridden, setLangOverridden] = useState(false);
  const [tab, setTab] = useState<'statement' | 'editorial' | 'submissions' | 'discuss'>('statement');
  const [editorialRevealed, setEditorialRevealed] = useState(false);
  const [glossaryHints, setGlossaryHints] = useState(true);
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

  const { data, loading, error, reload } = useLoad<WorkspaceData>(async () => {
    if (!supabase) return { problem: null, mySubmissions: [], comments: [], profiles: {} };

    const { data: prob, error: probErr } = await supabase
      .from('problems')
      .select('*')
      .eq('code', code)
      .maybeSingle();
    if (probErr) throw new Error(probErr.message);
    if (!prob) return { problem: null, mySubmissions: [], comments: [], profiles: {} };

    const problem = prob as Problem;

    const [subsRes, comsRes] = await Promise.all([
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

  const diagramConfig = useMemo(
    () => parseEconDiagramConfig(data?.problem?.diagram_config),
    [data?.problem?.diagram_config]
  );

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

  const problem = data.problem;
  const resolved = resolveProblemContent(problem, statementLang);
  const author = data.profiles[problem.author_id];
  const hasSolved = data.mySubmissions.some((s) => s.verdict === 'AC');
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
            className={statementLang === 'id' ? 'font-semibold text-fg underline' : 'hover:text-fg'}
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
            className={statementLang === 'en' ? 'font-semibold text-fg underline' : 'hover:text-fg'}
          >
            EN
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Statement / Editorial / Submissions / Discuss */}
        <section className="card overflow-hidden lg:col-span-7">
          <div className="border-b border-line px-5 py-4">
            <div className="mono flex flex-wrap items-center gap-2 text-xs text-muted">
              {(problem.problem_source ?? 'community') === 'official' && (
                <span className="inline-flex items-center gap-1 rounded bg-ac/15 px-1.5 py-0.5 text-[11px] font-bold text-ac">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>{pick(uiLang, 'Resmi', 'Official')}</span>
                </span>
              )}
              <span>
                {problem.code} · {problem.osn_level} · {domainLabel(uiLang, problem.domain)} · Rating {problem.rating}
              </span>
            </div>
            <h1 className="mt-1 font-serif text-xl font-bold text-fg">
              {resolved.statement?.title || problem.code}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              <span>{problem.points} pts</span>
              <span>~{problem.suggested_minutes} min</span>
              {author && (
                <span>
                  {pick(uiLang, 'Pembuat:', 'Author:')}{' '}
                  <HandleBadge handle={author.handle} rating={author.rating} />
                </span>
              )}
            </div>

            {resolved.isFallback && (
              <div className="mt-3 rounded-md border border-pr/40 bg-pr/10 px-3 py-1.5 text-xs text-pr">
                {t(uiLang, 'problems_bilingual_fallback')}
              </div>
            )}
          </div>

          <div className="flex gap-1 overflow-x-auto border-b border-line px-3">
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

          <div className="p-5">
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
                {!resolved.editorial && !diagramConfig ? (
                  <EmptyState>{pick(uiLang, 'Belum ada pembahasan.', 'No editorial available yet.')}</EmptyState>
                ) : !hasSolved && !editorialRevealed ? (
                  <div className="py-6 text-center">
                    <Lock className="mx-auto h-5 w-5 text-muted" />
                    <p className="mt-2 text-sm text-muted">
                      {pick(
                        uiLang,
                        'Anda belum menyelesaikan soal ini. Buka pembahasan hanya jika siap melihat solusi.',
                        'You have not solved this problem yet. Reveal the editorial only when ready.'
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={() => setEditorialRevealed(true)}
                      className="btn-ghost mt-3 text-xs"
                    >
                      <Unlock className="h-3.5 w-3.5" />
                      <span>{pick(uiLang, 'Buka Pembahasan', 'Reveal Editorial')}</span>
                    </button>
                  </div>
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
                            <td className="mono text-right text-xs font-semibold">
                              {s.score}/{s.max_score}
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
                    <Link href="/login" className="text-link underline">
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

        {/* Right: Solver */}
        <section className="card h-fit p-5 lg:col-span-5">
          <SolverPane
            problem={problem}
            statementLang={statementLang}
            latestEssaySubmission={latestEssay}
            onSubmitted={() => reload()}
          />
        </section>
      </div>
    </Container>
  );
}
