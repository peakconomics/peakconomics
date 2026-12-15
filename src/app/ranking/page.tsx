'use client';

import React from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { t } from '@/lib/i18n/dictionary';
import { useLoad } from '@/lib/useLoad';
import type { PublicProfile } from '@/lib/types';
import { Container, EmptyState, ErrorNote, Loading, Panel } from '@/components/ui/Primitives';
import { HandleBadge } from '@/components/ui/HandleBadge';

export default function RankingPage() {
  const { supabase, uiLang } = useAuth();

  const { data, loading, error } = useLoad<PublicProfile[]>(async () => {
    if (!supabase) return [];
    const { data: rows, error: err } = await supabase
      .from('public_profiles')
      .select('*')
      .gt('rating', 0)
      .order('rating', { ascending: false })
      .limit(100);
    if (err) throw new Error(err.message);
    return (rows ?? []) as PublicProfile[];
  }, [supabase]);

  return (
    <Container className="space-y-5">
      <h1 className="font-serif text-xl font-bold text-fg">{t(uiLang, 'nav_ranking')}</h1>

      <Panel>
        {error && <ErrorNote message={error} />}
        {loading ? (
          <Loading />
        ) : !data || data.length === 0 ? (
          <EmptyState>{t(uiLang, 'no_rated')}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="w-12">#</th>
                  <th>{t(uiLang, 'col_user')}</th>
                  <th>{t(uiLang, 'col_school')}</th>
                  <th className="text-right">{t(uiLang, 'col_rating')}</th>
                  <th className="text-right">{t(uiLang, 'col_max')}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((u, idx) => (
                  <tr key={u.id}>
                    <td className="mono text-xs text-muted">{idx + 1}</td>
                    <td>
                      <HandleBadge handle={u.handle} rating={u.rating} showTier />
                    </td>
                    <td className="text-xs text-muted">{u.school || '—'}</td>
                    <td className="mono text-right text-xs font-semibold text-fg">{u.rating}</td>
                    <td className="mono text-right text-xs text-muted">{u.max_rating}</td>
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
