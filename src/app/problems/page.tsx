'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { History, ShieldCheck, Users } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { ALL_DOMAINS, domainLabel, pick, resolveProblemContent, t } from '@/lib/i18n/dictionary';
import { fetchProfiles, formatDateTime, ProfileMap } from '@/lib/data';
import { SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { useLoad } from '@/lib/useLoad';
import type {
  EconomicsDomain,
  OsnLevel,
  Problem,
  ProblemFormat,
  ProblemSource,
  ProblemStat,
  PublicSubmission,
  Verdict,
} from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { StatusIcon, VerdictPill } from '@/components/ui/StatusBadge';
import { HandleBadge } from '@/components/ui/HandleBadge';

type ProblemsTab = ProblemSource | 'submissions';

interface ArchiveData {
  problems: Problem[];
  problemById: Record<string, Problem>;
  stats: Record<string, ProblemStat>;
  userVerdict: Record<string, Verdict>;
  mySubmissionCount: number;
}

interface SubmissionsData {
  submissions: PublicSubmission[];
  profiles: ProfileMap;
}

function parseTabParam(raw: string | null): ProblemsTab {
  if (raw === 'community') return 'community';
  if (raw === 'submissions') return 'submissions';
  return 'official';
}

function ProblemsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { supabase, status, user, uiLang } = useAuth();

  const [activeTab, setActiveTab] = useState<ProblemsTab>(() => parseTabParam(searchParams.get('tab')));
  const [query, setQuery] = useState('');
  const [domain, setDomain] = useState<EconomicsDomain | 'ALL'>('ALL');
  const [format, setFormat] = useState<ProblemFormat | 'ALL'>('ALL');
  const [level, setLevel] = useState<OsnLevel | 'ALL'>('ALL');
  const [minRating, setMinRating] = useState<number>(800);
  const [maxRating, setMaxRating] = useState<number>(2400);
  const [hideTags, setHideTags] = useState(false);

  // Submissions sub-tab filters
  const [subScope, setSubScope] = useState<'mine' | 'all'>('mine');
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | 'AC' | 'WA' | 'PR'>('ALL');

  // Keep state synced when URL query param changes (e.g. redirect from /submissions)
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

  const { data, loading, error } = useLoad<ArchiveData>(async () => {
    if (!supabase) {
      return { problems: [], problemById: {}, stats: {}, userVerdict: {}, mySubmissionCount: 0 };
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

    const problems = (probsRes.data ?? []) as Problem[];
    const problemById: Record<string, Problem> = {};
    for (const p of problems) problemById[p.id] = p;

    const stats: Record<string, ProblemStat> = {};
    for (const s of (statsRes.data ?? []) as ProblemStat[]) stats[s.problem_id] = s;

    const userVerdict: Record<string, Verdict> = {};
    let mySubmissionCount = 0;
    if (user) {
      const { data: subs } = await supabase
        .from('submissions')
        .select('problem_id, verdict')
        .eq('user_id', user.id);
      const list = (subs ?? []) as { problem_id: string; verdict: 'AC' | 'WA' | 'PR' }[];
      mySubmissionCount = list.length;
      for (const s of list) {
        const cur = userVerdict[s.problem_id];
        if (cur === 'AC') continue;
        if (s.verdict === 'AC') userVerdict[s.problem_id] = 'AC';
        else if (s.verdict === 'PR' && cur !== 'PR') userVerdict[s.problem_id] = 'PR';
        else if (!cur) userVerdict[s.problem_id] = s.verdict;
      }
    }

    return { problems, problemById, stats, userVerdict, mySubmissionCount };
  }, [supabase, user?.id]);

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

  const filtered = useMemo(() => {
    if (activeTab === 'submissions') return [];
    const q = query.trim().toLowerCase();
    return (data?.problems ?? []).filter((p) => {
      const src: ProblemSource = p.problem_source ?? 'community';
      if (src !== activeTab) return false;
      if (domain !== 'ALL' && p.domain !== domain) return false;
      if (format !== 'ALL' && p.format !== format) return false;
      if (level !== 'ALL' && p.osn_level !== level) return false;
      if (p.rating < minRating || p.rating > maxRating) return false;
      if (q) {
        const inCode = p.code.toLowerCase().includes(q);
        const inId = (p.statements.id?.title ?? '').toLowerCase().includes(q);
        const inEn = (p.statements.en?.title ?? '').toLowerCase().includes(q);
        const inTag = p.tags.some((tg) => tg.toLowerCase().includes(q));
        if (!inCode && !inId && !inEn && !inTag) return false;
      }
      return true;
    });
  }, [data?.problems, activeTab, query, domain, format, level, minRating, maxRating]);

  return (
    <Container className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-xl font-bold text-fg">{t(uiLang, 'nav_problems')}</h1>
        <div className="flex items-center gap-2.5">
          {activeTab !== 'submissions' && (
            <button
              type="button"
              onClick={() => setHideTags((v) => !v)}
              className="btn-ghost text-xs"
            >
              {hideTags
                ? pick(uiLang, 'Tampilkan Tag', 'Show Tags')
                : pick(uiLang, 'Sembunyikan Tag', 'Hide Tags')}
            </button>
          )}
          {status === 'authed' && (
            <Link href="/setter" className="btn text-xs">
              {t(uiLang, 'propose_problem')}
            </Link>
          )}
        </div>
      </div>

      {/* 3-Tab Switcher: Official | Community | My Submissions */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" role="tablist" aria-label="Problem archive views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'official'}
          onClick={() => switchTab('official')}
          className={`flex items-center justify-between rounded-md border px-4 py-3 text-left transition-colors ${
            activeTab === 'official'
              ? 'border-ac/70 bg-ac/10'
              : 'border-line bg-panel hover:border-line-strong'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${
                activeTab === 'official'
                  ? 'border-ac/50 bg-ac/15 text-ac'
                  : 'border-line bg-panel-alt text-muted'
              }`}
            >
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 font-serif text-sm font-bold text-fg">
                <span className="truncate">{t(uiLang, 'official_problems')}</span>
                <span className="mono rounded bg-ac/15 px-1.5 py-0.5 text-[10px] font-bold text-ac">
                  PKO
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted">
                {pick(
                  uiLang,
                  'Terkurasi Admin · Rating Kompetitif',
                  'Admin curated · Competitive Rating'
                )}
              </p>
            </div>
          </div>
          <span className="mono tabular-nums ml-2 text-sm font-bold text-fg">{officialCount}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'community'}
          onClick={() => switchTab('community')}
          className={`flex items-center justify-between rounded-md border px-4 py-3 text-left transition-colors ${
            activeTab === 'community'
              ? 'border-gold/60 bg-gold/10'
              : 'border-line bg-panel hover:border-line-strong'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${
                activeTab === 'community'
                  ? 'border-gold/50 bg-gold/15 text-gold'
                  : 'border-line bg-panel-alt text-muted'
              }`}
            >
              <Users className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 font-serif text-sm font-bold text-fg">
                <span className="truncate">{t(uiLang, 'community_problems')}</span>
                <span className="mono rounded bg-panel-alt px-1.5 py-0.5 text-[10px] font-bold text-muted">
                  PKC
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted">
                {pick(
                  uiLang,
                  'Kontribusi Setter · Casual Elo',
                  'Community setters · Casual Elo'
                )}
              </p>
            </div>
          </div>
          <span className="mono tabular-nums ml-2 text-sm font-bold text-fg">{communityCount}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'submissions'}
          onClick={() => switchTab('submissions')}
          className={`flex items-center justify-between rounded-md border px-4 py-3 text-left transition-colors ${
            activeTab === 'submissions'
              ? 'border-gold/60 bg-gold/10'
              : 'border-line bg-panel hover:border-line-strong'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${
                activeTab === 'submissions'
                  ? 'border-gold/50 bg-gold/15 text-gold'
                  : 'border-line bg-panel-alt text-muted'
              }`}
            >
              <History className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="font-serif text-sm font-bold text-fg truncate">
                {status === 'authed'
                  ? pick(uiLang, 'Pengumpulan Saya', 'My Submissions')
                  : t(uiLang, 'nav_submissions')}
              </div>
              <p className="mt-0.5 truncate text-xs text-muted">
                {pick(
                  uiLang,
                  'Riwayat penilaian & perubahan rating',
                  'Verdict history & rating deltas'
                )}
              </p>
            </div>
          </div>
          {status === 'authed' && (
            <span className="mono tabular-nums ml-2 text-sm font-bold text-fg">
              {data?.mySubmissionCount ?? 0}
            </span>
          )}
        </button>
      </div>

      {/* PROBLEMS ARCHIVE VIEW (Official / Community) */}
      {activeTab !== 'submissions' ? (
        <>
          <div className="card p-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(uiLang, 'search_placeholder')}
                className="input lg:col-span-3"
              />
              <select
                value={domain}
                onChange={(e) => setDomain(e.target.value as EconomicsDomain | 'ALL')}
                className="input lg:col-span-3"
              >
                <option value="ALL">{t(uiLang, 'all')} — {t(uiLang, 'col_domain')}</option>
                {ALL_DOMAINS.map((d) => (
                  <option key={d} value={d}>
                    {domainLabel(uiLang, d)}
                  </option>
                ))}
              </select>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as ProblemFormat | 'ALL')}
                className="input lg:col-span-2"
              >
                <option value="ALL">{t(uiLang, 'all')} — {t(uiLang, 'col_type')}</option>
                <option value="MCQ">MCQ</option>
                <option value="NUMERIC">NUMERIC</option>
                <option value="JOURNAL">JOURNAL</option>
                <option value="ESSAY">ESSAY</option>
              </select>
              <select
                value={level}
                onChange={(e) => setLevel(e.target.value as OsnLevel | 'ALL')}
                className="input lg:col-span-2"
              >
                <option value="ALL">{t(uiLang, 'all')} — {t(uiLang, 'col_level')}</option>
                <option value="OSN-K">OSN-K</option>
                <option value="OSN-P">OSN-P</option>
                <option value="OSN-N">OSN-N</option>
                <option value="IEO">IEO</option>
              </select>
              <div className="flex items-center gap-1.5 lg:col-span-2">
                <input
                  type="number"
                  min={400}
                  max={3500}
                  step={100}
                  value={minRating}
                  onChange={(e) => setMinRating(Number(e.target.value) || 800)}
                  aria-label="Min rating"
                  className="input mono px-2 text-center text-xs"
                />
                <span className="text-xs text-muted">–</span>
                <input
                  type="number"
                  min={400}
                  max={3500}
                  step={100}
                  value={maxRating}
                  onChange={(e) => setMaxRating(Number(e.target.value) || 2400)}
                  aria-label="Max rating"
                  className="input mono px-2 text-center text-xs"
                />
              </div>
            </div>
          </div>

          <Panel>
            {error && <ErrorNote message={error} />}
            {loading ? (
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
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="w-10 text-center">{t(uiLang, 'col_status')}</th>
                      <th>{t(uiLang, 'col_code')}</th>
                      <th>{t(uiLang, 'col_title')}</th>
                      <th>{t(uiLang, 'col_domain')}</th>
                      <th>{t(uiLang, 'col_type')}</th>
                      <th>{t(uiLang, 'col_level')}</th>
                      <th className="text-right">{t(uiLang, 'col_rating')}</th>
                      <th className="text-right">{t(uiLang, 'col_solved')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((p) => {
                      const content = resolveProblemContent(p, uiLang);
                      const stat = data?.stats[p.id];
                      const verdict = data?.userVerdict[p.id] ?? 'UNSOLVED';
                      return (
                        <tr key={p.id}>
                          <td className="text-center">
                            <div className="flex justify-center">
                              <StatusIcon verdict={verdict} />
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
                            <Link href={`/problems/${p.code}`} className="font-medium text-fg hover:text-link hover:underline">
                              {content.statement?.title || p.code}
                            </Link>
                            {!hideTags && p.tags.length > 0 && (
                              <div className="mt-0.5 text-xs text-muted">{p.tags.join(', ')}</div>
                            )}
                          </td>
                          <td className="whitespace-nowrap text-xs text-muted">{domainLabel(uiLang, p.domain)}</td>
                          <td className="mono whitespace-nowrap text-xs text-muted">{p.format}</td>
                          <td className="mono whitespace-nowrap text-xs text-muted">{p.osn_level}</td>
                          <td className="mono tabular-nums text-right text-xs font-semibold text-fg">{p.rating}</td>
                          <td className="mono tabular-nums text-right text-xs text-muted">{stat?.solved ?? 0}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      ) : (
        /* SUBMISSIONS SUB-TAB */
        <>
          <div className="card flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="flex items-center gap-1.5">
              {status === 'authed' ? (
                <div className="inline-flex rounded-md border border-line bg-panel-alt/50 p-0.5 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setSubScope('mine')}
                    className={`rounded px-2.5 py-1 transition-colors ${
                      subScope === 'mine' ? 'bg-olive font-semibold text-[#F3F1EA]' : 'text-muted hover:text-fg'
                    }`}
                  >
                    {pick(uiLang, 'Milik Saya', 'Mine')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubScope('all')}
                    className={`rounded px-2.5 py-1 transition-colors ${
                      subScope === 'all' ? 'bg-olive font-semibold text-[#F3F1EA]' : 'text-muted hover:text-fg'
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

            <div className="inline-flex items-center gap-1 text-xs">
              {(['ALL', 'AC', 'WA', 'PR'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVerdictFilter(v)}
                  className={`mono rounded border px-2 py-1 text-[11px] font-semibold transition-colors ${
                    verdictFilter === v
                      ? 'border-gold/60 bg-gold/10 text-gold'
                      : 'border-line bg-panel text-muted hover:text-fg'
                  }`}
                >
                  {v === 'ALL' ? t(uiLang, 'all') : v}
                </button>
              ))}
            </div>
          </div>

          <Panel>
            {subError && <ErrorNote message={subError} />}
            {subLoading ? (
              <Loading />
            ) : !subData || subData.submissions.length === 0 ? (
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
                    </tr>
                  </thead>
                  <tbody>
                    {subData.submissions.map((s) => {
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
