'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Copy, Lock, ShieldCheck, Trash2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { cloneProblemAsDraft } from '@/lib/clone-problem-draft';
import { domainLabel, pick, resolveProblemTitle, t } from '@/lib/i18n/dictionary';
import { isOfficialProblem, normalizeProblemRows, SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { SETTER_LIST_PROBLEM_COLUMNS } from '@/lib/supabase/columns';
import { useLoad } from '@/lib/useLoad';
import { formatDate } from '@/lib/data';
import { defaultAnswerKey, derivePublicSpec } from '@/lib/problemSpec';
import { archiveFormatMicroLabel } from '@/lib/osn-formats';
import type { DailyAuthorQuota, Problem, ProblemStatus, UiLanguage } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, LoginPrompt, Panel } from '@/components/ui/Primitives';

function renderStatusLabel(status: ProblemStatus, uiLang: UiLanguage): { text: string; tone: string } {
  if (status === 'published') {
    return { text: pick(uiLang, 'Terbit', 'Published'), tone: 'text-ac' };
  }
  if (status === 'removed') {
    return {
      text: pick(uiLang, 'Dihapus (Moderasi Komunitas)', 'Removed (Community Moderation)'),
      tone: 'text-wa',
    };
  }
  return { text: pick(uiLang, 'Draf', 'Draft'), tone: 'text-muted' };
}

function formatResetTimeLocal(resetsAtUtc: string, uiLang: UiLanguage): string {
  const dt = new Date(resetsAtUtc);
  if (Number.isNaN(dt.getTime())) return '00:00 UTC';
  return dt.toLocaleTimeString(uiLang === 'id' ? 'id-ID' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

export default function SetterPage() {
  const router = useRouter();
  const { supabase, status, user, isAdmin, uiLang } = useAuth();
  const [creating, setCreating] = useState(false);
  const [cloningId, setCloningId] = useState<string | null>(null);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [quota, setQuota] = useState<DailyAuthorQuota | null>(null);

  useEffect(() => {
    if (status !== 'authed' || !user || isAdmin) {
      setQuota(null);
      return;
    }
    let active = true;
    fetch('/api/problems', { method: 'GET' })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { quota?: DailyAuthorQuota } | null) => {
        if (active && payload?.quota) {
          setQuota(payload.quota);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [status, user?.id, isAdmin]);

  const { data, loading, error, reload } = useLoad<{ mine: Problem[]; lockedIds: Record<string, boolean> }>(
    async () => {
      if (!supabase || !user) return { mine: [], lockedIds: {} };
      let mineRes = await supabase
        .from('problems_public')
        .select(SETTER_LIST_PROBLEM_COLUMNS)
        .eq('author_id', user.id)
        .order('updated_at', { ascending: false });
      if (mineRes.error && /problems_public|is_official/i.test(mineRes.error.message)) {
        mineRes = await supabase
          .from('problems')
          .select(SAFE_PROBLEM_COLUMNS)
          .eq('author_id', user.id)
          .order('updated_at', { ascending: false });
      }
      if (mineRes.error) throw new Error(mineRes.error.message);
      const mine = normalizeProblemRows(mineRes.data ?? []);

      const lockedIds: Record<string, boolean> = {};
      if (mine.length > 0) {
        const ids = mine.map((p) => p.id);
        const [statsRes, lockChecks] = await Promise.all([
          supabase.from('problem_stats').select('problem_id, attempts').in('problem_id', ids),
          Promise.all(
            mine
              .filter((p) => p.status === 'published')
              .slice(0, 40)
              .map(async (p) => {
                const rpcRes = await supabase.rpc('problem_has_submissions', { p_problem_id: p.id });
                return { id: p.id, locked: !rpcRes.error && rpcRes.data === true };
              })
          ),
        ]);

        if (!statsRes.error && Array.isArray(statsRes.data)) {
          for (const row of statsRes.data as Array<{ problem_id: string; attempts?: number }>) {
            if ((row.attempts ?? 0) > 0) lockedIds[row.problem_id] = true;
          }
        }
        for (const item of lockChecks) {
          if (item.locked) lockedIds[item.id] = true;
        }
      }

      return { mine, lockedIds };
    },
    [supabase, user?.id]
  );

  if (status !== 'authed') {
    return (
      <Container>
        <h1 className="mb-4 font-serif text-2xl font-medium text-fg">{t(uiLang, 'setter_studio')}</h1>
        <Panel>
          <LoginPrompt />
        </Panel>
      </Container>
    );
  }

  const handleNewProposal = async (source: 'official' | 'community' = 'community') => {
    if (!user) return;
    setCreateErr(null);
    setCreating(true);
    const effectiveIsOfficial = Boolean(isAdmin && source === 'official');
    const effectiveSource = effectiveIsOfficial ? 'official' : 'community';
    const prefix = effectiveIsOfficial ? 'PKO' : 'PKC';
    const code = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    const initialKey = defaultAnswerKey('MCQ', 'standard');

    try {
      const res = await fetch('/api/problems', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problem: {
            code,
            domain: 'microeconomics',
            tags: [],
            format: 'MCQ',
            question_format: 'standard',
            format_payload: null,
            osn_level: 'OSN-P',
            rating: 1400,
            points: 100,
            suggested_minutes: 5,
            statements: { id: { title: '', body: '' }, en: { title: '', body: '' } },
            editorials: { id: '', en: '' },
            public_spec: derivePublicSpec(initialKey),
            is_official: effectiveIsOfficial,
            problem_source: effectiveSource,
            visibility: 'public',
            status: 'draft',
          },
          answerKey: initialKey,
        }),
      });
      const payload = (await res.json()) as {
        id?: string;
        error?: string;
        message_en?: string;
        message_id?: string;
      };
      if (!res.ok || !payload.id) {
        setCreateErr(
          (uiLang === 'id' ? payload.message_id : payload.message_en) ||
            payload.error ||
            'Failed to create draft.'
        );
        setCreating(false);
        return;
      }
      router.push(`/setter/${payload.id}`);
    } catch (e) {
      setCreateErr(e instanceof Error ? e.message : 'Failed to create draft.');
      setCreating(false);
    }
  };

  const handleCloneAsDraft = async (problemId: string) => {
    if (!supabase || cloningId) return;
    setCreateErr(null);
    setCloningId(problemId);
    const res = await cloneProblemAsDraft({ supabase, problemId, isAdmin });
    setCloningId(null);
    if (!res.ok) {
      setCreateErr(res.error);
      return;
    }
    invalidateCachePrefix('problems:');
    router.push(`/setter/${res.id}`);
  };

  const handleDelete = async (id: string) => {
    if (!supabase) return;
    setCreateErr(null);
    const { error: delErr } = await supabase.from('problems').delete().eq('id', id);
    if (delErr) {
      setCreateErr(delErr.message);
      return;
    }
    invalidateCachePrefix('problems:');
    invalidateCachePrefix('profile:');
    reload();
  };

  const quotaExhausted = Boolean(!isAdmin && quota && !quota.is_exempt && quota.remaining <= 0);

  return (
    <Container className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div>
          <p className="eyebrow">{pick(uiLang, 'Ruang Penulis Soal', 'Problem Authoring Desk')}</p>
          <h1 className="mt-1 font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
            {t(uiLang, 'setter_studio')}
          </h1>
          <p className="mt-1 text-xs text-muted">
            {pick(
              uiLang,
              'Soal Komunitas (PKC) langsung terbit tanpa menunggu persetujuan admin. Soal dengan lebih dari 15 dislike akan dihapus otomatis.',
              'Community problems (PKC) publish immediately with no admin queue. Community problems receiving more than 15 dislikes are automatically removed.'
            )}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          {!isAdmin && quota && !quota.is_exempt && (
            <div className="mono tabular-nums rounded-[2px] border border-line bg-panel px-2.5 py-1 text-[11px] text-muted">
              {uiLang === 'id'
                ? `Sisa kuota buat soal hari ini: ${quota.remaining} / ${quota.limit}`
                : `Daily limit: ${quota.remaining} / ${quota.limit} remaining`}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            {isAdmin && (
              <button
                type="button"
                onClick={() => void handleNewProposal('official')}
                disabled={creating}
                className="btn-gold"
              >
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>{pick(uiLang, 'Buat Soal Resmi (PKO)', 'New Official Problem (PKO)')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleNewProposal('community')}
              disabled={creating}
              className={isAdmin ? 'btn-ghost' : 'btn-gold'}
            >
              {creating ? pick(uiLang, 'Membuat…', 'Creating…') : t(uiLang, 'propose_problem')}
            </button>
          </div>
        </div>
      </div>

      {quotaExhausted && quota && (
        <div
          role="status"
          className="rounded-[2px] border border-[#C95B4C]/60 bg-[#C95B4C]/10 px-3.5 py-2.5 text-xs text-[#C95B4C]"
        >
          {uiLang === 'id'
            ? `Kuota publikasi harian Anda (3 soal komunitas/hari) sudah habis. Anda tetap dapat menyimpan draf; kuota diperbarui pukul ${formatResetTimeLocal(quota.resets_at_utc, uiLang)} (00:00 UTC).`
            : `Your daily publishing limit (3 new community problems/day) has been reached. You can still save drafts; your quota resets at ${formatResetTimeLocal(quota.resets_at_utc, uiLang)} (00:00 UTC).`}
        </div>
      )}

      {createErr && <ErrorNote message={createErr} />}
      {error && <ErrorNote message={error} />}

      <Panel title={pick(uiLang, 'Soal Saya', 'My Problems')}>
        {loading && !data ? (
          <Loading />
        ) : !data || data.mine.length === 0 ? (
          <EmptyState
            action={
              <button
                type="button"
                onClick={() => void handleNewProposal(isAdmin ? 'official' : 'community')}
                disabled={creating}
                className="btn-gold text-xs"
              >
                {t(uiLang, 'propose_problem')}
              </button>
            }
          >
            {t(uiLang, 'no_proposals')}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t(uiLang, 'col_code')}</th>
                  <th>{t(uiLang, 'col_title')}</th>
                  <th>{t(uiLang, 'col_domain')}</th>
                  <th>{t(uiLang, 'col_type')}</th>
                  <th>{t(uiLang, 'col_status')}</th>
                  <th className="text-right">{pick(uiLang, 'Suara', 'Votes')}</th>
                  <th>{pick(uiLang, 'Diperbarui', 'Updated')}</th>
                  <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                </tr>
              </thead>
              <tbody>
                {data.mine.map((p) => {
                  const title = resolveProblemTitle(p, uiLang, '');
                  const st = renderStatusLabel(p.status, uiLang);
                  const isLocked = Boolean(data.lockedIds[p.id]);
                  const lockedTooltip = pick(
                    uiLang,
                    'Terkunci setelah ada kiriman jawaban',
                    'Locked after first submission'
                  );
                  return (
                    <tr key={p.id}>
                      <td className="mono whitespace-nowrap text-xs font-semibold text-link">
                        <span className="inline-flex items-center gap-1.5">
                          {isOfficialProblem(p) && (
                            <ShieldCheck className="h-3.5 w-3.5 text-ac" strokeWidth={1.5} />
                          )}
                          <span>{p.code}</span>
                        </span>
                      </td>
                      <td>
                        <Link
                          href={`/setter/${p.id}`}
                          className="font-medium text-fg hover:text-gold hover:underline"
                        >
                          {title && title !== p.code
                            ? title
                            : pick(uiLang, '(Tanpa judul)', '(Untitled)')}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap text-xs text-muted">{domainLabel(uiLang, p.domain)}</td>
                      <td className="mono whitespace-nowrap text-xs text-muted">
                        {archiveFormatMicroLabel(p.format, p.question_format) ?? p.format}
                      </td>
                      <td className={`mono whitespace-nowrap text-xs font-medium ${st.tone}`}>
                        {st.text}
                      </td>
                      <td className="mono tabular-nums whitespace-nowrap text-right text-xs text-muted">
                        {p.status === 'draft' ? (
                          <span className="text-subtle">—</span>
                        ) : (
                          <span>
                            <span className="text-ac">+{p.like_count ?? 0}</span>
                            <span className="mx-1 text-subtle">/</span>
                            <span className={(p.dislike_count ?? 0) > 0 ? 'text-wa' : 'text-subtle'}>
                              -{p.dislike_count ?? 0}
                            </span>
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-xs text-muted">
                        {formatDate(p.updated_at, uiLang)}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-3">
                          {p.status === 'published' && (
                            <Link href={`/problems/${p.code}`} className="card-link">
                              {pick(uiLang, 'Lihat', 'View')}
                            </Link>
                          )}
                          {isLocked && !isAdmin ? (
                            <span
                              title={lockedTooltip}
                              className="mono inline-flex items-center gap-1 rounded-[2px] border border-line bg-panel px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted"
                            >
                              <Lock className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                              <span>{pick(uiLang, 'Terkunci', 'Locked')}</span>
                            </span>
                          ) : (p.status !== 'removed' || isAdmin) ? (
                            <Link href={`/setter/${p.id}`} className="card-link inline-flex items-center gap-1">
                              {isLocked && isAdmin && (
                                <Lock className="h-3 w-3 text-[#C95B4C]" strokeWidth={1.5} />
                              )}
                              <span>{pick(uiLang, 'Sunting', 'Edit')}</span>
                            </Link>
                          ) : null}
                          <button
                            type="button"
                            disabled={cloningId === p.id}
                            onClick={() => void handleCloneAsDraft(p.id)}
                            title={pick(uiLang, 'Duplikat sebagai Draf', 'Clone Problem as Draft')}
                            className="card-link inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <Copy className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                            <span>
                              {cloningId === p.id
                                ? pick(uiLang, 'Menyalin...', 'Cloning...')
                                : pick(uiLang, 'Duplikat sebagai Draf', 'Clone as Draft')}
                            </span>
                          </button>
                          {((p.status === 'draft' && !isLocked) || isAdmin) && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(p.id)}
                              className="text-muted hover:text-wa"
                              aria-label="Delete"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </button>
                          )}
                        </div>
                      </td>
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
