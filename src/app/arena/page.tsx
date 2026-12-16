'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { ALL_DOMAINS, domainLabel, pick, t } from '@/lib/i18n/dictionary';
import { useLoad } from '@/lib/useLoad';
import { fetchProfiles, ProfileMap } from '@/lib/data';
import { SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import type { ArenaRoom, EconomicsDomain, Problem, UiLanguage } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, LoginPrompt, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

interface ArenaLobbyData {
  rooms: ArenaRoom[];
  profiles: ProfileMap;
  publishedAutoProblems: Problem[];
}

export default function ArenaLobbyPage() {
  const router = useRouter();
  const { supabase, status, user, uiLang } = useAuth();

  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<'lockout' | 'speed_race'>('lockout');
  const [isPublic, setIsPublic] = useState(true);
  const [domainFilter, setDomainFilter] = useState<EconomicsDomain | 'all'>('all');
  const [ratingMin, setRatingMin] = useState(800);
  const [ratingMax, setRatingMax] = useState(2400);
  const [duration, setDuration] = useState(20);
  const [problemCount, setProblemCount] = useState(5);
  const [roomLang, setRoomLang] = useState<UiLanguage>(uiLang);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const [joinCode, setJoinCode] = useState('');
  const [joinErr, setJoinErr] = useState<string | null>(null);

  const { data, loading, error } = useLoad<ArenaLobbyData>(async () => {
    if (!supabase || !user) return { rooms: [], profiles: {}, publishedAutoProblems: [] };

    const [roomsRes, probsRes] = await Promise.all([
      supabase
        .from('arena_rooms')
        .select('*')
        .in('status', ['waiting', 'in_progress'])
        .order('created_at', { ascending: false }),
      supabase
        .from('problems_public')
        .select(SAFE_PROBLEM_COLUMNS)
        .eq('status', 'published')
        .neq('format', 'ESSAY')
        .order('rating', { ascending: true }),
    ]);

    if (roomsRes.error) throw new Error(roomsRes.error.message);
    const rooms = (roomsRes.data ?? []) as ArenaRoom[];
    const profiles = await fetchProfiles(supabase, rooms.map((r) => r.host_id));
    return {
      rooms,
      profiles,
      publishedAutoProblems: (probsRes.data ?? []) as Problem[],
    };
  }, [supabase, user?.id]);

  if (status !== 'authed') {
    return (
      <Container>
        <h1 className="mb-4 font-serif text-xl font-bold text-fg">{t(uiLang, 'nav_arena')}</h1>
        <Panel>
          <LoginPrompt />
        </Panel>
      </Container>
    );
  }

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user) return;
    setCreateErr(null);

    const pool = (data?.publishedAutoProblems ?? [])
      .filter((p) => domainFilter === 'all' || p.domain === domainFilter)
      .filter((p) => p.rating >= ratingMin && p.rating <= ratingMax);

    const usable = pool.length > 0 ? pool : data?.publishedAutoProblems ?? [];
    if (usable.length === 0) {
      setCreateErr(
        pick(
          uiLang,
          'Belum ada soal auto-graded (MCQ / NUMERIC / JOURNAL) yang diterbitkan. Buat dan terbitkan soal terlebih dahulu di Studio Setter.',
          'No published auto-graded problems (MCQ / NUMERIC / JOURNAL) exist yet. Publish problems in Setter Studio first.'
        )
      );
      return;
    }

    const picked = [...usable].sort(() => Math.random() - 0.5).slice(0, Math.min(problemCount, usable.length));
    const code = generateRoomCode();
    const labels = 'ABCDEFGHI';

    setCreating(true);
    const { data: roomRow, error: roomErr } = await supabase
      .from('arena_rooms')
      .insert({
        code,
        title: title.trim() || `${mode === 'lockout' ? 'Lockout' : 'Speed Race'} ${code}`,
        host_id: user.id,
        is_public: isPublic,
        mode,
        domain_filter: domainFilter,
        rating_min: ratingMin,
        rating_max: ratingMax,
        duration_minutes: duration,
        language: roomLang,
      })
      .select('id, code')
      .single();

    if (roomErr || !roomRow) {
      setCreateErr(roomErr?.message || 'Failed to create room.');
      setCreating(false);
      return;
    }

    await supabase.from('arena_players').insert({ room_id: roomRow.id, user_id: user.id, ready: true });
    await supabase.from('arena_slots').insert(
      picked.map((p, i) => ({
        room_id: roomRow.id,
        label: labels[i] ?? String(i + 1),
        problem_id: p.id,
        points: (i + 1) * 100,
      }))
    );

    router.push(`/arena/${roomRow.code}`);
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setJoinErr(null);
    const code = joinCode.trim().toUpperCase();
    if (code.length !== 6) {
      setJoinErr(pick(uiLang, 'Kode ruang harus 6 karakter.', 'Room code must be 6 characters.'));
      return;
    }
    const { error: rpcErr } = await supabase.rpc('join_room', { p_code: code });
    if (rpcErr) {
      setJoinErr(rpcErr.message);
      return;
    }
    router.push(`/arena/${code}`);
  };

  const availableCount = data?.publishedAutoProblems.length ?? 0;

  return (
    <Container className="space-y-6">
      <h1 className="font-serif text-xl font-bold text-fg">{t(uiLang, 'nav_arena')}</h1>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          <Panel title={t(uiLang, 'create_room')}>
            <form onSubmit={handleCreateRoom} className="space-y-3 p-4">
              {availableCount === 0 && !loading && (
                <div className="rounded-md border border-pr/40 bg-pr/10 px-3 py-2 text-xs text-pr">
                  {pick(
                    uiLang,
                    'Belum ada soal terbit di database. Terbitkan soal MCQ/NUMERIC/JOURNAL di Studio Setter untuk memulai pertandingan.',
                    'No published problems exist yet. Publish MCQ/NUMERIC/JOURNAL problems in Setter Studio to start a match.'
                  )}
                </div>
              )}

              {createErr && <ErrorNote message={createErr} />}

              <div>
                <label className="label">{pick(uiLang, 'Nama Ruang', 'Room Title')}</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={pick(uiLang, 'Misal: Latihan Cepat Mikro', 'e.g. Micro Speed Duel')}
                  className="input"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Mode</label>
                  <select value={mode} onChange={(e) => setMode(e.target.value as 'lockout' | 'speed_race')} className="input">
                    <option value="lockout">Lockout Duel</option>
                    <option value="speed_race">Speed Race</option>
                  </select>
                </div>
                <div>
                  <label className="label">{pick(uiLang, 'Visibilitas', 'Visibility')}</label>
                  <select value={isPublic ? 'public' : 'private'} onChange={(e) => setIsPublic(e.target.value === 'public')} className="input">
                    <option value="public">{pick(uiLang, 'Publik · Casual Elo (K=16)', 'Public · Casual Elo (K=16)')}</option>
                    <option value="private">{pick(uiLang, 'Privat (Kode) · Tidak Berating', 'Private (Code) · Unrated')}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">{t(uiLang, 'col_domain')}</label>
                  <select value={domainFilter} onChange={(e) => setDomainFilter(e.target.value as EconomicsDomain | 'all')} className="input">
                    <option value="all">{t(uiLang, 'all')}</option>
                    {ALL_DOMAINS.map((d) => (
                      <option key={d} value={d}>
                        {domainLabel(uiLang, d)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label">{pick(uiLang, 'Bahasa Soal', 'Language')}</label>
                  <select value={roomLang} onChange={(e) => setRoomLang(e.target.value as UiLanguage)} className="input">
                    <option value="id">ID</option>
                    <option value="en">EN</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">{pick(uiLang, 'Durasi (menit)', 'Duration (min)')}</label>
                  <select value={duration} onChange={(e) => setDuration(Number(e.target.value))} className="input mono">
                    <option value={10}>10</option>
                    <option value={15}>15</option>
                    <option value={20}>20</option>
                    <option value={30}>30</option>
                  </select>
                </div>
                <div>
                  <label className="label">{pick(uiLang, 'Jumlah Soal', 'Problems')}</label>
                  <select value={problemCount} onChange={(e) => setProblemCount(Number(e.target.value))} className="input mono">
                    <option value={5}>5</option>
                    <option value={7}>7</option>
                    <option value={9}>9</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Min Rating</label>
                  <input type="number" step={50} value={ratingMin} onChange={(e) => setRatingMin(Number(e.target.value) || 800)} className="input mono" />
                </div>
                <div>
                  <label className="label">Max Rating</label>
                  <input type="number" step={50} value={ratingMax} onChange={(e) => setRatingMax(Number(e.target.value) || 2400)} className="input mono" />
                </div>
              </div>

              <button type="submit" disabled={creating || availableCount === 0} className="btn w-full">
                {creating ? pick(uiLang, 'Membuat…', 'Creating…') : t(uiLang, 'create_room')}
              </button>
            </form>
          </Panel>

          <Panel title={pick(uiLang, 'Gabung dengan Kode', 'Join by 6-Character Code')}>
            <form onSubmit={handleJoinByCode} className="space-y-2 p-4">
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="ABC123"
                  className="input mono uppercase tracking-widest"
                />
                <button type="submit" className="btn">
                  {pick(uiLang, 'Gabung', 'Join')}
                </button>
              </div>
              {joinErr && <p className="text-xs text-wa">{joinErr}</p>}
            </form>
          </Panel>
        </div>

        <Panel title={t(uiLang, 'active_rooms')} className="h-fit lg:col-span-7">
          {error && <ErrorNote message={error} />}
          {loading ? (
            <Loading />
          ) : !data || data.rooms.length === 0 ? (
            <EmptyState>{t(uiLang, 'no_rooms_page')}</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{t(uiLang, 'col_code')}</th>
                    <th>{pick(uiLang, 'Ruang', 'Room')}</th>
                    <th>Mode</th>
                    <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rooms.map((room) => {
                    const host = data.profiles[room.host_id];
                    return (
                      <tr key={room.id}>
                        <td className="mono text-xs font-bold text-gold">{room.code}</td>
                        <td>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-fg">{room.title}</span>
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                room.is_public
                                  ? 'border-gold/30 bg-gold/10 text-gold'
                                  : 'border-line bg-panel-alt text-muted'
                              }`}
                            >
                              {room.is_public ? 'Casual Elo' : pick(uiLang, 'Tidak Berating', 'Unrated')}
                            </span>
                          </div>
                          <div className="text-xs text-muted">
                            <HandleBadge handle={host?.handle} rating={host?.rating} /> · {room.duration_minutes}m · {room.status}
                          </div>
                        </td>
                        <td className="mono text-xs text-muted">{room.mode}</td>
                        <td className="text-right">
                          <Link href={`/arena/${room.code}`} className="card-link">
                            {pick(uiLang, 'Masuk', 'Enter')}
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </Container>
  );
}
