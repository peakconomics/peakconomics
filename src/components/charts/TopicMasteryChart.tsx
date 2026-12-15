'use client';

import React, { useEffect, useState } from 'react';
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer } from 'recharts';
import { ALL_DOMAINS, domainLabel } from '@/lib/i18n/dictionary';
import { EconomicsDomain } from '@/lib/types';
import { useAuth } from '@/contexts/AuthContext';

/** `mastery[domain]` = percentage (0–100) of published problems in that domain the user has solved. */
export function TopicMasteryChart({ mastery }: { mastery: Record<EconomicsDomain, number> }) {
  const { theme, uiLang } = useAuth();
  const [view, setView] = useState<'bars' | 'radar'>('bars');
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const radarData = ALL_DOMAINS.map((d) => ({ domain: domainLabel(uiLang, d).split(' ')[0], score: mastery[d] ?? 0 }));

  return (
    <div>
      <div className="mb-3 flex justify-end gap-3 text-xs font-medium">
        <button type="button" onClick={() => setView('bars')} className={view === 'bars' ? 'text-fg underline' : 'text-muted'}>
          Bars
        </button>
        <button type="button" onClick={() => setView('radar')} className={view === 'radar' ? 'text-fg underline' : 'text-muted'}>
          Radar
        </button>
      </div>

      {view === 'bars' ? (
        <div className="space-y-3">
          {ALL_DOMAINS.map((d) => {
            const pct = Math.min(100, Math.max(0, mastery[d] ?? 0));
            return (
              <div key={d}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-medium text-fg">{domainLabel(uiLang, d)}</span>
                  <span className="mono text-muted">{pct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-panel-alt">
                  <div className="h-full rounded-full bg-link" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="h-60 w-full">
          {mounted && (
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData}>
                <PolarGrid stroke={theme === 'dark' ? '#273831' : '#D6E2DB'} />
                <PolarAngleAxis dataKey="domain" tick={{ fontSize: 11, fill: theme === 'dark' ? '#E8F0EC' : '#14221B' }} />
                <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                <Radar dataKey="score" stroke={theme === 'dark' ? '#74C69D' : '#1B4332'} fill={theme === 'dark' ? '#74C69D' : '#2D6A4F'} fillOpacity={0.35} />
              </RadarChart>
            </ResponsiveContainer>
          )}
        </div>
      )}
    </div>
  );
}
