'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  GraduationCap,
  MapPin,
  ShieldCheck,
  SlidersHorizontal,
  Target,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, resolveProblemTitle, t } from '@/lib/i18n/dictionary';
import { formatProvinceLabel } from '@/lib/indonesia-provinces';
import { archiveFormatLabel } from '@/lib/osn-formats';
import { normalizeProblemRows } from '@/lib/problems-api';
import {
  AUTHORED_LIST_PROBLEM_COLUMNS,
  PUBLIC_PROFILE_COLUMNS,
  PUBLIC_SUBMISSION_COLUMNS,
  RATING_HISTORY_COLUMNS,
} from '@/lib/supabase/columns';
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
import { AdminDeleteSubmissionControl } from '@/components/ui/AdminDeleteSubmissionControl';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { SubmissionStatusBadge, VerdictPill } from '@/components/ui/StatusBadge';
import { RatingHistoryChart } from '@/components/profile/RatingHistoryChart';
import { ActivityHeatmap } from '@/components/charts/ActivityHeatmap';
import { TopicMasteryRadar } from '@/components/TopicMasteryRadar';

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
  const { supabase, user, isAdmin, uiLang, theme } = useAuth();
  const [tab, setTab] = useState<'submissions' | 'authored'>('submissions');
  const [deletedSubIds, setDeletedSubIds] = useState<Set<string>>(() => new Set());
  const [adminSubNotice, setAdminSubNotice] = useState<string | null>(null);
  const [adminSubErr, setAdminSubErr] = useState<string | null>(null);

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
      .select(PUBLIC_PROFILE_COLUMNS)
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
        .select(PUBLIC_SUBMISSION_COLUMNS)
        .eq('user_id', userProf.id)
        .eq('attempt_number', 1)
        .order('created_at', { ascending: false })
        .limit(1000),
      supabase
        .from('rating_history')
        .select(RATING_HISTORY_COLUMNS)
        .eq('user_id', userProf.id)
        .order('created_at', { ascending: true }),
      supabase
        .from('problems_public')
        .select(AUTHORED_LIST_PROBLEM_COLUMNS)
        .eq('author_id', userProf.id)
        .eq('status', 'published')
        .order('created_at', { ascending: false }),
      supabase
        .from('problems_public')
        .select('id, code, domain, rating, problem_source, is_official, visibility, statements')
        .eq('status', 'published'),
    ]);

    const ratingByProblemId: Record<string, number> = {};
    const catalog: MasteryProblemCatalogItem[] = [];
    for (const r of normalizeProblemRows(catalogRes.data ?? [])) {
      if ((r.visibility ?? 'public') === 'contest_only') continue;
      ratingByProblemId[r.id] = r.rating;
      catalog.push({
        id: r.id,
        code: r.code,
        domain: r.domain,
        rating: r.rating,
        problem_source: r.problem_source ?? 'community',
        titleId: r.statements.id?.title,
        titleEn: r.statements.en?.title,
      });
    }

    return {
      profile: userProf,
      submissions: (subsRes.data ?? []) as PublicSubmission[],
      ratingHistory: (histRes.data ?? []) as RatingHistoryRow[],
      authored: normalizeProblemRows(authRes.data ?? []),
      catalog,
      ratingByProblemId,
    };
  }, [supabase, handle]);

  const visibleSubmissions = useMemo(
    () => (data?.submissions ?? []).filter((s) => !deletedSubIds.has(s.id)),
    [data?.submissions, deletedSubIds]
  );

  const mastery = useMemo(
    () =>
      data
        ? computeTopicMastery(visibleSubmissions, data.ratingByProblemId)
        : computeTopicMastery([]),
    [data, visibleSubmissions]
  );

  const solvedProblemIds = useMemo(
    () => new Set(visibleSubmissions.filter((s) => s.verdict === 'AC').map((s) => s.problem_id)),
    [visibleSubmissions]
  );

  const recommendation = useMemo(() => {
    if (!data?.profile) return null;
    const compRated =
      typeof data.profile.competitive_rated_count === 'number'
        ? data.profile.competitive_rated_count > 0
        : data.profile.rating > 0;
    const casRated = (data.profile.casual_rated_count ?? 0) > 0;
    return recommendSmartTrainerProblem({
      mastery,
      userRating: compRated ? data.profile.rating : 1200,
      userCasualRating: casRated ? (data.profile.casual_elo ?? 1200) : 1200,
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
  const isCompRated =
    typeof u.competitive_rated_count === 'number' ? u.competitive_rated_count > 0 : u.rating > 0;
  const isCasualRated = (u.casual_rated_count ?? 0) > 0;
  const tier = isCompRated ? getRatingTier(u.rating) : null;
  const displaySchool = u.school_name ?? u.school;
  const displayName = u.display_name?.trim() || null;

  return (
    <Container className="space-y-8">
      {/* Broadsheet Editorial Profile Masthead (Zero Box Frame) */}
      <section className="border-b border-line pb-6">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div className="flex items-start gap-4">
            <UserAvatar
              src={u.avatar_url}
              name={displayName}
              handle={u.handle}
              size="lg"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                {displayName ? (
                  <h1 className="font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
                    {displayName}
                  </h1>
                ) : (
                  <h1 className="font-serif text-2xl font-medium italic text-gold sm:text-3xl">
                    @{u.handle}
                  </h1>
                )}
                {displayName && (
                  <span className="mono text-sm font-medium text-gold">@{u.handle}</span>
                )}
                {tier && (
                  <span
                    className="mono text-[10px] font-medium uppercase tracking-[0.12em]"
                    style={{ color: theme === 'dark' ? tier.darkHex : tier.lightHex }}
                  >
                    · {tier.shortLabel}
                  </span>
                )}
              </div>

              {u.bio && (
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">{u.bio}</p>
              )}

              {/* Clean Tracked Metadata Line (Zero Pill Soup) */}
              {(displaySchool || u.province || isOwnProfile) && (
                <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-medium uppercase tracking-[0.1em] text-muted">
                  {displaySchool && (
                    <span className="inline-flex items-center gap-1 text-fg/85">
                      <GraduationCap className="h-3.5 w-3.5 text-subtle" strokeWidth={1.5} />
                      <span>{displaySchool}</span>
                    </span>
                  )}
                  {displaySchool && u.province && <span className="text-subtle">·</span>}
                  {u.province && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-subtle" strokeWidth={1.5} />
                      <span>{formatProvinceLabel(u.province, uiLang)}</span>
                    </span>
                  )}
                  {isOwnProfile && (
                    <>
                      {(displaySchool || u.province) && <span className="text-subtle">·</span>}
                      <Link
                        href="/settings?tab=profile"
                        className="inline-flex items-center gap-1 text-gold transition-colors hover:underline"
                      >
                        <SlidersHorizontal className="h-3 w-3" strokeWidth={1.5} />
                        <span>{t(uiLang, 'customize_profile')}</span>
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Crisp Financial-Ledger Stat Strip */}
          <div className="flex shrink-0 flex-wrap items-center divide-x divide-line border-t border-b border-line py-2 md:border-y-0 md:py-0">
            <div className="pr-4 text-left md:px-4 md:text-right">
              <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-gold/80">
                {pick(uiLang, 'Kompetitif', 'Competitive')}
              </div>
              <div
                className={`mono tabular-nums mt-0.5 text-lg font-medium ${
                  isCompRated ? 'text-gold' : 'text-muted'
                }`}
              >
                {isCompRated ? u.rating : t(uiLang, 'unrated')}
              </div>
            </div>
            <div className="px-4 text-left md:text-right">
              <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">
                Casual Elo
              </div>
              <div className="mono tabular-nums mt-0.5 text-lg font-medium text-fg">
                {isCasualRated ? (u.casual_elo ?? 1200) : '—'}
              </div>
            </div>
            <div className="px-4 text-left md:text-right">
              <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">
                {t(uiLang, 'solved')}
              </div>
              <div className="mono tabular-nums mt-0.5 text-lg font-medium text-ac">
                {solvedCount}
              </div>
            </div>
            <div className="pl-4 text-left md:text-right">
              <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">
                {pick(uiLang, 'Soal', 'Authored')}
              </div>
              <div className="mono tabular-nums mt-0.5 text-lg font-medium text-fg">
                {data.authored.length}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Topic Mastery Radar (Compact 2-Col) + Smart Trainer */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Panel
          title={pick(uiLang, 'PENGUASAAN TOPIK', 'TOPIC MASTERY')}
          className="lg:col-span-8"
        >
          <div className="space-y-3 p-4">
            <p className="text-xs leading-relaxed text-muted">
              {pick(
                uiLang,
                'Penguasaan (0-100) membobot soal selesai berdasarkan tingkat kesulitan dan akurasi percobaan pertama.',
                'Mastery (0-100) weights solved problems by difficulty and first-attempt accuracy.'
              )}
            </p>
            <TopicMasteryRadar mastery={mastery} totalSubmissions={visibleSubmissions.length} />
          </div>
        </Panel>

        {/* Smart Trainer Recommendation Card */}
        <Panel
          title={
            <span className="inline-flex items-center gap-1.5">
              <Target className="h-3.5 w-3.5 text-gold" />
              <span>{pick(uiLang, 'Latih Topik Terlemah', 'Train Weakest Topic')}</span>
            </span>
          }
          className="flex flex-col justify-between lg:col-span-4"
        >
          <div className="flex flex-1 flex-col justify-between space-y-4 p-4">
            {recommendation && recommendation.problem ? (
              <>
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-subtle">
                      {pick(uiLang, 'Fokus Prioritas', 'Priority Focus')}
                    </span>
                    <span className="mono tabular-nums rounded border border-gold/30 bg-gold/10 px-2 py-0.5 text-[11px] font-semibold text-gold">
                      {recommendation.weakestScore}/100
                    </span>
                  </div>

                  <div>
                    <h3 className="font-serif text-base font-bold text-fg">
                      {pillarLabel(recommendation.weakestPillar, uiLang)}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      {recommendation.isMatchedWithin150
                        ? pick(
                            uiLang,
                            `Sesuai rating Anda (Rating ${recommendation.problem.rating})`,
                            `Matched to your rating (Rating ${recommendation.problem.rating})`
                          )
                        : pick(
                            uiLang,
                            `Terdekat di topik ini (Rating ${recommendation.problem.rating})`,
                            `Closest available in topic (Rating ${recommendation.problem.rating})`
                          )}
                    </p>
                  </div>

                  <div className="rounded-md border border-line bg-panel-alt/60 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="mono flex items-center gap-1.5 text-xs font-bold text-gold">
                        {(recommendation.problem.problem_source ?? 'community') === 'official' && (
                          <ShieldCheck className="h-3.5 w-3.5 text-ac" />
                        )}
                        <span>{recommendation.problem.code}</span>
                      </div>
                      <span className="mono tabular-nums text-[11px] text-muted">
                        Rating {recommendation.problem.rating}
                      </span>
                    </div>
                    <div className="mt-1 font-serif text-xs font-bold leading-snug text-fg">
                      {(uiLang === 'id'
                        ? recommendation.problem.titleId || recommendation.problem.titleEn
                        : recommendation.problem.titleEn || recommendation.problem.titleId) ||
                        recommendation.problem.code}
                    </div>
                  </div>
                </div>

                <Link
                  href={`/problems/${recommendation.problem.code}`}
                  className="btn min-h-[44px] w-full text-xs"
                >
                  <span>
                    {pick(uiLang, 'Kerjakan Soal Rekomendasi', 'Launch Recommended Problem')}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
                <CheckCircle2 className="h-6 w-6 text-ac" />
                <h3 className="mt-2 font-serif text-sm font-bold text-fg">
                  {data.catalog.length === 0
                    ? pick(uiLang, 'Belum ada soal terbit.', 'No published problems yet.')
                    : pick(
                        uiLang,
                        'Semua soal terbit sudah selesai.',
                        'All published problems solved.'
                      )}
                </h3>
                <Link href="/problems" className="btn-ghost mt-3 text-xs">
                  {t(uiLang, 'browse_problems')}
                </Link>
              </div>
            )}
          </div>
        </Panel>
      </div>

      {/* Rating History + Activity Heatmap */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Panel title={pick(uiLang, 'Riwayat Rating', 'Rating History')} className="lg:col-span-7">
          <div className="pt-3">
            <RatingHistoryChart
              submissions={visibleSubmissions}
              contestHistory={data.ratingHistory}
              currentCompetitiveRating={u.rating}
              peakCompetitiveRating={u.max_rating}
              competitiveRatedCount={u.competitive_rated_count ?? 0}
              currentCasualElo={u.casual_elo ?? 1200}
              casualRatedCount={u.casual_rated_count ?? 0}
              isOwnProfile={isOwnProfile}
              targetHandle={u.handle}
            />
          </div>
        </Panel>

        <Panel title={pick(uiLang, 'Aktivitas (26 Minggu)', 'Activity (26 Weeks)')} className="lg:col-span-5">
          <div className="p-4">
            <ActivityHeatmap dates={visibleSubmissions.map((s) => s.created_at)} />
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
            {t(uiLang, 'nav_submissions')} ({visibleSubmissions.length})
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
          <div>
            {adminSubErr && (
              <div className="p-3">
                <ErrorNote message={adminSubErr} />
              </div>
            )}
            {adminSubNotice && (
              <div className="mx-3 mt-3 border-l-2 border-ac bg-ac/10 px-3 py-2 text-xs text-ac">
                {adminSubNotice}
              </div>
            )}
            {visibleSubmissions.length === 0 ? (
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
                      {isAdmin && <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSubmissions.slice(0, 100).map((s) => (
                      <tr key={s.id}>
                        <td className="whitespace-nowrap text-xs text-muted">
                          {formatDateTime(s.created_at, uiLang)}
                        </td>
                        <td className="mono text-xs font-semibold">
                          <Link href={`/problems/${s.problem_code}`} className="text-fg hover:text-gold hover:underline">
                            {s.problem_code}
                          </Link>
                        </td>
                        <td>
                          {typeof s.correct_count === 'number' &&
                          typeof s.total_count === 'number' &&
                          s.total_count > 0 ? (
                            <SubmissionStatusBadge
                              verdict={s.verdict}
                              status={
                                s.status ??
                                (s.correct_count === s.total_count
                                  ? 'solved'
                                  : s.correct_count > 0
                                    ? 'partial'
                                    : 'incorrect')
                              }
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
                        {isAdmin && (
                          <td className="whitespace-nowrap text-right">
                            <AdminDeleteSubmissionControl
                              supabase={supabase}
                              submissionId={s.id}
                              uiLang={uiLang}
                              onDeleted={(id) => {
                                setDeletedSubIds((prev) => new Set(prev).add(id));
                                setAdminSubErr(null);
                                setAdminSubNotice(
                                  pick(
                                    uiLang,
                                    'Pengumpulan berhasil dihapus oleh admin.',
                                    'Submission deleted by admin.'
                                  )
                                );
                                reload();
                              }}
                              onError={setAdminSubErr}
                            />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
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
                      <Link href={`/problems/${p.code}`} className="text-fg hover:text-gold hover:underline">
                        {p.code}
                      </Link>
                    </td>
                    <td className="font-medium text-fg">
                      {resolveProblemTitle(p, uiLang, p.code)}
                    </td>
                    <td className="text-xs text-muted">
                      {archiveFormatLabel(p.format, p.question_format, uiLang)}
                    </td>
                    <td className="mono tabular-nums text-right text-xs font-semibold">{p.rating}</td>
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
