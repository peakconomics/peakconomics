'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Check, Copy, Lock } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, resolveProblemContent, t } from '@/lib/i18n/dictionary';
import { useLoad } from '@/lib/useLoad';
import { fetchProfiles, ProfileMap } from '@/lib/data';
import type {
  ArenaChatMessage,
  ArenaEvent,
  ArenaPlayer,
  ArenaRoom,
  ArenaSlot,
  ArenaSolve,
  Problem,
} from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, LoginPrompt, Panel } from '@/components/ui/Primitives';
import { CountdownTimer } from '@/components/ui/CountdownTimer';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { SolverPane } from '@/components/solver/SolverPane';

interface RoomData {
  room: ArenaRoom | null;
  players: ArenaPlayer[];
  slots: ArenaSlot[];
  solves: ArenaSolve[];
  events: ArenaEvent[];
  chat: ArenaChatMessage[];
  problemsById: Record<string, Problem>;
  profiles: ProfileMap;
}

export default function ArenaRoomPage() {
  const params = useParams<{ roomCode: string }>();
  const code = decodeURIComponent(params.roomCode).toUpperCase();
  const { supabase, status, user, uiLang } = useAuth();

  const [selectedLabel, setSelectedLabel] = useState('A');
  const [chatInput, setChatInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [onlineIds, setOnlineIds] = useState<string[]>([]);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const { data, loading, error, reload } = useLoad<RoomData>(async () => {
    if (!supabase || !user) {
      return { room: null, players: [], slots: [], solves: [], events: [], chat: [], problemsById: {}, profiles: {} };
    }

    const { data: roomRow, error: roomErr } = await supabase
      .from('arena_rooms')
      .select('*')
      .eq('code', code)
      .maybeSingle();
    if (roomErr) throw new Error(roomErr.message);
    if (!roomRow) {
      return { room: null, players: [], slots: [], solves: [], events: [], chat: [], problemsById: {}, profiles: {} };
    }

    const room = roomRow as ArenaRoom;

    const [plRes, slRes, soRes, evRes, chRes] = await Promise.all([
      supabase.from('arena_players').select('*').eq('room_id', room.id).order('joined_at', { ascending: true }),
      supabase.from('arena_slots').select('*').eq('room_id', room.id).order('label', { ascending: true }),
      supabase.from('arena_solves').select('*').eq('room_id', room.id),
      supabase.from('arena_events').select('*').eq('room_id', room.id).order('created_at', { ascending: false }).limit(30),
      supabase.from('arena_chat').select('*').eq('room_id', room.id).order('created_at', { ascending: true }).limit(50),
    ]);

    const players = (plRes.data ?? []) as ArenaPlayer[];
    const slots = (slRes.data ?? []) as ArenaSlot[];
    const solves = (soRes.data ?? []) as ArenaSolve[];
    const events = (evRes.data ?? []) as ArenaEvent[];
    const chat = (chRes.data ?? []) as ArenaChatMessage[];

    const probIds = [...new Set(slots.map((s) => s.problem_id))];
    const probsRes =
      probIds.length > 0
        ? await supabase.from('problems').select('*').in('id', probIds)
        : { data: [], error: null };

    const problemsById: Record<string, Problem> = {};
    for (const p of (probsRes.data ?? []) as Problem[]) problemsById[p.id] = p;

    const profiles = await fetchProfiles(supabase, [
      room.host_id,
      ...players.map((p) => p.user_id),
      ...slots.map((s) => s.locked_by),
      ...chat.map((c) => c.user_id),
    ]);

    return { room, players, slots, solves, events, chat, problemsById, profiles };
  }, [supabase, user?.id, code]);

  // Realtime Postgres Changes + Presence subscription
  useEffect(() => {
    if (!supabase || !user || !data?.room) return;
    const rid = data.room.id;

    const channel = supabase.channel(`arena_room:${rid}`, {
      config: { presence: { key: user.id } },
    });

    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'arena_rooms', filter: `id=eq.${rid}` }, () => reload())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'arena_players', filter: `room_id=eq.${rid}` }, () => reload())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'arena_slots', filter: `room_id=eq.${rid}` }, () => reload())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'arena_solves', filter: `room_id=eq.${rid}` }, () => reload())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'arena_events', filter: `room_id=eq.${rid}` }, () => reload())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'arena_chat', filter: `room_id=eq.${rid}` }, () => reload())
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState();
        setOnlineIds(Object.keys(state));
      })
      .subscribe(async (st) => {
        if (st === 'SUBSCRIBED') {
          await channel.track({ online_at: new Date().toISOString() });
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, user?.id, data?.room?.id, reload]);

  const scoresByPlayer = useMemo(() => {
    const map: Record<string, { score: number; solved: number }> = {};
    if (!data) return map;
    const slotPoints: Record<string, number> = {};
    for (const s of data.slots) slotPoints[s.label] = s.points;
    for (const p of data.players) map[p.user_id] = { score: 0, solved: 0 };
    for (const sv of data.solves) {
      if (!map[sv.user_id]) map[sv.user_id] = { score: 0, solved: 0 };
      map[sv.user_id].score += slotPoints[sv.label] ?? 0;
      map[sv.user_id].solved += 1;
    }
    return map;
  }, [data]);

  if (status !== 'authed') {
    return (
      <Container>
        <Panel>
          <LoginPrompt />
        </Panel>
      </Container>
    );
  }

  if (loading) return <Container><Loading /></Container>;
  if (error) return <Container><ErrorNote message={error} /></Container>;

  if (!data?.room) {
    return (
      <Container>
        <Panel>
          <EmptyState
            action={
              <Link href="/arena" className="btn-ghost text-xs">
                ← {t(uiLang, 'nav_arena')}
              </Link>
            }
          >
            {pick(uiLang, `Ruang "${code}" tidak ditemukan.`, `Room "${code}" was not found.`)}
          </EmptyState>
        </Panel>
      </Container>
    );
  }

  const room = data.room;
  const me = data.players.find((p) => p.user_id === user?.id);
  const isHost = room.host_id === user?.id;
  const sortedPlayers = [...data.players].sort(
    (a, b) => (scoresByPlayer[b.user_id]?.score ?? 0) - (scoresByPlayer[a.user_id]?.score ?? 0)
  );

  const activeSlot = data.slots.find((s) => s.label === selectedLabel) ?? data.slots[0];
  const activeProblem = activeSlot ? data.problemsById[activeSlot.problem_id] : undefined;
  const resolved = activeProblem ? resolveProblemContent(activeProblem, room.language) : null;
  const lockedByOther =
    room.mode === 'lockout' && Boolean(activeSlot?.locked_by) && activeSlot?.locked_by !== user?.id;

  const handleJoin = async () => {
    if (!supabase) return;
    setActionErr(null);
    const { error: rpcErr } = await supabase.rpc('join_room', { p_code: room.code });
    if (rpcErr) {
      setActionErr(rpcErr.message);
      return;
    }
    reload();
  };

  const handleToggleReady = async () => {
    if (!supabase || !user || !me) return;
    setActionErr(null);
    const { error: updErr } = await supabase
      .from('arena_players')
      .update({ ready: !me.ready })
      .eq('room_id', room.id)
      .eq('user_id', user.id);
    if (updErr) {
      setActionErr(updErr.message);
      return;
    }
    reload();
  };

  const handleStartMatch = async () => {
    if (!supabase || !isHost) return;
    setActionErr(null);
    const now = Date.now();
    const { error: startErr } = await supabase
      .from('arena_rooms')
      .update({
        status: 'in_progress',
        started_at: new Date(now).toISOString(),
        ends_at: new Date(now + room.duration_minutes * 60000).toISOString(),
      })
      .eq('id', room.id);
    if (startErr) {
      setActionErr(startErr.message);
      return;
    }
    reload();
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user || !chatInput.trim()) return;
    setActionErr(null);
    const { error: chatErr } = await supabase.from('arena_chat').insert({
      room_id: room.id,
      user_id: user.id,
      body: chatInput.trim(),
    });
    if (chatErr) {
      setActionErr(chatErr.message);
      return;
    }
    setChatInput('');
  };

  return (
    <Container className="space-y-5">
      {actionErr && <ErrorNote message={actionErr} />}
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <Link href="/arena" className="inline-flex items-center gap-1 hover:text-fg">
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t(uiLang, 'nav_arena')}</span>
            </Link>
            <span>·</span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(room.code);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="mono inline-flex items-center gap-1 font-bold text-link"
            >
              <span>{room.code}</span>
              {copied ? <Check className="h-3 w-3 text-ac" /> : <Copy className="h-3 w-3" />}
            </button>
            <span>·</span>
            <span className="mono">{room.mode}</span>
            <span>·</span>
            <span className="mono">{room.status}</span>
          </div>
          <h1 className="mt-1 font-serif text-lg font-bold text-fg">{room.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!me && room.status === 'waiting' && (
            <button type="button" onClick={() => void handleJoin()} className="btn text-xs">
              {pick(uiLang, 'Gabung Ruang', 'Join Room')}
            </button>
          )}
          {me && room.status === 'waiting' && (
            <button type="button" onClick={() => void handleToggleReady()} className="btn-ghost text-xs">
              {me.ready ? pick(uiLang, 'Siap ✓', 'Ready ✓') : pick(uiLang, 'Tandai Siap', 'Mark Ready')}
            </button>
          )}
          {isHost && room.status === 'waiting' && (
            <button type="button" onClick={() => void handleStartMatch()} className="btn text-xs">
              {pick(uiLang, 'Mulai Pertandingan', 'Start Match')}
            </button>
          )}
          {room.status === 'in_progress' && room.ends_at && (
            <CountdownTimer targetIso={room.ends_at} className="text-base font-bold text-ac" />
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Players + Board + Active Problem */}
        <div className="space-y-5 lg:col-span-8">
          <Panel title={`${pick(uiLang, 'Pemain', 'Players')} (${data.players.length})`}>
            <table className="tbl">
              <thead>
                <tr>
                  <th className="w-10">#</th>
                  <th>{t(uiLang, 'col_user')}</th>
                  <th className="text-right">{t(uiLang, 'col_score')}</th>
                  <th className="text-right">{t(uiLang, 'col_status')}</th>
                </tr>
              </thead>
              <tbody>
                {sortedPlayers.map((p, idx) => {
                  const prof = data.profiles[p.user_id];
                  const st = scoresByPlayer[p.user_id] ?? { score: 0, solved: 0 };
                  const isOnline = onlineIds.includes(p.user_id);
                  return (
                    <tr key={p.user_id}>
                      <td className="mono text-xs text-muted">{idx + 1}</td>
                      <td>
                        <HandleBadge handle={prof?.handle} rating={prof?.rating} />
                        {isOnline && <span className="ml-2 text-[10px] text-ac">online</span>}
                      </td>
                      <td className="mono text-right text-xs font-bold text-fg">{st.score}</td>
                      <td className="text-right text-xs text-muted">
                        {room.status === 'waiting'
                          ? p.ready
                            ? pick(uiLang, 'Siap', 'Ready')
                            : pick(uiLang, 'Menunggu', 'Waiting')
                          : `${st.solved} solved`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>

          {room.status === 'waiting' && (
            <Panel>
              <EmptyState>
                {pick(
                  uiLang,
                  `Bagikan kode ${room.code} kepada lawan Anda. Host dapat memulai pertandingan kapan saja.`,
                  `Share code ${room.code} with opponents. The host can start the match when ready.`
                )}
              </EmptyState>
            </Panel>
          )}

          {room.status !== 'waiting' && (
            <>
              <Panel title={room.mode === 'lockout' ? 'Lockout Board' : 'Speed Race Board'}>
                <div className="grid grid-cols-2 gap-2.5 p-4 sm:grid-cols-5">
                  {data.slots.map((slot) => {
                    const selected = slot.label === activeSlot?.label;
                    const locker = slot.locked_by ? data.profiles[slot.locked_by] : null;
                    return (
                      <button
                        key={slot.label}
                        type="button"
                        onClick={() => setSelectedLabel(slot.label)}
                        className={`rounded-md border p-2.5 text-left transition-colors ${
                          selected
                            ? 'border-link bg-link/10'
                            : slot.locked_by === user?.id
                              ? 'border-ac/50 bg-ac/10'
                              : slot.locked_by
                                ? 'border-wa/40 bg-wa/10'
                                : 'border-line bg-panel-alt/40 hover:border-link/50'
                        }`}
                      >
                        <div className="mono flex items-center justify-between text-xs font-bold">
                          <span>{slot.label}</span>
                          <span>{slot.points}</span>
                        </div>
                        {locker && (
                          <div className="mono mt-1 flex items-center gap-1 truncate text-[10px] text-muted">
                            <Lock className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">{locker.handle}</span>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </Panel>

              {activeProblem && resolved && (
                <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
                  <section className="card p-5 xl:col-span-7">
                    <div className="mb-3 border-b border-line pb-2">
                      <div className="mono text-xs text-muted">
                        Slot {activeSlot.label} · {activeProblem.code} · {activeSlot.points} pts
                      </div>
                      <h2 className="mt-1 font-serif text-base font-bold text-fg">
                        {resolved.statement?.title || activeProblem.code}
                      </h2>
                    </div>
                    <MarkdownMath content={resolved.statement?.body ?? ''} />
                  </section>

                  <section className="card h-fit p-5 xl:col-span-5">
                    {lockedByOther ? (
                      <EmptyState>
                        {pick(uiLang, 'Soal ini sudah dikunci oleh pemain lain.', 'This slot has already been locked by another player.')}
                      </EmptyState>
                    ) : room.status === 'finished' ? (
                      <EmptyState
                        action={
                          <Link href={`/problems/${activeProblem.code}`} className="btn-ghost text-xs">
                            {pick(uiLang, 'Lihat Pembahasan', 'Open Problem & Editorial')}
                          </Link>
                        }
                      >
                        {pick(uiLang, 'Pertandingan telah berakhir.', 'Match finished.')}
                      </EmptyState>
                    ) : (
                      <SolverPane
                        problem={activeProblem}
                        statementLang={room.language}
                        roomCode={room.code}
                        onSubmitted={() => reload()}
                      />
                    )}
                  </section>
                </div>
              )}
            </>
          )}
        </div>

        {/* Right: Live Feed & Chat */}
        <aside className="space-y-5 lg:col-span-4">
          <Panel title={pick(uiLang, 'Aktivitas', 'Activity')}>
            {data.events.length === 0 ? (
              <EmptyState>{pick(uiLang, 'Belum ada aktivitas.', 'No events yet.')}</EmptyState>
            ) : (
              <div className="max-h-56 divide-y divide-line/60 overflow-y-auto text-xs">
                {data.events.map((ev) => (
                  <div key={ev.id} className="px-4 py-2 text-fg">
                    {uiLang === 'id' ? ev.message_id : ev.message_en}
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title={pick(uiLang, 'Obrolan', 'Chat')}>
            <div className="max-h-56 space-y-2 overflow-y-auto p-4 text-xs">
              {data.chat.length === 0 ? (
                <p className="text-center text-muted">{pick(uiLang, 'Belum ada pesan.', 'No messages yet.')}</p>
              ) : (
                data.chat.map((m) => {
                  const prof = data.profiles[m.user_id];
                  return (
                    <div key={m.id}>
                      <HandleBadge handle={prof?.handle} rating={prof?.rating} />
                      <span className="ml-2 text-fg">{m.body}</span>
                    </div>
                  );
                })
              )}
            </div>
            {me && (
              <form onSubmit={handleSendChat} className="flex gap-2 border-t border-line p-3">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={pick(uiLang, 'Tulis pesan…', 'Type a message…')}
                  className="input text-xs"
                />
                <button type="submit" disabled={!chatInput.trim()} className="btn text-xs">
                  {t(uiLang, 'submit')}
                </button>
              </form>
            )}
          </Panel>
        </aside>
      </div>
    </Container>
  );
}
