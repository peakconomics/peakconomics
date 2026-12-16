'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { ShieldCheck, Users } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { ALL_DOMAINS, domainLabel, pick, resolveProblemContent, t } from '@/lib/i18n/dictionary';
import { SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { useLoad } from '@/lib/useLoad';
import type {
  EconomicsDomain,
  OsnLevel,
  Problem,
  ProblemFormat,
  ProblemSource,
  ProblemStat,
  Verdict,
} from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { StatusIcon } from '@/components/ui/StatusBadge';

interface ArchiveData {
  problems: Problem[];
  stats: Record<string, ProblemStat>;
  userVerdict: Record<string, Verdict>;
}

export default function ProblemsPage() {
  const { supabase, status, user, uiLang } = useAuth();
  const [sourceTab, setSourceTab] = useState<ProblemSource>('official');
  const [query, setQuery] = useState('');
  const [domain, setDomain] = useState<EconomicsDomain | 'ALL'>('ALL');
  const [format, setFormat] = useState<ProblemFormat | 'ALL'>('ALL');
  const [level, setLevel] = useState<OsnLevel | 'ALL'>('ALL');
  const [minRating, setMinRating] = useState<number>(800);
  const [maxRating, setMaxRating] = useState<number>(2400);
  const [hideTags, setHideTags] = useState(false);

  const { data, loading, error } = useLoad<ArchiveData>(async () => {
    if (!supabase) return { problems: [], stats: {}, userVerdict: {} };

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

    const stats: Record<string, ProblemStat> = {};
    for (const s of (statsRes.data ?? []) as ProblemStat[]) stats[s.problem_id] = s;

    const userVerdict: Record<string, Verdict> = {};
    if (user) {
      const { data: subs } = await supabase
        .from('submissions')
        .select('problem_id, verdict')
        .eq('user_id', user.id);
      for (const s of (subs ?? []) as { problem_id: string; verdict: 'AC' | 'WA' | 'PR' }[]) {
        const cur = userVerdict[s.problem_id];
        if (cur === 'AC') continue;
        if (s.verdict === 'AC') userVerdict[s.problem_id] = 'AC';
        else if (s.verdict === 'PR' && cur !== 'PR') userVerdict[s.problem_id] = 'PR';
        else if (!cur) userVerdict[s.problem_id] = s.verdict;
      }
    }

    return { problems: (probsRes.data ?? []) as Problem[], stats, userVerdict };
  }, [supabase, user?.id]);

  const officialCount = useMemo(
    () => (data?.problems ?? []).filter((p) => (p.problem_source ?? 'community') === 'official').length,
    [data?.problems]
  );

  const communityCount = useMemo(
    () => (data?.problems ?? []).filter((p) => (p.problem_source ?? 'community') !== 'official').length,
    [data?.problems]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.problems ?? []).filter((p) => {
      const src: ProblemSource = p.problem_source ?? 'community';
      if (src !== sourceTab) return false;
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
  }, [data?.problems, sourceTab, query, domain, format, level, minRating, maxRating]);

  return (
    <Container className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-xl font-bold text-fg">{t(uiLang, 'nav_problems')}</h1>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setHideTags((v) => !v)}
            className="btn-ghost text-xs"
          >
            {hideTags
              ? pick(uiLang, 'Tampilkan Tag', 'Show Tags')
              : pick(uiLang, 'Sembunyikan Tag', 'Hide Tags')}
          </button>
          {status === 'authed' && (
            <Link href="/setter" className="btn text-xs">
              {t(uiLang, 'propose_problem')}
            </Link>
          )}
        </div>
      </div>

      {/* Prominent Official vs. Community Two-Tab Switcher */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setSourceTab('official')}
          className={`flex items-center justify-between rounded-md border px-4 py-3 text-left transition-colors ${
            sourceTab === 'official'
              ? 'border-ac/70 bg-ac/10'
              : 'border-line bg-panel hover:border-link/50'
          }`}
        >
          <div className="flex items-center gap-3">
            <span
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${
                sourceTab === 'official'
                  ? 'border-ac/50 bg-ac/15 text-ac'
                  : 'border-line bg-panel-alt text-muted'
              }`}
            >
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div>
              <div className="flex items-center gap-2 font-serif text-sm font-bold text-fg">
                <span>{t(uiLang, 'official_problems')}</span>
                <span className="mono rounded bg-ac/15 px-1.5 py-0.5 text-[10px] font-bold text-ac">
                  PKO
                </span>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {pick(
                  uiLang,
                  'Soal terkurasi & diverifikasi tim Admin Peakconomics.',
                  'Curated & verified by Peakconomics Administrators.'
                )}
              </p>
            </div>
          </div>
          <span className="mono text-sm font-bold text-fg">{officialCount}</span>
        </button>

        <button
          type="button"
          onClick={() => setSourceTab('community')}
          className={`flex items-center justify-between rounded-md border px-4 py-3 text-left transition-colors ${
            sourceTab === 'community'
              ? 'border-link/70 bg-link/10'
              : 'border-line bg-panel hover:border-link/50'
          }`}
        >
          <div className="flex items-center gap-3">
            <span
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${
                sourceTab === 'community'
                  ? 'border-link/50 bg-link/15 text-link'
                  : 'border-line bg-panel-alt text-muted'
              }`}
            >
              <Users className="h-5 w-5" />
            </span>
            <div>
              <div className="flex items-center gap-2 font-serif text-sm font-bold text-fg">
                <span>{t(uiLang, 'community_problems')}</span>
                <span className="mono rounded bg-panel-alt px-1.5 py-0.5 text-[10px] font-bold text-muted">
                  PKC
                </span>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {pick(
                  uiLang,
                  'Kontribusi dari Problem Setter dan anggota komunitas.',
                  'Contributed by community setters and olympiad peers.'
                )}
              </p>
            </div>
          </div>
          <span className="mono text-sm font-bold text-fg">{communityCount}</span>
        </button>
      </div>

      {/* Filter Bar */}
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
                      <td className="mono text-right text-xs font-semibold text-fg">{p.rating}</td>
                      <td className="mono text-right text-xs text-muted">{stat?.solved ?? 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </Container>
  );
}
