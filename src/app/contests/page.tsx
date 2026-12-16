'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { pick, resolveLocalizedText, resolveProblemTitle, t } from '@/lib/i18n/dictionary';
import { normalizeProblemRows, SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { useLoad } from '@/lib/useLoad';
import { formatDateTime } from '@/lib/data';
import type { Contest, ContestProblemSlot, OsnLevel, Problem } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { CountdownTimer } from '@/components/ui/CountdownTimer';

interface ContestsData {
  contests: Contest[];
  regSet: Set<string>;
  publishedProblems: Problem[];
}

export default function ContestsPage() {
  const { supabase, user, isAdmin, uiLang } = useAuth();
  const [creating, setCreating] = useState(false);
  const [slug, setSlug] = useState('');
  const [titleId, setTitleId] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [level, setLevel] = useState<OsnLevel>('OSN-P');
  const [startsAt, setStartsAt] = useState('');
  const [duration, setDuration] = useState(90);
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const { data, loading, error, reload } = useLoad<ContestsData>(async () => {
    if (!supabase) return { contests: [], regSet: new Set(), publishedProblems: [] };

    const [cRes, rRes, pRes] = await Promise.all([
      supabase.from('contests').select('*').order('starts_at', { ascending: false }),
      user
        ? supabase.from('contest_registrations').select('contest_id').eq('user_id', user.id)
        : Promise.resolve({ data: [], error: null }),
      isAdmin
        ? supabase.from('problems_public').select(SAFE_PROBLEM_COLUMNS).eq('status', 'published').order('rating', { ascending: true })
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (cRes.error) throw new Error(cRes.error.message);

    return {
      contests: (cRes.data ?? []) as Contest[],
      regSet: new Set(((rRes.data ?? []) as { contest_id: string }[]).map((r) => r.contest_id)),
      publishedProblems: normalizeProblemRows(pRes.data ?? []),
    };
  }, [supabase, user?.id, isAdmin]);

  const toggleRegister = async (contestId: string, currentlyRegistered: boolean) => {
    if (!supabase || !user) return;
    if (currentlyRegistered) {
      await supabase
        .from('contest_registrations')
        .delete()
        .eq('contest_id', contestId)
        .eq('user_id', user.id);
    } else {
      await supabase.from('contest_registrations').insert({ contest_id: contestId, user_id: user.id });
    }
    reload();
  };

  const handleCreateContest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user) return;
    setFormErr(null);

    const cleanSlug = slug.trim().toLowerCase();
    if (!/^[a-z0-9-]{3,60}$/.test(cleanSlug)) {
      setFormErr(pick(uiLang, 'Slug hanya huruf kecil, angka, dan tanda hubung (3–60 karakter).', 'Slug must be 3–60 lowercase letters, digits, or hyphens.'));
      return;
    }
    if (!startsAt) {
      setFormErr(pick(uiLang, 'Pilih waktu mulai kontes.', 'Choose a start time.'));
      return;
    }
    if (selectedCodes.length === 0) {
      setFormErr(pick(uiLang, 'Pilih minimal 1 soal terbit untuk kontes.', 'Select at least 1 published problem.'));
      return;
    }

    const labels = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const slots: ContestProblemSlot[] = selectedCodes.map((code, i) => {
      const prob = data?.publishedProblems.find((p) => p.code === code);
      return { label: labels[i] ?? String(i + 1), problem_code: code, points: prob?.points ?? 100 };
    });

    setSaving(true);
    try {
      const startDate = new Date(startsAt);
      const res = await fetch('/api/contests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: cleanSlug,
          title_id: titleId.trim() || titleEn.trim(),
          title_en: titleEn.trim() || titleId.trim(),
          osn_level: level,
          starts_at: startDate.toISOString(),
          duration_minutes: duration,
          problems: slots,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok || json.error) {
        setFormErr(json.error || t(uiLang, 'error_generic'));
        setSaving(false);
        return;
      }
      setSaving(false);
      setCreating(false);
      setSlug('');
      setTitleId('');
      setTitleEn('');
      setSelectedCodes([]);
      reload();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : t(uiLang, 'error_generic'));
      setSaving(false);
    }
  };

  const now = Date.now();
  const activeOrUpcoming = (data?.contests ?? []).filter((c) => new Date(c.ends_at).getTime() >= now);
  const past = (data?.contests ?? []).filter((c) => new Date(c.ends_at).getTime() < now);

  return (
    <Container className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div>
          <p className="eyebrow">{pick(uiLang, 'Kompetisi Terjadwal', 'Timed Rounds')}</p>
          <h1 className="mt-1 font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
            {t(uiLang, 'nav_contests')}
          </h1>
        </div>
        {isAdmin && (
          <button type="button" onClick={() => setCreating((v) => !v)} className="btn-gold">
            {creating ? t(uiLang, 'cancel') : t(uiLang, 'create_contest')}
          </button>
        )}
      </div>

      {creating && isAdmin && (
        <Panel title={t(uiLang, 'create_contest')}>
          <form onSubmit={handleCreateContest} className="space-y-3 p-4">
            {formErr && <ErrorNote message={formErr} />}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="label">Slug *</label>
                <input type="text" required value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="osn-round-1" className="input mono" />
              </div>
              <div>
                <label className="label">{pick(uiLang, 'Judul (ID)', 'Title (ID)')} *</label>
                <input type="text" required value={titleId} onChange={(e) => setTitleId(e.target.value)} className="input" />
              </div>
              <div>
                <label className="label">{pick(uiLang, 'Judul (EN)', 'Title (EN)')}</label>
                <input type="text" value={titleEn} onChange={(e) => setTitleEn(e.target.value)} className="input" />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="label">{t(uiLang, 'col_level')}</label>
                <select value={level} onChange={(e) => setLevel(e.target.value as OsnLevel)} className="input">
                  <option value="OSN-K">OSN-K</option>
                  <option value="OSN-P">OSN-P</option>
                  <option value="OSN-N">OSN-N</option>
                  <option value="IEO">IEO</option>
                </select>
              </div>
              <div>
                <label className="label">{pick(uiLang, 'Waktu Mulai', 'Start Time')} *</label>
                <input type="datetime-local" required value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className="input mono" />
              </div>
              <div>
                <label className="label">{pick(uiLang, 'Durasi (menit)', 'Duration (min)')}</label>
                <input type="number" min={10} max={600} value={duration} onChange={(e) => setDuration(Number(e.target.value) || 90)} className="input mono" />
              </div>
            </div>

            <div>
              <label className="label">{pick(uiLang, 'Pilih Soal Terbit', 'Select Published Problems')}</label>
              {(data?.publishedProblems.length ?? 0) === 0 ? (
                <p className="text-xs text-muted">
                  {pick(uiLang, 'Belum ada soal terbit. Terbitkan soal terlebih dahulu di Studio Setter.', 'No published problems yet. Publish problems in Setter Studio first.')}
                </p>
              ) : (
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-line p-2">
                  {data?.publishedProblems.map((p) => {
                    const checked = selectedCodes.includes(p.code);
                    return (
                      <label key={p.id} className="flex cursor-pointer items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedCodes((prev) =>
                              checked ? prev.filter((x) => x !== p.code) : [...prev, p.code]
                            )
                          }
                        />
                        <span className="mono font-semibold text-link">{p.code}</span>
                        <span className="text-fg">{resolveProblemTitle(p, uiLang, p.code)}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button type="submit" disabled={saving} className="btn text-xs">
                {saving ? pick(uiLang, 'Menyimpan…', 'Creating…') : t(uiLang, 'create_contest')}
              </button>
            </div>
          </form>
        </Panel>
      )}

      {error && <ErrorNote message={error} />}

      <Panel title={t(uiLang, 'active_contests')}>
        {loading ? (
          <Loading />
        ) : activeOrUpcoming.length === 0 ? (
          <EmptyState>{t(uiLang, 'no_contests')}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{pick(uiLang, 'Kontes', 'Contest')}</th>
                  <th>{t(uiLang, 'col_level')}</th>
                  <th>{pick(uiLang, 'Jadwal', 'Schedule')}</th>
                  <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                </tr>
              </thead>
              <tbody>
                {activeOrUpcoming.map((c) => {
                  const isLive = Date.now() >= new Date(c.starts_at).getTime();
                  const isReg = data?.regSet.has(c.id) ?? false;
                  return (
                    <tr key={c.id}>
                      <td>
                        <Link href={`/contests/${c.slug}`} className="font-medium text-fg hover:text-link hover:underline">
                          {resolveLocalizedText({ id: c.title_id, en: c.title_en }, uiLang, c.slug)}
                        </Link>
                        <div className="text-xs text-muted">{c.duration_minutes} min · {(c.problems ?? []).length} problems</div>
                      </td>
                      <td className="mono text-xs text-muted">{c.osn_level}</td>
                      <td className="text-xs text-muted">
                        <span className={isLive ? 'font-semibold text-ac' : ''}>
                          {isLive ? pick(uiLang, 'Berakhir dalam ', 'Ends in ') : pick(uiLang, 'Mulai dalam ', 'Starts in ')}
                          <CountdownTimer targetIso={isLive ? c.ends_at : c.starts_at} />
                        </span>
                      </td>
                      <td className="text-right">
                        {isLive ? (
                          <Link href={`/contests/${c.slug}`} className="btn text-xs">
                            {pick(uiLang, 'Masuk', 'Enter')}
                          </Link>
                        ) : user ? (
                          <button
                            type="button"
                            onClick={() => void toggleRegister(c.id, isReg)}
                            className={isReg ? 'btn-ghost text-xs text-ac' : 'btn-ghost text-xs'}
                          >
                            {isReg ? pick(uiLang, 'Terdaftar', 'Registered') : pick(uiLang, 'Daftar', 'Register')}
                          </button>
                        ) : (
                          <Link href="/login" className="card-link">
                            {t(uiLang, 'login')}
                          </Link>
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

      <Panel title={pick(uiLang, 'Kontes Terdahulu', 'Past Contests')}>
        {loading ? (
          <Loading />
        ) : past.length === 0 ? (
          <EmptyState>{t(uiLang, 'no_contests_page')}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{pick(uiLang, 'Kontes', 'Contest')}</th>
                  <th>{t(uiLang, 'col_level')}</th>
                  <th>{pick(uiLang, 'Tanggal', 'Date')}</th>
                  <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                </tr>
              </thead>
              <tbody>
                {past.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/contests/${c.slug}`} className="font-medium text-fg hover:text-link hover:underline">
                        {resolveLocalizedText({ id: c.title_id, en: c.title_en }, uiLang, c.slug)}
                      </Link>
                      <div className="text-xs text-muted">{c.duration_minutes} min · {(c.problems ?? []).length} problems</div>
                    </td>
                    <td className="mono text-xs text-muted">{c.osn_level}</td>
                    <td className="whitespace-nowrap text-xs text-muted">{formatDateTime(c.starts_at, uiLang)}</td>
                    <td className="text-right">
                      <Link href={`/contests/${c.slug}`} className="card-link">
                        {pick(uiLang, 'Buka', 'Open')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </Container>
  );
}
