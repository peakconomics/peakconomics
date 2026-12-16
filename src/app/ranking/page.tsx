'use client';

import React, { useMemo, useState } from 'react';
import { Building2, MapPin, ShieldCheck, Sparkles, User, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { LEADERBOARD_MIN_COMPETITIVE_RATED } from '@/lib/elo';
import { pick, t } from '@/lib/i18n/dictionary';
import { formatProvinceLabel, INDONESIA_PROVINCES } from '@/lib/indonesia-provinces';
import { useLoad } from '@/lib/useLoad';
import type { ProvinceLeaderboardRow, PublicProfile, SchoolLeaderboardRow } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { ProfileAffiliationModal } from '@/components/ProfileAffiliationModal';

type RankingTab = 'individual' | 'schools' | 'provinces' | 'casual';

function isQualifiedCompetitive(p: PublicProfile): boolean {
  if (typeof p.competitive_rated_count === 'number') {
    return p.competitive_rated_count >= LEADERBOARD_MIN_COMPETITIVE_RATED;
  }
  return p.rating > 0;
}

function computeClientFallbacks(profiles: PublicProfile[], filterProvince: string) {
  const qualified = profiles.filter(isQualifiedCompetitive);

  const byProv = new Map<string, PublicProfile[]>();
  for (const p of qualified) {
    const prov = p.province?.trim();
    if (!prov) continue;
    const arr = byProv.get(prov) ?? [];
    arr.push(p);
    byProv.set(prov, arr);
  }
  const provinces: ProvinceLeaderboardRow[] = [...byProv.entries()]
    .map(([province, members]) => {
      const sorted = [...members].sort((a, b) => b.rating - a.rating || a.handle.localeCompare(b.handle));
      const top5 = sorted.slice(0, 5);
      const top5Sum = top5.reduce((s, m) => s + m.rating, 0);
      const top5Avg = Math.round(top5Sum / top5.length);
      const composite = Math.round((top5Sum + Math.max(0, 5 - sorted.length) * 1000) / 5);
      const schools = new Set(
        sorted
          .map((m) => (m.school_name ?? m.school ?? '').trim().replace(/\s+/g, ' ').toLowerCase())
          .filter(Boolean)
      );
      return {
        province,
        active_members: sorted.length,
        school_count: schools.size,
        top5_avg_rating: top5Avg,
        composite_score: composite,
        top_member_handle: sorted[0]?.handle ?? null,
        top_member_rating: sorted[0]?.rating ?? null,
      };
    })
    .sort((a, b) => b.composite_score - a.composite_score || b.top5_avg_rating - a.top5_avg_rating || b.active_members - a.active_members);

  const bySchool = new Map<string, PublicProfile[]>();
  for (const p of qualified) {
    if (filterProvince && p.province !== filterProvince) continue;
    const raw = (p.school_name ?? p.school ?? '').trim().replace(/\s+/g, ' ');
    if (!raw) continue;
    const norm = raw.toLowerCase();
    const arr = bySchool.get(norm) ?? [];
    arr.push(p);
    bySchool.set(norm, arr);
  }
  const schools: SchoolLeaderboardRow[] = [...bySchool.entries()]
    .map(([norm, members]) => {
      const sorted = [...members].sort((a, b) => b.rating - a.rating || a.handle.localeCompare(b.handle));
      const top5 = sorted.slice(0, 5);
      const top5Sum = top5.reduce((s, m) => s + m.rating, 0);
      const top5Avg = Math.round(top5Sum / top5.length);
      const composite = Math.round((top5Sum + Math.max(0, 5 - sorted.length) * 1000) / 5);
      const displaySchool = (sorted[0]?.school_name ?? sorted[0]?.school ?? norm).trim();
      return {
        school_name: displaySchool,
        school_name_normalized: norm,
        province: sorted.find((m) => m.province)?.province ?? null,
        active_members: sorted.length,
        top5_avg_rating: top5Avg,
        composite_score: composite,
        top_member_handle: sorted[0]?.handle ?? null,
        top_member_rating: sorted[0]?.rating ?? null,
      };
    })
    .sort((a, b) => b.composite_score - a.composite_score || b.top5_avg_rating - a.top5_avg_rating || b.active_members - a.active_members);

  return { provinces, schools };
}

export default function RankingPage() {
  const { supabase, status, profile, uiLang } = useAuth();
  const [tab, setTab] = useState<RankingTab>('individual');
  const [provinceFilter, setProvinceFilter] = useState('');
  const [schoolQuery, setSchoolQuery] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [promptDismissed, setPromptDismissed] = useState(false);

  const { data, loading, error, reload } = useLoad<{
    individuals: PublicProfile[];
    casualIndividuals: PublicProfile[];
    schools: SchoolLeaderboardRow[];
    provinces: ProvinceLeaderboardRow[];
  }>(async () => {
    if (!supabase) return { individuals: [], casualIndividuals: [], schools: [], provinces: [] };

    const [allRes, schRes, provRes] = await Promise.all([
      supabase
        .from('public_profiles')
        .select('*')
        .order('rating', { ascending: false })
        .limit(300),
      supabase.rpc('get_school_leaderboard', {
        filter_province: provinceFilter || null,
      }),
      supabase.rpc('get_province_leaderboard'),
    ]);

    if (allRes.error) throw new Error(allRes.error.message);
    const allProfiles = (allRes.data ?? []) as PublicProfile[];

    const hasDualCols = allProfiles.some((p) => typeof p.competitive_rated_count === 'number');
    const individuals = allProfiles
      .filter((p) =>
        hasDualCols ? (p.competitive_rated_count ?? 0) > 0 : p.rating > 0
      )
      .sort((a, b) => b.rating - a.rating || b.max_rating - a.max_rating);

    const casualIndividuals = allProfiles
      .filter((p) => (p.casual_rated_count ?? 0) > 0)
      .sort((a, b) => (b.casual_elo ?? 1200) - (a.casual_elo ?? 1200));

    const fallback = schRes.error || provRes.error ? computeClientFallbacks(allProfiles, provinceFilter) : null;

    return {
      individuals,
      casualIndividuals,
      schools: schRes.error ? (fallback?.schools ?? []) : ((schRes.data ?? []) as SchoolLeaderboardRow[]),
      provinces: provRes.error ? (fallback?.provinces ?? []) : ((provRes.data ?? []) as ProvinceLeaderboardRow[]),
    };
  }, [supabase, provinceFilter]);

  const filteredIndividuals = useMemo(() => {
    const list = data?.individuals ?? [];
    if (!provinceFilter) return list;
    return list.filter((u) => u.province === provinceFilter);
  }, [data?.individuals, provinceFilter]);

  const filteredCasual = useMemo(() => {
    const list = data?.casualIndividuals ?? [];
    if (!provinceFilter) return list;
    return list.filter((u) => u.province === provinceFilter);
  }, [data?.casualIndividuals, provinceFilter]);

  const filteredSchools = useMemo(() => {
    const list = data?.schools ?? [];
    const q = schoolQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.school_name.toLowerCase().includes(q) ||
        (s.province ?? '').toLowerCase().includes(q) ||
        (s.top_member_handle ?? '').toLowerCase().includes(q)
    );
  }, [data?.schools, schoolQuery]);

  const missingAffiliation =
    status === 'authed' &&
    profile &&
    !promptDismissed &&
    (!profile.province || !(profile.school_name ?? profile.school));

  const isCompetitiveTab = tab !== 'casual';

  return (
    <Container className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-xl font-bold text-fg">{t(uiLang, 'nav_ranking')}</h1>
          <p className="mt-0.5 text-xs text-muted">
            {isCompetitiveTab
              ? pick(
                  uiLang,
                  'Jalur Kompetitif — dihitung dari Kontes Resmi & percobaan pertama Soal Resmi.',
                  'Competitive Track — earned from Formal Contests & 1st-attempt Official Problems.'
                )
              : pick(
                  uiLang,
                  'Jalur Casual Elo — dihitung dari percobaan pertama Soal Komunitas terbit (PKC).',
                  'Casual Elo Track — earned from 1st-attempt published Community Problems (PKC).'
                )}
          </p>
        </div>

        {/* Track & View Segmented Switcher */}
        <div
          className="inline-flex flex-wrap rounded-md border border-line bg-panel p-0.5 text-xs font-medium"
          role="tablist"
          aria-label="Leaderboard views"
        >
          {(
            [
              ['individual', User, pick(uiLang, 'Kompetitif', 'Competitive')],
              ['schools', Building2, pick(uiLang, 'Sekolah', 'Schools')],
              ['provinces', MapPin, pick(uiLang, 'Provinsi', 'Provinces')],
              ['casual', Sparkles, 'Casual Elo'],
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
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 transition-colors ${
                  active
                    ? id === 'casual'
                      ? 'bg-panel-alt font-semibold text-fg ring-1 ring-line-strong'
                      : 'bg-olive font-semibold text-[#F3F1EA]'
                    : 'text-muted hover:text-fg'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active && id !== 'casual' ? 'text-gold' : ''}`} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Dismissible Affiliation Prompt */}
      {missingAffiliation && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-gold/30 bg-gold/5 px-4 py-2.5 text-xs">
          <p className="text-fg">
            {pick(
              uiLang,
              'Tambahkan provinsi dan nama sekolah Anda agar skor Kompetitif Anda ikut dihitung pada Peringkat Sekolah & Provinsi.',
              'Add your province and school name so your Competitive Rating counts toward School & Province Leaderboards.'
            )}
          </p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setEditOpen(true)} className="btn py-1 text-xs">
              {pick(uiLang, 'Atur Afiliasi', 'Set Affiliation')}
            </button>
            <button
              type="button"
              onClick={() => setPromptDismissed(true)}
              aria-label="Dismiss"
              className="text-muted hover:text-fg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Filter Controls */}
      {(tab === 'individual' || tab === 'schools' || tab === 'casual') && (
        <div className="card p-3">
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
          {loading ? (
            <Loading />
          ) : filteredIndividuals.length === 0 ? (
            <EmptyState>
              {provinceFilter
                ? pick(uiLang, 'Belum ada peserta berating kompetitif di provinsi ini.', 'No competitively rated users in this province yet.')
                : t(uiLang, 'no_rated')}
            </EmptyState>
          ) : (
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
                  {filteredIndividuals.map((u, idx) => {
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
          )}
        </Panel>
      )}

      {/* CASUAL ELO TAB */}
      {tab === 'casual' && (
        <Panel
          title={
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-muted" />
              <span>{pick(uiLang, 'Peringkat Casual Elo', 'Casual Elo Standings')}</span>
            </span>
          }
          right={
            <span className="text-[11px] text-subtle">
              {pick(uiLang, 'Soal Komunitas Terbit (PKC)', 'Published Community Problems (PKC)')}
            </span>
          }
        >
          {loading ? (
            <Loading />
          ) : filteredCasual.length === 0 ? (
            <EmptyState>
              {pick(
                uiLang,
                'Belum ada peserta dengan Casual Elo. Kerjakan Soal Komunitas untuk mulai membangun Casual Elo.',
                'No users with Casual Elo yet. Solve published Community Problems to start building Casual Elo.'
              )}
            </EmptyState>
          ) : (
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
                  {filteredCasual.map((u, idx) => {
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
          {loading ? (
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
          {loading ? (
            <Loading />
          ) : !data || data.provinces.length === 0 ? (
            <EmptyState>
              {pick(
                uiLang,
                'Belum ada provinsi yang memenuhi syarat (minimal 5 percobaan pertama Soal Resmi atau 1 Kontes Resmi per peserta).',
                'No qualifying provinces yet (students require at least 5 rated Official problems or 1 Formal Contest).'
              )}
            </EmptyState>
          ) : (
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
                  {data.provinces.map((p, idx) => (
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
        onSaved={() => reload()}
      />
    </Container>
  );
}
