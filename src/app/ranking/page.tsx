'use client';

import React, { useMemo, useState } from 'react';
import { Building2, MapPin, User, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, t } from '@/lib/i18n/dictionary';
import { formatProvinceLabel, INDONESIA_PROVINCES } from '@/lib/indonesia-provinces';
import { useLoad } from '@/lib/useLoad';
import type { ProvinceLeaderboardRow, PublicProfile, SchoolLeaderboardRow } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { ProfileAffiliationModal } from '@/components/ProfileAffiliationModal';

type RankingTab = 'individual' | 'schools' | 'provinces';

function computeClientFallbacks(profiles: PublicProfile[], filterProvince: string) {
  const rated = profiles.filter((p) => p.rating > 0);

  // Province aggregation
  const byProv = new Map<string, PublicProfile[]>();
  for (const p of rated) {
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

  // School aggregation
  const bySchool = new Map<string, PublicProfile[]>();
  for (const p of rated) {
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
    schools: SchoolLeaderboardRow[];
    provinces: ProvinceLeaderboardRow[];
  }>(async () => {
    if (!supabase) return { individuals: [], schools: [], provinces: [] };

    const [indRes, schRes, provRes] = await Promise.all([
      supabase
        .from('public_profiles')
        .select('*')
        .gt('rating', 0)
        .order('rating', { ascending: false })
        .limit(200),
      supabase.rpc('get_school_leaderboard', {
        filter_province: provinceFilter || null,
      }),
      supabase.rpc('get_province_leaderboard'),
    ]);

    if (indRes.error) throw new Error(indRes.error.message);
    const individuals = (indRes.data ?? []) as PublicProfile[];

    // Use SQL RPCs when migration 003 is applied; gracefully fall back if RPCs aren't created yet
    const fallback = schRes.error || provRes.error ? computeClientFallbacks(individuals, provinceFilter) : null;

    return {
      individuals,
      schools: schRes.error ? (fallback?.schools ?? []) : ((schRes.data ?? []) as SchoolLeaderboardRow[]),
      provinces: provRes.error ? (fallback?.provinces ?? []) : ((provRes.data ?? []) as ProvinceLeaderboardRow[]),
    };
  }, [supabase, provinceFilter]);

  const filteredIndividuals = useMemo(() => {
    const list = data?.individuals ?? [];
    if (!provinceFilter) return list;
    return list.filter((u) => u.province === provinceFilter);
  }, [data?.individuals, provinceFilter]);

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

  return (
    <Container className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-xl font-bold text-fg">{t(uiLang, 'nav_ranking')}</h1>

        {/* Crisp Segmented Tab Bar */}
        <div
          className="inline-flex rounded-md border border-line bg-panel p-0.5 text-xs font-medium"
          role="tablist"
          aria-label="Leaderboard views"
        >
          {(
            [
              ['individual', User, pick(uiLang, 'Individu', 'Individual')],
              ['schools', Building2, pick(uiLang, 'Sekolah', 'Schools')],
              ['provinces', MapPin, pick(uiLang, 'Provinsi', 'Provinces')],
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
                  active ? 'bg-accent font-semibold text-white' : 'text-muted hover:text-fg'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Dismissible Non-Intrusive Affiliation Prompt */}
      {missingAffiliation && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-link/30 bg-link/5 px-4 py-2.5 text-xs">
          <p className="text-fg">
            {pick(
              uiLang,
              'Tambahkan provinsi dan nama sekolah Anda agar skor Anda ikut dihitung pada Peringkat Sekolah & Provinsi.',
              'Add your province and school name so your rating counts toward the School & Province Leaderboards.'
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
      {(tab === 'individual' || tab === 'schools') && (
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

      {/* INDIVIDUAL TAB */}
      {tab === 'individual' && (
        <Panel>
          {loading ? (
            <Loading />
          ) : filteredIndividuals.length === 0 ? (
            <EmptyState>
              {provinceFilter
                ? pick(uiLang, 'Belum ada peserta berating di provinsi ini.', 'No rated users in this province yet.')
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
                    <th className="text-right">{t(uiLang, 'col_rating')}</th>
                    <th className="text-right">{t(uiLang, 'col_max')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredIndividuals.map((u, idx) => {
                    const schoolLabel = u.school_name ?? u.school;
                    return (
                      <tr key={u.id}>
                        <td className="mono tabular-nums text-xs text-muted">{idx + 1}</td>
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
                        <td className="mono tabular-nums text-right text-xs font-semibold text-fg">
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

      {/* SCHOOLS TAB */}
      {tab === 'schools' && (
        <Panel
          title={pick(uiLang, 'Peringkat Sekolah', 'School Leaderboard')}
          right={
            <span className="text-[11px] text-muted">
              {pick(uiLang, 'Formula: Skor Tim Top-5', 'Scored by Top-5 Team Composite')}
            </span>
          }
        >
          {loading ? (
            <Loading />
          ) : filteredSchools.length === 0 ? (
            <EmptyState>
              {pick(
                uiLang,
                'Belum ada sekolah berating yang tercatat. Lengkapi nama sekolah pada profil Anda untuk mulai masuk klasemen.',
                'No rated schools recorded yet. Add your school name in your profile to put your school on the board.'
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
                    <th className="text-right">{pick(uiLang, 'Anggota Aktif', 'Active')}</th>
                    <th className="text-right">{pick(uiLang, 'Rata-rata Top-5', 'Top-5 Avg')}</th>
                    <th className="text-right">{pick(uiLang, 'Skor Tim', 'Team Score')}</th>
                    <th>{pick(uiLang, 'Peraih Tertinggi', 'Top Performer')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSchools.map((s, idx) => (
                    <tr key={s.school_name_normalized}>
                      <td className="mono tabular-nums text-xs text-muted">{idx + 1}</td>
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
                      <td className="mono tabular-nums text-right text-xs font-bold text-link">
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
            <span className="text-[11px] text-muted">
              {pick(uiLang, 'Formula: Skor Tim Top-5', 'Scored by Top-5 Team Composite')}
            </span>
          }
        >
          {loading ? (
            <Loading />
          ) : !data || data.provinces.length === 0 ? (
            <EmptyState>
              {pick(
                uiLang,
                'Belum ada provinsi berating yang tercatat. Pilih provinsi di profil Anda untuk berkontribusi.',
                'No rated provinces recorded yet. Select your province in your profile to represent your region.'
              )}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="w-12">#</th>
                    <th>{pick(uiLang, 'Provinsi', 'Province')}</th>
                    <th className="text-right">{pick(uiLang, 'Pelajar Aktif', 'Active Students')}</th>
                    <th className="text-right">{pick(uiLang, 'Sekolah', 'Schools')}</th>
                    <th className="text-right">{pick(uiLang, 'Rata-rata Top-5', 'Top-5 Avg')}</th>
                    <th className="text-right">{pick(uiLang, 'Skor Tim', 'Team Score')}</th>
                    <th>{pick(uiLang, 'Peraih Tertinggi', 'Top Performer')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.provinces.map((p, idx) => (
                    <tr key={p.province}>
                      <td className="mono tabular-nums text-xs text-muted">{idx + 1}</td>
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
                      <td className="mono tabular-nums text-right text-xs font-bold text-link">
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
        <p className="text-xs text-muted">
          {pick(
            uiLang,
            'Metodologi anti-gaming: Skor Tim dihitung dari 5 anggota berating tertinggi (slot kosong hingga 5 siswa diisi baseline 1000), sehingga tim lengkap berkualitas tinggi mengungguli sekolah 1 peserta maupun jumlah peserta masif berating rendah.',
            'Anti-gaming team formula: Team Score averages the top 5 rated members (unfilled slots below 5 use a 1000 baseline), preventing 1-student averages or raw headcount inflation.'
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
