'use client';

import React, { useEffect, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { RatingHistoryRow } from '@/lib/types';
import { formatRatingDelta } from '@/lib/rating';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';

export function RatingHistoryChart({ history }: { history: RatingHistoryRow[] }) {
  const { theme, uiLang } = useAuth();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (history.length === 0) {
    return (
      <div className="flex h-52 items-center justify-center text-sm text-muted">
        {pick(uiLang, 'Belum ada riwayat kontes berating.', 'No rated contests yet.')}
      </div>
    );
  }

  const data = history.map((h) => ({ ...h, date: h.created_at.slice(0, 10) }));
  const values = data.map((h) => h.new_rating);
  const minVal = Math.max(0, Math.floor((Math.min(...values) - 150) / 100) * 100);
  const maxVal = Math.ceil((Math.max(...values) + 150) / 100) * 100;
  const axis = theme === 'dark' ? '#9CA695' : '#566050';

  return (
    <div className="h-64 w-full">
      {mounted ? (
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 5 }}>
            <ReferenceArea y1={0} y2={1200} fill="#6E7868" fillOpacity={0.10} />
            <ReferenceArea y1={1200} y2={1500} fill="#35623B" fillOpacity={0.12} />
            <ReferenceArea y1={1500} y2={1800} fill="#4EA866" fillOpacity={0.12} />
            <ReferenceArea y1={1800} y2={2100} fill="#245F66" fillOpacity={0.13} />
            <ReferenceArea y1={2100} y2={3000} fill="#DDA84B" fillOpacity={0.15} />
            <CartesianGrid strokeDasharray="3 3" stroke={theme === 'dark' ? '#263120' : '#DDDAD0'} />
            <XAxis dataKey="date" tick={{ fontSize: 11, fill: axis }} />
            <YAxis domain={[minVal, maxVal]} tick={{ fontSize: 11, fill: axis }} width={44} />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload as RatingHistoryRow & { date: string };
                const delta = d.new_rating - d.old_rating;
                return (
                  <div className="rounded-md border border-line bg-panel p-2.5 text-xs shadow-md">
                    <div className="font-semibold text-fg">{d.contest_title}</div>
                    <div className="mono mt-1 text-[11px] text-muted">
                      {d.date} · #{d.rank}
                    </div>
                    <div className="mono mt-1 font-bold text-fg">
                      {d.old_rating} → {d.new_rating}{' '}
                      <span className={delta >= 0 ? 'text-ac' : 'text-wa'}>({formatRatingDelta(delta)})</span>
                    </div>
                  </div>
                );
              }}
            />
            <Line
              type="monotone"
              dataKey="new_rating"
              stroke={theme === 'dark' ? '#DDA84B' : '#29371F'}
              strokeWidth={2.5}
              dot={{ r: 4, fill: theme === 'dark' ? '#DDA84B' : '#B57F20', stroke: theme === 'dark' ? '#141912' : '#FFFFFF', strokeWidth: 1.5 }}
              activeDot={{ r: 6 }}
            />
          </LineChart>
        </ResponsiveContainer>
      ) : (
        <div className="h-full w-full animate-pulse rounded bg-panel-alt" />
      )}
    </div>
  );
}
