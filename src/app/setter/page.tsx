'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Trash2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { domainLabel, pick, resolveProblemTitle, t } from '@/lib/i18n/dictionary';
import { isOfficialProblem, normalizeProblemRows, SAFE_PROBLEM_COLUMNS } from '@/lib/problems-api';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { SETTER_LIST_PROBLEM_COLUMNS } from '@/lib/supabase/columns';
import { useLoad } from '@/lib/useLoad';
import { formatDate } from '@/lib/data';
import { defaultAnswerKey, derivePublicSpec } from '@/lib/problemSpec';
import { archiveFormatMicroLabel } from '@/lib/osn-formats';
import type { Problem, ProblemStatus, UiLanguage } from '@/lib/types';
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

export default function SetterPage() {
  const router = useRouter();
  const { supabase, status, user, isAdmin, uiLang } = useAuth();
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const { data, loading, error, reload } = useLoad<{ mine: Problem[] }>(
    async () => {
      if (!supabase || !user) return { mine: [] };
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
      return { mine: normalizeProblemRows(mineRes.data ?? []) };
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
    if (!supabase || !user) return;
    setCreateErr(null);
    setCreating(true);
    const effectiveIsOfficial = Boolean(isAdmin && source === 'official');
    const effectiveSource = effectiveIsOfficial ? 'official' : 'community';
    const prefix = effectiveIsOfficial ? 'PKO' : 'PKC';
    const code = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    const initialKey = defaultAnswerKey('MCQ', 'standard');
    const baseInsert = {
      code,
      author_id: user.id,
      domain: 'microeconomics',
      tags: [],
      format: 'MCQ',
      osn_level: 'OSN-P',
      rating: 1400,
      points: 100,
      suggested_minutes: 5,
      statements: { id: { title: '', body: '' }, en: { title: '', body: '' } },
      editorials: { id: '', en: '' },
      public_spec: derivePublicSpec(initialKey),
      problem_source: effectiveSource,
      status: 'draft',
    };

    let { data: created, error: insErr } = await supabase
      .from('problems')
      .insert({
        ...baseInsert,
        is_official: effectiveIsOfficial,
        question_format: 'standard',
        format_payload: null,
      })
      .select('id')
      .single();

    if (insErr && /(is_official|question_format|format_payload)/i.test(insErr.message)) {
      const retry = await supabase.from('problems').insert(baseInsert).select('id').single();
      created = retry.data;
      insErr = retry.error;
    }

    if (insErr || !created) {
      setCreateErr(insErr?.message || 'Failed to create draft.');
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
    invalidateCachePrefix('problems:');
    reload();
  };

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
                          {(p.status !== 'removed' || isAdmin) && (
                            <Link href={`/setter/${p.id}`} className="card-link">
                              {pick(uiLang, 'Sunting', 'Edit')}
                            </Link>
                          )}
                          {(p.status === 'draft' || isAdmin) && (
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
