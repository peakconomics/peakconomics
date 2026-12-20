'use client';

import React, { useMemo } from 'react';

/** Adaptive 12-week or 26-week daily activity heatmap built from real submission timestamps. */
export function ActivityHeatmap({
  dates,
  weeksCount = 26,
}: {
  dates: string[];
  weeksCount?: 12 | 26;
}) {
  const weeks = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of dates) {
      const key = d.slice(0, 10);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const days = weeksCount * 7;
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const cells: { date: string; count: number }[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const dt = new Date(today.getTime() - i * 86400000);
      const iso = dt.toISOString().slice(0, 10);
      cells.push({ date: iso, count: counts.get(iso) ?? 0 });
    }
    const cols: { date: string; count: number }[][] = [];
    for (let i = 0; i < cells.length; i += 7) cols.push(cells.slice(i, i + 7));
    return cols;
  }, [dates, weeksCount]);

  const cls = (n: number) => {
    if (n <= 0) return 'bg-panel-alt border border-line/60';
    if (n === 1) return 'bg-gold/25';
    if (n === 2) return 'bg-gold/45';
    if (n === 3) return 'bg-gold/70';
    return 'bg-gold';
  };

  return (
    <div className="overflow-x-auto">
      <div className="inline-flex gap-1">
        {weeks.map((week, i) => (
          <div key={i} className="flex flex-col gap-1">
            {week.map((day) => (
              <div
                key={day.date}
                title={`${day.date}: ${day.count}`}
                className={`h-3 w-3 rounded-[2px] ${cls(day.count)}`}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
