'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Trash2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { domainLabel, pick, t } from '@/lib/i18n/dictionary';
import { SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { useLoad } from '@/lib/useLoad';
import { formatDate } from '@/lib/data';
import { defaultAnswerKey, derivePublicSpec } from '@/lib/problemSpec';
import type { Problem } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, LoginPrompt, Panel } from '@/components/ui/Primitives';

export default function SetterPage() {
  const router = useRouter();
  const { supabase, status, user, isAdmin, isReviewer, uiLang } = useAuth();
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const { data, loading, error, reload } = useLoad<{ mine: Problem[]; queueCount: number }>(
    async () => {
      if (!supabase || !user) return { mine: [], queueCount: 0 };
      const [mineRes, qRes] = await Promise.all([
        supabase
          .from('problems_public')
          .select(SAFE_PROBLEM_COLUMNS)
          .eq('author_id', user.id)
          .order('updated_at', { ascending: false }),
        isReviewer
          ? supabase
              .from('problems_public')
              .select('id', { count: 'exact', head: true })
              .in('status', ['in_review', 'revision_requested'])
          : Promise.resolve({ count: 0 }),
      ]);
      if (mineRes.error) throw new Error(mineRes.error.message);
      return { mine: (mineRes.data ?? []) as Problem[], queueCount: qRes.count ?? 0 };
    },
    [supabase, user?.id, isReviewer]
  );

  if (status !== 'authed') {
    return (
      <Container>
        <h1 className="mb-4 font-serif text-xl font-bold text-fg">{t(uiLang, 'setter_studio')}</h1>
        <Panel>
          <LoginPrompt />
        </Panel>
      </Container>
    );
  }

  const handleNewProposal = async (source: 'official' | 'community' = 'community') => {
    if (!supabase || !user) return;
    setCreateErr(null);
    setCreating(true);
    const effectiveSource = isAdmin && source === 'official' ? 'official' : 'community';
    const prefix = effectiveSource === 'official' ? 'PKO' : 'PKC';
    const code = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    const initialKey = defaultAnswerKey('NUMERIC');
    const { data: created, error: insErr } = await supabase
      .from('problems')
      .insert({
        code,
        author_id: user.id,
        domain: 'microeconomics',
        tags: [],
        format: 'NUMERIC',
        osn_level: 'OSN-P',
        rating: 1400,
        points: 100,
        suggested_minutes: 5,
        statements: { id: { title: '', body: '' }, en: { title: '', body: '' } },
        editorials: { id: '', en: '' },
        public_spec: derivePublicSpec(initialKey),
        problem_source: effectiveSource,
        status: 'draft',
      })
      .select('id')
      .single();

    if (insErr || !created) {
      setCreateErr(insErr?.message || 'Failed to create proposal.');
      setCreating(false);
      return;
    }

    await supabase.from('problem_keys').insert({ problem_id: created.id, answer_key: initialKey });
    router.push(`/setter/${created.id}`);
  };

  const handleDelete = async (id: string) => {
    if (!supabase) return;
    setCreateErr(null);
    const { error: delErr } = await supabase.from('problems').delete().eq('id', id);
    if (delErr) {
      setCreateErr(delErr.message);
      return;
    }
    reload();
  };

  return (
    <Container className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-xl font-bold text-fg">{t(uiLang, 'setter_studio')}</h1>
        <div className="flex flex-wrap items-center gap-2.5">
          {isReviewer && (
            <Link href="/setter/review" className="btn-ghost text-xs">
              {pick(uiLang, 'Antrean Review', 'Review Queue')} ({data?.queueCount ?? 0})
            </Link>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => void handleNewProposal('official')}
              disabled={creating}
              className="btn text-xs"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{pick(uiLang, 'Buat Soal Resmi (PKO)', 'New Official Problem (PKO)')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleNewProposal('community')}
            disabled={creating}
            className={isAdmin ? 'btn-ghost text-xs' : 'btn text-xs'}
          >
            {creating ? pick(uiLang, 'Membuat…', 'Creating…') : t(uiLang, 'propose_problem')}
          </button>
        </div>
      </div>

      {createErr && <ErrorNote message={createErr} />}
      {error && <ErrorNote message={error} />}

      <Panel title={pick(uiLang, 'Soal Saya', 'My Problems')}>
        {loading ? (
          <Loading />
        ) : !data || data.mine.length === 0 ? (
          <EmptyState
            action={
              <button type="button" onClick={() => void handleNewProposal(isAdmin ? 'official' : 'community')} disabled={creating} className="btn text-xs">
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
                  <th>{pick(uiLang, 'Diperbarui', 'Updated')}</th>
                  <th className="text-right">{pick(uiLang, 'Aksi', 'Action')}</th>
                </tr>
              </thead>
              <tbody>
                {data.mine.map((p) => {
                  const title =
                    uiLang === 'id'
                      ? p.statements.id?.title || p.statements.en?.title
                      : p.statements.en?.title || p.statements.id?.title;
                  return (
                    <tr key={p.id}>
                      <td className="mono text-xs font-semibold text-link">
                        <span className="inline-flex items-center gap-1.5">
                          {(p.problem_source ?? 'community') === 'official' && (
                            <ShieldCheck className="h-3.5 w-3.5 text-ac" />
                          )}
                          <span>{p.code}</span>
                        </span>
                      </td>
                      <td>
                        <Link href={`/setter/${p.id}`} className="font-medium text-fg hover:text-link hover:underline">
                          {title || pick(uiLang, '(Tanpa judul)', '(Untitled)')}
                        </Link>
                      </td>
                      <td className="text-xs text-muted">{domainLabel(uiLang, p.domain)}</td>
                      <td className="mono text-xs text-muted">{p.format}</td>
                      <td className="mono text-xs text-muted">{p.status}</td>
                      <td className="whitespace-nowrap text-xs text-muted">{formatDate(p.updated_at, uiLang)}</td>
                      <td className="text-right">
                        <div className="inline-flex items-center gap-3">
                          <Link href={`/setter/${p.id}`} className="card-link">
                            {pick(uiLang, 'Sunting', 'Edit')}
                          </Link>
                          {p.status !== 'published' && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(p.id)}
                              className="text-muted hover:text-wa"
                              aria-label="Delete"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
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
