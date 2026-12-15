'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { ALL_DOMAINS, pick, t } from '@/lib/i18n/dictionary';
import { useLoad } from '@/lib/useLoad';
import { formatDateTime } from '@/lib/data';
import { getRatingTier } from '@/lib/rating';
import type { EconomicsDomain, Problem, PublicProfile, PublicSubmission, RatingHistoryRow } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { VerdictPill } from '@/components/ui/StatusBadge';
import { RatingHistoryChart } from '@/components/charts/RatingHistoryChart';
import { TopicMasteryChart } from '@/components/charts/TopicMasteryChart';
import { ActivityHeatmap } from '@/components/charts/ActivityHeatmap';

interface ProfileData {
  profile: PublicProfile | null;
  submissions: PublicSubmission[];
  ratingHistory: RatingHistoryRow[];
  authored: Problem[];
  publishedByDomain: Record<EconomicsDomain, number>;
}

export default function UserProfilePage() {
  const params = useParams<{ handle: string }>();
  const handle = decodeURIComponent(params.handle);
  const { supabase, uiLang } = useAuth();
  const [tab, setTab] = useState<'submissions' | 'authored'>('submissions');

  const { data, loading, error } = useLoad<ProfileData>(async () => {
    const emptyCounts = Object.fromEntries(ALL_DOMAINS.map((d) => [d, 0])) as Record<EconomicsDomain, number>;
    if (!supabase) {
      return { profile: null, submissions: [], ratingHistory: [], authored: [], publishedByDomain: emptyCounts };
    }

    const { data: prof, error: profErr } = await supabase
      .from('public_profiles')
      .select('*')
      .ilike('handle', handle)
      .maybeSingle();
    if (profErr) throw new Error(profErr.message);
    if (!prof) {
      return { profile: null, submissions: [], ratingHistory: [], authored: [], publishedByDomain: emptyCounts };
    }

    const userProf = prof as PublicProfile;
    const [subsRes, histRes, authRes, allProbsRes] = await Promise.all([
      supabase
        .from('public_submissions')
        .select('*')
        .eq('user_id', userProf.id)
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('rating_history')
        .select('*')
        .eq('user_id', userProf.id)
        .order('created_at', { ascending: true }),
      supabase
        .from('problems')
        .select('*')
        .eq('author_id', userProf.id)
        .eq('status', 'published')
        .order('created_at', { ascending: false }),
      supabase.from('problems').select('domain').eq('status', 'published'),
    ]);

    const publishedByDomain = { ...emptyCounts };
    for (const r of (allProbsRes.data ?? []) as { domain: EconomicsDomain }[]) {
      publishedByDomain[r.domain] = (publishedByDomain[r.domain] ?? 0) + 1;
    }

    return {
      profile: userProf,
      submissions: (subsRes.data ?? []) as PublicSubmission[],
      ratingHistory: (histRes.data ?? []) as RatingHistoryRow[],
      authored: (authRes.data ?? []) as Problem[],
      publishedByDomain,
    };
  }, [supabase, handle]);

  const mastery = useMemo(() => {
    const out = Object.fromEntries(ALL_DOMAINS.map((d) => [d, 0])) as Record<EconomicsDomain, number>;
    if (!data) return out;
    const solvedByDomain: Record<EconomicsDomain, Set<string>> = {
      microeconomics: new Set(),
      macroeconomics: new Set(),
      accounting: new Set(),
      international: new Set(),
      financial_literacy: new Set(),
      mathematical_economics: new Set(),
    };
    for (const s of data.submissions) {
      if (s.verdict === 'AC') solvedByDomain[s.domain]?.add(s.problem_id);
    }
    for (const d of ALL_DOMAINS) {
      const total = data.publishedByDomain[d] || 0;
      out[d] = total > 0 ? Math.round((solvedByDomain[d].size / total) * 100) : 0;
    }
    return out;
  }, [data]);

  if (loading) return <Container><Loading /></Container>;
  if (error) return <Container><ErrorNote message={error} /></Container>;

  if (!data?.profile) {
    return (
      <Container>
        <Panel>
          <EmptyState>{pick(uiLang, `Pengguna "@${handle}" tidak ditemukan.`, `User "@${handle}" was not found.`)}</EmptyState>
        </Panel>
      </Container>
    );
  }

  const u = data.profile;
  const solvedCount = new Set(data.submissions.filter((s) => s.verdict === 'AC').map((s) => s.problem_id)).size;
  const tier = u.rating > 0 ? getRatingTier(u.rating) : null;

  return (
    <Container className="space-y-6">
      <section className="card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-4">
          {u.avatar_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={u.avatar_url} alt="" referrerPolicy="no-referrer" className="h-14 w-14 rounded-full border border-line" />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-panel-alt font-serif text-lg font-bold">
              {u.handle.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <HandleBadge handle={u.handle} rating={u.rating} showTier link={false} />
              {tier && <span className="text-xs text-muted">{uiLang === 'id' ? tier.nameId : tier.nameEn}</span>}
            </div>
            {(u.school || u.province) && (
              <p className="mt-1 text-xs text-muted">{[u.school, u.province].filter(Boolean).join(' · ')}</p>
            )}
          </div>
        </div>

        <div className="flex gap-6 text-right">
          <div>
            <div className="text-xs text-muted">{t(uiLang, 'rating')}</div>
            <div className="mono text-lg font-bold text-fg">
              {u.rating > 0 ? u.rating : t(uiLang, 'unrated')}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted">{t(uiLang, 'solved')}</div>
            <div className="mono text-lg font-bold text-ac">{solvedCount}</div>
          </div>
          <div>
            <div className="text-xs text-muted">{pick(uiLang, 'Soal Dibuat', 'Authored')}</div>
            <div className="mono text-lg font-bold text-fg">{data.authored.length}</div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Panel title={pick(uiLang, 'Riwayat Rating', 'Rating History')} className="lg:col-span-7">
          <div className="p-4">
            <RatingHistoryChart history={data.ratingHistory} />
          </div>
        </Panel>

        <Panel title={pick(uiLang, 'Penguasaan Domain', 'Domain Mastery')} className="lg:col-span-5">
          <div className="p-4">
            <TopicMasteryChart mastery={mastery} />
          </div>
        </Panel>
      </div>

      <Panel title={pick(uiLang, 'Aktivitas (26 Minggu)', 'Activity (26 Weeks)')}>
        <div className="p-4">
          <ActivityHeatmap dates={data.submissions.map((s) => s.created_at)} />
        </div>
      </Panel>

      <section className="card overflow-hidden">
        <div className="flex gap-1 border-b border-line px-3">
          <button type="button" onClick={() => setTab('submissions')} className={`tab ${tab === 'submissions' ? 'tab-active' : ''}`}>
            {t(uiLang, 'nav_submissions')} ({data.submissions.length})
          </button>
          <button type="button" onClick={() => setTab('authored')} className={`tab ${tab === 'authored' ? 'tab-active' : ''}`}>
            {pick(uiLang, 'Soal Diterbitkan', 'Published Problems')} ({data.authored.length})
          </button>
        </div>

        {tab === 'submissions' ? (
          data.submissions.length === 0 ? (
            <EmptyState>{t(uiLang, 'no_submissions')}</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{t(uiLang, 'col_time')}</th>
                    <th>{t(uiLang, 'col_problem')}</th>
                    <th>{t(uiLang, 'col_verdict')}</th>
                    <th className="text-right">{t(uiLang, 'col_score')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.submissions.map((s) => (
                    <tr key={s.id}>
                      <td className="whitespace-nowrap text-xs text-muted">{formatDateTime(s.created_at, uiLang)}</td>
                      <td className="mono text-xs font-semibold">
                        <Link href={`/problems/${s.problem_code}`} className="text-link hover:underline">
                          {s.problem_code}
                        </Link>
                      </td>
                      <td>
                        <VerdictPill verdict={s.verdict} />
                      </td>
                      <td className="mono text-right text-xs font-semibold">
                        {s.score}/{s.max_score}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : data.authored.length === 0 ? (
          <EmptyState>{pick(uiLang, 'Belum ada soal yang diterbitkan.', 'No published problems yet.')}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t(uiLang, 'col_code')}</th>
                  <th>{t(uiLang, 'col_title')}</th>
                  <th>{t(uiLang, 'col_type')}</th>
                  <th className="text-right">{t(uiLang, 'col_rating')}</th>
                </tr>
              </thead>
              <tbody>
                {data.authored.map((p) => (
                  <tr key={p.id}>
                    <td className="mono text-xs font-semibold">
                      <Link href={`/problems/${p.code}`} className="text-link hover:underline">
                        {p.code}
                      </Link>
                    </td>
                    <td className="font-medium text-fg">{p.statements[uiLang]?.title ?? p.statements.id?.title ?? p.code}</td>
                    <td className="mono text-xs text-muted">{p.format}</td>
                    <td className="mono text-right text-xs font-semibold">{p.rating}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </Container>
  );
}
