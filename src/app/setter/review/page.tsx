'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  domainLabel,
  pick,
  resolveLocalizedText,
  resolveProblemContent,
  resolveProblemTitle,
  t,
} from '@/lib/i18n/dictionary';
import { useLoad } from '@/lib/useLoad';
import { fetchProfiles, ProfileMap } from '@/lib/data';
import { fetchProblemEditorial, normalizeProblemRows, SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import type { AnswerKey, Problem, UnlockedEditorialPayload } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, LoginPrompt, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { SolverPane } from '@/components/solver/SolverPane';
import { parseEconDiagramConfig } from '@/lib/econ-models';
import { InteractiveEconDiagram } from '@/components/InteractiveEconDiagram';

export default function SetterReviewPage() {
  const { supabase, status, user, isReviewer, uiLang } = useAuth();
  const [selectedId, setSelectedId] = useState<string>('');
  const [activeKey, setActiveKey] = useState<AnswerKey | null>(null);
  const [activeEditorial, setActiveEditorial] = useState<UnlockedEditorialPayload | null>(null);
  const [note, setNote] = useState('');
  const [acting, setActing] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const { data, loading, error, reload } = useLoad<{ queue: Problem[]; profiles: ProfileMap }>(
    async () => {
      if (!supabase || !isReviewer) return { queue: [], profiles: {} };
      const { data: rows, error: err } = await supabase
        .from('problems_public')
        .select('*')
        .in('status', ['in_review', 'revision_requested'])
        .order('updated_at', { ascending: false });
      if (err) throw new Error(err.message);
      const queue = normalizeProblemRows(rows ?? []);
      const profiles = await fetchProfiles(supabase, queue.map((p) => p.author_id));
      return { queue, profiles };
    },
    [supabase, isReviewer]
  );

  const activeProblem = data?.queue.find((p) => p.id === selectedId) ?? data?.queue[0] ?? null;

  useEffect(() => {
    if (!supabase || !activeProblem) {
      setActiveKey(null);
      setActiveEditorial(null);
      return;
    }
    let mounted = true;
    Promise.all([
      supabase
        .from('problem_keys')
        .select('answer_key')
        .eq('problem_id', activeProblem.id)
        .maybeSingle(),
      fetchProblemEditorial(supabase, activeProblem.id),
    ]).then(([kRes, edRes]) => {
      if (!mounted) return;
      setActiveKey((kRes.data?.answer_key as AnswerKey | undefined) ?? null);
      setActiveEditorial(edRes);
    });
    return () => {
      mounted = false;
    };
  }, [supabase, activeProblem?.id]);

  if (status !== 'authed') {
    return (
      <Container>
        <Panel>
          <LoginPrompt />
        </Panel>
      </Container>
    );
  }

  if (!isReviewer) {
    return (
      <Container>
        <Panel title={pick(uiLang, 'Antrean Review', 'Review Queue')}>
          <EmptyState>
            {pick(
              uiLang,
              'Halaman ini khusus Reviewer atau Admin.',
              'This page is restricted to Reviewers and Admins.'
            )}
          </EmptyState>
        </Panel>
      </Container>
    );
  }

  const decide = async (decision: 'approve' | 'request_revisions') => {
    if (!supabase || !user || !activeProblem) return;
    setActionErr(null);
    setActing(true);
    const { error: revErr } = await supabase.from('problem_reviews').insert({
      problem_id: activeProblem.id,
      reviewer_id: user.id,
      decision,
      note: note.trim() || (decision === 'approve' ? 'Approved & published.' : 'Please revise.'),
    });
    if (revErr) {
      setActionErr(revErr.message);
      setActing(false);
      return;
    }
    const { error: updErr } = await supabase
      .from('problems')
      .update({ status: decision === 'approve' ? 'published' : 'revision_requested' })
      .eq('id', activeProblem.id);
    setActing(false);
    if (updErr) {
      setActionErr(updErr.message);
      return;
    }
    setNote('');
    reload();
  };

  const previewStatementDiagram = parseEconDiagramConfig(activeProblem?.statement_diagram_config);
  const previewDiagram = parseEconDiagramConfig(activeEditorial?.diagram_config);
  const previewEditorialText = resolveLocalizedText(activeEditorial?.editorials, uiLang, '*Empty*');
  const activeResolved = activeProblem ? resolveProblemContent(activeProblem, uiLang) : null;

  return (
    <Container className="space-y-5">
      <div className="flex items-center justify-between">
        <Link href="/setter" className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{t(uiLang, 'setter_studio')}</span>
        </Link>
        <h1 className="font-serif text-lg font-bold text-fg">
          {pick(uiLang, 'Antrean Review', 'Review Queue')}
        </h1>
      </div>

      {error && <ErrorNote message={error} />}
      {actionErr && <ErrorNote message={actionErr} />}

      {loading ? (
        <Loading />
      ) : !data || data.queue.length === 0 ? (
        <Panel>
          <EmptyState>{pick(uiLang, 'Tidak ada proposal dalam antrean.', 'Review queue is empty.')}</EmptyState>
        </Panel>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Panel title={`${pick(uiLang, 'Antrean', 'Queue')} (${data.queue.length})`} className="h-fit lg:col-span-4">
            <div className="divide-y divide-line/60">
              {data.queue.map((p) => {
                const author = data.profiles[p.author_id];
                const title = resolveProblemTitle(p, uiLang, p.code);
                const isSelected = activeProblem?.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedId(p.id)}
                    className={`w-full px-4 py-3 text-left transition-colors ${
                      isSelected ? 'bg-panel-alt' : 'hover:bg-panel-alt/50'
                    }`}
                  >
                    <div className="mono flex items-center justify-between text-xs">
                      <span className="font-semibold text-link">{p.code}</span>
                      <span className="text-muted">{p.status}</span>
                    </div>
                    <div className="mt-1 text-sm font-medium text-fg">{title}</div>
                    <div className="mt-0.5 text-xs text-muted">
                      <HandleBadge handle={author?.handle} rating={author?.rating} link={false} /> ·{' '}
                      {domainLabel(uiLang, p.domain)}
                    </div>
                  </button>
                );
              })}
            </div>
          </Panel>

          {activeProblem && activeResolved && (
            <div className="space-y-5 lg:col-span-8">
              <Panel
                title={`${activeProblem.code} — ${resolveProblemTitle(activeProblem, uiLang, '')}`}
              >
                <div className="space-y-4 p-5">
                  <MarkdownMath content={activeResolved.statement.body} />
                  {previewStatementDiagram && (
                    <InteractiveEconDiagram config={previewStatementDiagram} readOnly />
                  )}
                  <div className="border-t border-line pt-3">
                    <div className="mb-1 text-xs font-semibold text-muted">
                      {pick(uiLang, 'Pembahasan Resmi', 'Official Editorial')}
                    </div>
                    <MarkdownMath
                      content={previewEditorialText}
                      enableGlossary
                    />
                    {previewDiagram && <InteractiveEconDiagram config={previewDiagram} />}
                  </div>
                  {activeKey && (
                    <div className="border-t border-line pt-4">
                      <div className="mb-2 text-xs font-semibold text-muted">
                        {pick(uiLang, 'Uji Coba Kunci Jawaban (Lokal)', 'Test-Solve Answer Key (Local Preview)')}
                      </div>
                      <SolverPane
                        problem={activeProblem}
                        statementLang={uiLang}
                        localPreviewKey={activeKey}
                      />
                    </div>
                  )}
                </div>
              </Panel>

              <Panel title={pick(uiLang, 'Keputusan Reviewer', 'Reviewer Decision')}>
                <div className="space-y-3 p-4">
                  <textarea
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={pick(uiLang, 'Tulis catatan review…', 'Write review feedback…')}
                    className="input text-xs"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => void decide('request_revisions')}
                      className="btn-ghost text-xs text-wa"
                    >
                      {pick(uiLang, 'Minta Revisi', 'Request Revisions')}
                    </button>
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => void decide('approve')}
                      className="btn text-xs"
                    >
                      {pick(uiLang, 'Setujui & Terbitkan', 'Approve & Publish')}
                    </button>
                  </div>
                </div>
              </Panel>
            </div>
          )}
        </div>
      )}
    </Container>
  );
}
