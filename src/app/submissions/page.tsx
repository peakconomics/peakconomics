'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { pick, t } from '@/lib/i18n/dictionary';
import { useLoad } from '@/lib/useLoad';
import { fetchProfiles, formatDateTime, ProfileMap } from '@/lib/data';
import type { PublicSubmission } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';
import { VerdictPill } from '@/components/ui/StatusBadge';

export default function SubmissionsPage() {
  const { supabase, user, status, uiLang } = useAuth();
  const [scope, setScope] = useState<'all' | 'mine'>('all');
  const [verdict, setVerdict] = useState<'ALL' | 'AC' | 'WA' | 'PR'>('ALL');

  const { data, loading, error } = useLoad<{ rows: PublicSubmission[]; profiles: ProfileMap }>(
    async () => {
      if (!supabase) return { rows: [], profiles: {} };
      let q = supabase
        .from('public_submissions')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50);

      if (scope === 'mine' && user) q = q.eq('user_id', user.id);
      if (verdict !== 'ALL') q = q.eq('verdict', verdict);

      const { data: rows, error: err } = await q;
      if (err) throw new Error(err.message);
      const list = (rows ?? []) as PublicSubmission[];
      const profiles = await fetchProfiles(supabase, list.map((r) => r.user_id));
      return { rows: list, profiles };
    },
    [supabase, user?.id, scope, verdict]
  );

  return (
    <Container className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-xl font-bold text-fg">{t(uiLang, 'nav_submissions')}</h1>
        <div className="flex flex-wrap items-center gap-2">
          {status === 'authed' && (
            <div className="flex gap-1 text-xs">
              <button
                type="button"
                onClick={() => setScope('all')}
                className={scope === 'all' ? 'btn text-xs' : 'btn-ghost text-xs'}
              >
                {t(uiLang, 'all')}
              </button>
              <button
                type="button"
                onClick={() => setScope('mine')}
                className={scope === 'mine' ? 'btn text-xs' : 'btn-ghost text-xs'}
              >
                {pick(uiLang, 'Milik Saya', 'Mine')}
              </button>
            </div>
          )}

          <select
            value={verdict}
            onChange={(e) => setVerdict(e.target.value as 'ALL' | 'AC' | 'WA' | 'PR')}
            className="input w-auto text-xs"
          >
            <option value="ALL">{t(uiLang, 'all')} — {t(uiLang, 'col_verdict')}</option>
            <option value="AC">AC</option>
            <option value="WA">WA</option>
            <option value="PR">PR</option>
          </select>
        </div>
      </div>

      <Panel>
        {error && <ErrorNote message={error} />}
        {loading ? (
          <Loading />
        ) : !data || data.rows.length === 0 ? (
          <EmptyState>{t(uiLang, 'no_submissions')}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t(uiLang, 'col_time')}</th>
                  <th>{t(uiLang, 'col_user')}</th>
                  <th>{t(uiLang, 'col_problem')}</th>
                  <th>{t(uiLang, 'col_type')}</th>
                  <th>{t(uiLang, 'col_verdict')}</th>
                  <th className="text-right">{t(uiLang, 'col_score')}</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((s) => {
                  const prof = data.profiles[s.user_id];
                  return (
                    <tr key={s.id}>
                      <td className="whitespace-nowrap text-xs text-muted">
                        {formatDateTime(s.created_at, uiLang)}
                      </td>
                      <td>
                        <HandleBadge handle={prof?.handle} rating={prof?.rating} />
                      </td>
                      <td className="mono text-xs font-semibold">
                        <Link href={`/problems/${s.problem_code}`} className="text-link hover:underline">
                          {s.problem_code}
                        </Link>
                      </td>
                      <td className="mono text-xs text-muted">{s.format}</td>
                      <td>
                        <VerdictPill verdict={s.verdict} />
                      </td>
                      <td className="mono text-right text-xs font-semibold">
                        {s.score}/{s.max_score}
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
