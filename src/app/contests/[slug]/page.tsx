'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, resolveLocalizedText, resolveProblemContent, t } from '@/lib/i18n/dictionary';
import { normalizeProblemRows, SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { useLoad } from '@/lib/useLoad';
import { fetchProfiles, formatDateTime, ProfileMap } from '@/lib/data';
import type { Contest, ContestSolve, Problem } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { CountdownTimer } from '@/components/ui/CountdownTimer';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { SolverPane } from '@/components/solver/SolverPane';

interface ClarificationRow {
  id: string;
  user_id: string;
  problem_label: string;
  question: string;
  answer: string | null;
  created_at: string;
}

interface ContestWorkspaceData {
  contest: Contest | null;
  problemsByCode: Record<string, Problem>;
  solves: ContestSolve[];
  clarifications: ClarificationRow[];
  profiles: ProfileMap;
}

export default function ContestDetailPage() {
  const params = useParams<{ slug: string }>();
  const slug = decodeURIComponent(params.slug);
  const { supabase, user, isReviewer, uiLang } = useAuth();

  const [tab, setTab] = useState<'problems' | 'standings' | 'clarifications'>('problems');
  const [selectedLabel, setSelectedLabel] = useState('A');
  const [clarLabel, setClarLabel] = useState('A');
  const [clarQuestion, setClarQuestion] = useState('');
  const [clarErr, setClarErr] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const { data, loading, error, reload } = useLoad<ContestWorkspaceData>(async () => {
    if (!supabase) {
      return { contest: null, problemsByCode: {}, solves: [], clarifications: [], profiles: {} };
    }
    const { data: cRow, error: cErr } = await supabase
      .from('contests')
      .select('*')
      .eq('slug', slug)
      .maybeSingle();
    if (cErr) throw new Error(cErr.message);
    if (!cRow) {
      return { contest: null, problemsByCode: {}, solves: [], clarifications: [], profiles: {} };
    }

    const contest = {
      ...(cRow as Contest),
      problems: Array.isArray((cRow as Contest).problems) ? (cRow as Contest).problems : [],
    };
    const codes = contest.problems.map((p) => p.problem_code);

    const [pRes, sRes, clRes] = await Promise.all([
      codes.length > 0
        ? supabase.from('problems_public').select(SAFE_PROBLEM_COLUMNS).in('code', codes)
        : Promise.resolve({ data: [], error: null }),
      supabase.from('contest_solves').select('*').eq('contest_id', contest.id),
      supabase
        .from('contest_clarifications')
        .select('*')
        .eq('contest_id', contest.id)
        .order('created_at', { ascending: false }),
    ]);

    const problemsByCode: Record<string, Problem> = {};
    for (const p of normalizeProblemRows(pRes.data ?? [])) problemsByCode[p.code] = p;

    const solves = (sRes.data ?? []) as ContestSolve[];
    const clarifications = (clRes.data ?? []) as ClarificationRow[];
    const profiles = await fetchProfiles(supabase, [
      ...solves.map((s) => s.user_id),
      ...clarifications.map((cl) => cl.user_id),
    ]);

    return { contest, problemsByCode, solves, clarifications, profiles };
  }, [supabase, slug]);

  // Subscribe to realtime standings & clarifications updates
  useEffect(() => {
    if (!supabase || !data?.contest) return;
    const cid = data.contest.id;
    const ch = supabase
      .channel(`contest:${cid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contest_solves', filter: `contest_id=eq.${cid}` }, () => reload())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contest_clarifications', filter: `contest_id=eq.${cid}` }, () => reload())
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [supabase, data?.contest?.id, reload]);

  const standingsRows = useMemo(() => {
    if (!data?.contest) return [];
    const byUser = new Map<
      string,
      { userId: string; totalScore: number; penalty: number; cells: Record<string, ContestSolve> }
    >();
    for (const s of data.solves) {
      let row = byUser.get(s.user_id);
      if (!row) {
        row = { userId: s.user_id, totalScore: 0, penalty: 0, cells: {} };
        byUser.set(s.user_id, row);
      }
      row.cells[s.label] = s;
      if (s.solved) {
        row.totalScore += s.score;
        row.penalty += (s.solved_minute ?? 0) + Math.max(0, s.attempts - 1) * 10;
      }
    }
    return [...byUser.values()].sort((a, b) =>
      b.totalScore !== a.totalScore ? b.totalScore - a.totalScore : a.penalty - b.penalty
    );
  }, [data]);

  if (loading) return <Container><Loading /></Container>;
  if (error) return <Container><ErrorNote message={error} /></Container>;
  if (!data?.contest) {
    return (
      <Container>
        <Panel>
          <EmptyState>{pick(uiLang, 'Kontes tidak ditemukan.', 'Contest not found.')}</EmptyState>
        </Panel>
      </Container>
    );
  }

  const contest = data.contest;
  const now = Date.now();
  const isLive = now >= new Date(contest.starts_at).getTime() && now <= new Date(contest.ends_at).getTime();
  const activeSlot = contest.problems.find((p) => p.label === selectedLabel) ?? contest.problems[0];
  const activeProblem = activeSlot ? data.problemsByCode[activeSlot.problem_code] : undefined;
  const resolved = activeProblem ? resolveProblemContent(activeProblem, uiLang) : null;

  const submitClar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user || !clarQuestion.trim()) return;
    setClarErr(null);
    const { error: insErr } = await supabase.from('contest_clarifications').insert({
      contest_id: contest.id,
      user_id: user.id,
      problem_label: clarLabel,
      question: clarQuestion.trim(),
    });
    if (insErr) {
      setClarErr(insErr.message);
      return;
    }
    setClarQuestion('');
    reload();
  };

  const answerClar = async (clarId: string) => {
    const ans = replyDrafts[clarId]?.trim();
    if (!supabase || !ans) return;
    setClarErr(null);
    const { error: updErr } = await supabase
      .from('contest_clarifications')
      .update({ answer: ans, answered_at: new Date().toISOString() })
      .eq('id', clarId);
    if (updErr) {
      setClarErr(updErr.message);
      return;
    }
    reload();
  };

  return (
    <Container className="space-y-5">
      {clarErr && <ErrorNote message={clarErr} />}
      <div className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Link href="/contests" className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t(uiLang, 'nav_contests')}</span>
            </Link>
            <h1 className="mt-1 font-serif text-xl font-bold text-fg">
              {resolveLocalizedText({ id: contest.title_id, en: contest.title_en }, uiLang, contest.slug)}
            </h1>
            <p className="mt-1 text-xs text-muted">
              {contest.osn_level} · {contest.duration_minutes} min · {contest.problems.length} problems
            </p>
          </div>
          {isLive && (
            <div className="text-right">
              <div className="text-xs text-muted">{pick(uiLang, 'Sisa waktu', 'Time remaining')}</div>
              <CountdownTimer targetIso={contest.ends_at} className="text-base font-bold text-ac" />
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
          <div className="flex gap-1">
            <button type="button" onClick={() => setTab('problems')} className={`tab ${tab === 'problems' ? 'tab-active' : ''}`}>
              {t(uiLang, 'nav_problems')}
            </button>
            <button type="button" onClick={() => setTab('standings')} className={`tab ${tab === 'standings' ? 'tab-active' : ''}`}>
              {pick(uiLang, 'Klasemen', 'Standings')} ({standingsRows.length})
            </button>
            <button type="button" onClick={() => setTab('clarifications')} className={`tab ${tab === 'clarifications' ? 'tab-active' : ''}`}>
              {pick(uiLang, 'Klarifikasi', 'Clarifications')} ({data.clarifications.length})
            </button>
          </div>

          {tab === 'problems' && contest.problems.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {contest.problems.map((slot) => (
                <button
                  key={slot.label}
                  type="button"
                  onClick={() => setSelectedLabel(slot.label)}
                  className={slot.label === activeSlot?.label ? 'btn py-1 text-xs' : 'btn-ghost py-1 text-xs'}
                >
                  {slot.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {tab === 'problems' && (
        !activeProblem || !resolved ? (
          <Panel>
            <EmptyState>{pick(uiLang, 'Belum ada soal dalam kontes ini.', 'No problems attached to this contest.')}</EmptyState>
          </Panel>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="card p-5 lg:col-span-7">
              <div className="mb-3 border-b border-line pb-2">
                <div className="mono text-xs text-muted">
                  Problem {activeSlot.label} · {activeProblem.code} · {activeSlot.points} pts
                </div>
                <h2 className="mt-1 font-serif text-lg font-bold text-fg">
                  {resolved.statement?.title || activeProblem.code}
                </h2>
              </div>
              <MarkdownMath content={resolved.statement?.body ?? ''} />
            </section>
            <section className="card h-fit p-5 lg:col-span-5">
              <SolverPane
                problem={activeProblem}
                statementLang={uiLang}
                contestId={contest.id}
                onSubmitted={() => reload()}
              />
            </section>
          </div>
        )
      )}

      {tab === 'standings' && (
        <Panel>
          {standingsRows.length === 0 ? (
            <EmptyState>{pick(uiLang, 'Belum ada peserta di klasemen.', 'No submissions recorded in standings yet.')}</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="w-10">#</th>
                    <th>{t(uiLang, 'col_user')}</th>
                    <th className="text-right">{t(uiLang, 'col_score')}</th>
                    <th className="text-right">{pick(uiLang, 'Penalti', 'Penalty')}</th>
                    {contest.problems.map((sp) => (
                      <th key={sp.label} className="text-center">{sp.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {standingsRows.map((row, idx) => {
                    const prof = data.profiles[row.userId];
                    return (
                      <tr key={row.userId}>
                        <td className="mono text-xs text-muted">{idx + 1}</td>
                        <td>
                          <HandleBadge handle={prof?.handle} rating={prof?.rating} />
                        </td>
                        <td className="mono text-right text-xs font-bold text-fg">{row.totalScore}</td>
                        <td className="mono text-right text-xs text-muted">{row.penalty}m</td>
                        {contest.problems.map((sp) => {
                          const cell = row.cells[sp.label];
                          if (!cell) return <td key={sp.label} className="mono text-center text-xs text-muted">—</td>;
                          return cell.solved ? (
                            <td key={sp.label} className="mono text-center text-xs font-semibold text-ac">
                              +{cell.score}
                            </td>
                          ) : (
                            <td key={sp.label} className="mono text-center text-xs font-semibold text-wa">
                              -{cell.attempts}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {tab === 'clarifications' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Panel title={pick(uiLang, 'Ajukan Pertanyaan', 'Ask a Clarification')} className="h-fit lg:col-span-5">
            {user ? (
              <form onSubmit={submitClar} className="space-y-3 p-4">
                <select value={clarLabel} onChange={(e) => setClarLabel(e.target.value)} className="input">
                  {contest.problems.map((sp) => (
                    <option key={sp.label} value={sp.label}>
                      Problem {sp.label} ({sp.problem_code})
                    </option>
                  ))}
                </select>
                <textarea
                  rows={3}
                  value={clarQuestion}
                  onChange={(e) => setClarQuestion(e.target.value)}
                  placeholder={pick(uiLang, 'Tulis pertanyaan Anda…', 'Write your question…')}
                  className="input text-xs"
                />
                <button type="submit" disabled={!clarQuestion.trim()} className="btn w-full text-xs">
                  {t(uiLang, 'submit')}
                </button>
              </form>
            ) : (
              <EmptyState>{t(uiLang, 'login_required')}</EmptyState>
            )}
          </Panel>

          <Panel title={pick(uiLang, 'Daftar Klarifikasi', 'Clarifications')} className="lg:col-span-7">
            {data.clarifications.length === 0 ? (
              <EmptyState>{pick(uiLang, 'Belum ada klarifikasi.', 'No clarifications yet.')}</EmptyState>
            ) : (
              <div className="divide-y divide-line/60">
                {data.clarifications.map((cl) => {
                  const prof = data.profiles[cl.user_id];
                  return (
                    <div key={cl.id} className="space-y-1.5 p-4 text-sm">
                      <div className="flex items-center justify-between text-xs text-muted">
                        <span className="mono font-semibold text-link">Problem {cl.problem_label}</span>
                        <span>
                          <HandleBadge handle={prof?.handle} rating={prof?.rating} /> ·{' '}
                          {formatDateTime(cl.created_at, uiLang)}
                        </span>
                      </div>
                      <p className="text-fg">{cl.question}</p>
                      {cl.answer ? (
                        <div className="rounded-md border border-ac/30 bg-ac/10 px-3 py-2 text-xs text-fg">
                          <strong className="text-ac">{pick(uiLang, 'Jawaban:', 'Answer:')}</strong> {cl.answer}
                        </div>
                      ) : isReviewer ? (
                        <div className="flex gap-2 pt-1">
                          <input
                            type="text"
                            value={replyDrafts[cl.id] ?? ''}
                            onChange={(e) =>
                              setReplyDrafts((prev) => ({ ...prev, [cl.id]: e.target.value }))
                            }
                            placeholder={pick(uiLang, 'Tulis jawaban resmi…', 'Write official reply…')}
                            className="input text-xs"
                          />
                          <button type="button" onClick={() => void answerClar(cl.id)} className="btn text-xs">
                            {t(uiLang, 'submit')}
                          </button>
                        </div>
                      ) : (
                        <p className="text-xs text-muted">{pick(uiLang, 'Menunggu jawaban panitia…', 'Pending reply…')}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      )}
    </Container>
  );
}
