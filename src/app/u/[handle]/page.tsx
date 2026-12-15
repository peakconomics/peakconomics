'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowRight, CheckCircle2, Edit3, ShieldCheck, Target } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, t } from '@/lib/i18n/dictionary';
import { formatProvinceLabel } from '@/lib/indonesia-provinces';
import { useLoad } from '@/lib/useLoad';
import { formatDateTime } from '@/lib/data';
import { getRatingTier } from '@/lib/rating';
import {
  computeTopicMastery,
  MasteryProblemCatalogItem,
  pillarLabel,
  recommendSmartTrainerProblem,
} from '@/lib/mastery';
import type { Problem, PublicProfile, PublicSubmission, RatingHistoryRow } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { VerdictPill } from '@/components/ui/StatusBadge';
import { RatingHistoryChart } from '@/components/charts/RatingHistoryChart';
import { ActivityHeatmap } from '@/components/charts/ActivityHeatmap';
import { TopicMasteryRadar } from '@/components/TopicMasteryRadar';
import { ProfileAffiliationModal } from '@/components/ProfileAffiliationModal';

interface ProfileData {
  profile: PublicProfile | null;
  submissions: PublicSubmission[];
  ratingHistory: RatingHistoryRow[];
  authored: Problem[];
  catalog: MasteryProblemCatalogItem[];
  ratingByProblemId: Record<string, number>;
}

export default function UserProfilePage() {
  const params = useParams<{ handle: string }>();
  const handle = decodeURIComponent(params.handle);
  const { supabase, user, uiLang } = useAuth();
  const [tab, setTab] = useState<'submissions' | 'authored'>('submissions');
  const [editOpen, setEditOpen] = useState(false);

  const { data, loading, error, reload } = useLoad<ProfileData>(async () => {
    if (!supabase) {
      return {
        profile: null,
        submissions: [],
        ratingHistory: [],
        authored: [],
        catalog: [],
        ratingByProblemId: {},
      };
    }

    const { data: prof, error: profErr } = await supabase
      .from('public_profiles')
      .select('*')
      .ilike('handle', handle)
      .maybeSingle();
    if (profErr) throw new Error(profErr.message);
    if (!prof) {
      return {
        profile: null,
        submissions: [],
        ratingHistory: [],
        authored: [],
        catalog: [],
        ratingByProblemId: {},
      };
    }

    const userProf = prof as PublicProfile;
    const [subsRes, histRes, authRes, catalogRes] = await Promise.all([
      supabase
        .from('public_submissions')
        .select('*')
        .eq('user_id', userProf.id)
        .order('created_at', { ascending: false })
        .limit(1000),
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
      supabase
        .from('problems')
        .select('id, code, domain, rating, problem_source, statements')
        .eq('status', 'published'),
    ]);

    const ratingByProblemId: Record<string, number> = {};
    const catalog: MasteryProblemCatalogItem[] = [];
    for (const r of (catalogRes.data ?? []) as Pick<
      Problem,
      'id' | 'code' | 'domain' | 'rating' | 'problem_source' | 'statements'
    >[]) {
      ratingByProblemId[r.id] = r.rating;
      catalog.push({
        id: r.id,
        code: r.code,
        domain: r.domain,
        rating: r.rating,
        problem_source: r.problem_source ?? 'community',
        titleId: r.statements?.id?.title,
        titleEn: r.statements?.en?.title,
      });
    }

    return {
      profile: userProf,
      submissions: (subsRes.data ?? []) as PublicSubmission[],
      ratingHistory: (histRes.data ?? []) as RatingHistoryRow[],
      authored: (authRes.data ?? []) as Problem[],
      catalog,
      ratingByProblemId,
    };
  }, [supabase, handle]);

  const mastery = useMemo(
    () =>
      data
        ? computeTopicMastery(data.submissions, data.ratingByProblemId)
        : computeTopicMastery([]),
    [data]
  );

  const solvedProblemIds = useMemo(
    () => new Set((data?.submissions ?? []).filter((s) => s.verdict === 'AC').map((s) => s.problem_id)),
    [data?.submissions]
  );

  const recommendation = useMemo(() => {
    if (!data?.profile) return null;
    return recommendSmartTrainerProblem({
      mastery,
      userRating: data.profile.rating,
      solvedProblemIds,
      catalog: data.catalog,
    });
  }, [data?.profile, data?.catalog, mastery, solvedProblemIds]);

  if (loading) return <Container><Loading /></Container>;
  if (error) return <Container><ErrorNote message={error} /></Container>;

  if (!data?.profile) {
    return (
      <Container>
        <Panel>
          <EmptyState>
            {pick(uiLang, `Pengguna "@${handle}" tidak ditemukan.`, `User "@${handle}" was not found.`)}
          </EmptyState>
        </Panel>
      </Container>
    );
  }

  const u = data.profile;
  const isOwnProfile = Boolean(user && user.id === u.id);
  const solvedCount = solvedProblemIds.size;
  const tier = u.rating > 0 ? getRatingTier(u.rating) : null;
  const displaySchool = u.school_name ?? u.school;

  return (
    <Container className="space-y-6">
      <section className="card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-4">
          {u.avatar_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={u.avatar_url}
              alt=""
              referrerPolicy="no-referrer"
              className="h-14 w-14 rounded-full border border-line"
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-panel-alt font-serif text-lg font-bold">
              {u.handle.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <HandleBadge handle={u.handle} rating={u.rating} showTier link={false} />
              {tier && (
                <span className="text-xs text-muted">
                  {uiLang === 'id' ? tier.nameId : tier.nameEn}
                </span>
              )}
            </div>
            {(displaySchool || u.province) && (
              <p className="mt-1 text-xs text-muted">
                {[displaySchool, u.province ? formatProvinceLabel(u.province, uiLang) : null]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            {isOwnProfile && (
              <button
                type="button"
                onClick={() => setEditOpen(true)}
                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
              >
                <Edit3 className="h-3 w-3" />
                <span>
                  {displaySchool || u.province
                    ? pick(uiLang, 'Sunting Sekolah & Provinsi', 'Edit School & Province')
                    : pick(uiLang, 'Tambah Sekolah & Provinsi', 'Add School & Province')}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="flex gap-6 text-right">
          <div>
            <div className="text-xs text-muted">{t(uiLang, 'rating')}</div>
            <div className="mono tabular-nums text-lg font-bold text-fg">
              {u.rating > 0 ? u.rating : t(uiLang, 'unrated')}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted">{t(uiLang, 'solved')}</div>
            <div className="mono tabular-nums text-lg font-bold text-ac">{solvedCount}</div>
          </div>
          <div>
            <div className="text-xs text-muted">{pick(uiLang, 'Soal Dibuat', 'Authored')}</div>
            <div className="mono tabular-nums text-lg font-bold text-fg">{data.authored.length}</div>
          </div>
        </div>
      </section>

      {/* Topic Mastery Radar + Smart Trainer */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Panel
          title={pick(uiLang, 'Radar Penguasaan Topik OSN', 'OSN Topic Mastery Radar')}
          right={
            <span className="text-[11px] text-muted">
              {pick(uiLang, 'Berbobot Kesulitan', 'Difficulty-Weighted')}
            </span>
          }
          className="lg:col-span-7"
        >
          <div className="p-4">
            <TopicMasteryRadar mastery={mastery} totalSubmissions={data.submissions.length} />
          </div>
        </Panel>

        {/* Smart Trainer Recommendation Card */}
        <Panel
          title={
            <span className="inline-flex items-center gap-2">
              <Target className="h-4 w-4 text-link" />
              <span>{pick(uiLang, 'Latih Topik Terlemah', 'Train Weakest Topic')}</span>
            </span>
          }
          className="flex flex-col justify-between lg:col-span-5"
        >
          <div className="flex flex-1 flex-col justify-between space-y-4 p-5">
            {recommendation && recommendation.problem ? (
              <>
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                      {pick(uiLang, 'Fokus Prioritas', 'Priority Focus')}
                    </span>
                    <span className="mono tabular-nums rounded border border-line bg-panel-alt px-2 py-0.5 text-xs font-semibold text-fg">
                      {recommendation.weakestScore}/100 {pick(uiLang, 'Penguasaan', 'Mastery')}
                    </span>
                  </div>

                  <div>
                    <h3 className="font-serif text-lg font-bold text-fg">
                      {pillarLabel(recommendation.weakestPillar, uiLang)}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      {pick(
                        uiLang,
                        `Topik ini memiliki skor penguasaan terendah saat ini. Target kesulitan kalibrasi: Rating ~${recommendation.targetRating}.`,
                        `This pillar currently has your lowest mastery score. Calibrated target difficulty: Rating ~${recommendation.targetRating}.`
                      )}
                    </p>
                  </div>

                  <div className="rounded-md border border-line bg-panel-alt/50 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="mono flex items-center gap-1.5 text-xs font-bold text-link">
                        {(recommendation.problem.problem_source ?? 'community') === 'official' && (
                          <ShieldCheck className="h-3.5 w-3.5 text-ac" />
                        )}
                        <span>{recommendation.problem.code}</span>
                      </div>
                      <span className="mono tabular-nums text-xs text-muted">
                        Rating {recommendation.problem.rating}
                      </span>
                    </div>
                    <div className="mt-1 font-serif text-sm font-bold text-fg">
                      {(uiLang === 'id'
                        ? recommendation.problem.titleId || recommendation.problem.titleEn
                        : recommendation.problem.titleEn || recommendation.problem.titleId) ||
                        recommendation.problem.code}
                    </div>
                  </div>
                </div>

                <Link
                  href={`/problems/${recommendation.problem.code}`}
                  className="btn w-full"
                >
                  <span>
                    {pick(uiLang, 'Kerjakan Soal Rekomendasi', 'Launch Recommended Problem')}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center py-6 text-center">
                <CheckCircle2 className="h-7 w-7 text-ac" />
                <h3 className="mt-2 font-serif text-sm font-bold text-fg">
                  {data.catalog.length === 0
                    ? pick(uiLang, 'Belum ada soal terbit.', 'No published problems yet.')
                    : pick(
                        uiLang,
                        'Semua soal pada jalur ini telah selesai!',
                        'All Official problems in this track solved!'
                      )}
                </h3>
                <p className="mt-1 text-xs text-muted">
                  {pick(
                    uiLang,
                    'Jelajahi arsip lengkap untuk menemukan tantangan baru atau kontes mendatang.',
                    'Browse the full archive to explore community challenges or upcoming contests.'
                  )}
                </p>
                <Link href="/problems" className="btn-ghost mt-4 text-xs">
                  {t(uiLang, 'browse_problems')}
                </Link>
              </div>
            )}
          </div>
        </Panel>
      </div>

      {/* Rating History + Activity Heatmap */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Panel title={pick(uiLang, 'Riwayat Rating', 'Rating History')} className="lg:col-span-7">
          <div className="p-4">
            <RatingHistoryChart history={data.ratingHistory} />
          </div>
        </Panel>

        <Panel title={pick(uiLang, 'Aktivitas (26 Minggu)', 'Activity (26 Weeks)')} className="lg:col-span-5">
          <div className="p-4">
            <ActivityHeatmap dates={data.submissions.map((s) => s.created_at)} />
          </div>
        </Panel>
      </div>

      {/* Submissions & Authored Tabs */}
      <section className="card overflow-hidden">
        <div className="flex gap-1 border-b border-line px-3">
          <button
            type="button"
            onClick={() => setTab('submissions')}
            className={`tab ${tab === 'submissions' ? 'tab-active' : ''}`}
          >
            {t(uiLang, 'nav_submissions')} ({data.submissions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('authored')}
            className={`tab ${tab === 'authored' ? 'tab-active' : ''}`}
          >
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
                  {data.submissions.slice(0, 100).map((s) => (
                    <tr key={s.id}>
                      <td className="whitespace-nowrap text-xs text-muted">
                        {formatDateTime(s.created_at, uiLang)}
                      </td>
                      <td className="mono text-xs font-semibold">
                        <Link href={`/problems/${s.problem_code}`} className="text-link hover:underline">
                          {s.problem_code}
                        </Link>
                      </td>
                      <td>
                        <VerdictPill verdict={s.verdict} />
                      </td>
                      <td className="mono tabular-nums text-right text-xs font-semibold">
                        {s.score}/{s.max_score}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : data.authored.length === 0 ? (
          <EmptyState>
            {pick(uiLang, 'Belum ada soal yang diterbitkan.', 'No published problems yet.')}
          </EmptyState>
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
                    <td className="font-medium text-fg">
                      {p.statements[uiLang]?.title ?? p.statements.id?.title ?? p.code}
                    </td>
                    <td className="mono text-xs text-muted">{p.format}</td>
                    <td className="mono tabular-nums text-right text-xs font-semibold">{p.rating}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ProfileAffiliationModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={() => reload()}
      />
    </Container>
  );
}
