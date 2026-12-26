'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { formatNormalizedScore } from '@/lib/contest-scoring';
import { pick } from '@/lib/i18n/dictionary';
import type { Contest, ContestStandingRow, UiLanguage } from '@/lib/types';
import { formatCompactDuration } from '@/components/contests/ContestEloSummary';
import { Pagination } from '@/components/ui/Pagination';
import { EmptyState } from '@/components/ui/Primitives';

export interface ContestStandingsPanelProps {
  contest: Contest;
  rows: ContestStandingRow[];
  currentUserId?: string | null;
  isHostOrAdmin: boolean;
  maxViolations: number;
  uiLang: UiLanguage;
}

function rankMedalClass(rank: number): string {
  if (rank === 1) return 'font-semibold text-[var(--rank-1)]';
  if (rank === 2) return 'font-semibold text-[var(--rank-2)]';
  if (rank === 3) return 'font-semibold text-[var(--rank-3)]';
  return 'text-muted';
}

export function ContestStandingsPanel({
  contest,
  rows,
  currentUserId,
  isHostOrAdmin,
  maxViolations,
  uiLang,
}: ContestStandingsPanelProps) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Enforce strict canonical tie-breaking order:
  // normalized_score DESC, correct_count DESC, duration_seconds ASC, finished_at ASC
  const sortedRows = useMemo(() => {
    return [...rows].sort((a, b) => {
      const scoreDiff = (b.normalized_score ?? -1) - (a.normalized_score ?? -1);
      if (Math.abs(scoreDiff) > 0.0001) return scoreDiff;
      const corrDiff = (b.correct_count ?? 0) - (a.correct_count ?? 0);
      if (corrDiff !== 0) return corrDiff;
      const durA = a.duration_seconds ?? Number.MAX_SAFE_INTEGER;
      const durB = b.duration_seconds ?? Number.MAX_SAFE_INTEGER;
      if (durA !== durB) return durA - durB;
      const finA = a.finished_at ? new Date(a.finished_at).getTime() : Number.MAX_SAFE_INTEGER;
      const finB = b.finished_at ? new Date(b.finished_at).getTime() : Number.MAX_SAFE_INTEGER;
      return finA - finB;
    });
  }, [rows]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const pageRows = sortedRows.slice(startIdx, startIdx + pageSize);

  const showEloCol = Boolean(contest.rated);

  if (sortedRows.length === 0) {
    return (
      <EmptyState>
        {pick(uiLang, 'Belum ada peserta pada klasemen.', 'No participants on the standings yet.')}
      </EmptyState>
    );
  }

  const renderEloCell = (row: ContestStandingRow) => {
    if (
      row.elo_status === 'finalized' &&
      typeof row.elo_delta === 'number' &&
      typeof row.elo_after === 'number'
    ) {
      const signed = row.elo_delta > 0 ? `+${row.elo_delta}` : String(row.elo_delta);
      const cls =
        row.elo_delta > 0 ? 'text-ac' : row.elo_delta < 0 ? 'text-wa' : 'text-muted';
      return (
        <span className="mono inline-flex items-center gap-1.5 text-xs tabular-nums">
          <span className={`font-semibold ${cls}`}>{signed}</span>
          <span className="text-muted">({row.elo_after})</span>
        </span>
      );
    }
    return (
      <span className="mono text-[11px] text-muted">
        {row.elo_status === 'pending_essay'
          ? pick(uiLang, 'Menunggu Esai', 'Pending Essay')
          : pick(uiLang, 'Menunggu', 'Pending')}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Desktop Clean Summary Table (>= 768px; zero A..AX matrix, zero white Chrome scrollbars) */}
      <div className="peak-scroll hidden overflow-x-auto md:block">
        <table className="tbl">
          <thead>
            <tr>
              <th className="w-12">#</th>
              <th>{pick(uiLang, 'Peserta', 'Participant')}</th>
              <th className="w-28 text-right">{pick(uiLang, 'Skor', 'Score')}</th>
              <th className="w-20 text-right">{pick(uiLang, 'Benar', 'Correct')}</th>
              <th className="w-28 text-right">{pick(uiLang, 'Salah', 'Wrong')}</th>
              <th className="w-20 text-right">{pick(uiLang, 'Kosong', 'Blank')}</th>
              <th className="w-24 text-right">{pick(uiLang, 'Waktu', 'Time')}</th>
              {showEloCol && <th className="w-28 text-right">Elo</th>}
              {isHostOrAdmin && (
                <th className="w-28 text-right">{pick(uiLang, 'Tab-Lock', 'Tab-Lock')}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row, idx) => {
              const rank = startIdx + idx + 1;
              const isSelf = Boolean(currentUserId && row.user_id === currentUserId);
              const scoreText =
                typeof row.normalized_score === 'number'
                  ? `${formatNormalizedScore(row.normalized_score)} / 100`
                  : '0 / 100';

              return (
                <tr
                  key={row.user_id}
                  className={
                    isSelf
                      ? 'border-l-2 border-l-[var(--accent-primary)] bg-[var(--surface-recessed)]'
                      : ''
                  }
                >
                  <td className={`mono text-xs tabular-nums ${rankMedalClass(rank)}`}>{rank}</td>
                  <td>
                    <div className="min-w-0">
                      <Link
                        href={`/u/${encodeURIComponent(row.handle)}`}
                        className="font-medium text-fg hover:text-[var(--accent-primary)] hover:underline"
                      >
                        {row.display_name || `@${row.handle}`}
                      </Link>
                      <div className="mono flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                        <span>@{row.handle}</span>
                        {row.school_name && (
                          <>
                            <span>·</span>
                            <span className="truncate">{row.school_name}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="mono text-right font-semibold text-fg tabular-nums">
                    {scoreText}
                  </td>
                  <td className="mono text-right font-medium text-ac tabular-nums">
                    {row.correct_count}
                  </td>
                  <td className="mono text-right tabular-nums">
                    <span className="font-medium text-wa">{row.wrong_count}</span>
                    {row.partial_count > 0 && (
                      <span className="block text-[10px] text-[var(--accent-primary)]">
                        ({row.partial_count} {pick(uiLang, 'sebagian', 'partial')})
                      </span>
                    )}
                  </td>
                  <td className="mono text-right text-muted tabular-nums">
                    {row.unanswered_count}
                  </td>
                  <td className="mono text-right text-xs text-muted tabular-nums">
                    {formatCompactDuration(row.duration_seconds, uiLang)}
                  </td>
                  {showEloCol && <td className="text-right">{renderEloCell(row)}</td>}
                  {isHostOrAdmin && (
                    <td className="mono text-right text-xs tabular-nums">
                      {row.tab_switch_count === null || row.tab_switch_count === undefined ? (
                        <span className="text-subtle">—</span>
                      ) : (
                        <span
                          className={`inline-flex items-center justify-end gap-1 ${
                            row.tab_switch_count >= maxViolations
                              ? 'font-semibold text-wa'
                              : row.tab_switch_count > 0
                                ? 'text-gold'
                                : 'text-ac'
                          }`}
                        >
                          {row.tab_switch_count > 0 && <AlertTriangle className="h-3 w-3" />}
                          <span>
                            {row.tab_switch_count}/{maxViolations}
                          </span>
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Compact Stacked Cards (< 768px; zero horizontal overflow at 360px) */}
      <div className="space-y-2.5 md:hidden">
        {pageRows.map((row, idx) => {
          const rank = startIdx + idx + 1;
          const isSelf = Boolean(currentUserId && row.user_id === currentUserId);
          const scoreText =
            typeof row.normalized_score === 'number'
              ? `${formatNormalizedScore(row.normalized_score)} / 100`
              : '0 / 100';

          return (
            <div
              key={row.user_id}
              className={`rounded-sm border border-[var(--border-hairline)] p-3 ${
                isSelf
                  ? 'border-l-2 border-l-[var(--accent-primary)] bg-[var(--surface-recessed)]'
                  : 'bg-[var(--surface-card)]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-baseline gap-2">
                  <span className={`mono shrink-0 text-xs tabular-nums ${rankMedalClass(rank)}`}>
                    #{rank}
                  </span>
                  <div className="min-w-0">
                    <Link
                      href={`/u/${encodeURIComponent(row.handle)}`}
                      className="block truncate text-sm font-medium text-fg hover:text-[var(--accent-primary)]"
                    >
                      {row.display_name || `@${row.handle}`}
                    </Link>
                    <span className="mono block truncate text-[11px] text-muted">
                      @{row.handle}
                      {row.school_name ? ` · ${row.school_name}` : ''}
                    </span>
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  <div className="mono text-sm font-semibold text-fg tabular-nums">
                    {scoreText}
                  </div>
                  {showEloCol && <div className="mt-0.5">{renderEloCell(row)}</div>}
                </div>
              </div>

              <div className="mono mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-[var(--border-hairline)] pt-2 text-[11px] tabular-nums">
                <span className="text-ac">
                  {row.correct_count} {pick(uiLang, 'Benar', 'Correct')}
                </span>
                <span className="text-subtle">·</span>
                <span className="text-wa">
                  {row.wrong_count} {pick(uiLang, 'Salah', 'Wrong')}
                  {row.partial_count > 0
                    ? ` (+${row.partial_count} ${pick(uiLang, 'sebagian', 'partial')})`
                    : ''}
                </span>
                <span className="text-subtle">·</span>
                <span className="text-muted">
                  {row.unanswered_count} {pick(uiLang, 'Kosong', 'Blank')}
                </span>
                <span className="text-subtle">·</span>
                <span className="text-muted">
                  {formatCompactDuration(row.duration_seconds, uiLang)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Reusable Numbered Pagination (25 / 50 per page) */}
      <Pagination
        currentPage={safePage}
        totalItems={sortedRows.length}
        pageSize={pageSize}
        onPageChange={(nextPage) => setPage(nextPage)}
        onPageSizeChange={(nextSize) => {
          setPageSize(nextSize);
          setPage(1);
        }}
        pageSizeOptions={[25, 50]}
        itemLabel={{ en: 'participants', id: 'peserta' }}
        locale={uiLang}
      />
    </div>
  );
}
