'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, MapPin, Scale, ShieldCheck, User, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchWithSWR, invalidateCachePrefix } from '@/lib/client-cache';
import { pick, t } from '@/lib/i18n/dictionary';
import { formatProvinceLabel, INDONESIA_PROVINCES } from '@/lib/indonesia-provinces';
import type { ProvinceLeaderboardRow, PublicProfile, SchoolLeaderboardRow } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { ProfileAffiliationModal } from '@/components/ProfileAffiliationModal';

type RankingTab = 'individual' | 'schools' | 'provinces' | 'casual';
type ApiRankingTab = 'competitive' | 'casual' | 'schools' | 'provinces';

interface RankingApiPageResponse<T> {
  tab: ApiRankingTab;
  province: string;
  page: number;
  pageSize: number;
  hasMore: boolean;
  items: T[];
}

function toApiTab(tab: RankingTab): ApiRankingTab {
  return tab === 'individual' ? 'competitive' : tab;
}

export default function RankingPage() {
  const { status, profile, uiLang } = useAuth();
  const [tab, setTab] = useState<RankingTab>('individual');
  const [provinceFilter, setProvinceFilter] = useState('');
  const [schoolQuery, setSchoolQuery] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [promptDismissed, setPromptDismissed] = useState(false);

  const [individuals, setIndividuals] = useState<PublicProfile[]>([]);
  const [casualIndividuals, setCasualIndividuals] = useState<PublicProfile[]>([]);
  const [schools, setSchools] = useState<SchoolLeaderboardRow[]>([]);
  const [provinces, setProvinces] = useState<ProvinceLeaderboardRow[]>([]);

  const [pageByTab, setPageByTab] = useState<Record<RankingTab, number>>({
    individual: 0,
    casual: 0,
    schools: 0,
    provinces: 0,
  });
  const [hasMoreByTab, setHasMoreByTab] = useState<Record<RankingTab, boolean>>({
    individual: false,
    casual: false,
    schools: false,
    provinces: false,
  });
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const loadRankingsPage = useCallback(
    async (targetTab: RankingTab, prov: string, page: number, append: boolean) => {
      const apiTab = toApiTab(targetTab);
      const effectiveProv = targetTab === 'provinces' ? '' : prov;
      const cacheKey = `rankings:${apiTab}:${effectiveProv || 'all'}:p${page}`;

      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const applyRows = (res: RankingApiPageResponse<unknown>) => {
          setPageByTab((prev) => ({ ...prev, [targetTab]: page }));
          setHasMoreByTab((prev) => ({ ...prev, [targetTab]: Boolean(res.hasMore) }));

          if (targetTab === 'individual') {
            const rows = (res.items ?? []) as PublicProfile[];
            setIndividuals((prev) => {
              if (!append) return rows;
              const seen = new Set(prev.map((x) => x.id));
              return [...prev, ...rows.filter((x) => !seen.has(x.id))];
            });
          } else if (targetTab === 'casual') {
            const rows = (res.items ?? []) as PublicProfile[];
            setCasualIndividuals((prev) => {
              if (!append) return rows;
              const seen = new Set(prev.map((x) => x.id));
              return [...prev, ...rows.filter((x) => !seen.has(x.id))];
            });
          } else if (targetTab === 'schools') {
            const rows = (res.items ?? []) as SchoolLeaderboardRow[];
            setSchools((prev) => {
              if (!append) return rows;
              const seen = new Set(prev.map((x) => x.school_name_normalized));
              return [...prev, ...rows.filter((x) => !seen.has(x.school_name_normalized))];
            });
          } else {
            const rows = (res.items ?? []) as ProvinceLeaderboardRow[];
            setProvinces((prev) => {
              if (!append) return rows;
              const seen = new Set(prev.map((x) => x.province));
              return [...prev, ...rows.filter((x) => !seen.has(x.province))];
            });
          }
        };

        const { data: pagePayload } = await fetchWithSWR<RankingApiPageResponse<unknown>>(
          cacheKey,
          async () => {
            const params = new URLSearchParams({
              tab: apiTab,
              page: String(page),
            });
            if (effectiveProv) params.set('province', effectiveProv);
            const resp = await fetch(`/api/rankings?${params.toString()}`);
            const json = (await resp.json()) as RankingApiPageResponse<unknown> & { error?: string };
            if (!resp.ok) throw new Error(json.error || 'Failed to load rankings.');
            return json;
          },
          {
            ttlMs: 300_000,
            onUpdate: (fresh) => {
              if (!append) applyRows(fresh);
            },
          }
        );

        applyRows(pagePayload);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load rankings.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadRankingsPage(tab, provinceFilter, 0, false);
  }, [tab, provinceFilter, reloadNonce, loadRankingsPage]);

  const filteredSchools = useMemo(() => {
    const q = schoolQuery.trim().toLowerCase();
    if (!q) return schools;
    return schools.filter(
      (s) =>
        s.school_name.toLowerCase().includes(q) ||
        (s.province ?? '').toLowerCase().includes(q) ||
        (s.top_member_handle ?? '').toLowerCase().includes(q)
    );
  }, [schools, schoolQuery]);

  const missingAffiliation =
    status === 'authed' &&
    profile &&
    !promptDismissed &&
    (!profile.province || !(profile.school_name ?? profile.school));

  const isCompetitiveTab = tab !== 'casual';

  const renderLoadMore = (targetTab: RankingTab) => {
    if (!hasMoreByTab[targetTab]) return null;
    return (
      <div className="mt-4 flex justify-center border-t border-line pt-4">
        <button
          type="button"
          disabled={loadingMore}
          onClick={() =>
            void loadRankingsPage(targetTab, provinceFilter, (pageByTab[targetTab] ?? 0) + 1, true)
          }
          className="btn-ghost min-h-[44px] px-5 text-xs"
        >
          {loadingMore
            ? pick(uiLang, 'Memuat...', 'Loading...')
            : pick(uiLang, 'Muat Lebih Banyak', 'Load More')}
        </button>
      </div>
    );
  };

  return (
    <Container className="space-y-6">
      <div className="border-b border-line pb-4">
        <p className="eyebrow">{pick(uiLang, 'Klasemen Nasional', 'National Standings')}</p>
        <h1 className="mt-1 font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
          {t(uiLang, 'nav_ranking')}
        </h1>
        <p className="mt-1.5 text-xs text-muted">
          {isCompetitiveTab
            ? pick(
                uiLang,
                'Jalur Kompetitif — dihitung dari Kontes Resmi dan percobaan pertama Soal Resmi.',
                'Competitive Track — earned from Formal Contests and 1st-attempt Official Problems.'
              )
            : pick(
                uiLang,
                'Jalur Casual Elo — dihitung dari percobaan pertama Soal Komunitas terbit (PKC).',
                'Casual Elo Track — earned from 1st-attempt published Community Problems (PKC).'
              )}
        </p>
      </div>

      {/* Crisp Editorial Underline Tabs */}
      <div
        className="flex flex-wrap items-center gap-6 border-b border-line"
        role="tablist"
        aria-label="Leaderboard views"
      >
        {(
          [
            ['individual', User, pick(uiLang, 'Kompetitif', 'Competitive')],
            ['schools', Building2, pick(uiLang, 'Sekolah', 'Schools')],
            ['provinces', MapPin, pick(uiLang, 'Provinsi', 'Provinces')],
            ['casual', Scale, 'Casual Elo'],
          ] as const
        ).map(([id, Icon, label]) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-sm font-medium transition-colors ${
                active
                  ? 'border-gold text-fg'
                  : 'border-transparent text-muted hover:text-fg'
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? 'text-gold' : ''}`} strokeWidth={1.5} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* Dismissible Affiliation Prompt */}
      {missingAffiliation && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-gold bg-gold/5 px-4 py-2.5 text-xs">
          <p className="text-fg">
            {pick(
              uiLang,
              'Tambahkan provinsi dan nama sekolah Anda agar skor Kompetitif Anda ikut dihitung pada Peringkat Sekolah & Provinsi.',
              'Add your province and school name so your Competitive Rating counts toward School & Province Leaderboards.'
            )}
          </p>
          <div className="flex items-center gap-2.5">
            <button type="button" onClick={() => setEditOpen(true)} className="btn-gold py-1">
              {pick(uiLang, 'Atur Afiliasi', 'Set Affiliation')}
            </button>
            <button
              type="button"
              onClick={() => setPromptDismissed(true)}
              aria-label="Dismiss"
              className="text-muted hover:text-fg"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      )}

      {/* Flat Hairline Filter Controls */}
      {(tab === 'individual' || tab === 'schools' || tab === 'casual') && (
        <div className="border-b border-line pb-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <select
              value={provinceFilter}
              onChange={(e) => setProvinceFilter(e.target.value)}
              aria-label={pick(uiLang, 'Filter Provinsi', 'Filter by Province')}
              className={`input ${tab === 'schools' ? 'sm:col-span-5' : 'sm:col-span-4'}`}
            >
              <option value="">
                {pick(uiLang, 'Semua Provinsi', 'All Provinces')}
              </option>
              {INDONESIA_PROVINCES.map((p) => (
                <option key={p.value} value={p.value}>
                  {uiLang === 'id' ? p.labelId : p.labelEn}
                </option>
              ))}
            </select>

            {tab === 'schools' && (
              <input
                type="text"
                value={schoolQuery}
                onChange={(e) => setSchoolQuery(e.target.value)}
                placeholder={pick(uiLang, 'Cari nama sekolah…', 'Search school name…')}
                className="input sm:col-span-5"
              />
            )}

            {(provinceFilter || schoolQuery) && (
              <button
                type="button"
                onClick={() => {
                  setProvinceFilter('');
                  setSchoolQuery('');
                }}
                className="btn-ghost text-xs sm:col-span-2"
              >
                {pick(uiLang, 'Reset', 'Reset')}
              </button>
            )}
          </div>
        </div>
      )}

      {error && <ErrorNote message={error} />}

      {/* COMPETITIVE INDIVIDUAL TAB */}
      {tab === 'individual' && (
        <Panel
          title={
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-gold" />
              <span>{pick(uiLang, 'Peringkat Individu Kompetitif', 'Competitive Individual Standings')}</span>
            </span>
          }
        >
          {loading && individuals.length === 0 ? (
            <Loading />
          ) : individuals.length === 0 ? (
            <EmptyState>
              {provinceFilter
                ? pick(uiLang, 'Belum ada peserta berating kompetitif di provinsi ini.', 'No competitively rated users in this province yet.')
                : t(uiLang, 'no_rated')}
            </EmptyState>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="w-12">#</th>
                      <th>{t(uiLang, 'col_user')}</th>
                      <th>{pick(uiLang, 'Sekolah & Provinsi', 'School & Province')}</th>
                      <th className="text-right">{pick(uiLang, 'Berating', 'Rated')}</th>
                      <th className="text-right">{t(uiLang, 'col_rating')}</th>
                      <th className="text-right">{t(uiLang, 'col_max')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {individuals.map((u, idx) => {
                      const schoolLabel = u.school_name ?? u.school;
                      return (
                        <tr key={u.id}>
                          <td
                            className={`mono tabular-nums text-xs ${
                              idx < 3 ? 'font-bold text-gold' : 'text-subtle'
                            }`}
                          >
                            {idx + 1}
                          </td>
                          <td>
                            <HandleBadge handle={u.handle} rating={u.rating} showTier />
                          </td>
                          <td className="text-xs text-muted">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className={schoolLabel ? 'text-fg/90' : ''}>{schoolLabel || '—'}</span>
                              {u.province && (
                                <span className="rounded border border-line bg-panel-alt px-1.5 py-0.5 text-[11px] text-muted">
                                  {formatProvinceLabel(u.province, uiLang)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="mono tabular-nums text-right text-xs text-muted">
                            {u.competitive_rated_count ?? '—'}
                          </td>
                          <td className="mono tabular-nums text-right text-xs font-bold text-gold">
                            {u.rating}
                          </td>
                          <td className="mono tabular-nums text-right text-xs text-muted">
                            {u.max_rating}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {renderLoadMore('individual')}
            </>
          )}
        </Panel>
      )}

      {/* CASUAL ELO TAB */}
      {tab === 'casual' && (
        <Panel
          title={
            <span className="inline-flex items-center gap-1.5">
              <Scale className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} />
              <span>{pick(uiLang, 'Peringkat Casual Elo', 'Casual Elo Standings')}</span>
            </span>
          }
          right={
            <span className="text-[11px] text-subtle">
              {pick(uiLang, 'Soal Komunitas Terbit (PKC)', 'Published Community Problems (PKC)')}
            </span>
          }
        >
          {loading && casualIndividuals.length === 0 ? (
            <Loading />
          ) : casualIndividuals.length === 0 ? (
            <EmptyState>
              {pick(
                uiLang,
                'Belum ada peserta dengan Casual Elo. Kerjakan Soal Komunitas untuk mulai membangun Casual Elo.',
                'No users with Casual Elo yet. Solve published Community Problems to start building Casual Elo.'
              )}
            </EmptyState>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="w-12">#</th>
                      <th>{t(uiLang, 'col_user')}</th>
                      <th>{pick(uiLang, 'Sekolah & Provinsi', 'School & Province')}</th>
                      <th className="text-right">{pick(uiLang, 'Aktivitas', 'Matches/Solved')}</th>
                      <th className="text-right">Casual Elo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {casualIndividuals.map((u, idx) => {
                      const schoolLabel = u.school_name ?? u.school;
                      return (
                        <tr key={u.id}>
                          <td className="mono tabular-nums text-xs text-subtle">{idx + 1}</td>
                          <td>
                            <HandleBadge handle={u.handle} rating={u.rating} />
                          </td>
                          <td className="text-xs text-muted">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className={schoolLabel ? 'text-fg/90' : ''}>{schoolLabel || '—'}</span>
                              {u.province && (
                                <span className="rounded border border-line bg-panel-alt px-1.5 py-0.5 text-[11px] text-muted">
                                  {formatProvinceLabel(u.province, uiLang)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="mono tabular-nums text-right text-xs text-muted">
                            {u.casual_rated_count ?? 0}
                          </td>
                          <td className="mono tabular-nums text-right text-xs font-bold text-fg">
                            {u.casual_elo ?? 1200}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {renderLoadMore('casual')}
            </>
          )}
        </Panel>
      )}

      {/* SCHOOLS TAB */}
      {tab === 'schools' && (
        <Panel
          title={pick(uiLang, 'Peringkat Sekolah', 'School Leaderboard')}
          right={
            <span className="text-[11px] text-subtle">
              {pick(uiLang, 'Skor Tim Top-5 · Syarat ≥5 Soal Resmi / 1 Kontes', 'Top-5 Team Composite · ≥5 Official / 1 Contest')}
            </span>
          }
        >
          {loading && schools.length === 0 ? (
            <Loading />
          ) : filteredSchools.length === 0 ? (
            <EmptyState>
              {pick(
                uiLang,
                'Belum ada sekolah yang memenuhi syarat (minimal 5 percobaan pertama Soal Resmi atau 1 Kontes Resmi per anggota).',
                'No qualifying schools yet (members require at least 5 rated Official problems or 1 Formal Contest).'
              )}
            </EmptyState>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="w-12">#</th>
                      <th>{t(uiLang, 'col_school')}</th>
                      <th>{pick(uiLang, 'Provinsi', 'Province')}</th>
                      <th className="text-right">{pick(uiLang, 'Memenuhi Syarat', 'Qualified')}</th>
                      <th className="text-right">{pick(uiLang, 'Rata-rata Top-5', 'Top-5 Avg')}</th>
                      <th className="text-right">{pick(uiLang, 'Skor Tim', 'Team Score')}</th>
                      <th>{pick(uiLang, 'Peraih Tertinggi', 'Top Performer')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSchools.map((s, idx) => (
                      <tr key={s.school_name_normalized}>
                        <td className={`mono tabular-nums text-xs ${idx < 3 ? 'font-bold text-gold' : 'text-subtle'}`}>
                          {idx + 1}
                        </td>
                        <td className="font-medium text-fg">{s.school_name}</td>
                        <td className="whitespace-nowrap text-xs text-muted">
                          {formatProvinceLabel(s.province, uiLang)}
                        </td>
                        <td className="mono tabular-nums text-right text-xs text-muted">
                          {s.active_members}
                        </td>
                        <td className="mono tabular-nums text-right text-xs text-fg">
                          {s.top5_avg_rating}
                        </td>
                        <td className="mono tabular-nums text-right text-xs font-bold text-gold">
                          {s.composite_score}
                        </td>
                        <td>
                          <HandleBadge
                            handle={s.top_member_handle}
                            rating={s.top_member_rating ?? 0}
                            showRating
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!schoolQuery.trim() && renderLoadMore('schools')}
            </>
          )}
        </Panel>
      )}

      {/* PROVINCES TAB */}
      {tab === 'provinces' && (
        <Panel
          title={pick(uiLang, 'Peringkat Provinsi', 'Province Leaderboard')}
          right={
            <span className="text-[11px] text-subtle">
              {pick(uiLang, 'Skor Tim Top-5 · Syarat ≥5 Soal Resmi / 1 Kontes', 'Top-5 Team Composite · ≥5 Official / 1 Contest')}
            </span>
          }
        >
          {loading && provinces.length === 0 ? (
            <Loading />
          ) : provinces.length === 0 ? (
            <EmptyState>
              {pick(
                uiLang,
                'Belum ada provinsi yang memenuhi syarat (minimal 5 percobaan pertama Soal Resmi atau 1 Kontes Resmi per peserta).',
                'No qualifying provinces yet (students require at least 5 rated Official problems or 1 Formal Contest).'
              )}
            </EmptyState>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="w-12">#</th>
                      <th>{pick(uiLang, 'Provinsi', 'Province')}</th>
                      <th className="text-right">{pick(uiLang, 'Pelajar Aktif', 'Qualified')}</th>
                      <th className="text-right">{pick(uiLang, 'Sekolah', 'Schools')}</th>
                      <th className="text-right">{pick(uiLang, 'Rata-rata Top-5', 'Top-5 Avg')}</th>
                      <th className="text-right">{pick(uiLang, 'Skor Tim', 'Team Score')}</th>
                      <th>{pick(uiLang, 'Peraih Tertinggi', 'Top Performer')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {provinces.map((p, idx) => (
                      <tr key={p.province}>
                        <td className={`mono tabular-nums text-xs ${idx < 3 ? 'font-bold text-gold' : 'text-subtle'}`}>
                          {idx + 1}
                        </td>
                        <td className="font-medium text-fg">
                          {formatProvinceLabel(p.province, uiLang)}
                        </td>
                        <td className="mono tabular-nums text-right text-xs text-muted">
                          {p.active_members}
                        </td>
                        <td className="mono tabular-nums text-right text-xs text-muted">
                          {p.school_count}
                        </td>
                        <td className="mono tabular-nums text-right text-xs text-fg">
                          {p.top5_avg_rating}
                        </td>
                        <td className="mono tabular-nums text-right text-xs font-bold text-gold">
                          {p.composite_score}
                        </td>
                        <td>
                          <HandleBadge
                            handle={p.top_member_handle}
                            rating={p.top_member_rating ?? 0}
                            showRating
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {renderLoadMore('provinces')}
            </>
          )}
        </Panel>
      )}

      {(tab === 'schools' || tab === 'provinces') && (
        <p className="text-xs leading-relaxed text-muted">
          {pick(
            uiLang,
            'Kualifikasi anti-manipulasi: Hanya pengguna dengan minimal 5 percobaan pertama Soal Resmi atau ≥1 Kontes Resmi yang dihitung. Skor Tim mengambil 5 anggota Kompetitif teratas (slot kosong hingga 5 siswa diisi baseline 1000), dan perubahan sekolah/provinsi memiliki masa jeda 30 hari.',
            'Anti-hijacking qualification: Only users with at least 5 rated Official problems or ≥1 Formal Contest count toward regional leaderboards. Team Score averages the top 5 Competitive members (unfilled slots below 5 use a 1000 baseline), and school/province changes carry a 30-day cooldown.'
          )}
        </p>
      )}

      <ProfileAffiliationModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={() => {
          invalidateCachePrefix('rankings:');
          invalidateCachePrefix('user:');
          setReloadNonce((n) => n + 1);
        }}
      />
    </Container>
  );
}
